import test from 'node:test';
import assert from 'node:assert/strict';
import { createGateway, createHarness, FakeModel, makeEvent, waitFor } from './helpers.js';
import { MemoryStorage } from '../lib/storage.js';
import { directSignal, relationship, ignoreProbability } from '../lib/affection.js';
import { validateConfig } from '../lib/validation.js';

const account='10001', g1='90001', g2='90002', u='20002';
const scope = groupId => ({ account, groupId });
const row=(h,groupId=g1,id=u)=>h.runtime.affectionDetail(scope(groupId)).members.find(m=>m.id===id);
const change=(h,score,groupId=g1,id=u)=>{
  const m=row(h,groupId,id);
  return h.runtime.setAffection({...scope(groupId),memberId:id,memberKey:m.key,score,version:m.version,expectedScore:m.score,expectedChangeAt:m.changeAt});
};
const incoming=(h, options={})=>h.runtime.handleEvent(makeEvent({ loginQQ:account,time:Math.floor(h.clock.now/1000),...options }));
const settle=async (h,gateway,n)=>waitFor(()=>gateway.sent.length===n && !h.runtime.snapshot().usage.groups.some(g=>g.busy));

test('records current active group participants independently, reloads, preserves after compaction and purges with group memory',async()=>{
  const gateway=await createGateway();
  const h=createHarness(gateway,{config:{activeGroups:[g1,g2]},runtimeOptions:{rawMaxMessages:2,summaryBatchMessages:1},model:new FakeModel(o=>o.system.includes('长期记忆整理器')?'摘要':'好')});
  try{
    assert.equal((await h.runtime.start()).ok,true);
    incoming(h,{text:'普通聊天',messageId:1}); incoming(h,{groupId:g2,text:'另一个群',messageId:2});
    incoming(h,{groupId:'90003',text:'非活跃群',messageId:3}); incoming(h,{userId:account,text:'自己',messageId:4});
    assert.equal(row(h).score,50); assert.equal(row(h,g2).score,50);
    assert.equal(h.runtime.snapshot().affection.groups.length,2);
    change(h,91); assert.equal(row(h).level,'热情');assert.equal(row(h,g2).score,50);
    incoming(h,{userId:'20003',nickname:'另一人',text:'讨论',messageId:5});
    incoming(h,{userId:'20003',nickname:'新昵称',text:'讨论',messageId:6});
    await waitFor(()=>h.storage.peek(account,g1).summaryUpdatedAt!==null);
    assert.equal(row(h).score,91);assert.equal(row(h,g1,'20003').name,'新昵称');
    const persisted=new MemoryStorage(h.dir);
    assert.equal(persisted.peek(account,g1).members[u].score,91);assert.equal(persisted.peek(account,g2).members[u].score,50);
    assert.equal(h.runtime.affectionDetail({...scope(g1),query:'新昵称'}).members[0].id,'20003');
    h.runtime.clearGroupMemory(g1);assert.equal(h.runtime.affectionDetail(scope(g1)).total,0);assert.equal(row(h,g2).score,50);
  }finally{await h.cleanup();}
});

test('only clear addressed phrases affect scores; rate limit, normal successful chat, no added model calls',async()=>{
  const gateway=await createGateway(); const h=createHarness(gateway,{config:{chatWindowSeconds:0}, runtimeOptions:{random:()=>.99}});
  try{
    await h.runtime.start();
    incoming(h,{text:'你真垃圾',messageId:10}); assert.equal(row(h).score,50);
    incoming(h,{at:true,text:'谢谢你',messageId:11});await settle(h,gateway,1);assert.equal(row(h).score,54);
    incoming(h,{at:true,text:'谢谢你',messageId:12});await settle(h,gateway,2);assert.equal(row(h).score,54);
    h.clock.advance(300001);
    incoming(h,{at:true,text:'你真垃圾',messageId:13});await settle(h,gateway,3);assert.equal(row(h).score,46);
    h.clock.advance(300001);
    incoming(h,{at:true,text:'今天在忙什么',messageId:14});await settle(h,gateway,4);assert.equal(row(h).score,47);
    assert.equal(h.model.replyCalls().length,4);
    assert.equal(h.model.summaryCalls().length,0);
    assert.equal(directSignal({byAt:true,atOthers:true,text:'你真垃圾'}),null);
    assert.equal(directSignal({byAt:true,atOthers:false,text:'他说“你是废物”'}),null);
    assert.equal(directSignal({byAt:true,atOthers:false,text:'你不是废物'}),null);
  }finally{await h.cleanup();}
});

test('very cold skips without requesting model; explicit help bypasses; warm style and ordinary probability respect limits',async()=>{
  const gateway=await createGateway();let random=.2;
  const h=createHarness(gateway,{config:{probabilityPercent:25,cooldownSeconds:0,hourlyLimit:10,ordinaryAttemptLimit:1,chatWindowSeconds:0},runtimeOptions:{random:()=>random}});
  try{
    await h.runtime.start();
    random=.99; incoming(h,{text:'正常发言',messageId:20}); change(h,10);
    random=.2; assert.equal(incoming(h,{at:true,text:'早啊',messageId:21}),false);
    assert.equal(h.runtime.snapshot().affection.groups[0].ignoredThisRun,1); assert.equal(h.model.replyCalls().length,0);
    assert.equal(incoming(h,{text:'普通发言',messageId:22}),false);
    assert.equal(h.model.replyCalls().length,0);
    incoming(h,{at:true,text:'请问怎么解决报错？',messageId:23});await settle(h,gateway,1);
    assert.match(h.model.replyCalls()[0].system,/明显冷淡/);assert.equal(h.model.replyCalls().length,1);
    change(h,95);random=.4;incoming(h,{text:'分享有趣的事情',messageId:24});await settle(h,gateway,2);
    assert.match(h.model.replyCalls()[1].system,/更热情活泼/);
    assert.equal(incoming(h,{text:'又一条消息',messageId:25}),false);
    assert.equal(h.model.replyCalls().length,2);assert.equal(h.runtime.snapshot().usage.groups[0].ordinaryAttemptsLastHour,1);
    assert.doesNotMatch(h.model.replyCalls()[1].system,/95\/100|好感度：95/);
  }finally{await h.cleanup();}
});

test('low follow-up skips, disabled mode preserves old score and original direct behavior, no new participants',async()=>{
  const gateway=await createGateway();let rnd=.99;
  const h=createHarness(gateway,{runtimeOptions:{random:()=>rnd},config:{chatMaxReplies:2}});
  try{
    await h.runtime.start();
    incoming(h,{text:'我来了',messageId:30});change(h,15);
    incoming(h,{at:true,text:'早上好',messageId:31});await settle(h,gateway,1);
    rnd=.1;assert.equal(incoming(h,{text:'嗯嗯',messageId:32}),false);
    assert.equal(h.runtime.snapshot().affection.groups[0].ignoredThisRun,1);
    h.runtime.applyConfig({...h.runtime.config,affectionEnabled:false});
    incoming(h,{at:true,text:'早上好',messageId:33});await settle(h,gateway,2);
    assert.doesNotMatch(h.model.replyCalls()[1].system,/本次对象的角色互动风格/);
    incoming(h,{userId:'20004',text:'新人',messageId:34});assert.ok(!row(h,g1,'20004'));
    assert.equal(row(h).score,15);
  }finally{await h.cleanup();}
});

test('admin scope, stale compare-and-set and validation prevent edits of unknown or wrong-account members',async()=>{
  const gateway=await createGateway();const h=createHarness(gateway);try{
    await h.runtime.start();incoming(h,{text:'测试',messageId:40});
    const first=row(h);
    const request={...scope(g1),memberId:u,memberKey:first.key,version:first.version,expectedScore:first.score,expectedChangeAt:first.changeAt,score:80};
    assert.throws(()=>h.runtime.setAffection({...request,account:'99999'}),/账号或活跃群/);
    assert.throws(()=>h.runtime.setAffection({...request,groupId:g2}),/账号或活跃群/);
    assert.throws(()=>h.runtime.setAffection({...request,score:'99'}),/整数/);
    assert.throws(()=>h.runtime.setAffection({...request,score:101}),/整数/);
    assert.throws(()=>h.runtime.setAffection({...request,memberId:'20008'}),/变化或被清空/);
    h.runtime.setAffection(request); assert.throws(()=>h.runtime.setAffection(request),/变化或被清空/);
    h.runtime.clearGroupMemory(g1); incoming(h,{text:'再次加入',messageId:41});
    assert.throws(()=>h.runtime.setAffection(request),/变化或被清空/);
    assert.equal(row(h).score,50);
  }finally{await h.cleanup();}
});

test('legacy raw participants backfill only at neutral, no cross-account records or summary inferred IDs',async()=>{
  const gateway=await createGateway();const h=createHarness(gateway);
  try{
    h.storage.replace(account,g1,{summary:'有个群友QQ 99999',summaryUpdatedAt:1,raw:[
      {senderId:u,senderName:'过去发言',at:1,id:'old',self:false,text:'聊天'},
      {senderId:account,senderName:'我',at:2,id:'self-old',self:true,text:'回复'},
    ]});
    h.storage.replace('77777',g1,{summary:'',summaryUpdatedAt:null,raw:[{senderId:'33333',senderName:'另账号',at:1,id:'x',self:false,text:'聊天'}]});
    assert.equal(row(h).score,50); assert.equal(h.runtime.affectionDetail(scope(g1)).total,1);
    change(h,77); assert.equal(row(h).score,77); assert.equal(new MemoryStorage(h.dir).peek(account,g1).members[u].score,77);
    assert.equal(h.storage.peek('77777',g1).members,undefined);
  }finally{await h.cleanup();}
});

test('tier boundaries, explicit help, and disabled config validation',()=>{
  assert.deepEqual([0,19,20,39,40,69,70,84,85,100].map(n=>relationship(n).label),['很冷淡','很冷淡','冷淡','冷淡','普通','普通','友好','友好','热情','热情']);
  assert.equal(ignoreProbability(10,'direct',{text:'帮我'}),0);
  assert.equal(ignoreProbability(10,'direct',{text:'早'}),.35);
  const config={botQQ:account,gatewayUrl:'ws://127.0.0.1:3001',activeGroups:[g1],botNames:['小深'],persona:'测试',probabilityPercent:5,cooldownSeconds:60,hourlyLimit:6};
  assert.equal(validateConfig(config,{}).affectionEnabled,true);
  assert.equal(validateConfig(config,{affectionEnabled:false}).affectionEnabled,false);
  assert.throws(()=>validateConfig({...config,affectionEnabled:'false'},{}),/好感度/);
});
