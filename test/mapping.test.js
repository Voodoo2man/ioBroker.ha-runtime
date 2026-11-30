'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {mapEntity}=require('../lib/mapping');
const entity=(entity_id,state,attributes={})=>({entity_id,state,attributes});
const field=(e,id,w=true)=>mapEntity(e,w).find(x=>x.id===id);
test('numeric sensors do not coerce unknown to zero',()=>{
    const e=entity('sensor.power','unavailable',{unit_of_measurement:'W'});
    assert.equal(field(e,'value').value,null);assert.equal(field(e,'available').value,false);
    assert.equal(field(entity('sensor.power','12.5',{unit_of_measurement:'W'}),'value').value,12.5);
});
test('read-only is default and switch control is typed',()=>{
    const e=entity('switch.test','on');assert.equal(mapEntity(e).find(x=>x.id==='on').common.write,false);
    const f=field(e,'on');assert.equal(f.value,true);assert.equal(f.command(false).service,'turn_off');assert.equal(f.command('false'),null);
});
test('brightness maps percentage and rejects invalid range',()=>{
    const f=field(entity('light.desk','on',{brightness:128,supported_color_modes:['brightness']}),'brightness');
    assert.equal(f.value,50);assert.deepEqual(f.command(80).service_data,{brightness_pct:80});assert.equal(f.command(101),null);
});
test('number and select validate HA limits/options',()=>{
    const f=field(entity('number.limit','5',{min:1,max:10}),'value');assert.equal(f.command(0),null);assert.equal(f.command(9).service_data.value,9);
    const s=field(entity('select.mode','eco',{options:['eco','boost']}),'value');assert.equal(s.command('bad'),null);assert.equal(s.command('boost').service_data.option,'boost');
});
test('cover feature flags and climate setpoint',()=>{
    const e=entity('cover.window','open',{supported_features:5,current_position:70});assert.equal(field(e,'close'),undefined);assert.equal(field(e,'position').command(25).service,'set_cover_position');
    const c=entity('climate.room','heat',{supported_features:1,min_temp:7,max_temp:30,temperature:21,hvac_modes:['heat','off']});
    assert.equal(field(c,'targetTemperature').command(5),null);assert.equal(field(c,'mode').command('off').service_data.hvac_mode,'off');
});
test('unknown domains remain visible but not writable; bad IDs rejected',()=>{
    assert.ok(mapEntity(entity('vacuum.robot','cleaning'),true).every(x=>!x.common.write));assert.deepEqual(mapEntity(entity('bad.id.extra','on'),true),[]);
});
