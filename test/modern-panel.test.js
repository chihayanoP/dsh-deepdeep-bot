import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../client.js',import.meta.url),'utf8');

function harness({old=false}={}) {
  const config={botQQ:'10001',gatewayUrl:'ws://127.0.0.1:3001',activeGroups:['90001','90002'],botNames:['小深'],persona:'测试',probabilityPercent:5,cooldownSeconds:60,hourlyLimit:6,ordinaryAttemptLimit:20,chatWindowSeconds:180,chatMaxReplies:10,modelProvider:'',modelId:'',affectionEnabled:true,personalMemoryEnabled:true,moodEnabled:true,visionEnabled:false,visionModelProvider:'',visionModelId:''};
  const groups=[{groupId:'90001',groupName:'开发群',memoryCount:1,mood:{label:'开心',energy:77,mood:48,updatedAt:100}},{groupId:'90002',groupName:'游戏群',memoryCount:0,mood:{label:'疲惫',energy:20,mood:-12,updatedAt:100}}];
  const state={config,tokenConfigured:false,runtime:{status:'running',running:true,connection:'connected',model:'测试模型'},modelCatalog:{models:[{provider:'provider',id:'text',name:'文本模型',inputModalities:['text']},{provider:'provider',id:'img',name:'视觉模型',inputModalities:['text','image']},{provider:'other',id:'unknown',name:'能力未知'}],errors:[]},groups:groups.map(x=>({...x,memberCount:5})),memory:[],affection:{enabled:true,groups:groups.map(x=>({...x,count:2}))}, relationships:{personalMemoryEnabled:true,moodEnabled:true,groups},vision:{enabled:false,configured:false,limitPerHour:6,requestsThisHour:1,attempts:2,successes:1,skipped:1,lastStatus:'文字降级'}};
  if(old){delete state.affection;delete state.relationships;delete state.vision;for(const field of ['affectionEnabled','personalMemoryEnabled','moodEnabled','visionEnabled','visionModelProvider','visionModelId'])delete config[field];}
  const baseMember={id:'20002',key:'memberkey',version:7,name:'模拟群友',entries:[{kind:'game',label:'游戏',value:'我的世界',source:'explicit',updatedAt:100}]};
  const blockedMember={id:'20003',key:'blockedkey',version:1,name:'已拒绝群友',blocked:true,entries:[]};
  const detail={account:'10001',groupId:'90001',query:'',page:0,pageSize:20,total:2,members:[baseMember,blockedMember]};
  const panelValues=[state,{...config}];
  const personalValues=['90001','','',0,detail];
  const componentState=new Map([['PersonalMemoryPanel',personalValues]]);
  const calls=[]; let cursor=0,values=panelValues,panel;
  const React={Fragment:'fragment',createElement(type,props,...children){return {type,props:props||{},children};},useState(initial){const index=cursor++,target=values;if(!(index in target))target[index]=initial;return [target[index],value=>{target[index]=typeof value==='function'?value(target[index]):value;}];},useEffect(){},useRef(value){return {current:value};},useCallback(fn){return fn;}};
  vm.runInNewContext(source,{URL,setTimeout:()=>0,clearTimeout(){},fetch:async(_,options)=>{
    const req=JSON.parse(options.body);calls.push(req);return {json:async()=>({ok:true,data:req.action==='save'?{...state,config:req.payload.config}:baseMember})};
  },window:{__ModuleLoader__:{load(spec){const module=spec.factory(()=>React);module.apply({slots:{inject(_,fn){fn();},register(slot,fn){if(slot.name==='main')panel=fn;}}});}}}});
  return {calls,state,panelValues,render(){values=panelValues;cursor=0;return panel();},renderComponent(element){const name=element.type.name;if(!componentState.has(name))componentState.set(name,[]);values=componentState.get(name);cursor=0;return element.type({...element.props,hidden:false,notify:()=>{}});}};
}
const all=node=>Array.isArray(node)?node.flatMap(all):node&&typeof node==='object'?[node,...all(node.children)]:[];
const content=node=>Array.isArray(node)?node.map(content).join(' '):node==null||node===false?'':typeof node!=='object'?String(node):node.type==='style'?'':content(node.children);
const byType=(tree,name)=>all(tree).find(node=>node.type?.name===name);
const control=(tree,id)=>all(tree).find(node=>node.props?.id===id);
const button=(tree,label)=>all(tree).find(node=>node.type==='button'&&content(node)===label);
const flush=()=>new Promise(resolve=>setImmediate(resolve));

test('navigation switches meaningful sections, preserves drafts and keeps a single sticky save bar',()=>{
  const env=harness();
  let tree=env.render();
  const nav=all(tree).find(node=>node.props?.['aria-label']==='插件管理分区');
  assert.ok(nav);
  assert.equal(all(nav).filter(node=>node.type==='button').length,5);
  assert.equal(all(nav).find(node=>node.props['aria-current']==='page').children[0].children[0],'运行概览');
  assert.equal(byType(tree,'MoodPanel').props.hidden,true);
  all(nav).find(node=>node.type==='button'&&content(node).includes('群友关系')).props.onClick();
  tree=env.render();
  assert.equal(byType(tree,'MoodPanel').props.hidden,false);
  assert.equal(byType(tree,'PersonalMemoryPanel').props.hidden,false);
  assert.equal(byType(tree,'VisionPanel').props.hidden,true);
  assert.equal(all(tree).filter(node=>node.props.className==='qqbot-savebar').length,1);
  control(env.renderComponent(byType(tree,'MoodPanel')),'qqbot-mood-enabled').props.onChange({target:{checked:false}});
  const nav2=all(env.render()).find(node=>node.props?.['aria-label']==='插件管理分区');
  all(nav2).find(node=>node.type==='button'&&content(node).includes('记忆与图片')).props.onClick();
  assert.equal(byType(env.render(),'MoodPanel').props.draft.moodEnabled,false);
  assert.equal(byType(env.render(),'VisionPanel').props.hidden,false);
});

test('older backend explicitly requests reload, disables unsupported toggles and never says affection is disabled or no groups',()=>{
  const env=harness({old:true});const panel=env.render();
  const aff=env.renderComponent(byType(panel,'AffectionPanel'));
  assert.match(content(aff),/后台待更新/);
  assert.match(content(aff),/重新启动 DSH/);
  assert.doesNotMatch(content(aff),/已关闭/);
  assert.doesNotMatch(content(aff),/请先保存至少一个活跃群/);
  assert.equal(control(aff,'qqbot-affection-enabled').props.disabled,true);
  for(const [name,id] of [['MoodPanel','qqbot-mood-enabled'],['PersonalMemoryPanel','qqbot-personal-memory-enabled'],['VisionPanel','qqbot-vision-enabled']]){
    const component=env.renderComponent(byType(panel,name));
    assert.match(content(component),/后台尚未返回/);
    assert.equal(control(component,id).props.disabled,true);
  }
});

test('mood cards display each group own data and precise meter; image choices are opt-in, exclude text-only and label unknown capability',()=>{
  const env=harness();let panel=env.render();
  const mood=env.renderComponent(byType(panel,'MoodPanel'));
  assert.match(content(mood),/开发群/);assert.match(content(mood),/开心/);
  assert.match(content(mood),/游戏群/);assert.match(content(mood),/疲惫/);
  const meters=all(mood).filter(n=>n.props.role==='meter');
  assert.deepEqual(meters.map(n=>n.props['aria-valuenow']),[77,20]);
  let vision=env.renderComponent(byType(panel,'VisionPanel'));
  assert.equal(control(vision,'qqbot-vision-enabled').props.checked,false);
  assert.match(content(vision),/DSH 附件存储/);assert.match(content(vision),/每小时最多 6 次/);
  const options=all(control(vision,'qqbot-vision-model')).filter(n=>n.type==='option');
  assert.equal(options.length,3);
  assert.match(content(options[1]),/视觉模型/);assert.doesNotMatch(content(options),/文本模型/);assert.match(content(options[2]),/能力未知，运行时校验/);
  control(vision,'qqbot-vision-model').props.onChange({target:{value:options[1].props.value}});
  panel=env.render();
  vision=env.renderComponent(byType(panel,'VisionPanel'));
  control(vision,'qqbot-vision-enabled').props.onChange({target:{checked:true}});
  assert.equal(byType(env.render(),'VisionPanel').props.draft.visionModelProvider,'provider');
  assert.equal(byType(env.render(),'VisionPanel').props.draft.visionModelId,'img');
  assert.equal(byType(env.render(),'VisionPanel').props.draft.visionEnabled,true);
});

test('personal memory respects blocked members, sends exact scope/version, requires confirmation for deletion, and never sends raw history',async()=>{
  const env=harness();const element=byType(env.render(),'PersonalMemoryPanel');
  let tree=env.renderComponent(element);
  assert.match(content(tree),/我的世界/);
  assert.match(content(tree),/已要求停止个人记忆/);
  const blocked=all(tree).filter(n=>n.type==='article')[1];
  assert.equal(button(blocked,'添加记忆').props.disabled,true);
  button(tree,'编辑').props.onClick();
  tree=env.renderComponent(element);
  all(tree).find(n=>n.props['aria-label']==='记忆内容').props.onChange({target:{value:'原神'}});
  tree=env.renderComponent(element);
  button(tree,'保存记忆').props.onClick();await flush();
  assert.deepEqual(env.calls[0],{action:'setPersonalMemory',payload:{account:'10001',groupId:'90001',memberId:'20002',memberKey:'memberkey',version:7,kind:'game',value:'原神'}});
  // Use a fresh fixture to check the deletion confirmation independently.
  const second=harness();const part=byType(second.render(),'PersonalMemoryPanel');
  tree=second.renderComponent(part);button(tree,'删除').props.onClick();
  assert.equal(second.calls.length,0);
  tree=second.renderComponent(part);button(tree,'确认删除').props.onClick();await flush();
  assert.deepEqual(second.calls[0],{action:'clearPersonalMemory',payload:{account:'10001',groupId:'90001',memberId:'20002',memberKey:'memberkey',version:7,kind:'game'}});
});
