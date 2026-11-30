'use strict';
const validId = id => typeof id === 'string' && /^[a-z0-9_]+\.[a-z0-9_]+$/.test(id);
const available = entity => !['unknown','unavailable'].includes(entity.state);
const numeric = value => (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) && Number.isFinite(Number(value)) ? Number(value) : null;
const text = value => typeof value === 'string' ? value : null;
const bool = value => value === 'on' ? true : value === 'off' ? false : null;
const strings = value => Array.isArray(value) ? value.filter(x => typeof x === 'string') : [];
const limits = (min,max,step) => Object.fromEntries(Object.entries({min:numeric(min),max:numeric(max),step:numeric(step)}).filter(([,v])=>v!==null));
const service = (domain, name, data={}) => ({domain,service:name,service_data:data});
const toggle = domain => value => typeof value === 'boolean' ? service(domain,value?'turn_on':'turn_off') : null;
const button = (domain,name) => value => value === true ? service(domain,name) : null;
function numberCommand(domain,name,key,range={}) {
    return value => typeof value === 'number' && Number.isFinite(value) && (range.min === undefined || value>=range.min) && (range.max===undefined || value<=range.max) ? service(domain,name,{[key]:value}) : null;
}
const choice = (domain,name,key,options) => value => typeof value === 'string' && options.includes(value) ? service(domain,name,{[key]:value}) : null;
function mapEntity(entity, writable=false) {
    if (!validId(entity?.entity_id)) return [];
    const domain=entity.entity_id.split('.')[0], a=entity.attributes || {}, active=available(entity), list=[];
    const add=(id,type,role,value,command=null,extra={})=>list.push({id, common:{name:id,type,role,read:true,write:!!(writable&&command),...extra},value,command:writable?command:null});
    add('available','boolean','indicator.reachable',active);
    add('state','string','text',text(entity.state));
    add('attributes','string','json',JSON.stringify(a));
    const addNum=(id,role,value,cmd=null,extra={})=>add(id,'number',role,active?numeric(value):null,cmd,extra);
    const addBool=(id,role,value,cmd=null)=>add(id,'boolean',role,active?bool(value):null,cmd);
    const addAction=(id,cmd)=>add(id,'boolean','button',false,cmd);
    const addChoice=(id,value,cmd,options)=>add(id,'string','level.mode',active?text(value):null,cmd,{states:Object.fromEntries(options.map(x=>[x,x]))});
    const unit=typeof a.unit_of_measurement==='string'?{unit:a.unit_of_measurement}:{};
    switch(domain) {
    case 'sensor':
        if (a.state_class || a.unit_of_measurement) addNum('value','value',entity.state,null,unit);
        else add('value','string','text',active?text(entity.state):null);
        break;
    case 'binary_sensor': addBool('value','indicator',entity.state); break;
    case 'switch': case 'fan': case 'input_boolean':
        addBool('on','switch',entity.state,toggle(domain)); break;
    case 'light': {
        addBool('on','switch.light',entity.state,toggle(domain));
        if (strings(a.supported_color_modes).some(x=>!['onoff','unknown'].includes(x)) || typeof a.brightness==='number') {
            const brightness=numeric(a.brightness);
            addNum('brightness','level.dimmer',brightness===null?null:Math.round(brightness*100/255),numberCommand('light','turn_on','brightness_pct',{min:0,max:100}),{min:0,max:100,unit:'%'});
        }
        break;
    }
    case 'number': case 'input_number': {
        const range=limits(a.min,a.max,a.step);
        addNum('value','level',entity.state,numberCommand(domain,'set_value','value',range),{...unit,...range}); break;
    }
    case 'select': case 'input_select': {
        const options=strings(a.options); addChoice('value',entity.state,options.length?choice(domain,'select_option','option',options):null,options); break;
    }
    case 'button': case 'input_button': addAction('press',button(domain,'press')); break;
    case 'scene': addAction('activate',button(domain,'turn_on')); break;
    case 'cover': {
        const features=Number(a.supported_features)||0;
        if(features&1) addAction('open',button(domain,'open_cover'));
        if(features&2) addAction('close',button(domain,'close_cover'));
        if(features&8) addAction('stop',button(domain,'stop_cover'));
        if(features&4 || a.current_position!==undefined) addNum('position','level.blind',a.current_position,features&4?numberCommand(domain,'set_cover_position','position',{min:0,max:100}):null,{min:0,max:100,unit:'%'});
        break;
    }
    case 'climate': {
        const range=limits(a.min_temp,a.max_temp,a.target_temp_step);
        const modes=strings(a.hvac_modes);
        addNum('temperature','value.temperature',a.current_temperature);
        if((Number(a.supported_features)||0)&1 || a.temperature!==undefined) addNum('targetTemperature','level.temperature',a.temperature,(Number(a.supported_features)||0)&1?numberCommand(domain,'set_temperature','temperature',range):null,range);
        addChoice('mode',entity.state,modes.length?choice(domain,'set_hvac_mode','hvac_mode',modes):null,modes);
        break;
    }
    default: break;
    }
    return list;
}
module.exports={validId,available,mapEntity};
