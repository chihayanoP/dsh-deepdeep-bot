import test from 'node:test';
import assert from 'node:assert/strict';
import {createGateway, createHarness, FakeModel, waitFor} from './helpers.js';
import {decodeInlineImage} from '../lib/vision.js';

const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jI1sAAAAASUVORK5CYII=';
const at={type:'at',data:{qq:'10001'}};
const text=value=>({type:'text',data:{text:value}});
const reply=id=>({type:'reply',data:{id}});
const pic={type:'image',data:{url:'https://multimedia.nt.qq.com.cn/download?appid=1407&rkey=PRIVATE_TEST_SIGNATURE',file:'opaque.png'}};
const scope={account:'10001',groupId:'90001'};
const settled=h=>!h.runtime.snapshot().usage.groups.some(x=>x.busy);
const send=async(h,gw,n,event)=>{h.event(event);await waitFor(()=>gw.sent.length===n&&settled(h));};

test('combined text memory, quote wake, group mood and vision do not leak profiles or history to a separate visual provider',async()=>{
  const gw=await createGateway();
  const model=new FakeModel(()=> '明白啦');
  const visions=[];
  model.generateVision=async options=>{visions.push(options);const image=await options.imageLoader();assert.equal(image.mediaType,'image/png');options.assertAllowed();return '看到了图';};
  const h=createHarness(gw,{model,config:{personalMemoryEnabled:true,moodEnabled:true,visionEnabled:true,visionModelProvider:'vision',visionModelId:'image-model',activeGroups:['90001','90002'],probabilityPercent:0},runtimeOptions:{loadTargetImage:async()=>decodeInlineImage(PNG)}});
  try {
    await h.runtime.start();
    await send(h,gw,1,{at:true,text:'我喜欢玩星露谷',messageId:7001,userId:'20002'});
    const member=h.runtime.personalMemoryDetail(scope).members.find(x=>x.id==='20002');
    assert.ok(member.entries.some(x=>x.value==='星露谷'));
    assert.match(model.replyCalls()[0].user,/星露谷/);
    // Direct quote of successful robot message wakes a new group participant,
    // but a quoted/reply segment cannot create a personal record for that speaker.
    await send(h,gw,2,{segments:[reply('1'),at,text('我喜欢玩原神')],messageId:7002,userId:'20003'});
    assert.equal(h.runtime.personalMemoryDetail(scope).members.find(x=>x.id==='20003').entries.length,0);
    assert.match(model.replyCalls()[1].user,/本群引用原文/);
    // A separate provider receives only the explicit current caption and the selected image.
    await send(h,gw,3,{segments:[at,pic,text('看看图')],messageId:7003,userId:'20002'});
    assert.equal(visions.length,1);assert.equal(model.replyCalls().length,2);
    assert.doesNotMatch(visions[0].user+'\n'+visions[0].system,/星露谷|原神|7001|20002|PRIVATE_TEST_SIGNATURE|长期摘要|个人记忆/);
    assert.equal(h.runtime.snapshot().vision.successes,1);
    const groups=h.runtime.snapshot().relationships.groups;
    assert.ok(groups.find(x=>x.groupId==='90001').mood.energy<100);
    assert.equal(groups.find(x=>x.groupId==='90002').mood.energy,100);
    assert.equal(h.runtime.personalMemoryDetail({...scope,groupId:'90002'}).total,0);
    assert.doesNotMatch(JSON.stringify(h.storage.peek('10001','90001')),/PRIVATE_TEST_SIGNATURE|opaque\.png/);
    h.runtime.applyConfig({...h.runtime.config,personalMemoryEnabled:false,moodEnabled:false,visionEnabled:false});
    await send(h,gw,4,{at:true,text:'再聊一下',messageId:7004,userId:'20002'});
    const prompt=model.replyCalls().at(-1);
    assert.doesNotMatch(prompt.user,/仅本次目标成员的公开游戏/);
    assert.doesNotMatch(prompt.system,/角色短期情绪/);
    assert.equal(visions.length,1);
    assert.ok(h.runtime.personalMemoryDetail(scope).members.find(x=>x.id==='20002').entries.length);
  } finally {await h.cleanup();}
});
