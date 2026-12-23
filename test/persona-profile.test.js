import test from 'node:test';
import assert from 'node:assert/strict';
import { PersonaAdmin, normalizePersonaProfile, personaProfilePrompt } from '../lib/persona.js';
import { validateConfig } from '../lib/validation.js';
import { createGateway, createHarness, runtimeConfig, waitFor, delay } from './helpers.js';

const profile = {personaValues:'重视好奇心',personaStyle:'短句、轻松',personaBehavior:'礼貌地回应帮助请求',personaExamples:'虚构：没事，慢慢说'};
const payload = {persona:'我是虚构的小鲸鱼',samples:'经过授权的虚构素材',consent:true};
const draft = JSON.stringify(profile);

test('persona profile is opt-in, validated, backwards compatible and visual receives only style', () => {
  const config=runtimeConfig({url:'ws://127.0.0.1:3001'});
  const original=validateConfig(config, {});
  assert.equal(original.personaProfileEnabled,false);
  assert.equal(original.personaValues,'');
  assert.deepEqual(personaProfilePrompt(original),[]);
  assert.throws(()=>validateConfig({...config, personaProfileEnabled:true}, {}), /至少填写/);
  assert.throws(()=>validateConfig({...config, personaStyle:'字'.repeat(501)}, {}), /500/);
  assert.throws(()=>validateConfig({...config, personaExamples:'邮箱 a@example.com'}, {}), /敏感/);
  const approved=validateConfig({...config,...profile,personaProfileEnabled:true}, {});
  const next=validateConfig(config, approved);
  assert.equal(next.persona, original.persona);
  assert.equal(next.personaProfileEnabled,true);
  assert.equal(next.personaStyle,profile.personaStyle);
  for (const value of Object.values(profile)) assert.ok(personaProfilePrompt(next).join('\n').includes(value));
  const visual=personaProfilePrompt(next,{vision:true}).join('\n');
  assert.ok(visual.includes(profile.personaStyle));
  for(const key of ['personaValues','personaBehavior','personaExamples']) assert.ok(!visual.includes(profile[key]));
  assert.equal(normalizePersonaProfile({...next,personaStyle:'x'.repeat(501)}).personaProfileEnabled,false);
});

test('distillation rejects missing consent, oversized input and malformed model output; no extra calls', async () => {
  let raw=draft, calls=0;
  const admin=new PersonaAdmin({model:{generate(){calls++;return raw;}},selection:()=>({provider:'fake',model:'pinned'})});
  try {
    await assert.rejects(admin.distill({...payload,consent:false}),/确认素材/);
    await assert.rejects(admin.distill({...payload,samples:'字'.repeat(6001)}),/6000/);
    assert.equal(calls,0);
    assert.deepEqual(await admin.distill(payload),profile);
    assert.equal(calls,1);
    raw='不是 JSON';
    await assert.rejects(admin.distill(payload),/JSON/);
    raw=JSON.stringify({...profile,privateExtra:'额外字段'});
    await assert.rejects(admin.distill(payload),/字段/);
    raw=JSON.stringify({...profile,personaStyle:'a'.repeat(501)});
    await assert.rejects(admin.distill(payload),/过长/);
    raw=JSON.stringify({...profile,personaStyle:'联系方式：a@example.com'});
    await assert.rejects(admin.distill(payload),/敏感/);
    assert.equal(calls,5);
  } finally {admin.dispose();}
});

test('persona admin has shared rate limit, cancels on timeout and retains lock until ambiguous request settles', async () => {
  let now=1000, calls=0, pending, signal;
  const admin=new PersonaAdmin({
    model:{generate(opts){calls++;signal=opts.signal;return new Promise(resolve=>{pending=resolve;});}},
    selection:()=>undefined,now:()=>now,timeoutMs:20,
  });
  try {
    const first=admin.distill(payload);
    const rejected=assert.rejects(first,/超时/);
    await waitFor(()=>calls===1);
    await assert.rejects(admin.trial({...payload,...profile,message:'你好'}),/正在进行/);
    await rejected;
    assert.equal(signal.aborted,true);
    await assert.rejects(admin.distill(payload),/正在进行/);
    pending(draft); await delay(0);
    for(let i=0;i<7;i++){
      const result=admin.distill(payload);
      await Promise.resolve();
      pending(draft);
      assert.deepEqual(await result,profile);
    }
    assert.equal(calls,8);
    await assert.rejects(admin.trial({...payload,...profile,message:'你好'}),/每小时 8 次/);
    now+=3600000;
    const later=admin.distill(payload); await Promise.resolve(); pending(draft); await later;
    assert.equal(calls,9);
  } finally {admin.dispose();}
});

test('live bot text prompt adds reviewed profile only after explicit enable and keeps original persona after disable', async () => {
  const gateway=await createGateway();
  const h=createHarness(gateway,{config:{...profile,personaProfileEnabled:false}});
  try {
    await h.runtime.start();
    h.event({at:true,text:'你好',messageId:501});
    await waitFor(()=>gateway.sent.length===1 && !h.runtime.groupStates.get('90001').busy);
    assert.doesNotMatch(h.model.calls[0].system,/管理员启用的补充人格/);
    h.runtime.applyConfig({...h.runtime.config,personaProfileEnabled:true});
    h.event({at:true,text:'再聊聊',messageId:502});
    await waitFor(()=>gateway.sent.length===2 && !h.runtime.groupStates.get('90001').busy);
    assert.match(h.model.calls[1].system,/管理员启用的补充人格/);
    assert.match(h.model.calls[1].system,/你是热心的群友小深/);
    assert.match(h.model.calls[1].system,/重视好奇心/);
    assert.match(h.model.calls[1].system,/输出要求、事实与安全边界高于人设/);
    h.runtime.applyConfig({...h.runtime.config,personaProfileEnabled:false});
    h.event({at:true,text:'恢复旧人格',messageId:503});
    await waitFor(()=>gateway.sent.length===3 && !h.runtime.groupStates.get('90001').busy);
    assert.doesNotMatch(h.model.calls[2].system,/管理员启用的补充人格/);
    assert.match(h.model.calls[2].system,/你是热心的群友小深/);
    assert.equal(h.model.calls.length,3);
  } finally {await h.cleanup();}
});

test('failed selection leaves no active lock and does not consume dispatch quota', async () => {
  let fail = true, calls=0;
  const admin=new PersonaAdmin({
    selection:()=>{if(fail)throw new Error('selection unavailable');return {provider:'p',model:'m'};},
    model:{generate(opts){calls++;assert.deepEqual(opts.selection,{provider:'p',model:'m'});return draft;}},
  });
  try{
    await assert.rejects(admin.distill(payload),/获取已保存的模型/);
    assert.equal(admin.active,null);
    assert.equal(admin.attempts.length,0);
    fail=false;
    assert.deepEqual(await admin.distill(payload),profile);
    assert.equal(calls,1);
  } finally {admin.dispose();}
});

test('switching model during admin generation aborts the previous selection and sends nothing', async () => {
  const gateway=await createGateway();
  const h=createHarness(gateway,{config:{modelProvider:'fake-provider',modelId:'fake-model'}});
  try {
    let signal,resolve;
    h.model.handler=opts=>new Promise(done=>{signal=opts.signal;resolve=done;});
    const first=h.runtime.personaAdmin.distill(payload);
    const rejection=assert.rejects(first,/取消/);
    await waitFor(()=>signal);
    h.runtime.applyConfig({...h.runtime.config,modelProvider:'sili',modelId:'Qwen/Qwen3-8B'});
    await rejection;
    assert.equal(signal.aborted,true);
    resolve(draft);
    await delay(0);
    assert.equal(h.runtime.personaAdmin.active,null);
    h.model.handler=()=>draft;
    assert.deepEqual(await h.runtime.personaAdmin.distill(payload),profile);
    assert.deepEqual(h.model.calls[1].selection,{provider:'sili',model:'Qwen/Qwen3-8B'});
    assert.equal(gateway.sent.length,0);
    assert.equal(h.storage.peek('10001','90001'),undefined);
  }finally{await h.cleanup();}
});
