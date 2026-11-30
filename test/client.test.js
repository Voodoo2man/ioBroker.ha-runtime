'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {HaClient,runtimeUrl}=require('../lib/ha-client');
class MockSocket extends EventTarget {
    constructor(url){super();this.url=url;this.readyState=1;this.sent=[];queueMicrotask(()=>this.msg({type:'auth_required'}));}
    msg(data){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(data)}));}
    send(raw){const data=JSON.parse(raw);this.sent.push(data);if(data.type==='auth')queueMicrotask(()=>this.msg({type:'auth_ok',ha_version:'test'}));}
    close(){this.readyState=3;this.dispatchEvent(new Event('close'));}
}
test('auth, request IDs, result and event',async()=>{
    const c=new HaClient('http://127.0.0.1:8124','token',{Socket:MockSocket});
    assert.equal(await c.connect(),'test');assert.equal(c.socket.url,'ws://127.0.0.1:8124/api/websocket');
    const a=c.request({type:'get_states'}), b=c.request({type:'subscribe_events'});
    const [x,y]=c.socket.sent.slice(-2);assert.notEqual(x.id,y.id);
    c.socket.msg({type:'result',id:y.id,success:true,result:null});c.socket.msg({type:'result',id:x.id,success:true,result:[]});
    assert.deepEqual(await a,[]);assert.equal(await b,null);let event;c.on('event',v=>event=v);c.socket.msg({type:'event',event:{event_type:'state_changed'}});assert.equal(event.event_type,'state_changed');c.close();
});
test('pending calls reject on disconnect',async()=>{const c=new HaClient('http://localhost','token',{Socket:MockSocket});await c.connect();const p=c.request({type:'get_states'});c.close();await assert.rejects(p,/disconnected/);});
test('invalid URLs rejected',()=>{assert.throws(()=>runtimeUrl('file:///tmp'));assert.throws(()=>runtimeUrl('http://user:pass@localhost'));assert.equal(runtimeUrl('https://example.org/'),'https://example.org');});
