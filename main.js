'use strict';
const utils = require('@iobroker/adapter-core');
const {HaClient} = require('./lib/ha-client');
const {validId,mapEntity,available} = require('./lib/mapping');

class RuntimeAdapter extends utils.Adapter {
    constructor(options={}) {
        super({...options,name:'ha-runtime'});
        this.entities=new Map(); this.commands=new Map(); this.queue=Promise.resolve();
        this.delay=2000; this.online=false; this.stopping=false;
        this.on('ready',()=>this.enqueue(()=>this.start()));
        this.on('stateChange',(id,state)=>{if(state&&!state.ack) this.enqueue(()=>this.write(id,state));});
        this.on('unload',callback=>{
            this.stopping=true; clearTimeout(this.timer); this.client?.close(); this.online=false;
            let done=false; const finish=()=>{if(!done){done=true;callback();}};
            const timeout=setTimeout(finish,2000);
            this.setStateAsync('info.connection',false,true).catch(()=>{}).finally(()=>{clearTimeout(timeout);finish();});
        });
    }
    enqueue(fn) {
        this.queue=this.queue.then(()=>this.stopping?undefined:fn()).catch(error=>this.log.error('Runtime operation failed: '+error.message));
        return this.queue;
    }
    async start() {
        await this.setStateAsync('info.connection',false,true);
        await this.setStateAsync('info.entityCount',0,true);
        await this.setStateAsync('info.catalog','[]',true);
        await this.setStateAsync('info.version','',true);
        this.filter=new Set(String(this.config.entityFilter||'').split(',').map(x=>x.trim()).filter(Boolean));
        await this.setObjectNotExistsAsync('entities',{type:'folder',common:{name:'Home Assistant entities'},native:{}});
        await this.subscribeStatesAsync('entities.*');
        await this.markOffline();
        if(!this.config.token || !this.config.url) {this.log.warn('Configure runtime URL and access token');return;}
        await this.connect();
    }
    accepted(id) {return validId(id)&&(!this.filter.size||this.filter.has(id.split('.')[0]));}
    path(entityId) {return 'entities.'+entityId;}
    async connect() {
        if(this.stopping) return;
        let client;
        try {
            client=new HaClient(this.config.url,this.config.token); this.client=client;
            let buffering=true; const buffer=[];
            client.on('event',event=>{
                if(this.stopping||this.client!==client||event?.event_type!=='state_changed') return;
                const data=event.data;
                if(buffering) {buffer.push(data); if(buffer.length>20000) client.close();}
                else this.enqueue(()=>this.client===client&&this.online?this.applyEvent(data):undefined);
            });
            client.on('disconnected',()=>this.enqueue(()=>this.client===client?this.disconnect():undefined));
            const version=await client.connect();
            await client.request({type:'subscribe_events',event_type:'state_changed'});
            const snapshot=await client.request({type:'get_states'});
            if(!Array.isArray(snapshot)) throw new Error('Invalid state snapshot');
            this.entities.clear();this.commands.clear();
            for(const entity of snapshot) {if(this.stopping) return; if(this.accepted(entity?.entity_id)) await this.upsert(entity);}
            // Snapshot represents the current state. Ignore older buffered updates for each entity.
            for(const data of buffer) {
                const existing=this.entities.get(data?.entity_id);
                const eventTime=Date.parse(data?.new_state?.last_updated||data?.old_state?.last_updated||'');
                const snapshotTime=Date.parse(existing?.last_updated||'');
                if(data?.new_state && existing && Number.isFinite(eventTime)&&Number.isFinite(snapshotTime)&&eventTime<=snapshotTime) continue;
                if(!data?.new_state && existing && Number.isFinite(eventTime)&&Number.isFinite(snapshotTime)&&eventTime<snapshotTime) continue;
                await this.applyEvent(data);
            }
            buffering=false;
            if(this.stopping||!client.authenticated) throw new Error('Runtime disconnected during synchronization');
            this.online=true; this.delay=2000;
            await this.setStateAsync('info.version',version,true);
            await this.setStateAsync('info.entityCount',this.entities.size,true);
            await this.setStateAsync('info.connection',true,true);
            this.log.info('Home Assistant runtime connected; '+this.entities.size+' entities');
            if(this.config.loadCatalog) {
                try {await this.setStateAsync('info.catalog',JSON.stringify(await client.catalog()),true);}
                catch(error) {this.log.warn(error.message);}
            }
        } catch(error) {
            this.log.warn('Runtime connection failed: '+error.message);
            client?.close(); await this.disconnect();
        }
    }
    async applyEvent(data) {
        if(!this.accepted(data?.entity_id)) return;
        if(data.new_state&&data.new_state.entity_id===data.entity_id) await this.upsert(data.new_state);
        else if(data.new_state===null) {this.entities.delete(data.entity_id); await this.invalidateEntity(data.entity_id);}
        await this.setStateAsync('info.entityCount',this.entities.size,true);
    }
    async upsert(entity) {
        const id=entity.entity_id, base=this.path(id), [domain]=id.split('.');
        await this.setObjectNotExistsAsync('entities.'+domain,{type:'folder',common:{name:domain},native:{}});
        const name=typeof entity.attributes?.friendly_name==='string'?entity.attributes.friendly_name:id;
        await this.extendObjectAsync(base,{type:'channel',common:{name},native:{entityId:id}});
        const descriptors=mapEntity(entity,!!this.config.allowWrites);
        const next=new Set(descriptors.map(d=>base+'.'+d.id));
        // Disable obsolete controls from earlier mappings without deleting user data.
        const previous=await this.getObjectViewAsync('system','state',{startkey:this.namespace+'.'+base+'.',endkey:this.namespace+'.'+base+'.\u9999'});
        for(const row of previous.rows) {
            const relative=row.id.slice(this.namespace.length+1);
            if(!next.has(relative)) {this.commands.delete(relative); await this.extendObjectAsync(relative,{common:{write:false}}); await this.setStateAsync(relative,{val:null,ack:true,q:0x82});}
        }
        for(const d of descriptors) {
            const path=base+'.'+d.id;
            // Replace stale generated common metadata (e.g. removed units/limits), preserving custom settings.
            const existing=await this.getObjectAsync(path);
            const common={...d.common,...(existing?.common?.custom?{custom:existing.common.custom}:{})};
            const same=existing&&JSON.stringify(existing.common)===JSON.stringify(common);
            if(!same) await this.setObjectAsync(path,{type:'state',common,native:{entityId:id,field:d.id}});
            this.commands.delete(path);
            if(d.command) this.commands.set(path,{entityId:id,descriptor:d});
            await this.setStateChangedAsync(path,{val:d.value,ack:true,q:d.id==='available'||available(entity)?0:0x82});
        }
        this.entities.set(id,entity);
    }
    async invalidateEntity(id) {
        const base=this.path(id);
        for(const [key,command] of this.commands) if(command.entityId===id) this.commands.delete(key);
        const rows=(await this.getObjectViewAsync('system','state',{startkey:this.namespace+'.'+base+'.',endkey:this.namespace+'.'+base+'.\u9999'})).rows;
        for(const row of rows) {
            if(row.id.endsWith('.available')) await this.setForeignStateAsync(row.id,{val:false,ack:true,q:0});
            else await this.setForeignStateAsync(row.id,{val:null,ack:true,q:0x82});
        }
    }
    async markOffline() {
        const rows=(await this.getObjectViewAsync('system','state',{startkey:this.namespace+'.entities.',endkey:this.namespace+'.entities.\u9999'})).rows;
        for(const row of rows) {
            if(row.id.endsWith('.available')) await this.setForeignStateAsync(row.id,{val:false,ack:true,q:0});
            else {const old=await this.getForeignStateAsync(row.id);if(old) await this.setForeignStateAsync(row.id,{val:old.val,ack:true,q:0x82});}
        }
    }
    async disconnect() {
        if(this.stopping) return;
        this.online=false; this.commands.clear(); this.entities.clear();
        await this.setStateAsync('info.connection',false,true);
        await this.setStateAsync('info.entityCount',0,true);
        await this.markOffline();
        if(!this.timer) {
            this.timer=setTimeout(()=>{this.timer=undefined;this.enqueue(()=>this.connect());},this.delay);
            this.delay=Math.min(this.delay*2,60000);
        }
    }
    async write(id,state) {
        const key=id.slice(this.namespace.length+1), entry=this.commands.get(key);
        if(!entry||!this.online||!this.client?.authenticated||!this.config.allowWrites) {
            this.log.warn('Write rejected: '+key); await this.setStateAsync(key,{val:null,ack:true,q:0x82});return;
        }
        const entity=this.entities.get(entry.entityId);
        const command=entry.descriptor.command(state.val);
        if(!entity||!available(entity)||!command) {
            this.log.warn('Invalid or unavailable write: '+key);
            await this.setStateAsync(key,{val:entry.descriptor.value,ack:true,q:0x82});return;
        }
        try {
            await this.client.request({type:'call_service',...command,target:{entity_id:entry.entityId}});
            // Do not acknowledge the requested value as reality; only use the last observed state.
            // A queued state_changed event will update the value after this operation completes.
            await this.setStateAsync(key,{val:entry.descriptor.value,ack:true,q:0});
        } catch(error) {
            this.log.warn('Command failed for '+key+': '+error.message);
            await this.setStateAsync(key,{val:entry.descriptor.value,ack:true,q:0x82});
        }
    }
}
if(module.parent) module.exports=options=>new RuntimeAdapter(options);
else new RuntimeAdapter();
