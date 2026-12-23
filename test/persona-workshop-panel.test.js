import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../client.js',import.meta.url),'utf8');

function harness({old=false,roleDetail=null}={}) {
  const config={botQQ:'10001',gatewayUrl:'ws://127.0.0.1:3001',activeGroups:['90001','90002'],botNames:['小深'],persona:'原来的大肥鱼',personaProfileEnabled:false,personaValues:'',personaStyle:'',personaBehavior:'',personaExamples:'',roleMemoryEnabled:false,roleCanon:'',probabilityPercent:5,cooldownSeconds:60,hourlyLimit:6,ordinaryAttemptLimit:20,chatWindowSeconds:180,chatMaxReplies:10,modelProvider:'',modelId:'',affectionEnabled:true,personalMemoryEnabled:true,moodEnabled:true,visionEnabled:false,visionModelProvider:'',visionModelId:''};
  const groups=[{groupId:'90001',groupName:'开发群',memoryCount:1,mood:{label:'开心',energy:77,mood:48,updatedAt:100}},{groupId:'90002',groupName:'游戏群',memoryCount:0,mood:{label:'疲惫',energy:20,mood:-12,updatedAt:100}}];
  const state={config,tokenConfigured:false,runtime:{status:'running',running:true,connection:'connected',model:'测试模型'},modelCatalog:{models:[{provider:'provider',id:'text',name:'文本模型',inputModalities:['text']},{provider:'provider',id:'img',name:'视觉模型',inputModalities:['text','image']},{provider:'other',id:'unknown',name:'能力未知'}],errors:[]},groups:groups.map(x=>({...x,memberCount:5})),memory:[],affection:{enabled:true,groups:groups.map(x=>({...x,count:2}))}, relationships:{personalMemoryEnabled:true,moodEnabled:true,groups},vision:{enabled:false,configured:false,limitPerHour:6,requestsThisHour:1,attempts:2,successes:1,skipped:1,lastStatus:'文字降级'}};
  if(old){delete state.affection;delete state.relationships;delete state.vision;for(const field of ['affectionEnabled','personalMemoryEnabled','moodEnabled','visionEnabled','visionModelProvider','visionModelId','personaProfileEnabled','personaValues','personaStyle','personaBehavior','personaExamples','roleMemoryEnabled','roleCanon'])delete config[field];}
  const baseMember={id:'20002',key:'memberkey',version:7,name:'模拟群友',entries:[{kind:'game',label:'游戏',value:'我的世界',source:'explicit',updatedAt:100}]};
  const blockedMember={id:'20003',key:'blockedkey',version:1,name:'已拒绝群友',blocked:true,entries:[]};
  const detail={account:'10001',groupId:'90001',query:'',page:0,pageSize:20,total:2,members:[baseMember,blockedMember]};
  const panelValues=[state,{...config}];
  const personalValues=['90001','','',0,detail];
  const componentState=new Map([['PersonalMemoryPanel',personalValues],['RoleMemoryPanel',['','','',roleDetail]]]);
  const calls=[]; let cursor=0,values=panelValues,panel;
  const React={Fragment:'fragment',createElement(type,props,...children){return {type,props:props||{},children};},useState(initial){const index=cursor++,target=values;if(!(index in target))target[index]=initial;return [target[index],value=>{target[index]=typeof value==='function'?value(target[index]):value;}];},useEffect(){},useRef(value){return {current:value};},useCallback(fn){return fn;}};
  vm.runInNewContext(source,{URL,setTimeout:()=>0,clearTimeout(){},fetch:async(_,options)=>{
    const req=JSON.parse(options.body);calls.push(req);return {json:async()=>({ok:true,data:req.action==='save'?{...state,config:req.payload.config}:req.action==='distillPersona'?{personaValues:'独立',personaStyle:'简短',personaBehavior:'不硬凑',personaExamples:'好耶'}:req.action==='trialPersona'?{reply:'才不是胖！'}:baseMember})};
  },window:{__ModuleLoader__:{load(spec){const module=spec.factory(()=>React);module.apply({slots:{inject(_,fn){fn();},register(slot,fn){if(slot.name==='main')panel=fn;}}});}}}});
  return {calls,state,panelValues,componentState,render(){values=panelValues;cursor=0;return panel();},renderComponent(element){const name=element.type.name;if(!componentState.has(name))componentState.set(name,[]);values=componentState.get(name);cursor=0;return element.type({...element.props,hidden:false,notify:()=>{}});}};
}
const all=node=>Array.isArray(node)?node.flatMap(all):node&&typeof node==='object'?[node,...all(node.children)]:[];
const content=node=>Array.isArray(node)?node.map(content).join(' '):node==null||node===false?'':typeof node!=='object'?String(node):node.type==='style'?'':content(node.children);
const byType=(tree,name)=>all(tree).find(node=>node.type?.name===name);
const control=(tree,id)=>all(tree).find(node=>typeof node.type==='string'&&node.props?.id===id);
const button=(tree,label)=>all(tree).find(node=>node.type==='button'&&content(node)===label);
const flush=()=>new Promise(resolve=>setImmediate(resolve));

test('old backend cannot enable workshop or role memory and does not save new fields',async()=>{
  const e=harness({old:true});
  let tree=e.render();
  let p=e.renderComponent(byType(tree,'PersonaWorkshop'));
  assert.match(content(p),/后台尚未返回/);
  assert.equal(control(p,'qqbot-persona-profile-enabled').props.disabled,true);
  assert.equal(button(p,'生成蒸馏草稿').props.disabled,true);
  const r=e.renderComponent(byType(tree,'RoleMemoryPanel'));
  assert.equal(control(r,'qqbot-role-memory-enabled').props.disabled,true);
  assert.match(content(r),/后台尚未返回/);
  // Config editing and save continue working for old installations.
  control(tree,'qqbot-persona').props.onChange({target:{value:'仍然兼容'}});
  tree=e.render();button(tree,'保存配置').props.onClick();await flush();
  const payload=e.calls.find(c=>c.action==='save').payload.config;
  assert.equal(payload.persona,'仍然兼容');
  assert.ok(!Object.hasOwn(payload,'personaProfileEnabled'));
  assert.ok(!Object.hasOwn(payload,'roleCanon'));
});

test('distill requires consent, sends no group data, previews then copies to draft without enabling',async()=>{
  const e=harness();
  let tree=e.render();
  const render=()=>e.renderComponent(byType(e.render(),'PersonaWorkshop'));
  let p=render();
  control(p,'qqbot-distill-samples').props.onChange({target:{value:'虚构角色台词：哼，才不是胖！'}});
  p=render();
  assert.equal(button(p,'生成蒸馏草稿').props.disabled,true);
  control(p,'qqbot-persona-consent').props.onChange({target:{checked:true}});
  p=render();
  button(p,'生成蒸馏草稿').props.onClick();await flush();
  assert.deepEqual(e.calls[0],{action:'distillPersona',payload:{persona:'原来的大肥鱼',samples:'虚构角色台词：哼，才不是胖！',consent:true}});
  p=render();
  assert.match(content(p),/待审核草稿/);
  assert.equal(control(p,'qqbot-distill-samples').props.value,'');
  assert.equal(control(p,'qqbot-persona-consent').props.checked,false);
  assert.equal(byType(e.render(),'PersonaWorkshop').props.draft.personaProfileEnabled,false);
  control(p,'qqbot-review-personaValues').props.onChange({target:{value:'诚实'}});
  p=render();
  button(p,'应用到配置草稿').props.onClick();
  assert.equal(byType(e.render(),'PersonaWorkshop').props.draft.personaValues,'诚实');
  assert.equal(byType(e.render(),'PersonaWorkshop').props.draft.persona,'原来的大肥鱼');
  assert.equal(byType(e.render(),'PersonaWorkshop').props.draft.personaProfileEnabled,false);
  p=render();
  control(p,'qqbot-persona-trial').props.onChange({target:{value:'你又胖了'}});
  p=render();
  assert.equal(button(p,'生成试聊回复').props.disabled,true);
  control(p,'qqbot-persona-consent').props.onChange({target:{checked:true}});
  p=render();button(p,'生成试聊回复').props.onClick();await flush();
  assert.deepEqual(e.calls[1],{action:'trialPersona',payload:{persona:'原来的大肥鱼',personaValues:'诚实',personaStyle:'简短',personaBehavior:'不硬凑',personaExamples:'好耶',message:'你又胖了',consent:true}});
  assert.match(content(render()),/才不是胖/);
  assert.match(content(render()),/未发送/);
});

test('role memory separates fiction, scopes confirmation and makes candidate verification explicit',async()=>{
  const roleDetail={account:'10001',groupId:'90001',revision:'revision-1',query:'',entries:[{id:'candidate1',text:'群里聊过星露谷',source:'summary',updatedAt:100}]};
  const e=harness({roleDetail});
  const render=()=>e.renderComponent(byType(e.render(),'RoleMemoryPanel'));
  let r=render();
  assert.match(content(r),/待确认候选（不进入回复）/);
  control(r,'qqbot-role-canon').props.onChange({target:{value:'虚构鲸鱼喜欢饭团'}});
  assert.equal(byType(e.render(),'RoleMemoryPanel').props.draft.roleCanon,'虚构鲸鱼喜欢饭团');
  assert.equal(byType(e.render(),'RoleMemoryPanel').props.draft.roleMemoryEnabled,false);
  r=render();button(r,'审核候选').props.onClick();
  r=render();control(r,'qqbot-role-event').props.onChange({target:{value:'机器人曾与群友聊过星露谷'}});
  r=render();button(r,'确认并保存事件').props.onClick();await flush();
  assert.deepEqual(e.calls[0],{action:'setRoleMemory',payload:{account:'10001',groupId:'90001',revision:'revision-1',id:'candidate1',text:'机器人曾与群友聊过星露谷'}});
  const e2=harness({roleDetail});
  const render2=()=>e2.renderComponent(byType(e2.render(),'RoleMemoryPanel'));
  r=render2();button(r,'删除事件').props.onClick();
  assert.equal(e2.calls.length,0);
  r=render2();button(r,'确认删除').props.onClick();await flush();
  assert.deepEqual(e2.calls[0],{action:'clearRoleMemory',payload:{account:'10001',groupId:'90001',revision:'revision-1',id:'candidate1'}});
});
