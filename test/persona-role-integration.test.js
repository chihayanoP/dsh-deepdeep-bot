import test from 'node:test';
import assert from 'node:assert/strict';
import { createGateway, createHarness, waitFor } from './helpers.js';
import { validateConfig } from '../lib/validation.js';

test('combined character layers preserve legacy persona and isolate relevant confirmed group memories',async()=>{
  const gateway=await createGateway();
  const h=createHarness(gateway,{config:{activeGroups:['90001','90002'],persona:'虚构鲸鱼角色',personaProfileEnabled:true,personaStyle:'简短口语',personaValues:'诚实独立',personaBehavior:'认真求助时停止调侃',personaExamples:'虚构：先看看吧',roleMemoryEnabled:true,roleCanon:'虚构世界设定：鲸鱼喜欢饭团'}});
  try {
    const both=validateConfig(h.runtime.config,{});
    assert.equal(both.personaProfileEnabled,true);
    assert.equal(both.roleMemoryEnabled,true);
    assert.equal(both.persona,'虚构鲸鱼角色');
    const p1=h.runtime.roleMemoryDetail({account:'10001',groupId:'90001'});
    h.runtime.setRoleMemory({account:'10001',groupId:'90001',revision:p1.revision,text:'星露谷联机曾一起讨论过农场布置'});
    const p2=h.runtime.roleMemoryDetail({account:'10001',groupId:'90002'});
    h.runtime.setRoleMemory({account:'10001',groupId:'90002',revision:p2.revision,text:'星露谷联机曾一起讨论过钓鱼方法'});
    await h.runtime.start();
    h.event({at:true,text:'星露谷联机怎么玩',messageId:9001});
    await waitFor(()=>gateway.sent.length===1&&!h.runtime.groupStates.get('90001').busy);
    const first=h.model.replyCalls()[0];
    assert.match(first.system,/虚构鲸鱼角色/);
    assert.match(first.system,/诚实独立/);
    assert.match(first.user,/鲸鱼喜欢饭团/);
    assert.match(first.user,/农场布置/);
    assert.doesNotMatch(first.user,/钓鱼方法/);
    h.runtime.applyConfig({...h.runtime.config,roleMemoryEnabled:false,personaProfileEnabled:false});
    h.event({at:true,text:'那星露谷呢',messageId:9002});
    await waitFor(()=>gateway.sent.length===2&&!h.runtime.groupStates.get('90001').busy);
    const second=h.model.replyCalls()[1];
    assert.match(second.system,/虚构鲸鱼角色/);
    assert.doesNotMatch(second.system,/诚实独立/);
    assert.doesNotMatch(second.user,/鲸鱼喜欢饭团|农场布置|钓鱼方法/);
    assert.equal(h.model.replyCalls().length,2);
    assert.equal(h.runtime.roleMemoryDetail({account:'10001',groupId:'90001'}).entries.length,1);
  }finally{await h.cleanup();}
});

test('disabling supplemented persona while generation waits cancels the stale prompt and preserves original config',async()=>{
  const gateway=await createGateway();
  const h=createHarness(gateway,{config:{personaProfileEnabled:true,personaStyle:'测试补充语气'}});
  let resolve;
  try{
    await h.runtime.start();
    h.model.handler=()=>new Promise(done=>{resolve=done;});
    h.event({at:true,text:'你好',messageId:9101});
    await waitFor(()=>!!resolve);
    const pending=h.model.replyCalls()[0];
    assert.match(pending.system,/测试补充语气/);
    h.runtime.applyConfig({...h.runtime.config,personaProfileEnabled:false});
    assert.equal(pending.signal.aborted,true);
    resolve('不应发送的旧回复');
    h.model.handler=()=> '新回复';
    h.event({at:true,text:'再试',messageId:9102});
    await waitFor(()=>gateway.sent.length===1&&!h.runtime.groupStates.get('90001').busy);
    assert.equal(gateway.sent[0].message[0].data.text,'新回复');
    assert.doesNotMatch(h.model.replyCalls()[1].system,/测试补充语气/);
    assert.equal(h.runtime.config.personaStyle,'测试补充语气');
  }finally{await h.cleanup();}
});
