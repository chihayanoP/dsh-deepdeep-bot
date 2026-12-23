import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { WebSocketServer } from 'ws';
import { normalizeGroupEvent,resolveLocalReply } from '../lib/protocol.js';
import { trustedImageUrl,isPublicIPv4,decodeInlineImage,fetchQqImage,loadTargetImage,MAX_IMAGE_BYTES } from '../lib/vision.js';
import { OneBotClient } from '../lib/onebot-client.js';
import { DshModelAdapter } from '../lib/llm.js';
import { validateConfig } from '../lib/validation.js';
import { createGateway,createHarness,FakeModel,makeEvent,waitFor,delay,runtimeConfig } from './helpers.js';

const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jI1sAAAAASUVORK5CYII=';
const URL='https://multimedia.nt.qq.com.cn/download?appid=1407&rkey=SIGNED_VALUE';
const at={type:'at',data:{qq:'10001'}};
const pic={type:'image',data:{url:URL,file:'opaque.png'}};
const txt=text=>({type:'text',data:{text}});
const reply=id=>({type:'reply',data:{id}});

function makeVisionModel(handler) {
  const model=new FakeModel();
  model.visions=[];
  model.generateVision=async options=>{
    model.visions.push(options);
    if (handler) return handler(options);
    const image=await options.imageLoader();
    assert.equal(image.mediaType,'image/png');
    options.assertAllowed();
    return '图是测试小图片';
  };
  return model;
}
const config={visionEnabled:true,visionModelProvider:'vision',visionModelId:'pixel',probabilityPercent:0};
const loader=async()=>decodeInlineImage(PNG);
const settled=h=>!h.runtime.snapshot().usage.groups.some(x=>x.busy);

test('reply metadata and image refs are bounded; local quote exact match rejects ambiguity',()=>{
  const opts={botQQ:'10001',names:['小深'],visionEnabled:true};
  const msg=normalizeGroupEvent(makeEvent({segments:[reply(-42),at,pic,txt('看看')]}),opts);
  assert.equal(msg.replyId,'-42');assert.equal(msg.imageCount,1);assert.equal(msg.image.url,URL);
  assert.equal(msg.text,'看看');
  const cq=normalizeGroupEvent({...makeEvent({}),message:'[CQ:reply,id=-42][CQ:image,url=https://gchat.qpic.cn/gchatpic_new/x,foo=1]看'},opts);
  assert.equal(cq.replyId,'-42');assert.equal(cq.imageCount,1);assert.equal(cq.text,'看');
  const quoted={id:'self--42',self:true,senderName:'机器人',text:'原文'};
  assert.equal(resolveLocalReply([quoted],'-42').self,true);
  assert.equal(resolveLocalReply([quoted,{id:'-42',self:false,text:'重复'}],'-42'),null);
  assert.equal(resolveLocalReply([quoted],'42'),null);
  assert.equal(normalizeGroupEvent(makeEvent({segments:[at,pic]}),{botQQ:'10001'}).text,'[图片]');
  assert.equal(normalizeGroupEvent(makeEvent({segments:[pic]}),{botQQ:'10001'}),null);
});

test('runtime quote-to-bot wakes without name; other or unknown/cross-group reply does not wake or continue',async()=>{
  const gw=await createGateway();const h=createHarness(gw,{config:{activeGroups:['90001','90002']}});
  try{
    await h.runtime.start();
    h.event({at:true,text:'测试回复',messageId:100});await waitFor(()=>gw.sent.length===1 && settled(h));
    h.event({segments:[reply('1'),txt('引用这一条')],messageId:101,userId:'20003'});await waitFor(()=>gw.sent.length===2 && settled(h));
    assert.match(h.model.replyCalls().at(-1).user,/本群引用原文/);
    assert.match(h.model.replyCalls().at(-1).user,/引用机器人之前的消息/);
    h.event({groupId:'90002',segments:[reply('1'),txt('另一个群')],messageId:102,userId:'20003'});
    h.event({segments:[reply('100'),txt('给另一个人说')],messageId:103,userId:'20003'});
    h.event({segments:[reply('9876'),txt('不知道引用谁')],messageId:104,userId:'20003'});
    await delay(60);assert.equal(gw.sent.length,2);
    assert.equal(gw.actions.filter(x=>x.action==='get_msg').length,0);
    h.event({at:true,segments:[reply('9876'),at,txt('看看引用')],messageId:105,userId:'20003'});
    await waitFor(()=>gw.sent.length===3 && settled(h));
    assert.match(h.model.replyCalls().at(-1).user,/本地未见原文/);
  }finally{await h.cleanup();}
});

test('only explicit current target gets a picture, vision replaces reply call and does not include history or URL',async()=>{
  const gw=await createGateway();const model=makeVisionModel();
  const h=createHarness(gw,{model,config,runtimeOptions:{loadTargetImage:loader}});
  try{
    await h.runtime.start();
    h.event({text:'群历史不应传给视觉',messageId:200,userId:'20004'});
    h.event({segments:[pic],messageId:201,userId:'20004'});
    await delay(40);assert.equal(model.visions.length,0);
    h.event({segments:[at,pic,pic,txt('看图')],messageId:202});await waitFor(()=>gw.sent.length===1 && settled(h));
    assert.equal(model.visions.length,1);assert.equal(model.replyCalls().length,0);
    assert.deepEqual(model.visions[0].selection,{provider:'vision',model:'pixel'});
    assert.doesNotMatch(model.visions[0].user,/群历史|SIGNED_VALUE|20002/);
    assert.doesNotMatch(JSON.stringify(h.storage.peek('10001','90001')),/SIGNED_VALUE|opaque.png/);
    h.event({segments:[reply('1'),pic],messageId:203,userId:'20003'});await waitFor(()=>gw.sent.length===2 && settled(h));
    assert.equal(model.visions.length,2);
    assert.equal(h.runtime.snapshot().vision.successes,2);
    h.event({segments:[pic,txt('普通消息')],messageId:204,userId:'20004'});await delay(40);assert.equal(model.visions.length,2);
  }finally{await h.cleanup();}
});

test('vision disabled, unsupported, exhausted or failed: no extra model call after dispatch',async()=>{
  const gw=await createGateway();let mode='unsupported';
  const model=makeVisionModel(async o=>{
    if(mode==='unsupported') throw Object.assign(new Error('unavailable'),{code:'VISION_UNAVAILABLE'});
    await o.imageLoader();
    if(mode==='error') throw new Error('uncertain dispatch');
    return '图';
  });
  const h=createHarness(gw,{model,config:{...config,visionEnabled:false},runtimeOptions:{loadTargetImage:loader}});
  try{
    await h.runtime.start();
    h.event({segments:[at,pic],messageId:301});await waitFor(()=>gw.sent.length===1 && settled(h));
    assert.equal(model.visions.length,0);assert.match(model.replyCalls().at(-1).user,/未读取图像/);
    h.runtime.applyConfig({...h.runtime.config,visionEnabled:true});
    h.event({segments:[at,pic],messageId:302});await waitFor(()=>gw.sent.length===2 && settled(h));
    assert.equal(model.visions.length,1);assert.equal(model.replyCalls().length,2);
    mode='error';
    h.event({segments:[at,pic],messageId:303});await waitFor(()=>model.visions.length===2&&settled(h));
    assert.equal(gw.sent.length,2);assert.equal(model.replyCalls().length,2);
    mode='ok';
    for(let i=304;i<=307;i++){
      const before=gw.sent.length;
      h.event({segments:[at,pic],messageId:i});await waitFor(()=>gw.sent.length===before+1 && settled(h));
    }
    const before=gw.sent.length;
    h.event({segments:[at,pic],messageId:308});await waitFor(()=>gw.sent.length===before+1&&settled(h));
    assert.equal(model.visions.length,6);assert.equal(h.runtime.snapshot().vision.requestsThisHour,6);
    assert.equal(model.replyCalls().length,3);
    h.clock.advance(3600001);
    h.event({segments:[at,pic],messageId:309});await waitFor(()=>model.visions.length===7&&settled(h));
    assert.equal(h.runtime.snapshot().vision.requestsThisHour,1);
  }finally{await h.cleanup();}
});

test('ordinary random image-text reply never invokes vision, and disabled config rejects incomplete selection',async()=>{
  const gw=await createGateway();const model=makeVisionModel();
  const h=createHarness(gw,{model,config:{...config,probabilityPercent:100},runtimeOptions:{loadTargetImage:loader}});
  try{
    await h.runtime.start();
    h.event({segments:[pic,txt('普通插话')],messageId:400});
    await waitFor(()=>gw.sent.length===1 && settled(h));
    assert.equal(model.visions.length,0);assert.equal(model.replyCalls().length,1);
    assert.throws(()=>validateConfig(runtimeConfig(gw,{visionEnabled:true}),{},{}),/视觉模型/);
    assert.equal(validateConfig(runtimeConfig(gw,config),{},{}).visionEnabled,true);
  }finally{await h.cleanup();}
});

test('DSH official attachment shape and captured modalities gate before bytes are loaded',async()=>{
  let mode=['text','image'],loads=0,stores=0,streams=0;
  const llm={async listProviders(){return [{id:'v'}]},async listModels(){return [{id:'m',inputModalities:mode}]},async resolveModelInfo(){return {}},async prepareCall(cfg){return {config:cfg,inputModalities:mode,async *stream(req){streams++;assert.equal(req.messages[0].content[1].type,'image');assert.equal(req.messages[0].content[1].attachment.attachmentId,'test');yield {type:'text-delta',text:'图'};yield {type:'finish',reason:{kind:'stop'}};}}}};
  let attachments={async saveImages(items){stores++;assert.equal(items.length,1);assert.ok(Buffer.isBuffer(items[0].data));return [{attachmentId:'test',mediaType:'image/png',width:1,height:1,bytes:67}];}};
  const adapter=new DshModelAdapter({get(k){return k==='llm'?llm:k==='attachments'?attachments:undefined;}});
  const opts={selection:{provider:'v',model:'m'},system:'role',user:'target',imageLoader:async()=>{loads++;return loader();}};
  assert.equal(await adapter.generateVision(opts),'图');
  assert.deepEqual([loads,stores,streams],[1,1,1]);
  mode=['text'];await assert.rejects(adapter.generateVision(opts),e=>e.code==='VISION_UNAVAILABLE');
  mode=['image'];attachments=undefined;await assert.rejects(adapter.generateVision(opts),e=>e.code==='VISION_UNAVAILABLE');
  assert.deepEqual([loads,stores,streams],[1,1,1]);
  assert.deepEqual((await adapter.listCatalog()).models[0].inputModalities,['image']);
});

test('safe URL, public IP, byte/dimension and MIME validation; pinned HTTPS rejects redirects and private DNS',async()=>{
  for(const raw of ['http://gchat.qpic.cn/gchatpic_new/a','https://gchat.qpic.cn.evil.test/download','https://u:p@gchat.qpic.cn/gchatpic_new/a','https://gchat.qpic.cn:444/gchatpic_new/a','file:///etc/passwd','https://127.0.0.1/download','https://gchat.qpic.cn/other'])assert.equal(trustedImageUrl(raw),null);
  assert.ok(trustedImageUrl(URL));
  for(const ip of ['127.0.0.1','10.0.0.1','100.64.0.1','169.254.169.254','192.168.0.1','0.0.0.0','198.18.3.4','::1'])assert.equal(isPublicIPv4(ip),false);
  assert.equal(isPublicIPv4('8.8.8.8'),true);
  assert.equal(decodeInlineImage(PNG).mediaType,'image/png');
  assert.throws(()=>decodeInlineImage('Zg=='),/格式/);
  const invalid=Buffer.from(PNG,'base64');invalid.writeUInt32BE(5000,16);
  assert.throws(()=>decodeInlineImage(invalid.toString('base64')),/尺寸/);
  let called=0;
  await assert.rejects(fetchQqImage(URL,{dns:async()=>[{address:'127.0.0.1'}],request:()=>{called++;}}),/不安全/);
  assert.equal(called,0);
  const request=(options,callback)=>{
    called++;assert.equal(options.hostname,'multimedia.nt.qq.com.cn');assert.equal(options.port,443);assert.equal(options.agent,false);
    options.lookup(options.hostname,{all:true},(e,addresses)=>assert.deepEqual(addresses,[{address:'8.8.8.8',family:4}]));
    const req=new EventEmitter();
    req.end=()=>{const res=new EventEmitter();res.statusCode=302;res.headers={location:'https://127.0.0.1/x'};res.destroy=()=>{};callback(res);};return req;
  };
  await assert.rejects(fetchQqImage(URL,{dns:async()=>[{address:'8.8.8.8'}],request}),/未返回成功/);
  assert.equal(called,1);
  let getCalls=0;
  assert.equal((await loadTargetImage({fileId:'image.png'},{client:{async getImage(){getCalls++;return {base64:PNG}}}})).mediaType,'image/png');
  await assert.rejects(loadTargetImage({fileId:'C:\\secrets\\x.png'},{client:{async getImage(){getCalls++;}}}),/安全读取/);
  assert.equal(getCalls,1);
  assert.throws(()=>decodeInlineImage(Buffer.alloc(MAX_IMAGE_BYTES+1).toString('base64')),/超限/);
});

test('disconnect during get_login_info retains close code and useful reason without token',async()=>{
  const server=new WebSocketServer({host:'127.0.0.1',port:0});
  await new Promise(r=>server.once('listening',r));
  server.on('connection',socket=>socket.on('message',()=>socket.close(1008,'auth denied token=secret-token')));
  const client=new OneBotClient({url:`ws://127.0.0.1:${server.address().port}`,token:'secret-token'});
  try{await assert.rejects(client.connectAndLogin('10001'),e=>/get_login_info/.test(e.message)&&/1008/.test(e.message)&&/auth denied/.test(e.message)&&!e.message.includes('secret-token'));}
  finally{client.close();for(const socket of server.clients)socket.terminate();await new Promise(r=>server.close(r));}
});

test('hot vision settings change while downloading aborts old request and prevents later dispatch',async()=>{
  const gw=await createGateway();let release,dispatches=0;
  const model=makeVisionModel(async o=>{await o.imageLoader();o.assertAllowed();dispatches++;return '不应发送';});
  const h=createHarness(gw,{model,config,runtimeOptions:{loadTargetImage:()=>new Promise(r=>{release=r;})}});
  try{
    await h.runtime.start();
    h.event({segments:[at,pic],messageId:501});await waitFor(()=>typeof release==='function');
    h.runtime.applyConfig({...h.runtime.config,visionEnabled:false});
    h.runtime.applyConfig({...h.runtime.config,visionEnabled:true}); // epoch prevents old work resurrecting.
    release(decodeInlineImage(PNG));await delay(50);
    assert.equal(dispatches,0);assert.equal(gw.sent.length,0);assert.equal(model.replyCalls().length,0);
    assert.equal(model.visions[0].signal.aborted,true);
    assert.equal(h.runtime.snapshot().vision.requestsThisHour,1);
  }finally{await h.cleanup();}
});

test('DSH rechecks gate after image download and attachment admission before stream',async()=>{
  let stage='load',allowed=true,stores=0,streams=0,release,entered=false;
  const llm={async listProviders(){return [{id:'v'}]},async resolveModelInfo(){return {}},async prepareCall(cfg){return {config:cfg,inputModalities:['image'],async *stream(){streams++;yield {type:'finish',reason:{kind:'stop'}};}}}};
  const attachments={async saveImages(){stores++;if(stage==='attach'){entered=true;await new Promise(r=>{release=r;});}return [{attachmentId:'test'}];}};
  const adapter=new DshModelAdapter({get:k=>k==='llm'?llm:k==='attachments'?attachments:undefined});
  const opts={system:'role',user:'target',selection:{provider:'v',model:'m'},assertAllowed:()=>{if(!allowed)throw new Error('cancel');},imageLoader:async()=>{if(stage==='load'){entered=true;await new Promise(r=>{release=r;});}return loader();}};
  let pending=adapter.generateVision(opts);await waitFor(()=>entered);allowed=false;release();await assert.rejects(pending,e=>e.code==='VISION_UNAVAILABLE');assert.equal(stores,0);
  allowed=true;entered=false;stage='attach';
  pending=adapter.generateVision(opts);await waitFor(()=>entered);allowed=false;release();await assert.rejects(pending,e=>e.code==='VISION_UNAVAILABLE');assert.equal(stores,1);assert.equal(streams,0);
});
