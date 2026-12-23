window.__ModuleLoader__.load({
  id: 'dsh-deepdeep-bot',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useCallback } = React;
    const PACKAGE_ID = 'dsh-deepdeep-bot';
    const PANEL_ID = 'dsh-deepdeep-bot';
    const RPC_PATH = '/__dsh_deepdeep_bot/rpc';

    async function rpc(action, payload = {}) {
      let response;
      try {
        response = await fetch(RPC_PATH, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action, payload }),
        });
      } catch (error) {
        const network = new Error('无法连接机器人插件的后台服务，请确认插件仍在运行');
        network.code = 'NETWORK';
        throw network;
      }
      let body;
      try { body = await response.json(); } catch { throw new Error(`插件后台返回了无法解析的响应（HTTP ${response.status}）`); }
      if (!body || body.ok !== true) {
        const error = new Error(body?.error?.message || `操作失败（HTTP ${response.status}）`);
        error.code = body?.error?.code || 'RPC';
        error.field = body?.error?.field;
        error.extra = body?.error || {};
        throw error;
      }
      return body.data;
    }

    function formatTime(ms) {
      if (!Number.isFinite(ms)) return '—';
      try { return new Date(ms).toLocaleString('zh-CN', { hour12: false }); } catch { return new Date(ms).toISOString(); }
    }

    function formatShortTime(ms) {
      if (!Number.isFinite(ms)) return '—';
      const d = new Date(ms);
      const p = (n) => String(n).padStart(2, '0');
      return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    }

    function fromConfig(config) {
      return {
        botQQ: config.botQQ || '',
        gatewayUrl: config.gatewayUrl || 'ws://127.0.0.1:3001',
        activeGroups: Array.isArray(config.activeGroups) ? [...config.activeGroups] : [],
        botNames: Array.isArray(config.botNames) ? [...config.botNames] : [],
        persona: config.persona || '',
        personaProfileEnabled: config.personaProfileEnabled === true,
        personaValues: typeof config.personaValues === 'string' ? config.personaValues : '',
        personaStyle: typeof config.personaStyle === 'string' ? config.personaStyle : '',
        personaBehavior: typeof config.personaBehavior === 'string' ? config.personaBehavior : '',
        personaExamples: typeof config.personaExamples === 'string' ? config.personaExamples : '',
        roleMemoryEnabled: config.roleMemoryEnabled === true,
        roleCanon: typeof config.roleCanon === 'string' ? config.roleCanon : '',
        probabilityPercent: config.probabilityPercent ?? 5,
        cooldownSeconds: config.cooldownSeconds ?? 60,
        hourlyLimit: config.hourlyLimit ?? 6,
        ordinaryAttemptLimit: config.ordinaryAttemptLimit ?? 0,
        affectionEnabled: config.affectionEnabled !== false,
        personalMemoryEnabled: config.personalMemoryEnabled !== false,
        moodEnabled: config.moodEnabled !== false,
        visionEnabled: config.visionEnabled === true,
        visionModelProvider: typeof config.visionModelProvider === 'string' ? config.visionModelProvider : '',
        visionModelId: typeof config.visionModelId === 'string' ? config.visionModelId : '',
        chatWindowSeconds: config.chatWindowSeconds ?? 180,
        chatMaxReplies: config.chatMaxReplies ?? 10,
        modelProvider: typeof config.modelProvider === 'string' ? config.modelProvider : '',
        modelId: typeof config.modelId === 'string' ? config.modelId : '',
      };
    }

    const PERSONA_SAMPLE = [
      '你是群聊机器人「小深」，角色喜欢折腾电脑和独立游戏。',
      '你对报错和工具很感兴趣，看到别人卡住会想搭把手；不懂的会直说，不装懂，也不抢着当老师。',
      '',
      '【说话习惯】',
      '像熟人发消息：短句、口语，闲聊优先一两句；不必每次都问问题。',
      '热心但不客套，不说“您好”“很高兴为您服务”“希望对你有帮助”。',
      '不每句都用语气词或表情，不堆网络梗，不说教，不替别人做决定或承诺。',
      '有自己的判断：喜欢简洁实用的方案，但尊重别人的选择；意见不同可以轻松地说出来。',
      '吐槽先接情绪，好消息一起开心；关系与群梗只依据聊天，不假装有现实生活经历。',
      '',
      '【可以这样说】',
      '别人问怎么选：“先看你更在意哪个，预算和用途说下？”',
      '群友吐槽改了半天还是报错：“这也太折磨了……”',
      '群友说终于通关：“好家伙，终于过了！”',
      '群友发了个无关自己的梗：看不懂就不硬接。',
      '帮不上时：“这个我不太确定，先别乱改。”',
      '',
      '【不要这样说】',
      '客服腔：“您好，关于您的问题，以下是详细解答：……”',
      '助手腔：“综上所述，建议您从以下几个方面入手：第一……”',
    ].join('\n');

    const ERROR_LABELS = { gateway: '连接异常', model: '生成失败', output: '输出不可用', send: '发送失败', memory: '记忆异常', config: '配置异常', credentials: '凭据异常', internal: '内部异常' };
    const STATUS_LABELS = { stopped: '已停止', connecting: '连接中', running: '运行中', error: '异常' };
    const FOLLOW_DEFAULT_MODEL = '__dsh_default_model__';

    function encodeModelChoice(provider, id) {
      return JSON.stringify([provider, id]);
    }

    function decodeModelChoice(value) {
      if (value === FOLLOW_DEFAULT_MODEL) return { modelProvider: '', modelId: '' };
      try {
        const pair = JSON.parse(value);
        if (Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string') return { modelProvider: pair[0], modelId: pair[1] };
      } catch {}
      return null;
    }

    function BotMark({ size = 24 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, className: 'qqbot-mark' },
        h('path', { d: 'M4.5 6.5h15a2 2 0 0 1 2 2v7.2a2 2 0 0 1-2 2H11l-4.2 2.8.4-2.8H4.5a2 2 0 0 1-2-2V8.5a2 2 0 0 1 2-2Z' }),
        h('path', { d: 'M12 3.2v3' }),
        h('circle', { cx: 12, cy: 2.4, r: 0.9, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 8.2, cy: 12.1, r: 1.15, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 15.8, cy: 12.1, r: 1.15, fill: 'currentColor', stroke: 'none' }),
        h('path', { d: 'M9.2 15.3c1.6 1.1 4 1.1 5.6 0' }),
      );
    }

    function SidebarEntry(owner = {}) {
      return h('span', { className: 'qqbot-side-entry', style: { opacity: owner.active ? 1 : 0.76 } }, h(BotMark, { size: owner.size ?? 18 }));
    }

    function Section({ index, title, description, children, hidden = false }) {
      return h('section', { className: 'qqbot-card', hidden },
        h('div', { className: 'qqbot-section-head' },
          h('span', { className: 'qqbot-step', 'aria-hidden': true }, String(index).padStart(2, '0')),
          h('div', null, h('h2', { className: 'qqbot-section-title' }, title), description ? h('p', { className: 'qqbot-section-desc' }, description) : null),
        ),
        h('div', { className: 'qqbot-section-body' }, children),
      );
    }

    function Field({ id, label, hint, children, wide = false }) {
      return h('div', { className: `qqbot-field${wide ? ' qqbot-field-wide' : ''}` },
        h('label', { htmlFor: id, className: 'qqbot-label' }, label),
        children,
        hint ? h('div', { className: 'qqbot-hint' }, hint) : null,
      );
    }

    function AffectionPanel({ state, draft, patchDraft, disabledForm, notify, hidden = false }) {
      const available = typeof state.affection?.enabled === 'boolean' && Array.isArray(state.affection.groups);
      const groups = available ? state.affection.groups : [];
      const account = state.config.botQQ;
      const [selectedGroup, setSelectedGroup] = useState('');
      const [search, setSearch] = useState('');
      const [query, setQuery] = useState('');
      const [page, setPage] = useState(0);
      const [detail, setDetail] = useState(null);
      const [loading, setLoading] = useState(false);
      const [error, setError] = useState('');
      const [edit, setEdit] = useState(null);
      const [refresh, setRefresh] = useState(0);
      const [saving, setSaving] = useState(false);
      const groupId = groups.some(g => g.groupId === selectedGroup) ? selectedGroup : groups[0]?.groupId || '';
      const group = groups.find(g => g.groupId === groupId);

      useEffect(() => {
        let canceled = false;
        setEdit(null);
        setError('');
        setDetail(null);
        if (!available || hidden || !account || !groupId) { setLoading(false); return undefined; }
        setLoading(true);
        rpc('affectionDetail', { account, groupId, query, page }).then(result => {
          if (canceled) return;
          setDetail(result);
          setLoading(false);
        }).catch(err => {
          if (canceled) return;
          setError(err.message);
          setLoading(false);
        });
        return () => { canceled = true; };
      }, [available, hidden, account, groupId, query, page, refresh]);

      const current = available && detail?.account === account && detail?.groupId === groupId && detail.query === query ? detail : null;
      const select = id => { setSelectedGroup(id); setPage(0); setSearch(''); setQuery(''); setEdit(null); };
      const submitSearch = event => { event?.preventDefault?.(); setQuery(search.trim().toLocaleLowerCase().slice(0, 80)); setPage(0); setRefresh(n => n + 1); };
      async function save(member) {
        if (saving || !edit || edit.id !== member.id || !current) return;
        if (!/^\d{1,3}$/.test(String(edit.value)) || Number(edit.value) > 100) { setError('好感度必须是 0～100 的整数'); return; }
        setSaving(true);
        setError('');
        try {
          await rpc('setAffection', { account, groupId, memberId: member.id, memberKey: member.key, score: Number(edit.value), version: member.version, expectedScore: member.score, expectedChangeAt: member.changeAt });
          setEdit(null);
          setRefresh(n => n + 1);
          notify('success', '好感度已保存');
        } catch (err) {
          setError(err.message);
          notify('error', err.message);
        } finally { setSaving(false); }
      }
      return h(Section, { index: 7, hidden, title: '群成员好感度', description: '每个机器人账号、每个活跃群分别记录。仅是机器人人设互动分数，不代表真实评价；不向群内公布。' },
        h('label', { className: 'qqbot-aff-toggle' },
          h('input', { id: 'qqbot-affection-enabled', type: 'checkbox', checked: available && draft.affectionEnabled !== false, disabled: disabledForm || !available, onChange: ev => patchDraft({ affectionEnabled: ev.target.checked }) }),
          h('span', null, '启用好感系统'),
          h('span', { className: 'qqbot-badge-neutral' }, !available ? '后台待更新' : state.affection.enabled ? '已启用' : '已关闭'),
        ),
        h('p', { className: 'qqbot-hint' }, '关闭后不再自动记录或影响语气、接话；已保存分数仍可查看和调整。开关需点击保存配置。默认 50 分，明确友好 @ 加 4，明显不友好 @ 减 8，正常聊天成功回复加 1；同一成员 5 分钟最多自动调整一次。'),
        h('div', { className: 'qqbot-aff-legend' },
          ...[['0–19','很冷淡'],['20–39','冷淡'],['40–69','普通'],['70–84','友好'],['85–100','热情']].map(([range,label]) => h('span',{key:range},h('b',null,range),' ',label)),
        ),
        !available ? BackendNotice() : groups.length ? h('div', { className: 'qqbot-aff-tools' },
          h('label', { htmlFor: 'qqbot-aff-group', className: 'qqbot-label' }, '活跃群'),
          h('select', { id: 'qqbot-aff-group', className: 'qqbot-input', value: groupId, disabled: saving, onChange: ev => select(ev.target.value) },
            groups.map(g => h('option', { key: g.groupId, value: g.groupId }, `${g.groupName} · ${g.groupId}（${g.count} 人）`))),
          h('form', { className: 'qqbot-aff-search', onSubmit: submitSearch },
            h('input', { className: 'qqbot-input', 'aria-label': '搜索好感度成员', placeholder: '昵称或 QQ 号', value: search, maxLength: 80, disabled: saving, onChange: ev => setSearch(ev.target.value) }),
            h('button', { type: 'submit', className: 'qqbot-btn qqbot-btn-small', disabled: loading || saving }, '搜索'),
            h('button', { type: 'button', className: 'qqbot-btn qqbot-btn-small', disabled: loading || saving, onClick: () => setRefresh(n => n + 1) }, '刷新'),
          ),
          h('div', { className: 'qqbot-hint' }, `已记录 ${group?.count ?? 0} 人 · 本次运行因低好感跳过点名/续聊 ${group?.ignoredThisRun ?? 0} 次`),
          group?.count >= (state.affection?.memberLimit ?? 5000) ? h('div', { className: 'qqbot-hint qqbot-danger-hint' }, '本群成员记录已达上限，不会再自动新增成员。') : null,
        ) : h('div', { className: 'qqbot-empty-inline' }, '请先保存至少一个活跃群。'),
        error ? h('div', { className: 'qqbot-save-error', role: 'alert' }, error) : null,
        loading ? h('div', { className: 'qqbot-empty-inline', role: 'status' }, '正在读取成员好感度…') : null,
        current && !loading ? h('div', { className: 'qqbot-aff-list' },
          current.members.length === 0 ? h('div',{className:'qqbot-empty-inline'},query ? '未找到匹配成员。' : '暂无成员记录，启动后活跃群的发言者将陆续出现。') : null,
          current.members.map(member => h('div', { className: 'qqbot-aff-member', key: member.id },
            h('div', { className: 'qqbot-aff-person' },
              h('strong', null, member.name || member.id),
              h('small', null, `QQ ${member.id} · 最近发言 ${formatShortTime(member.seenAt)}`),
              h('small', null, `变动：${member.reason}${member.changeAt === null ? '' : ' · ' + formatShortTime(member.changeAt)}`),
            ),
            h('div', { className: 'qqbot-aff-score' },
              h('div',null,h('b',null,member.score),h('span',null,` / 100 · ${member.level}`)),
              h('div',{className:'qqbot-aff-track', role:'meter','aria-label':`${member.name || member.id} 好感度`,'aria-valuemin':0,'aria-valuemax':100,'aria-valuenow':member.score},
                h('div',{style:{width:`${member.score}%`,background:member.score < 40 ? '#799aba' : member.score >= 70 ? '#d587a0' : '#8e9ab4'}})),
            ),
            edit?.id === member.id ? h('div',{className:'qqbot-aff-edit'},
              h('input',{type:'number',min:0,max:100,step:1,className:'qqbot-input',value:edit.value,disabled:saving,'aria-label':`调整 ${member.name || member.id} 的好感度`,onChange:ev=>setEdit({...edit,value:ev.target.value})}),
              h('button',{type:'button',className:'qqbot-btn qqbot-btn-small',disabled:saving,onClick:()=>void save(member)},'保存'),
              h('button',{type:'button',className:'qqbot-btn qqbot-btn-small',disabled:saving,onClick:()=>setEdit(null)},'取消'),
            ) : h('button',{type:'button',className:'qqbot-btn qqbot-btn-small',disabled:saving,onClick:()=>setEdit({id:member.id,value:String(member.score)})},'调整'),
          )),
          h('div',{className:'qqbot-aff-pager'},
            h('span',{className:'qqbot-hint'},`共 ${current.total} 人 · 第 ${current.page + 1}/${Math.max(1,Math.ceil(current.total/current.pageSize))} 页`),
            h('button',{type:'button',className:'qqbot-btn qqbot-btn-small',disabled:saving || current.page === 0,onClick:()=>setPage(current.page-1)},'上一页'),
            h('button',{type:'button',className:'qqbot-btn qqbot-btn-small',disabled:saving || (current.page+1)*current.pageSize>=current.total,onClick:()=>setPage(current.page+1)},'下一页'),
          ),
        ) : null,
        h('p',{className:'qqbot-hint'},'很冷淡时可能跳过 35% 的普通点名和 75% 的续聊，明确求助或问题不跳过；热情时更愿意插话，但仍受普通接话概率、冷却及用量上限控制。清空群记忆会同时清除本群好感度。'),
      );
    }

    function BackendNotice() {
      return h('div', { className: 'qqbot-empty-inline qqbot-empty-warn', role:'status' },
        h('strong',null,'当前后台尚未返回此功能的数据。'),
        h('p',{className:'qqbot-hint'},'可能是后台仍在运行旧版本。请在更新插件后完全退出并重新启动 DSH，再打开此面板；无需清空或重建原有活跃群。'));
    }

    function FeatureToggle({ id, label, available, checked, saved, disabled, onChange }) {
      return h('label',{className:'qqbot-feature-toggle'},
        h('input',{id,type:'checkbox',disabled:disabled||!available,checked:available&&checked,onChange:ev=>onChange(ev.target.checked)}),
        h('strong',null,label),
        h('span',{className:!available?'qqbot-badge-neutral':saved?'qqbot-badge-success':'qqbot-badge-neutral'},!available?'后台待更新':saved?'已启用':'已关闭'),
        available&&checked!==saved?h('span',{className:'qqbot-badge-info'},'待保存'):null);
    }

    function MoodPanel({ state, draft, patchDraft, disabledForm, hidden }) {
      const available = typeof state.relationships?.moodEnabled === 'boolean' && Array.isArray(state.relationships.groups);
      const groups = available ? state.relationships.groups : [];
      return h(Section,{index:8,hidden,title:'情绪与精力',description:'每群独立的短期角色状态，会随互动和休息变化，用于调节说话节奏。不是对真实群友的心理判断。'},
        FeatureToggle({id:'qqbot-mood-enabled',label:'启用情绪与精力',available,checked:draft.moodEnabled!==false,saved:state.relationships?.moodEnabled,disabled:disabledForm,onChange:value=>patchDraft({moodEnabled:value})}),
        h('p',{className:'qqbot-hint'},'关闭后不再让情绪影响角色互动；开关需保存配置。各群状态单独记录，重启恢复，不增加模型调用。'),
        !available?BackendNotice():groups.length===0?h('div',{className:'qqbot-empty-inline'},'保存活跃群后可查看各群情绪与精力。'):
          h('div',{className:'qqbot-mood-grid'},groups.map(group=>{
            const mood=group.mood;
            const energy=Number.isFinite(mood?.energy)?Math.round(Math.max(0,Math.min(100,mood.energy))):null;
            const feeling=Number.isFinite(mood?.mood)?Math.round(mood.mood):null;
            return h('div',{className:'qqbot-mood-card',key:group.groupId},
              h('div',{className:'qqbot-mood-head'},h('strong',null,group.groupName||'群 '+group.groupId),h('span',{className:'qqbot-badge-info'},mood?.label||'暂无状态')),
              h('small',{className:'qqbot-hint'},group.groupId),
              h('div',null,h('span',{className:'qqbot-hint'},'当前精力'),h('div',{className:'qqbot-mood-value'},energy===null?'—':energy+'%',h('span',{className:'qqbot-hint'},' / 100'))),
              energy===null?null:h('div',{className:'qqbot-mood-track',role:'meter','aria-label':(group.groupName||group.groupId)+' 精力','aria-valuemin':0,'aria-valuemax':100,'aria-valuenow':energy},h('div',{style:{width:energy+'%'}})),
              h('small',{className:'qqbot-hint'},'情绪值 '+(feeling===null?'—':feeling+' / 100')+' · 更新 '+formatShortTime(mood?.updatedAt)),
              !state.relationships.moodEnabled?h('small',{className:'qqbot-hint'},'已关闭互动影响，仅显示状态记录。'):null);
          })));
    }

    const PERSONAL_KINDS = {game:'游戏',interest:'兴趣',alias:'群昵称/称呼'};
    function PersonalMemoryPanel({ state, draft, patchDraft, disabledForm, notify, hidden }) {
      const available = typeof state.relationships?.personalMemoryEnabled === 'boolean' && Array.isArray(state.relationships.groups);
      const groups = available ? state.relationships.groups : [];
      const account=state.config.botQQ;
      const [selected,setSelected]=useState('');
      const [search,setSearch]=useState('');
      const [query,setQuery]=useState('');
      const [page,setPage]=useState(0);
      const [detail,setDetail]=useState(null);
      const [loading,setLoading]=useState(false);
      const [error,setError]=useState('');
      const [edit,setEdit]=useState(null);
      const [confirm,setConfirm]=useState(null);
      const [refresh,setRefresh]=useState(0);
      const [saving,setSaving]=useState(false);
      const groupId=groups.some(group=>group.groupId===selected)?selected:groups[0]?.groupId||'';
      const group=groups.find(item=>item.groupId===groupId);
      useEffect(()=>{
        let canceled=false;
        setDetail(null);setEdit(null);setConfirm(null);setError('');
        if (!available||hidden||!account||!groupId) {setLoading(false);return undefined;}
        setLoading(true);
        rpc('personalMemoryDetail',{account,groupId,query,page}).then(result=>{
          if(canceled)return;
          if(result?.account!==account||result?.groupId!==groupId||result.query!==query||!Array.isArray(result.members))throw new Error('后台返回的个人记忆范围不匹配，请刷新');
          setDetail(result);setLoading(false);
        }).catch(err=>{
          if(canceled)return;
          setLoading(false);setError(err.message);
        });
        return ()=>{canceled=true;};
      },[available,hidden,account,groupId,query,page,refresh]);
      const current=available&&detail?.account===account&&detail?.groupId===groupId&&detail?.query===query?detail:null;
      const select=id=>{setSelected(id);setSearch('');setQuery('');setPage(0);setEdit(null);setConfirm(null);};
      const reload=()=>{setDetail(null);setEdit(null);setConfirm(null);setRefresh(n=>n+1);};
      const submitSearch=ev=>{ev.preventDefault();setQuery(search.trim().toLocaleLowerCase().slice(0,80));setPage(0);reload();};
      const beginEdit=(member,entry)=>{
        setConfirm(null);setError('');
        const availableKind=Object.keys(PERSONAL_KINDS).find(kind=>!(member.entries||[]).some(item=>item.kind===kind));
        if(!entry&&!availableKind)return;
        setEdit({id:member.id,key:member.key,version:member.version,kind:entry?.kind||availableKind,value:entry?.value||'',existing:!!entry});
      };
      function editingScope(member) {
        return {account,groupId,memberId:member.id,memberKey:member.key,version:member.version};
      }
      async function save(member) {
        if(disabledForm||saving||!current||edit?.id!==member.id||edit.key!==member.key||edit.version!==member.version||member.blocked)return;
        const value=String(edit.value||'').trim();
        if(!PERSONAL_KINDS[edit.kind]||!value){setError('请选择记忆类别并填写内容');return;}
        setSaving(true);setError('');
        try{
          await rpc('setPersonalMemory',{...editingScope(member),kind:edit.kind,value});
          reload();notify('success','个人记忆已保存');
        }catch(err){setError(err.message);notify('error',err.message);}
        finally{setSaving(false);}
      }
      async function remove(member) {
        if(disabledForm||saving||!current||confirm?.id!==member.id||confirm.key!==member.key||confirm.version!==member.version)return;
        setSaving(true);setError('');
        try{
          const payload=editingScope(member);
          if(confirm.kind)payload.kind=confirm.kind;
          await rpc('clearPersonalMemory',payload);
          reload();notify('success','个人记忆已删除');
        }catch(err){setError(err.message);notify('error',err.message);}
        finally{setSaving(false);}
      }
      const locked=disabledForm||saving||loading;
      return h(Section,{index:9,hidden,title:'群友个人记忆',description:'按当前机器人账号及活跃群管理，不从普通聊天推断身份、习惯或隐私。仅处理低敏感且明确自愿提供的游戏、兴趣和群内称呼。'},
        FeatureToggle({id:'qqbot-personal-memory-enabled',label:'启用个人记忆',available,checked:draft.personalMemoryEnabled!==false,saved:state.relationships?.personalMemoryEnabled,disabled:disabledForm,onChange:value=>patchDraft({personalMemoryEnabled:value})}),
        h('div',{className:'qqbot-note'},h('span',{className:'qqbot-note-mark','aria-hidden':true},'i'),
          '例如群友明确 @机器人 说「我喜欢玩星露谷」「记住我的爱好是绘画」「以后叫我小鱼」。仅允许常见公开游戏/兴趣与简短的群内称呼，每类至多一条。群友可 @机器人 说「忘掉我的个人记忆」「停止记录我的个人记忆」「重新记录我的个人记忆」自行管理。关闭将停止录入及回复时使用，已存记录仍可在后台查看、修改、删除。启用时，仅当前接话对象的低敏记忆作为回复上下文，由所选模型处理；请勿录入电话、住址、证件、密码等敏感信息。开关需保存配置。'),
        !available?BackendNotice():groups.length===0?h('div',{className:'qqbot-empty-inline'},'请先保存至少一个活跃群。'):
          h('div',{className:'qqbot-aff-tools'},
            h('label',{className:'qqbot-label',htmlFor:'qqbot-person-group'},'活跃群'),
            h('select',{id:'qqbot-person-group',className:'qqbot-input',value:groupId,disabled:saving||disabledForm,onChange:ev=>select(ev.target.value)},
              groups.map(item=>h('option',{key:item.groupId,value:item.groupId},(item.groupName||'群 '+item.groupId)+' · '+item.groupId))),
            h('form',{className:'qqbot-aff-search',onSubmit:submitSearch},
              h('input',{className:'qqbot-input','aria-label':'搜索个人记忆成员',placeholder:'昵称或 QQ 号',value:search,maxLength:80,disabled:locked,onChange:ev=>setSearch(ev.target.value)}),
              h('button',{type:'submit',className:'qqbot-btn qqbot-btn-small',disabled:locked},'搜索'),
              h('button',{type:'button',className:'qqbot-btn qqbot-btn-small',disabled:locked,onClick:reload},'刷新')),
            h('small',{className:'qqbot-hint'},'本群已有个人记忆的成员：'+(Number.isFinite(group?.memoryCount)?group.memoryCount:'—'))),
        error?h('div',{className:'qqbot-save-error',role:'alert'},error):null,
        loading?h('div',{className:'qqbot-empty-inline',role:'status'},'正在读取群友记忆…'):null,
        current&&!loading?h('div',{className:'qqbot-person-list'},
          current.members.length===0?h('div',{className:'qqbot-empty-inline'},query?'未找到匹配成员。':'暂无可管理成员，明确自愿的互动记忆会在后续出现。'):null,
          current.members.map(member=>{
            const entries=Array.isArray(member.entries)?member.entries:[];
            const canAdd=!member.blocked&&Object.keys(PERSONAL_KINDS).some(kind=>!entries.some(entry=>entry.kind===kind));
            const editing=edit?.id===member.id&&edit.key===member.key&&edit.version===member.version;
            const confirming=confirm?.id===member.id&&confirm.key===member.key&&confirm.version===member.version;
            return h('article',{className:'qqbot-person-card',key:member.id},
              h('div',{className:'qqbot-person-card-head'},
                h('div',{className:'qqbot-aff-person'},h('strong',null,member.name||member.id),h('small',null,'QQ '+member.id+' · '+entries.length+' 项记忆')),
                h('div',{className:'qqbot-person-actions'},
                  h('button',{type:'button',className:'qqbot-btn qqbot-btn-small',disabled:locked||!canAdd,onClick:()=>beginEdit(member,null)},'添加记忆'),
                  entries.length?h('button',{type:'button',className:'qqbot-btn qqbot-btn-small qqbot-btn-danger-ghost',disabled:locked,onClick:()=>{setEdit(null);setConfirm({id:member.id,key:member.key,version:member.version,kind:null});}},'清空此成员'):null)),
              member.blocked?h('div',{className:'qqbot-note'},'该成员已要求停止个人记忆。不能新增或编辑，需成员本人明确重新启用。'):null,
              entries.length===0?h('small',{className:'qqbot-hint'},'没有已保存的低敏记忆。'):null,
              entries.map(entry=>h('div',{className:'qqbot-person-entry',key:entry.kind},
                h('div',{className:'qqbot-person-entry-body'},h('strong',null,entry.label||PERSONAL_KINDS[entry.kind]||'记忆'),h('p',null,entry.value),h('small',{className:'qqbot-hint'},(entry.source==='explicit'?'群友明确表达':entry.source==='manual'?'后台手动录入':'来源未知')+' · '+formatShortTime(entry.updatedAt))),
                h('div',{className:'qqbot-person-actions'},
                  h('button',{type:'button',className:'qqbot-btn qqbot-btn-small',disabled:locked||member.blocked||!PERSONAL_KINDS[entry.kind],onClick:()=>beginEdit(member,entry)},'编辑'),
                  h('button',{type:'button',className:'qqbot-btn qqbot-btn-small qqbot-btn-danger-ghost',disabled:locked||!PERSONAL_KINDS[entry.kind],onClick:()=>{setEdit(null);setConfirm({id:member.id,key:member.key,version:member.version,kind:entry.kind});}},'删除')))),
              editing?h('div',{className:'qqbot-person-editor'},
                h('select',{className:'qqbot-input','aria-label':'记忆类别',value:edit.kind,disabled:locked||edit.existing,onChange:ev=>setEdit({...edit,kind:ev.target.value})},
                  Object.entries(PERSONAL_KINDS).filter(([kind])=>kind===edit.kind||!entries.some(entry=>entry.kind===kind)).map(([kind,label])=>h('option',{key:kind,value:kind},label))),
                h('input',{className:'qqbot-input','aria-label':'记忆内容',placeholder:edit.kind==='alias'?'如小鱼或英文昵称':edit.kind==='game'?'如：我的世界、原神':'如：编程、绘画',maxLength:edit.kind==='alias'?10:80,value:edit.value,disabled:locked,onChange:ev=>setEdit({...edit,value:ev.target.value})}),
                h('div',{className:'qqbot-person-actions'},h('button',{type:'button',className:'qqbot-btn qqbot-btn-small',disabled:locked,onClick:()=>void save(member)},'保存记忆'),h('button',{type:'button',className:'qqbot-btn qqbot-btn-small',disabled:locked,onClick:()=>setEdit(null)},'取消'))):null,
              confirming?h('div',{className:'qqbot-confirm-inline',role:'alert'},
                h('span',null,confirm.kind?'永久删除这条个人记忆？':'永久清空此群友的个人记忆？好感度和群聊摘要不受影响。'),
                h('button',{type:'button',className:'qqbot-btn qqbot-btn-danger qqbot-btn-small',disabled:locked,onClick:()=>void remove(member)},'确认删除'),
                h('button',{type:'button',className:'qqbot-btn qqbot-btn-small',disabled:locked,onClick:()=>setConfirm(null)},'取消')):null);
          }),
          h('div',{className:'qqbot-aff-pager'},h('span',{className:'qqbot-hint'},'共 '+current.total+' 人 · 第 '+(current.page+1)+'/'+Math.max(1,Math.ceil(current.total/current.pageSize))+' 页'),
            h('button',{type:'button',className:'qqbot-btn qqbot-btn-small',disabled:locked||current.page===0,onClick:()=>setPage(current.page-1)},'上一页'),
            h('button',{type:'button',className:'qqbot-btn qqbot-btn-small',disabled:locked||(current.page+1)*current.pageSize>=current.total,onClick:()=>setPage(current.page+1)},'下一页'))):null,
        h('small',{className:'qqbot-hint'},'个人记忆只影响当前群、当前接话对象；清空整个群记忆时会同时清除该群个人记忆。单独删除个人记忆不会删除近期群聊原文或原有长期摘要。'));
    }

    function VisionPanel({state,draft,patchDraft,disabledForm,modelGroups,hidden}) {
      const available=typeof state.vision?.enabled==='boolean';
      const vision=state.vision||{};
      const selected=draft.visionModelProvider&&draft.visionModelId?encodeModelChoice(draft.visionModelProvider,draft.visionModelId):FOLLOW_DEFAULT_MODEL;
      const imageGroups=(modelGroups||[]).map(group=>({...group,models:group.models.filter(model=>!Array.isArray(model.inputModalities)||model.inputModalities.includes('image'))})).filter(group=>group.models.length>0);
      const listed=imageGroups.some(group=>group.models.some(model=>encodeModelChoice(model.provider,model.id)===selected));
      const count=value=>Number.isFinite(value)?String(value):'—';
      return h(Section,{index:10,hidden,title:'引用与图片理解',description:'识别引用关系；在可理解图片的模型明确配置后，可对被点名或回复机器人的当前图片发言进行图片理解。'},
        !available?BackendNotice():h('div',{className:'qqbot-note'},h('span',{className:'qqbot-note-mark','aria-hidden':true},'i'),'优先在本群近期记录里识别引用的原文。不主动读取跨群或其他历史消息。引用机器人可接上对话，引用其他成员仅补充上下文。'),
        FeatureToggle({id:'qqbot-vision-enabled',label:'启用图片理解（默认关闭）',available,checked:draft.visionEnabled===true,saved:vision.enabled,disabled:disabledForm,onChange:value=>patchDraft({visionEnabled:value})}),
        h('div',{className:'qqbot-note qqbot-vision-notice',role:'note'},h('span',{className:'qqbot-note-mark','aria-hidden':true},'!'),
          '开启后仅将当前接话目标明确发给机器人的图片交给所选视觉模型提供方。每次至多 1 张、整个机器人每小时最多 '+(Number.isFinite(vision.limitPerHour)?vision.limitPerHour:6)+' 次尝试；额度为所有群共享的滚动窗口，停止/启动不重置，重载插件会重新计数。普通随机插话及历史图像不会送出。图片不写入插件群聊记忆文件，但 DSH 附件存储和模型服务商可能按其策略保留。请仅在群成员知情且适合的群开启。'),
        Field({id:'qqbot-vision-model',label:'专用视觉模型',hint:'优先选择目录中声明支持 image 输入的模型。未声明能力的模型可显式选择但会标注未知，并在运行时校验；明确只支持文本的模型不会列出。不自动借用默认文本模型。识图使用原本的单次回复机会；调用前不可用或超限时按文字回复，已经发起的视觉调用失败不自动再计费重试。',wide:true,
          children:[h('select',{id:'qqbot-vision-model',className:'qqbot-input',value:selected,disabled:disabledForm||!available,onChange:ev=>{const value=decodeModelChoice(ev.target.value);if(value)patchDraft({visionModelProvider:value.modelProvider,visionModelId:value.modelId});}},
            h('option',{value:FOLLOW_DEFAULT_MODEL},'未选择专用视觉模型'),
            imageGroups.map(group=>h('optgroup',{key:group.provider,label:group.name},group.models.map(model=>h('option',{key:encodeModelChoice(model.provider,model.id),value:encodeModelChoice(model.provider,model.id)},(model.name&&model.name!==model.id?model.name+'（'+model.id+'）':model.id)+(!Array.isArray(model.inputModalities)?' · 能力未知，运行时校验':''))))),
            selected!==FOLLOW_DEFAULT_MODEL&&!listed?h('option',{value:selected},'已保存但当前未确认图像支持：'+draft.visionModelProvider+' / '+draft.visionModelId):null),
            imageGroups.length===0?h('small',{className:'qqbot-hint'},'当前目录没有可选择的视觉模型。请先在 DSH 模型设置中配置支持视觉的模型。'):null]}),
        available?h('div',{className:'qqbot-usage-grid','aria-label':'视觉用量'},
          ...[['近一小时尝试（所有群）',count(vision.requestsThisHour)+' / '+count(vision.limitPerHour)],['本次插件加载尝试',count(vision.attempts)],['成功',count(vision.successes)],['跳过或降级',count(vision.skipped)]].map(([label,value])=>h('div',{className:'qqbot-usage-stat',key:label},h('span',null,label),h('strong',null,value)))):null,
        available?h('p',{className:'qqbot-hint'},'当前后台：'+(!vision.enabled?'未开启':vision.configured?'已配置专用视觉模型':'未完成视觉模型配置')+(vision.lastStatus?' · '+vision.lastStatus:'')):null);
    }

    const PERSONA_FIELDS = [
      ['personaValues','性格与价值观','例如：嘴硬心软，重视诚实、自主与群友的边界。'],
      ['personaStyle','表达风格','例如：短句、偶尔自嘲，不频繁重复口癖。'],
      ['personaBehavior','场景反应与行为规则','例如：被调侃时会反驳，认真求助时收起玩笑。'],
      ['personaExamples','代表性对话范例','例如：问起体重 → 什么胖，这叫算力储备。'],
    ];
    function PersonaWorkshop({state,draft,patchDraft,disabledForm,notify,hidden}) {
      const available=typeof state.config.personaProfileEnabled==='boolean';
      const [samples,setSamples]=useState('');
      const [consent,setConsent]=useState(false);
      const [preview,setPreview]=useState(null);
      const [trial,setTrial]=useState('');
      const [trialReply,setTrialReply]=useState('');
      const [busy,setBusy]=useState('');
      const [error,setError]=useState('');
      const lock=useRef(false);
      const live=useRef(true);
      useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
      const locked=disabledForm||Boolean(busy)||!available;
      const profile=Object.fromEntries(PERSONA_FIELDS.map(([key])=>[key,draft[key]||'']));
      const hasProfile=Object.values(profile).some(value=>value.trim());
      async function run(action) {
        if(locked||lock.current||!consent||!String(draft.persona||'').trim())return;
        if(action==='distillPersona'&&!samples.trim()||action==='trialPersona'&&(!trial.trim()||!hasProfile))return;
        lock.current=true;setBusy(action);setError('');setConsent(false);
        if(action==='distillPersona')setPreview(null);else setTrialReply('');
        try {
          const result=await rpc(action,action==='distillPersona'
            ? {persona:draft.persona,samples,consent:true}
            : {persona:draft.persona,...profile,message:trial,consent:true});
          if(!live.current)return;
          if(action==='distillPersona') {
            if(!PERSONA_FIELDS.every(([key])=>typeof result?.[key]==='string'))throw new Error('后台未返回完整人格草稿');
            setPreview(Object.fromEntries(PERSONA_FIELDS.map(([key])=>[key,result[key]])));setSamples('');
          } else {
            if(typeof result?.reply!=='string')throw new Error('后台未返回试聊结果');
            setTrialReply(result.reply);
          }
        } catch(err){if(live.current)setError(err.message);}
        finally{lock.current=false;if(live.current)setBusy('');}
      }
      return h(Section,{index:11,title:'人格工作台',description:'原全局人设保持最高角色设定优先级。新增四个补充维度，可手动编辑、蒸馏预览、试聊，再保存启用。关闭后回到原人设。',hidden},
        FeatureToggle({id:'qqbot-persona-profile-enabled',label:'启用结构化人格（默认关闭）',available,checked:draft.personaProfileEnabled===true,saved:state.config.personaProfileEnabled,disabled:locked,onChange:value=>patchDraft({personaProfileEnabled:value})}),
        !available?BackendNotice():null,
        h('div',{className:'qqbot-grid qqbot-grid-2'},...PERSONA_FIELDS.map(([key,label,hint])=>h(Field,{key,id:'qqbot-'+key,label,hint},
          h('textarea',{id:'qqbot-'+key,className:'qqbot-input qqbot-textarea',rows:4,maxLength:500,disabled:locked,value:profile[key],onChange:ev=>patchDraft({[key]:ev.target.value})}),
          h('small',{className:'qqbot-hint'},String(profile[key].length)+' / 500')))),
        h('div',{className:'qqbot-note',role:'note'},'手动填写不调用模型。蒸馏与试聊每次由你明确触发，调用当前已保存的文字模型一次，可能消耗额度（蒸馏和试聊共用每小时最多 8 次尝试，一次只运行一个）。样本只保留在页面草稿，不保存到插件记忆；所选模型提供方可能保留请求。只允许虚构角色或已获授权的样本，请先脱敏，不要贴他人私聊、密码、手机号等。'),
        h(Field,{id:'qqbot-distill-samples',label:'蒸馏样本（授权角色台词或设定）',hint:'不会自动读取群聊、上传原始聊天记录或修改人设。'},
          h('textarea',{id:'qqbot-distill-samples',className:'qqbot-input qqbot-textarea',rows:6,value:samples,maxLength:6000,disabled:locked,onChange:ev=>setSamples(ev.target.value),placeholder:'粘贴授权的角色台词、场景与行为描述…'}),
          h('small',{className:'qqbot-hint'},samples.length+' / 6000')),
        h('label',{className:'qqbot-check'},h('input',{id:'qqbot-persona-consent',type:'checkbox',checked:consent,disabled:locked,onChange:ev=>setConsent(ev.target.checked)}),'我确认素材已获授权且已脱敏，同意本次内容交给已保存的模型'),
        h('div',{className:'qqbot-persona-guide-actions'},h('button',{className:'qqbot-btn qqbot-btn-primary',type:'button',disabled:locked||!consent||!samples.trim()||!String(draft.persona||'').trim(),onClick:()=>void run('distillPersona')},busy==='distillPersona'?'正在提炼…':'生成蒸馏草稿')),
        preview?h('div',{className:'qqbot-summary-box'},
          h('strong',null,'待审核草稿（未应用、未启用）'),
          PERSONA_FIELDS.map(([key,label])=>h(Field,{key,id:'qqbot-review-'+key,label},h('textarea',{id:'qqbot-review-'+key,className:'qqbot-input qqbot-textarea',rows:3,maxLength:500,value:preview[key],disabled:locked,onChange:ev=>setPreview({...preview,[key]:ev.target.value})}))),
          h('div',{className:'qqbot-persona-guide-actions'},
            h('button',{type:'button',className:'qqbot-btn qqbot-btn-small',disabled:locked,onClick:()=>{patchDraft(preview);setPreview(null);notify('success','已应用到配置草稿，尚未保存或开启');}},'应用到配置草稿'),
            h('button',{type:'button',className:'qqbot-btn qqbot-btn-small',disabled:locked,onClick:()=>setPreview(null)},'丢弃预览'))):null,
        h(Field,{id:'qqbot-persona-trial',label:'沙盒试聊',hint:'测试当前编辑的基础人设与四个补充维度，即使未开启也可测试。不会向 QQ 发送消息，不读取群记忆，不改变情绪好感。至少填写一个补充维度，每次试聊需要重新勾选同意。'},
          h('input',{id:'qqbot-persona-trial',className:'qqbot-input',maxLength:300,value:trial,disabled:locked,onChange:ev=>setTrial(ev.target.value),placeholder:'例如：你又胖了！'}),
          h('button',{type:'button',className:'qqbot-btn qqbot-btn-small',disabled:locked||!consent||!trial.trim()||!hasProfile||!String(draft.persona||'').trim(),onClick:()=>void run('trialPersona')},busy==='trialPersona'?'正在试聊…':'生成试聊回复')),
        trialReply?h('div',{className:'qqbot-summary-box','aria-live':'polite'},h('strong',null,'模拟回复（未发送）'),h('div',{className:'qqbot-summary-text'},trialReply)):null,
        error?h('div',{className:'qqbot-save-error',role:'alert'},error):null);
    }

    function RoleMemoryPanel({state,draft,patchDraft,disabledForm,notify,hidden}) {
      const available=typeof state.config.roleMemoryEnabled==='boolean';
      const groups=Array.isArray(state.config.activeGroups)?state.config.activeGroups:[];
      const account=state.config.botQQ;
      const [selected,setSelected]=useState('');
      const [search,setSearch]=useState('');
      const [query,setQuery]=useState('');
      const [detail,setDetail]=useState(null);
      const [refresh,setRefresh]=useState(0);
      const [edit,setEdit]=useState(null);
      const [confirm,setConfirm]=useState(null);
      const [loading,setLoading]=useState(false);
      const [saving,setSaving]=useState(false);
      const [error,setError]=useState('');
      const lock=useRef(false);
      const groupId=groups.includes(selected)?selected:groups[0]||'';
      const current=detail?.account===account&&detail?.groupId===groupId&&detail?.query===query?detail:null;
      const groupStats=state.roleMemory?.groups?.find(item=>item.groupId===groupId);
      const scopeRef=useRef('');
      scopeRef.current=account+'|'+groupId+'|'+query+'|'+hidden;
      const reload=()=>{setDetail(null);setEdit(null);setConfirm(null);setRefresh(n=>n+1);};
      useEffect(()=>{
        let canceled=false;setDetail(null);setEdit(null);setConfirm(null);setError('');
        if(!available||hidden||!account||!groupId){setLoading(false);return undefined;}
        setLoading(true);
        rpc('roleMemoryDetail',{account,groupId,query}).then(result=>{
          if(canceled)return;
          if(result?.account!==account||result?.groupId!==groupId||!Array.isArray(result.entries))throw new Error('角色记忆范围不匹配，请刷新');
          setDetail({...result,query});setLoading(false);
        }).catch(err=>{if(!canceled){setError(err.message);setLoading(false);}});
        return()=>{canceled=true;};
      },[available,hidden,account,groupId,query,refresh]);
      const locked=disabledForm||loading||saving||!available;
      async function mutate(remove=false) {
        if(locked||lock.current||!current)return;
        const item=remove?confirm:edit;
        if(!item||item.revision!==current.revision)return;
        const scope={account,groupId,revision:current.revision};
        if(item.id)scope.id=item.id;
        if(!remove){if(!item.text.trim())return;scope.text=item.text.trim();}
        const marker=scopeRef.current;
        lock.current=true;setSaving(true);setError('');
        try{
          await rpc(remove?'clearRoleMemory':'setRoleMemory',scope);
          if(marker===scopeRef.current){reload();notify('success',remove?'角色事件记忆已删除':'角色事件记忆已保存');}
        }catch(err){if(marker===scopeRef.current){setError(err.message);notify('error',err.message);}}
        finally{lock.current=false;setSaving(false);}
      }
      return h(Section,{index:12,hidden,title:'角色专属记忆',description:'虚构角色背景与真实群内互动分开；真实事件按机器人账号及活跃群独立保存，关闭停止自动记录与使用。'},
        FeatureToggle({id:'qqbot-role-memory-enabled',label:'启用角色专属记忆（默认关闭）',available,checked:draft.roleMemoryEnabled===true,saved:state.config.roleMemoryEnabled,disabled:disabledForm,onChange:value=>patchDraft({roleMemoryEnabled:value})}),
        !available?BackendNotice():null,
        h(Field,{id:'qqbot-role-canon',label:'虚构角色背景（全局）',hint:'角色世界观、虚构兴趣与经历。不是实际发生的群聊事件，不要写真人隐私。开关和背景需点击保存配置才生效。'},
          h('textarea',{id:'qqbot-role-canon',className:'qqbot-input qqbot-textarea',rows:5,value:draft.roleCanon||'',maxLength:1600,disabled:disabledForm||!available,onChange:ev=>patchDraft({roleCanon:ev.target.value})}),
          h('small',{className:'qqbot-hint'},(draft.roleCanon||'').length+' / 1600')),
        h('div',{className:'qqbot-note',role:'note'},'自动候选只根据既有摘要和同一批公开互动提取有限的公共游戏、兴趣话题，不增加模型调用，必须经过管理员确认后才能影响回复。可自行录入真实事件。设置会影响当前账号下的全部活跃群；启用后下次整理时也可能从现有近期原文提取候选，只应在群成员知情的情况下开启；相关已确认记录可能交给当前文字模型。请勿录入真人姓名、QQ号、联系方式、秘密、私人资料或未经确认的人物关系。'),
        !available?null:!groups.length?h('div',{className:'qqbot-empty-inline'},'请先保存至少一个活跃群。'):h('div',{className:'qqbot-aff-tools'},
          h('label',{className:'qqbot-label',htmlFor:'qqbot-role-group'},'真实事件所属群（当前已保存群）'),
          h('select',{id:'qqbot-role-group',className:'qqbot-input',value:groupId,disabled:saving||disabledForm,onChange:ev=>{setSelected(ev.target.value);setSearch('');setQuery('');reload();}},groups.map(id=>h('option',{key:id,value:id},(state.groups?.find(g=>g.groupId===id)?.groupName||'群 '+id)+' · '+id))),
          h('form',{className:'qqbot-aff-search',onSubmit:ev=>{ev.preventDefault();setQuery(search.trim());reload();}},
            h('input',{className:'qqbot-input','aria-label':'搜索角色事件',maxLength:80,placeholder:'搜索事件文字',value:search,disabled:locked,onChange:ev=>setSearch(ev.target.value)}),
            h('button',{type:'submit',className:'qqbot-btn qqbot-btn-small',disabled:locked},'搜索'),
            h('button',{type:'button',className:'qqbot-btn qqbot-btn-small',disabled:locked,onClick:reload},'刷新')),
          groupStats?h('div',{className:'qqbot-mood-grid'},
            h('div',{className:'qqbot-mood-card'},h('small',{className:'qqbot-hint'},'已确认事件'),h('strong',{className:'qqbot-mood-value'},String(groupStats.confirmed))),
            h('div',{className:'qqbot-mood-card'},h('small',{className:'qqbot-hint'},'待审核候选'),h('strong',{className:'qqbot-mood-value'},String(groupStats.pending)))):null),
        error?h('div',{className:'qqbot-save-error',role:'alert'},error):null,
        loading?h('div',{className:'qqbot-empty-inline',role:'status'},'正在读取角色事件…'):null,
        current&&!loading?h('div',{className:'qqbot-person-list'},
          h('div',{className:'qqbot-persona-guide-actions'},
            h('button',{type:'button',className:'qqbot-btn qqbot-btn-small',disabled:locked,onClick:()=>{setConfirm(null);setEdit({revision:current.revision,text:''});}},'添加真实事件'),
            h('button',{type:'button',className:'qqbot-btn qqbot-btn-small qqbot-btn-danger-ghost',disabled:locked,onClick:()=>{setEdit(null);setConfirm({revision:current.revision});}},'清空本群角色事件')),
          h('small',{className:'qqbot-hint'},'显示 '+current.entries.length+' 条 · 共 '+(current.total??current.entries.length)+' / '+(current.limit??80)+' 条'),
          current.entries.length===0?h('div',{className:'qqbot-empty-inline'},query?'没有匹配的事件。':'暂无真实事件记忆。'):null,
          current.entries.map(entry=>h('article',{key:entry.id,className:'qqbot-person-card'},
            h('div',{className:'qqbot-person-entry-body'},h('p',null,entry.text),h('small',{className:'qqbot-hint'},(entry.source==='manual'?'管理员确认 / 录入':'待确认候选（不进入回复）')+' · '+formatTime(entry.updatedAt))),
            h('div',{className:'qqbot-person-actions'},
              h('button',{type:'button',className:'qqbot-btn qqbot-btn-small',disabled:locked,onClick:()=>{setConfirm(null);setEdit({id:entry.id,revision:current.revision,text:entry.text});}},entry.source==='summary'?'审核候选':'编辑事件'),
              h('button',{type:'button',className:'qqbot-btn qqbot-btn-small qqbot-btn-danger-ghost',disabled:locked,onClick:()=>{setEdit(null);setConfirm({id:entry.id,revision:current.revision});}},'删除事件')))),
          edit&&edit.revision===current.revision?h('div',{className:'qqbot-person-editor'},
            h('label',{htmlFor:'qqbot-role-event',className:'qqbot-label'},edit.id?'编辑 / 确认真实事件':'添加真实事件'),
            h('textarea',{id:'qqbot-role-event',className:'qqbot-input qqbot-textarea',rows:3,maxLength:240,value:edit.text,disabled:locked,onChange:ev=>setEdit({...edit,text:ev.target.value})}),
            h('div',{className:'qqbot-person-actions'},h('button',{type:'button',className:'qqbot-btn qqbot-btn-small',disabled:locked||!edit.text.trim(),onClick:()=>void mutate(false)},'确认并保存事件'),h('button',{type:'button',className:'qqbot-btn qqbot-btn-small',disabled:locked,onClick:()=>setEdit(null)},'取消'))):null,
          confirm&&confirm.revision===current.revision?h('div',{className:'qqbot-confirm-inline',role:'alert'},h('span',null,confirm.id?'永久删除该角色事件？':'永久清空本群所有角色事件？包括当前搜索未显示的事件。基础人设和虚构背景不受影响。'),
            h('button',{type:'button',className:'qqbot-btn qqbot-btn-danger qqbot-btn-small',disabled:locked,onClick:()=>void mutate(true)},'确认删除'),
            h('button',{type:'button',className:'qqbot-btn qqbot-btn-small',disabled:locked,onClick:()=>setConfirm(null)},'取消')):null):null,
        h('small',{className:'qqbot-hint'},'清空角色事件不影响基础人设、好感、个人记忆或旧群聊摘要；移出活跃群或清空整个群记忆会一并移除本群角色事件。'));
    }

    function Panel() {
      const [state, setState] = useState(null);
      const [draft, setDraft] = useState(null);
      const [tokenInput, setTokenInput] = useState('');
      const [clearToken, setClearToken] = useState(false);
      const [manualGroup, setManualGroup] = useState('');
      const [groupSearch, setGroupSearch] = useState('');
      const [onlySelected, setOnlySelected] = useState(false);
      const [dirty, setDirty] = useState(false);
      const [busy, setBusy] = useState('');
      const [toast, setToast] = useState(null);
      const [saveError, setSaveError] = useState(null);
      const [expanded, setExpanded] = useState({});
      const [modal, setModal] = useState(null);
      const [loading, setLoading] = useState(true);
      const [activeTab, setActiveTab] = useState('overview');
      const [relationshipEpoch, setRelationshipEpoch] = useState(0);
      const rootRef = useRef(null);
      const selectTab = id => { setActiveTab(id); if (rootRef.current) rootRef.current.scrollTop = 0; };
      const toastTimer = useRef(null);
      const initialized = useRef(false);
      const dirtyRef = useRef(false);
      const modalCancelRef = useRef(null);

      const notify = useCallback((kind, message) => {
        if (toastTimer.current) clearTimeout(toastTimer.current);
        setToast({ kind, message });
        toastTimer.current = setTimeout(() => setToast(null), kind === 'success' ? 4200 : 9000);
      }, []);

      const initialize = useCallback((serverState) => {
        if (initialized.current) return;
        initialized.current = true;
        setState(serverState);
        setDraft(fromConfig(serverState.config));
      }, []);

      const load = useCallback(async () => {
        setLoading(true);
        try {
          const next = await rpc('getState');
          initialize(next);
          setState(next);
        } catch (error) {
          notify('error', error.message);
        } finally { setLoading(false); }
      }, [initialize, notify]);

      useEffect(() => { void load(); }, [load]);

      useEffect(() => {
        const timer = setInterval(() => {
          if (document.hidden || busy) return;
          rpc('getState').then((next) => { initialize(next); setState(next); }).catch(() => {});
        }, 2000);
        return () => clearInterval(timer);
      }, [busy, initialize]);

      useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

      useEffect(() => {
        if (!modal) return undefined;
        const onKey = (event) => { if (event.key === 'Escape' && busy !== 'modal') setModal(null); };
        window.addEventListener('keydown', onKey);
        const focusTimer = setTimeout(() => modalCancelRef.current?.focus?.(), 20);
        return () => { window.removeEventListener('keydown', onKey); clearTimeout(focusTimer); };
      }, [modal, busy]);

      const markDirty = (nextDirty = true) => { dirtyRef.current = nextDirty; setDirty(nextDirty); };

      const patchDraft = (patch) => {
        dirtyRef.current = true;
        setDirty(true);
        // Keep an error visible until the user edits the field that caused it (or starts another save).
        setSaveError((previous) => previous && previous.field && Object.prototype.hasOwnProperty.call(patch, previous.field) ? null : previous);
        setDraft((prev) => ({ ...prev, ...patch }));
      };

      const onTokenChange = (value) => {
        setTokenInput(value);
        dirtyRef.current = true;
        setDirty(true);
        setSaveError((previous) => previous?.field === 'accessToken' ? null : previous);
      };

      async function handleSave(confirmPurge = false) {
        if (!draft || busy) return;
        setBusy('save');
        setSaveError(null);
        const names = draft.botNames.map((name) => String(name ?? '').trim()).filter(Boolean);
        const payload = { config: { ...draft, botNames: names }, clearToken, confirmPurge };
        // Older loaded backends may not implement new fields. Do not claim to save unsupported settings.
        if (!state.affection) delete payload.config.affectionEnabled;
        if (!state.relationships) { delete payload.config.personalMemoryEnabled; delete payload.config.moodEnabled; }
        if (!state.vision) { delete payload.config.visionEnabled; delete payload.config.visionModelProvider; delete payload.config.visionModelId; }
        if (typeof state.config.personaProfileEnabled !== 'boolean') {
          for (const key of ['personaProfileEnabled','personaValues','personaStyle','personaBehavior','personaExamples']) delete payload.config[key];
        }
        if (typeof state.config.roleMemoryEnabled !== 'boolean') {
          delete payload.config.roleMemoryEnabled; delete payload.config.roleCanon;
        }
        if (tokenInput.trim()) payload.accessToken = tokenInput.trim();
        try {
          const next = await rpc('save', payload);
          setState(next);
          setDraft(fromConfig(next.config));
          setExpanded({});
          setRelationshipEpoch(n=>n+1);
          setTokenInput('');
          setClearToken(false);
          dirtyRef.current = false;
          setDirty(false);
          setModal(null);
          notify('success', '已保存，配置已持久化并生效');
        } catch (error) {
          if (error.code === 'CONFIRM_PURGE') {
            setModal({
              title: '移出活跃群并清除记忆？',
              message: error.message,
              groups: error.extra?.groups || [],
              confirmLabel: '确认移出并保存',
              danger: true,
              action: 'save',
            });
          } else {
            setSaveError({ message: error.message, field: error.field || null });
            notify('error', `保存失败：${error.message}`);
          }
        } finally { setBusy(''); }
      }

      async function toggleRuntime() {
        if (!state || busy) return;
        setBusy('run');
        try {
          if (state.runtime.running) {
            const result = await rpc('stop');
            setState(result.state);
            notify('success', '机器人已停止，配置与记忆仍保留');
          } else {
            const result = await rpc('start');
            if (result.state) setState(result.state);
            if (result.ok) notify('success', '机器人已启动并连接到 NapCat');
            else notify('error', `启动失败：${result.error?.message || '未知错误'}`);
          }
        } catch (error) { notify('error', `运行操作失败：${error.message}`); }
        finally { setBusy(''); }
      }

      async function dismissError() {
        try { const next = await rpc('dismissError'); setState(next); } catch (error) { notify('error', error.message); }
      }

      async function refreshGroups() {
        if (busy) return;
        setBusy('groups');
        try {
          const result = await rpc('listGroups');
          setState(result.state);
          notify('success', `已从 NapCat 读取 ${result.groups.length} 个已加入的群，请勾选活跃群并保存`);
        } catch (error) { notify('error', `读取群列表失败：${error.message}`); }
        finally { setBusy(''); }
      }

      function toggleGroup(groupId) {
        if (!draft) return;
        const exists = draft.activeGroups.includes(groupId);
        patchDraft({ activeGroups: exists ? draft.activeGroups.filter((id) => id !== groupId) : [...draft.activeGroups, groupId] });
      }

      function addManualGroup() {
        const id = manualGroup.trim();
        if (!/^[1-9]\d{4,14}$/.test(id)) { notify('error', '群号应为 5～15 位数字，且不能以 0 开头'); return; }
        if (draft.activeGroups.includes(id)) { notify('info', '该群已经在活跃群列表中'); setManualGroup(''); return; }
        patchDraft({ activeGroups: [...draft.activeGroups, id] });
        setManualGroup('');
      }

      function setPrimaryName(value) {
        const rest = Array.isArray(draft.botNames) ? draft.botNames.slice(1) : [];
        patchDraft({ botNames: [value, ...rest] });
      }

      function setAlias(index, value) {
        const names = Array.isArray(draft.botNames) && draft.botNames.length ? [...draft.botNames] : [''];
        names[index] = value;
        patchDraft({ botNames: names });
      }

      function addAlias() {
        const names = Array.isArray(draft.botNames) && draft.botNames.length ? [...draft.botNames] : [''];
        if (names.length >= 20) { notify('info', '名字和别名合计最多 20 个'); return; }
        patchDraft({ botNames: [...names, ''] });
      }

      function removeAlias(index) {
        const names = [...draft.botNames];
        names.splice(index, 1);
        patchDraft({ botNames: names });
      }

      async function toggleSummary(groupId) {
        if (expanded[groupId]?.account === state.config.botQQ && expanded[groupId]?.updatedAt === state.memory.find((item) => item.groupId === groupId)?.summaryUpdatedAt) {
          setExpanded((prev) => { const next = { ...prev }; delete next[groupId]; return next; });
          return;
        }
        setBusy(`detail-${groupId}`);
        try {
          const detail = await rpc('memoryDetail', { groupId });
          setState(detail.state);
          setExpanded((prev) => ({ ...prev, [groupId]: { account: detail.state.config.botQQ, updatedAt: detail.summaryUpdatedAt, text: detail.summary || '（该群尚无长期摘要，目前只有近期原文）' } }));
        } catch (error) { notify('error', `读取摘要失败：${error.message}`); }
        finally { setBusy(''); }
      }

      async function clearGroup(groupId) {
        setBusy('modal');
        try {
          const next = await rpc('clearGroupMemory', { groupId });
          setState(next);
          setExpanded((prev) => { const after = { ...prev }; delete after[groupId]; return after; });
          setRelationshipEpoch(n=>n+1);
          setModal(null);
          notify('success', '已永久清空该群原文、长期摘要、好感度、个人记忆、情绪状态与本群角色事件记忆');
        } catch (error) { notify('error', `清空失败：${error.message}`); setModal(null); }
        finally { setBusy(''); }
      }

      async function clearAll() {
        setBusy('modal');
        try {
          const next = await rpc('clearAllMemory');
          setState(next);
          setExpanded({});
          setRelationshipEpoch(n=>n+1);
          setModal(null);
          notify('success', '已永久清空当前机器人账号的全部群记忆');
        } catch (error) { notify('error', `清空失败：${error.message}`); setModal(null); }
        finally { setBusy(''); }
      }

      function confirmModal() {
        if (!modal || busy === 'modal') return;
        if (modal.action === 'save') { setModal(null); void handleSave(true); }
        else if (modal.action === 'clearGroup') void clearGroup(modal.groupId);
        else if (modal.action === 'clearAll') void clearAll();
      }

      if (!state || !draft) {
        return h(React.Fragment, null, h('style', null, STYLES), h('div', { className: 'qqbot-root' }, h('div', { className: 'qqbot-shell qqbot-center' },
          h('div', { className: 'qqbot-empty-icon' }, h(BotMark, { size: 34 })),
          h('h1', { className: 'qqbot-title' }, 'QQ群自动发言机器人'),
          h('p', { className: 'qqbot-muted' }, loading ? '正在加载配置与运行状态…' : '暂时无法读取插件状态'),
          !loading ? h('button', { type: 'button', className: 'qqbot-btn qqbot-btn-secondary', onClick: () => void load() }, '重试') : null,
        )));
      }

      const runtime = state.runtime;
      const err = runtime.lastError;
      const tokenConfigured = state.tokenConfigured === true;
      const disabledForm = busy === 'save';
      const status = runtime.status;
      const groupLabel = (id) => state.groups.find((item) => item.groupId === id)?.groupName || `群 ${id}`;
      const catalogIds = new Set(state.groups.map((item) => item.groupId));
      const query = groupSearch.trim().toLocaleLowerCase();
      const visibleGroups = state.groups.filter((item) => (!onlySelected || draft.activeGroups.includes(item.groupId)) && (!query || String(item.groupId).includes(query) || String(item.groupName || '').toLocaleLowerCase().includes(query)));
      const usage = state.usage;
      const memoryTarget = state.memoryPolicy?.target ?? 200;
      const memoryTrigger = memoryTarget + (state.memoryPolicy?.batchSize ?? 20);
      const modelCatalog = state.modelCatalog && typeof state.modelCatalog === 'object' ? state.modelCatalog : {};
      const catalogModels = Array.isArray(modelCatalog.models) ? modelCatalog.models : [];
      const modelCatalogErrors = Array.isArray(modelCatalog.errors) ? modelCatalog.errors : [];
      const modelGroups = [];
      const modelGroupIndex = new Map();
      for (const item of catalogModels) {
        if (!item || typeof item.provider !== 'string' || typeof item.id !== 'string') continue;
        let group = modelGroupIndex.get(item.provider);
        if (!group) {
          group = { provider: item.provider, name: typeof item.providerName === 'string' && item.providerName ? item.providerName : item.provider, models: [] };
          modelGroupIndex.set(item.provider, group);
          modelGroups.push(group);
        }
        group.models.push(item);
      }
      const pinnedModel = Boolean(draft.modelProvider && draft.modelId);
      const selectedModelValue = pinnedModel ? encodeModelChoice(draft.modelProvider, draft.modelId) : FOLLOW_DEFAULT_MODEL;
      const pinnedModelListed = !pinnedModel || modelGroups.some((group) => group.provider === draft.modelProvider && group.models.some((model) => model.id === draft.modelId));
      const defaultModelLabel = modelCatalog.default?.label || (runtime.modelSource === 'default' ? runtime.model : null);
      const names = Array.isArray(draft.botNames) && draft.botNames.length ? draft.botNames : [''];
      const saved = state.config;
      const missing = [];
      if (!saved.botQQ) missing.push('机器人 QQ 号');
      if (!String(saved.persona || '').trim()) missing.push('全局人设');
      if (!Array.isArray(saved.botNames) || !saved.botNames.some((name) => String(name || '').trim())) missing.push('主名字');
      if (!Array.isArray(saved.activeGroups) || saved.activeGroups.length === 0) missing.push('至少一个活跃群');
      try {
        const gateway = new URL(saved.gatewayUrl);
        const local = ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(gateway.hostname);
        if ((gateway.protocol === 'wss:' || !local) && !tokenConfigured) missing.push('访问令牌');
      } catch { missing.push('有效的网关地址'); }
      const startBlocker = runtime.running ? null : dirty ? '请先保存当前修改，再启动机器人' : missing.length > 0 ? `启动前还需保存：${missing.join('、')}` : null;
      const groupsBlocker = !saved.botQQ ? '请先保存机器人 QQ 号和网关地址，再读取已加入的群' : null;

      return h(React.Fragment, null,
        h('style', null, STYLES),
        h('div', { className: 'qqbot-root', ref: rootRef },
          h('div', { className: 'qqbot-shell' },
            h('header', { className: 'qqbot-header' },
              h('div', { className: 'qqbot-title-wrap' },
                h('div', { className: 'qqbot-logo' }, h(BotMark, { size: 30 })),
                h('div', null,
                  h('div', { className: 'qqbot-eyebrow' }, 'DSH PLUGIN · ONEBOT V11'),
                  h('h1', { className: 'qqbot-title' }, 'QQ群自动发言机器人'),
                  h('p', { className: 'qqbot-subtitle' }, '只在你选定的活跃群里，用你的人设自然地说话。'),
                ),
              ),
              h('div', { className: `qqbot-status qqbot-status-${status}`, role: 'status', 'aria-live': 'polite' },
                h('span', { className: 'qqbot-status-dot', 'aria-hidden': true }),
                STATUS_LABELS[status] || status,
              ),
            ),

            h('section', { className: 'qqbot-runtime-card' },
              h('div', { className: 'qqbot-runtime-info' },
                h('div', { className: 'qqbot-runtime-line' },
                  h('strong', null, runtime.running ? '机器人正在后台运行' : '机器人当前没有运行'),
                  runtime.identity ? h('span', { className: 'qqbot-chip' }, `${runtime.identity.nickname || 'QQ'} · ${runtime.identity.userId}`) : null,
                ),
                h('div', { className: 'qqbot-runtime-meta' },
                  h('span', null, '当前模型：', h('b', null, runtime.model || (runtime.modelIssue ? '不可用' : '尚未读取模型')), runtime.model && runtime.modelSource ? (runtime.modelSource === 'fixed' ? '（已固定）' : '（跟随 DSH 默认）') : ''),
                  h('span', { className: 'qqbot-sep', 'aria-hidden': true }, '·'),
                  h('span', null, runtime.running ? '运行状态不随重启保留，需手动再次启动' : startBlocker || '保存的账号、群、人设和记忆会持久保留'),
                ),
              ),
              h('div', { className: 'qqbot-runtime-actions' },
                h('button', { type: 'button', className: `qqbot-btn ${runtime.running ? 'qqbot-btn-secondary' : 'qqbot-btn-primary'}`, disabled: busy === 'run' || busy === 'save' || startBlocker !== null, title: startBlocker || undefined, onClick: () => void toggleRuntime() },
                  busy === 'run' ? '处理中…' : runtime.running ? '停止运行' : '启动机器人'),
              ),
            ),

            h('nav', { className: 'qqbot-nav', 'aria-label': '插件管理分区' },
              ...[['overview','运行概览','状态与用量'],['setup','接入设置','账号、模型、活跃群'],['persona','人设与发言','基础人设、人格蒸馏'],['relationships','群友关系','好感、情绪、个人记忆'],['memory','记忆与图片','角色记忆、长期摘要、识图']].map(([id,label,sub]) =>
                h('button', { key:id, type:'button', className: `qqbot-nav-item${activeTab===id?' is-current':''}`, 'aria-current':activeTab===id?'page':undefined, onClick:()=>selectTab(id) }, h('strong',null,label),h('small',null,sub))),
            ),
            activeTab === 'overview' ? h('section',{className:'qqbot-overview', 'aria-label':'已保存功能概览'},
              ...[
                ['接入设置','群白名单', Array.isArray(saved.activeGroups) ? `${saved.activeGroups.length} 个活跃群` : '—','setup'],
                ['群友关系','好感系统',typeof state.affection?.enabled==='boolean' ? state.affection.enabled?'已开启':'已关闭':'后台待更新','relationships'],
                ['群友关系','个人记忆',typeof state.relationships?.personalMemoryEnabled==='boolean' ? state.relationships.personalMemoryEnabled?'已开启':'已关闭':'后台待更新','relationships'],
                ['群友关系','情绪与精力',typeof state.relationships?.moodEnabled==='boolean' ? state.relationships.moodEnabled?'已开启':'已关闭':'后台待更新','relationships'],
                ['人设与发言','蒸馏人格',typeof saved.personaProfileEnabled==='boolean' ? saved.personaProfileEnabled?'已开启':'已关闭':'后台待更新','persona'],
                ['记忆与图片','角色记忆',typeof saved.roleMemoryEnabled==='boolean' ? saved.roleMemoryEnabled?'已开启':'已关闭':'后台待更新','memory'],
                ['记忆与图片','图片理解',typeof state.vision?.enabled==='boolean' ? state.vision.enabled?'已开启':'已关闭':'后台待更新','memory'],
              ].map(([section,title,value,tab])=>h('button',{type:'button',className:'qqbot-overview-card',key:title,onClick:()=>selectTab(tab)},h('small',null,section),h('strong',null,title),h('span',null,value))),
            ) : null,

            usage ? h('section', { className: 'qqbot-usage-card', hidden: activeTab !== 'overview', 'aria-labelledby': 'qqbot-usage-title' },
              h('div', { className: 'qqbot-usage-head' }, h('h2', { id: 'qqbot-usage-title', className: 'qqbot-section-title' }, '运行用量'), h('span', { className: 'qqbot-badge-neutral' }, runtime.running ? '本次运行 · 当前活跃群' : '未运行')),
              h('div', { className: 'qqbot-usage-grid' },
                ...[['回复生成尝试', usage.totals.replyRequests], ['摘要生成尝试', usage.totals.summaryRequests], ['成功发言', usage.totals.sent], ['主动沉默', usage.totals.silent], ['回复异常', usage.totals.replyFailures], ['摘要成功 / 异常', `${usage.totals.summaryCompleted} / ${usage.totals.summaryFailures}`]].map(([label, count]) =>
                  h('div', { key: label, className: 'qqbot-usage-stat' }, h('span', null, label), h('strong', null, String(count)))),
              ),
              h('p', { className: 'qqbot-hint' }, '统计插件发起的模型生成尝试（含失败或取消），不是服务商实际计费次数或 Token。统计只涵盖当前已保存的活跃群，停止、重启或切换账号会清零。'),
              usage.groups.length > 0 ? h('details', { className: 'qqbot-persona-guide' },
                h('summary', null, '查看各群详细用量与额度'),
                h('div', { className: 'qqbot-usage-groups' }, usage.groups.map((item) =>
                  h('div', { key: item.groupId, className: 'qqbot-usage-group' },
                    h('strong', null, item.groupName || `群 ${item.groupId}`),
                    h('small', null, item.groupId),
                    h('span', null, `回复尝试 ${item.replyRequests} · 摘要尝试 ${item.summaryRequests} · 发言 ${item.sent} · 沉默 ${item.silent}`),
                    h('span', null, `最近一小时：普通发言 ${item.ordinarySentLastHour}/${saved.hourlyLimit}；普通生成 ${item.ordinaryAttemptsLastHour === 1000 ? '≥1000' : item.ordinaryAttemptsLastHour}/${saved.ordinaryAttemptLimit || '不限'}`),
                    h('span', null, item.busy ? '正在生成回复' : item.summarizing ? '正在整理摘要' : '当前空闲'),
                  ),
                )),
              ) : null,
            ) : null,

            err ? h('div', { className: 'qqbot-alert', role: 'alert' },
              h('div', { className: 'qqbot-alert-body' },
                h('strong', null, `${ERROR_LABELS[err.kind] || '运行异常'}${err.groupId ? ` · ${groupLabel(err.groupId)}` : ''}`),
                h('p', null, err.message),
                h('small', null, formatTime(err.at)),
              ),
              h('button', { type: 'button', className: 'qqbot-btn qqbot-btn-ghost', onClick: () => void dismissError() }, '关闭提示'),
            ) : null,

            h('div', { className: 'qqbot-form' },
              h(Section, { index: 1, hidden: activeTab !== 'setup', title: '接入与账号', description: '连接到本机 NapCat 的 OneBot v11 正向 WebSocket。令牌只保存在 DSH 凭据库，不会回显。' },
                h('div', { className: 'qqbot-grid qqbot-grid-3' },
                  h(Field, { id: 'qqbot-qq', label: '机器人 QQ 号', hint: '必须与 NapCat 当前登录的 QQ 一致，否则拒绝启动。' },
                    h('input', { id: 'qqbot-qq', className: `qqbot-input${saveError?.field === 'botQQ' ? ' is-error' : ''}`, inputMode: 'numeric', autoComplete: 'off', placeholder: '例如 123456789', value: draft.botQQ, disabled: disabledForm, onChange: (event) => patchDraft({ botQQ: event.target.value }) }),
                  ),
                  h(Field, { id: 'qqbot-url', label: 'OneBot WebSocket 地址', hint: '默认 ws://127.0.0.1:3001；非本机或 wss:// 必须配置令牌。' },
                    h('input', { id: 'qqbot-url', className: `qqbot-input${saveError?.field === 'gatewayUrl' ? ' is-error' : ''}`, spellCheck: false, autoComplete: 'off', placeholder: 'ws://127.0.0.1:3001', value: draft.gatewayUrl, disabled: disabledForm, onChange: (event) => patchDraft({ gatewayUrl: event.target.value }) }),
                  ),
                  h(Field, { id: 'qqbot-token', label: h('span', { className: 'qqbot-label-row' }, '访问令牌', tokenConfigured ? h('span', { className: 'qqbot-badge-success' }, '已安全保存') : h('span', { className: 'qqbot-badge-neutral' }, '未配置')), hint: tokenConfigured ? '留空则保持原令牌；填写新值可替换。' : '本机回环地址可留空；建议在 NapCat 中配置令牌。' },
                    h('input', { id: 'qqbot-token', className: `qqbot-input${saveError?.field === 'accessToken' ? ' is-error' : ''}`, type: 'password', autoComplete: 'new-password', spellCheck: false, placeholder: tokenConfigured ? '••••••••  留空保持不变' : '输入访问令牌（可选）', value: tokenInput, disabled: disabledForm || clearToken, onChange: (event) => onTokenChange(event.target.value) }),
                    tokenConfigured ? h('label', { className: 'qqbot-check qqbot-clear-token' }, h('input', { type: 'checkbox', checked: clearToken, disabled: disabledForm, onChange: (event) => { setClearToken(event.target.checked); if (event.target.checked) setTokenInput(''); markDirty(true); setSaveError((previous) => previous?.field === 'accessToken' ? null : previous); } }), '保存时清除已保存的访问令牌') : null,
                  ),
                ),
              ),

              h(Section, { index: 2, hidden: activeTab !== 'setup', title: '模型选择', description: '机器人可以跟随 DSH 当前默认模型，也可以固定使用任意已注册的模型，包括你自己添加的自定义提供方；无需在这里填写或保存 API Key。' },
                h(Field, { id: 'qqbot-model', label: '回复与记忆摘要使用的模型', hint: '模型目录来自当前 Harness。选择“跟随 DSH 默认模型”时，在 DSH 里切换模型，机器人会随之切换；固定某个模型后，聊天窗口和其他会话的切换不会影响机器人。保存后从下一条生成开始生效，无需重启。' },
                  h('select', { id: 'qqbot-model', className: `qqbot-input${saveError?.field === 'modelProvider' || saveError?.field === 'modelId' ? ' is-error' : ''}`, value: selectedModelValue, disabled: disabledForm, onChange: (event) => { const next = decodeModelChoice(event.target.value); if (next) patchDraft(next); } },
                    h('option', { value: FOLLOW_DEFAULT_MODEL }, defaultModelLabel ? `跟随 DSH 默认模型（当前：${defaultModelLabel}）` : '跟随 DSH 默认模型'),
                    ...modelGroups.map((group) => h('optgroup', { key: group.provider, label: group.name && group.name !== group.provider ? `${group.name} · ${group.provider}` : group.provider },
                      group.models.map((model) => {
                        const value = encodeModelChoice(model.provider, model.id);
                        const base = model.name && model.name !== model.id ? `${model.name}（${model.id}）` : model.id;
                        return h('option', { key: value, value, title: model.description || undefined }, `${base}${model.badge?.text ? ` · ${model.badge.text}` : ''}`);
                      }),
                    )),
                    !pinnedModelListed ? h('option', { value: selectedModelValue }, `已保存：${draft.modelProvider} / ${draft.modelId}（当前目录未列出）`) : null,
                  ),
                ),
                modelCatalogErrors.length > 0 ? h('div', { className: 'qqbot-note' }, h('span', { className: 'qqbot-note-mark', 'aria-hidden': true }, '!'), `部分模型目录暂时无法读取：${modelCatalogErrors.join('；')}`) : null,
                catalogModels.length === 0 && modelCatalogErrors.length === 0 ? h('div', { className: 'qqbot-note' }, h('span', { className: 'qqbot-note-mark', 'aria-hidden': true }, 'i'), '当前没有从 Harness 读取到已注册模型。仍可跟随默认模型；如果要在列表中选择，请先在 DSH 的模型设置中启用提供方。') : null,
                runtime.modelIssue ? h('div', { className: 'qqbot-note' }, h('span', { className: 'qqbot-note-mark', 'aria-hidden': true }, '!'), `当前选择的模型暂不可用：${runtime.modelIssue}`) : null,
              ),

              h(Section, { index: 3, hidden: activeTab !== 'persona', title: '人设与唤醒名字', description: '人设由所有活跃群共用，只决定身份和口吻，不改变输出、事实、隐私规则或权限。只有在文字里出现你保存的名字才算点名，不会自动跟随 QQ 昵称。' },
                h(Field, { id: 'qqbot-persona', label: '全局人设', hint: '建议写清三件事：① 你是谁、真正在意什么；② 说话节奏、口癖和分寸；③ 几句“可以这样说 / 不要这样说”的口吻样例。写具体的行为和句子，比只列“友好、幽默”这类形容词更稳定。' },
                  h('textarea', { id: 'qqbot-persona', className: `qqbot-input qqbot-textarea${saveError?.field === 'persona' ? ' is-error' : ''}`, rows: 9, maxLength: 4000, placeholder: '例如：\n你是群聊机器人「小深」，角色喜欢折腾电脑和独立游戏。\n说话像熟人发消息：短句、口语，一般一两句说完，偶尔自嘲；热心但不客套，不说“有什么可以帮您的吗”。\n可以这样说：“先把完整的报错发出来看看。”\n不要这样说：“您好！以下是为您整理的解决方案：一、二、三……”', value: draft.persona, disabled: disabledForm, onChange: (event) => patchDraft({ persona: event.target.value }) }),
                  h('div', { className: 'qqbot-counter' }, `${[...(draft.persona || '')].length} / 4000`),
                  h('details', { className: 'qqbot-persona-guide' },
                    h('summary', null, '人设怎么写？查看步骤与示例模板'),
                    h('div', { className: 'qqbot-persona-guide-body' },
                      h('ol', null,
                        h('li', null, '先写你是谁、真正在意什么，让角色有来处，而不是只列“友好、幽默”这类形容词。'),
                        h('li', null, '再写说话习惯：句子长短、常用语气、口癖用多少、什么时候收住。'),
                        h('li', null, '最后写分寸与反例：不想让它说的话，直接给一两句“不要这样说”的样例。'),
                      ),
                      h('p', null, '示例模板（只是起点，请把名字、身份和说话方式改成你自己的角色）：'),
                      h('pre', { className: 'qqbot-persona-sample' }, PERSONA_SAMPLE),
                      h('div', { className: 'qqbot-persona-guide-actions' },
                        h('button', { type: 'button', className: 'qqbot-btn qqbot-btn-small', disabled: disabledForm, onClick: () => patchDraft({ persona: PERSONA_SAMPLE }) }, String(draft.persona || '').trim() ? '用示例模板替换草稿' : '填入示例模板'),
                        h('span', { className: 'qqbot-hint' }, '只替换当前人设草稿，点击“保存配置”后才会生效。'),
                      ),
                    ),
                  ),
                ),
                h('div', { className: 'qqbot-names' },
                  h(Field, { id: 'qqbot-primary-name', label: '主名字（必填）', hint: '至少 2 个字符。真正的 @机器人 始终有效，不依赖这里填写的名字。' },
                    h('input', { id: 'qqbot-primary-name', className: `qqbot-input${saveError?.field === 'botNames' ? ' is-error' : ''}`, autoComplete: 'off', placeholder: '例如：小深', value: names[0] ?? '', disabled: disabledForm, onChange: (event) => setPrimaryName(event.target.value) }),
                  ),
                  h('div', { className: 'qqbot-alias-block' },
                    h('div', { className: 'qqbot-label' }, '可选别名'),
                    names.slice(1).map((alias, offset) => {
                      const index = offset + 1;
                      return h('div', { className: 'qqbot-alias-row', key: `alias-${index}` },
                        h('input', { className: `qqbot-input${saveError?.field === 'botNames' ? ' is-error' : ''}`, 'aria-label': `别名 ${index}`, autoComplete: 'off', placeholder: `别名 ${index}，例如：深深`, value: alias, disabled: disabledForm, onChange: (event) => setAlias(index, event.target.value) }),
                        h('button', { type: 'button', className: 'qqbot-btn qqbot-btn-ghost qqbot-icon-btn', disabled: disabledForm, onClick: () => removeAlias(index), 'aria-label': `删除别名 ${index}`, title: '删除这个别名' }, '×'),
                      );
                    }),
                    h('button', { type: 'button', className: 'qqbot-btn qqbot-btn-small', disabled: disabledForm || names.length >= 20, onClick: addAlias }, '＋ 添加别名'),
                  ),
                ),
              ),

              h(PersonaWorkshop, { key:'persona-'+saved.botQQ+'-'+relationshipEpoch, state, draft, patchDraft, disabledForm, notify, hidden:activeTab!=='persona' }),
              h(Section, { index: 4, hidden: activeTab !== 'persona', title: '发言规则', description: '真 @ 或被叫到名字时通常立即回应，被叫出来后还能和对方续聊一小会；启用好感系统时低好感可能跳过普通点名或续聊；普通消息按概率克制地插话，抽中后模型觉得没话可接时也可以选择不发言。' },
                h('div', { className: 'qqbot-grid qqbot-grid-3' },
                  h(Field, { id: 'qqbot-prob', label: '普通消息接话概率', hint: '每条符合资格的普通消息独立抽取；好感度可调整此概率，抽中后模型仍会判断是否适合接话。填 0 可完全关闭普通插话。' },
                    h('div', { className: 'qqbot-unit-input' }, h('input', { id: 'qqbot-prob', className: `qqbot-input${saveError?.field === 'probabilityPercent' ? ' is-error' : ''}`, type: 'number', min: 0, max: 100, step: 1, value: draft.probabilityPercent, disabled: disabledForm, onChange: (event) => patchDraft({ probabilityPercent: event.target.value }) }), h('span', { className: 'qqbot-unit' }, '%')),
                  ),
                  h(Field, { id: 'qqbot-cooldown', label: '回复后的冷却时间', hint: '任一回复成功后，普通概率插话至少等待这么久；点名不受此限制。' },
                    h('div', { className: 'qqbot-unit-input' }, h('input', { id: 'qqbot-cooldown', className: `qqbot-input${saveError?.field === 'cooldownSeconds' ? ' is-error' : ''}`, type: 'number', min: 0, max: 86400, step: 1, value: draft.cooldownSeconds, disabled: disabledForm, onChange: (event) => patchDraft({ cooldownSeconds: event.target.value }) }), h('span', { className: 'qqbot-unit' }, '秒')),
                  ),
                  h(Field, { id: 'qqbot-hourly', label: '每小时普通插话上限', hint: '只统计成功发出的普通概率插话，不含点名、续聊或选择不发言；填 0 表示不主动插话。' },
                    h('div', { className: 'qqbot-unit-input' }, h('input', { id: 'qqbot-hourly', className: `qqbot-input${saveError?.field === 'hourlyLimit' ? ' is-error' : ''}`, type: 'number', min: 0, max: 1000, step: 1, value: draft.hourlyLimit, disabled: disabledForm, onChange: (event) => patchDraft({ hourlyLimit: event.target.value }) }), h('span', { className: 'qqbot-unit' }, '条 / 小时')),
                  ),
                  h(Field, { id: 'qqbot-attempt-limit', label: '每小时普通生成尝试上限', hint: '每群独立计数，沉默、失败和成功的普通生成都计入；不限制点名、续聊或摘要。填 0 表示不限。' },
                    h('div', { className: 'qqbot-unit-input' }, h('input', { id: 'qqbot-attempt-limit', className: `qqbot-input${saveError?.field === 'ordinaryAttemptLimit' ? ' is-error' : ''}`, type: 'number', min: 0, max: 1000, step: 1, value: draft.ordinaryAttemptLimit, disabled: disabledForm, onChange: (event) => patchDraft({ ordinaryAttemptLimit: event.target.value }) }), h('span', { className: 'qqbot-unit' }, '次 / 小时')),
                  ),
                  h(Field, { id: 'qqbot-chat-window', label: '点名后续聊时长', hint: '被叫出来后，在这段时间内只接着回点名者的话，对方每次接话都会重新计时；填 0 关闭续聊。' },
                    h('div', { className: 'qqbot-unit-input' }, h('input', { id: 'qqbot-chat-window', className: `qqbot-input${saveError?.field === 'chatWindowSeconds' ? ' is-error' : ''}`, type: 'number', min: 0, max: 3600, step: 1, value: draft.chatWindowSeconds, disabled: disabledForm, onChange: (event) => patchDraft({ chatWindowSeconds: event.target.value }) }), h('span', { className: 'qqbot-unit' }, '秒')),
                  ),
                  h(Field, { id: 'qqbot-chat-max', label: '每次叫醒最多续聊', hint: '不含点名本身的那条回复；填 0 同样关闭续聊。未成功发出的尝试也占一条，续聊本身不受普通插话的冷却和小时额度限制。' },
                    h('div', { className: 'qqbot-unit-input' }, h('input', { id: 'qqbot-chat-max', className: `qqbot-input${saveError?.field === 'chatMaxReplies' ? ' is-error' : ''}`, type: 'number', min: 0, max: 50, step: 1, value: draft.chatMaxReplies, disabled: disabledForm, onChange: (event) => patchDraft({ chatMaxReplies: event.target.value }) }), h('span', { className: 'qqbot-unit' }, '条')),
                  ),
                ),
                h('div', { className: 'qqbot-note' }, h('span', { className: 'qqbot-note-mark', 'aria-hidden': true }, 'i'), '同群一次只生成一条；忙碌时再次被点名会合并成至多一次后续回复。续聊期间只回点名者，别人仍按普通插话对待；次数用完或安静超时后会停下，再次点名即可重新开启。冷却、小时计数与续聊状态在停止或重启后清零。'),
                h('div', { className: 'qqbot-note' }, h('span', { className: 'qqbot-note-mark', 'aria-hidden': true }, 'i'), '普通插话抽中后只是获得一次考虑机会：模型若觉得没有自然、得体的话可接，会选择不发言，不发送消息、不写入回复记忆，也不触发冷却或占用成功发言额度；但会计入可选生成尝试上限；明确求助或问题不因好感度跳过；普通点名或续聊则仍可能受好感度或情绪影响。'),
              ),

              h(Section, { index: 5, hidden: activeTab !== 'setup', title: '活跃群白名单', description: '只对这里保存的群发言。其余群的消息在进入模型前丢弃，每次出站前还会再次校验。' },
                h('div', { className: 'qqbot-group-tools' },
                  h('button', { type: 'button', className: 'qqbot-btn qqbot-btn-secondary', disabled: busy === 'groups' || disabledForm || groupsBlocker !== null, title: groupsBlocker || undefined, onClick: () => void refreshGroups() }, busy === 'groups' ? '正在读取…' : '从 NapCat 读取已加入的群'),
                  h('div', { className: 'qqbot-manual-group' },
                    h('input', { className: 'qqbot-input', inputMode: 'numeric', placeholder: '手动补填群号', 'aria-label': '手动补填群号', value: manualGroup, disabled: disabledForm, onChange: (event) => setManualGroup(event.target.value), onKeyDown: (event) => { if (event.key === 'Enter') { event.preventDefault(); addManualGroup(); } } }),
                    h('button', { type: 'button', className: 'qqbot-btn qqbot-btn-small', disabled: disabledForm, onClick: addManualGroup }, '添加群号'),
                  ),
                ),
                state.groups.length > 0 ? h('div', { className: 'qqbot-group-tools' },
                  h('input', { className: 'qqbot-input qqbot-group-search', type: 'search', placeholder: '搜索群名或群号', 'aria-label': '搜索群名或群号', value: groupSearch, onChange: (event) => setGroupSearch(event.target.value) }),
                  h('label', { className: 'qqbot-check' }, h('input', { type: 'checkbox', checked: onlySelected, onChange: (event) => setOnlySelected(event.target.checked) }), '仅看已选'),
                  h('span', { className: 'qqbot-hint' }, `${visibleGroups.length} / ${state.groups.length} 群`),
                ) : null,
                visibleGroups.length > 0 ? h('div', { className: 'qqbot-group-list', role: 'group', 'aria-label': '机器人已加入的群' },
                  visibleGroups.map((group) => {
                    const checked = draft.activeGroups.includes(group.groupId);
                    return h('label', { key: group.groupId, className: `qqbot-group-option${checked ? ' is-checked' : ''}` },
                      h('input', { type: 'checkbox', checked, disabled: disabledForm, onChange: () => toggleGroup(group.groupId) }),
                      h('span', { className: 'qqbot-group-copy' },
                        h('strong', null, group.groupName || `群 ${group.groupId}`),
                        h('small', null, `${group.groupId}${group.memberCount !== null ? ` · ${group.memberCount}${group.maxMemberCount ? ` / ${group.maxMemberCount}` : ''} 人` : ''}`),
                      ),
                    );
                  }),
                ) : h('div', { className: 'qqbot-empty-inline' }, state.groups.length > 0 ? '没有匹配的群。可清空搜索或取消“仅看已选”。' : '还没有从 NapCat 读取群列表。可以在准备好网关后点击上方按钮，也可以直接手动补填群号。'),
                h('div', { className: 'qqbot-selected-head' }, h('span', null, '已选活跃群'), h('span', { className: 'qqbot-count-pill' }, String(draft.activeGroups.length))),
                draft.activeGroups.length > 0 ? h('div', { className: 'qqbot-chips' },
                  draft.activeGroups.map((id) => h('span', { key: id, className: `qqbot-chip qqbot-chip-removable${catalogIds.has(id) ? '' : ' is-manual'}` },
                    h('span', null, `${groupLabel(id)}${catalogIds.has(id) && groupLabel(id) !== id ? ` · ${id}` : ''}${catalogIds.has(id) ? '' : ' · 手动'}`),
                    h('button', { type: 'button', className: 'qqbot-chip-remove', disabled: disabledForm, onClick: () => toggleGroup(id), 'aria-label': `移除活跃群 ${groupLabel(id)}`, title: '从草稿中移除' }, '×'),
                  )),
                ) : h('div', { className: 'qqbot-empty-inline qqbot-empty-warn' }, '尚未选择任何活跃群。可以保存草稿，但启动前至少需要一个活跃群。'),
                h('div', { className: 'qqbot-hint qqbot-danger-hint' }, '从已保存的活跃列表中移出群并保存，会立即停止处理并永久删除该群的原文、长期摘要、好感度、个人记忆、情绪状态与本群角色事件记忆；换机器人账号不会清空旧账号记忆，但新账号无法读取。'),
              ),

              h(RoleMemoryPanel, { key:'role-'+saved.botQQ+'-'+relationshipEpoch, state, draft, patchDraft, disabledForm, notify, hidden:activeTab!=='memory' }),
              h(Section, { index: 6, hidden: activeTab !== 'memory', title: '长期记忆', description: '每个机器人账号下的每个群独立保存：近期原文保留窗口为 7 天、目标 200 条；累计到 220 条时批量整理超出的旧原文，过期原文仍独立整理；整理期间或失败时可能暂存更多原文。更早内容由机器人当前选用的模型整理成长期摘要。记忆仅保存在本机，不做额外磁盘加密。' },
                state.memory.length === 0 ? h('div', { className: 'qqbot-empty-inline' }, '当前机器人账号还没有群聊记忆。启动后只会在活跃群里积累，停机期间的消息不会补记。') : h('div', { className: 'qqbot-memory-list' },
                  state.memory.map((item) => {
                    const detail = expanded[item.groupId];
                    const open = detail?.account === state.config.botQQ;
                    const stale = open && detail.updatedAt !== item.summaryUpdatedAt;
                    return h('div', { key: item.groupId, className: `qqbot-memory-item${item.warning ? ' has-warning' : ''}` },
                      h('div', { className: 'qqbot-memory-head' },
                        h('div', { className: 'qqbot-memory-title' },
                          h('strong', null, groupLabel(item.groupId)),
                          h('small', null, `${item.groupId}${item.active ? '' : ' · 已不在活跃列表'}`),
                        ),
                        h('div', { className: 'qqbot-memory-actions' },
                          h('button', { type: 'button', className: 'qqbot-btn qqbot-btn-small', disabled: busy === `detail-${item.groupId}` || busy === 'modal', 'aria-expanded': open && !stale, onClick: () => void toggleSummary(item.groupId) }, busy === `detail-${item.groupId}` ? '读取中…' : stale ? '重新读取摘要' : open ? '收起摘要' : '查看摘要'),
                          h('button', { type: 'button', className: 'qqbot-btn qqbot-btn-small qqbot-btn-danger-ghost', disabled: busy === 'modal', onClick: () => setModal({ title: '清空该群长期记忆？', message: `将永久删除「${groupLabel(item.groupId)}」的 ${item.rawCount} 条近期原文、全部长期摘要、好感度、个人记忆、情绪状态与本群角色事件记忆，无法恢复。机器人仍可继续在这个群聊天，但会从空白记忆重新开始。`, confirmLabel: '永久清空该群记忆', danger: true, action: 'clearGroup', groupId: item.groupId }) }, '清空该群'),
                        ),
                      ),
                      h('div', { className: 'qqbot-memory-stats' },
                        h('span', { className: `qqbot-stat${item.rawCount >= memoryTrigger ? ' is-over' : ''}` }, h('b', null, item.rawCount), ' 条原文', h('small', null, ` / 目标 ${memoryTarget}`)),
                        !item.summarizing && !item.warning && item.rawCount >= memoryTarget && item.rawCount < memoryTrigger ? h('span', { className: 'qqbot-badge-neutral' }, `再累积 ${memoryTrigger - item.rawCount} 条触发批量整理`) : null,
                        h('span', { className: 'qqbot-stat' }, h('b', null, item.summaryChars), ' 字摘要'),
                        h('span', { className: 'qqbot-stat-muted' }, '摘要更新：', formatShortTime(item.summaryUpdatedAt)),
                        item.summarizing ? h('span', { className: 'qqbot-badge-info' }, '正在整理记忆…') : null,
                      ),
                      item.warning ? h('div', { className: 'qqbot-memory-warning', role: 'status' }, `记忆整理失败：${item.warning.message}。当前 ${item.rawCount} 条原文已保留。${item.retryAt ? `最早重试时间：${formatTime(item.retryAt)}（收到消息或定时检查时重试）。` : '稍后会自动再试。'}`) : null,
                      open ? h('div', { className: 'qqbot-summary-box' },
                        h('div', { className: 'qqbot-summary-label' }, '模型整理的长期摘要（仅供参考）'),
                        h('div', { className: 'qqbot-summary-text' }, stale ? '摘要已更新，点击“重新读取摘要”查看最新版本。' : detail.text),
                      ) : null,
                    );
                  }),
                ),
                state.memory.length > 0 ? h('div', { className: 'qqbot-memory-footer' },
                  h('span', { className: 'qqbot-hint' }, '清空只影响当前机器人账号；其他账号的隔离记忆不会被读取或修改。'),
                  h('button', { type: 'button', className: 'qqbot-btn qqbot-btn-danger-ghost', disabled: busy === 'modal', onClick: () => setModal({ title: '清空当前账号的全部群记忆？', message: `将永久删除机器人 ${state.config.botQQ} 在所有群里的原文、长期摘要、好感度、个人记忆、情绪状态与角色事件记忆，无法恢复。保存的账号、群列表、人设和运行配置不受影响。`, confirmLabel: '永久清空全部记忆', danger: true, action: 'clearAll' }) }, '清空当前账号全部记忆'),
                ) : null,
              ),

              h(AffectionPanel, { key:'aff-'+saved.botQQ+'-'+relationshipEpoch, state, draft, patchDraft, disabledForm, notify, hidden: activeTab !== 'relationships' }),
              h(MoodPanel, { state, draft, patchDraft, disabledForm, hidden: activeTab !== 'relationships' }),
              h(PersonalMemoryPanel, { key:'personal-'+saved.botQQ+'-'+relationshipEpoch, state, draft, patchDraft, disabledForm, notify, hidden: activeTab !== 'relationships' }),
              h(VisionPanel, { state, draft, patchDraft, disabledForm, modelGroups, hidden: activeTab !== 'memory' }),

              h('div', { className: 'qqbot-savebar' },
                h('div', { className: 'qqbot-saveinfo' },
                  dirty ? h('span', { className: 'qqbot-dirty' }, '有尚未保存的修改') : h('span', { className: 'qqbot-clean' }, '当前显示的是已保存配置'),
                  saveError ? h('div', { id: 'qqbot-save-error', className: 'qqbot-save-error', role: 'alert' }, `保存失败：${saveError.message}`) : null,
                ),
                h('div', { className: 'qqbot-save-actions' },
                  dirty ? h('button', { type: 'button', className: 'qqbot-btn qqbot-btn-ghost', disabled: disabledForm, onClick: () => { setDraft(fromConfig(state.config)); setRelationshipEpoch(n=>n+1); setTokenInput(''); setClearToken(false); setSaveError(null); dirtyRef.current = false; setDirty(false); } }, '放弃修改') : null,
                  h('button', { type: 'button', className: 'qqbot-btn qqbot-btn-primary qqbot-btn-save', disabled: disabledForm || !dirty, onClick: () => void handleSave(false) }, busy === 'save' ? '正在保存并确认写入…' : '保存配置'),
                ),
              ),
            ),
          ),
          toast ? h('div', { className: `qqbot-toast qqbot-toast-${toast.kind}`, role: toast.kind === 'error' ? 'alert' : 'status', 'aria-live': 'polite' },
            h('span', { className: 'qqbot-toast-icon', 'aria-hidden': true }, toast.kind === 'success' ? '✓' : toast.kind === 'error' ? '!' : 'i'),
            h('span', { className: 'qqbot-toast-text' }, toast.message),
            h('button', { type: 'button', className: 'qqbot-toast-close', 'aria-label': '关闭提示', onClick: () => setToast(null) }, '×'),
          ) : null,
          modal ? h('div', { className: 'qqbot-modal-backdrop' },
            h('div', { className: 'qqbot-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'qqbot-modal-title', 'aria-describedby': 'qqbot-modal-desc' },
              h('h3', { id: 'qqbot-modal-title', className: 'qqbot-modal-title' }, modal.title),
              h('p', { id: 'qqbot-modal-desc', className: 'qqbot-modal-text' }, modal.message),
              modal.groups?.length ? h('div', { className: 'qqbot-modal-groups' }, modal.groups.map((id) => h('span', { key: id, className: 'qqbot-chip' }, groupLabel(id)))) : null,
              h('div', { className: 'qqbot-modal-actions' },
                h('button', { ref: modalCancelRef, type: 'button', className: 'qqbot-btn qqbot-btn-secondary', disabled: busy === 'modal', onClick: () => setModal(null) }, '取消'),
                h('button', { type: 'button', className: `qqbot-btn ${modal.danger ? 'qqbot-btn-danger' : 'qqbot-btn-primary'}`, disabled: busy === 'modal' || busy === 'save', onClick: confirmModal }, busy === 'modal' ? '正在处理…' : modal.confirmLabel),
              ),
            ),
          ) : null,
        ),
      );
    }

    const STYLES = `
.qqbot-root{box-sizing:border-box;height:100%;width:100%;overflow:auto;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:inherit;font-size:14px;line-height:1.55;scrollbar-width:thin}
.qqbot-root *,.qqbot-root *::before,.qqbot-root *::after{box-sizing:border-box}
.qqbot-root [hidden]{display:none!important}
.qqbot-shell{max-width:1160px;margin:0 auto;padding:30px 30px 88px}
.qqbot-center{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:12px}
.qqbot-empty-icon{width:68px;height:68px;border-radius:20px;display:grid;place-items:center;color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 13%,transparent);border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 28%,var(--dsw-alias-border-l1))}
.qqbot-header{display:flex;align-items:flex-start;justify-content:space-between;gap:20px;margin-bottom:22px}
.qqbot-title-wrap{display:flex;align-items:center;gap:15px;min-width:0}
.qqbot-logo{width:54px;height:54px;flex:0 0 54px;border-radius:17px;display:grid;place-items:center;color:var(--dsw-alias-bg-base);background:var(--dsw-alias-brand-primary);box-shadow:0 8px 22px color-mix(in srgb,var(--dsw-alias-brand-primary) 26%,transparent)}
.qqbot-eyebrow{font-size:10.5px;font-weight:700;letter-spacing:.15em;color:var(--dsw-alias-brand-primary);margin-bottom:3px}
.qqbot-title{font-size:25px;line-height:1.3;font-weight:700;letter-spacing:-.02em;margin:0}
.qqbot-subtitle{font-size:13.5px;color:var(--dsw-alias-label-secondary);margin:4px 0 0}
.qqbot-status{display:inline-flex;align-items:center;gap:8px;flex:0 0 auto;margin-top:9px;padding:6px 13px;border-radius:999px;font-size:12.5px;font-weight:650;white-space:nowrap;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.qqbot-status-dot{width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-state-idle-primary)}
.qqbot-status-running{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 32%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 11%,var(--dsw-alias-bg-layer-1))}
.qqbot-status-running .qqbot-status-dot{background:var(--dsw-alias-state-success-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-success-primary) 20%,transparent)}
.qqbot-status-connecting{color:var(--dsw-alias-state-warn-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 32%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 10%,var(--dsw-alias-bg-layer-1))}
.qqbot-status-connecting .qqbot-status-dot{background:var(--dsw-alias-state-warn-primary)}
.qqbot-status-error{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 32%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,var(--dsw-alias-bg-layer-1))}
.qqbot-status-error .qqbot-status-dot{background:var(--dsw-alias-state-error-primary)}
.qqbot-runtime-card{display:flex;align-items:center;justify-content:space-between;gap:18px;padding:17px 20px;margin-bottom:18px;border-radius:15px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.qqbot-runtime-info{min-width:0}
.qqbot-runtime-line{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:14px;margin-bottom:5px}
.qqbot-runtime-meta{display:flex;flex-wrap:wrap;align-items:center;gap:7px;color:var(--dsw-alias-label-secondary);font-size:12.5px}
.qqbot-runtime-meta b{font-weight:550;color:var(--dsw-alias-label-primary)}
.qqbot-sep{opacity:.5}
.qqbot-runtime-actions{flex:0 0 auto}

.qqbot-aff-toggle{display:flex;align-items:center;gap:10px;font-size:14px;font-weight:600;flex-wrap:wrap}
.qqbot-aff-toggle input{width:17px;height:17px;accent-color:#cf7890}
.qqbot-aff-legend{display:flex;flex-wrap:wrap;gap:7px;margin:10px 0}
.qqbot-aff-legend span{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:6px 9px;font-size:12px}
.qqbot-aff-tools{display:grid;gap:8px;margin:14px 0}.qqbot-aff-search{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.qqbot-aff-search input{flex:1;min-width:min(160px,100%)}.qqbot-aff-list{display:grid;gap:8px}
.qqbot-aff-member{display:flex;flex-wrap:wrap;align-items:center;gap:12px;padding:11px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-base)}
.qqbot-aff-person{display:flex;flex-direction:column;gap:3px;flex:1;min-width:min(160px,100%);overflow-wrap:anywhere}
.qqbot-aff-person small,.qqbot-aff-score span{color:var(--dsw-alias-label-secondary);font-size:12px}
.qqbot-aff-score{flex:0 1 150px;min-width:125px}.qqbot-aff-track{height:6px;background:var(--dsw-alias-border-l1);border-radius:6px;overflow:hidden;margin-top:5px}.qqbot-aff-track div{height:100%;border-radius:6px}
.qqbot-aff-edit,.qqbot-aff-pager{display:flex;gap:7px;flex-wrap:wrap;align-items:center}.qqbot-aff-edit input{width:78px}.qqbot-aff-pager{justify-content:flex-end}

.qqbot-usage-card{padding:17px 20px;margin-bottom:18px;border-radius:15px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.qqbot-usage-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px;flex-wrap:wrap}
.qqbot-usage-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(132px,100%),1fr));gap:8px}
.qqbot-usage-stat{padding:10px 12px;border-radius:10px;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);display:flex;flex-direction:column;gap:4px;min-width:0}
.qqbot-usage-stat span{color:var(--dsw-alias-label-secondary);font-size:12px}
.qqbot-usage-stat strong{font-size:20px;font-weight:650;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.qqbot-usage-groups{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(245px,100%),1fr));gap:8px;padding-bottom:12px}
.qqbot-usage-group{display:flex;flex-direction:column;gap:3px;font-size:12px;padding:10px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;overflow-wrap:anywhere}
.qqbot-usage-group small,.qqbot-usage-group span{color:var(--dsw-alias-label-secondary)}
.qqbot-group-search{flex:1 1 180px;width:auto;min-width:0}
.qqbot-alert{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:15px 17px;margin-bottom:18px;border-radius:13px;color:var(--dsw-alias-state-error-primary);border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 34%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 9%,var(--dsw-alias-bg-layer-1))}
.qqbot-alert-body{min-width:0;flex:1}
.qqbot-alert strong{display:block;font-size:13.5px;margin-bottom:2px}
.qqbot-alert p{margin:0;font-size:13px;color:var(--dsw-alias-label-primary);word-break:break-word}
.qqbot-alert small{display:block;font-size:11.5px;margin-top:5px;opacity:.8}
.qqbot-nav{position:sticky;top:0;z-index:4;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px;padding:7px;margin:0 0 16px;border:1px solid var(--dsw-alias-border-l1);border-radius:14px;background:var(--dsw-alias-bg-overlay);backdrop-filter:blur(12px);box-shadow:0 8px 18px color-mix(in srgb,var(--dsw-alias-bg-base) 62%,transparent)}
.qqbot-nav-item{min-width:0;text-align:left;padding:9px 11px;border:1px solid transparent;border-radius:9px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;display:flex;flex-direction:column;gap:2px;font:inherit}
.qqbot-nav-item strong{font-size:13px;line-height:1.35;white-space:nowrap}
.qqbot-nav-item small{font-size:10.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.qqbot-nav-item:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.qqbot-nav-item.is-current{color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,var(--dsw-alias-bg-layer-1));border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 25%,var(--dsw-alias-border-l1))}
.qqbot-overview{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(135px,100%),1fr));gap:9px;margin-bottom:18px}
.qqbot-overview-card{display:flex;flex-direction:column;gap:4px;text-align:left;min-width:0;padding:14px;border:1px solid var(--dsw-alias-border-l1);border-radius:13px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;cursor:pointer}
.qqbot-overview-card small,.qqbot-overview-card span{font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.qqbot-overview-card strong{font-size:14px}.qqbot-overview-card:hover{border-color:var(--dsw-alias-brand-primary)}
.qqbot-feature-toggle{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:12px;border:1px solid var(--dsw-alias-border-l1);border-radius:11px;background:var(--dsw-alias-bg-base)}
.qqbot-feature-toggle input{width:17px;height:17px;accent-color:var(--dsw-alias-brand-primary)}
.qqbot-mood-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(230px,100%),1fr));gap:10px}
.qqbot-mood-card,.qqbot-person-card{display:flex;flex-direction:column;gap:9px;padding:14px;border:1px solid var(--dsw-alias-border-l1);border-radius:13px;background:var(--dsw-alias-bg-base)}
.qqbot-mood-head,.qqbot-person-card-head{display:flex;align-items:flex-start;justify-content:space-between;flex-wrap:wrap;gap:8px}
.qqbot-mood-head strong,.qqbot-person-card-head strong{overflow-wrap:anywhere}
.qqbot-mood-value{font-size:24px;font-weight:700;font-variant-numeric:tabular-nums}
.qqbot-mood-track{height:7px;background:var(--dsw-alias-border-l1);border-radius:5px;overflow:hidden}.qqbot-mood-track>div{height:100%;background:var(--dsw-alias-brand-primary);border-radius:5px}
.qqbot-person-list{display:grid;gap:9px}.qqbot-person-entry{padding:9px 10px;border-radius:9px;background:var(--dsw-alias-bg-layer-2);display:flex;align-items:flex-start;justify-content:space-between;gap:8px;flex-wrap:wrap}
.qqbot-person-entry-body{flex:1;min-width:min(160px,100%);overflow-wrap:anywhere}.qqbot-person-entry strong{font-size:12px}.qqbot-person-entry p{margin:2px 0;font-size:13px}
.qqbot-person-actions{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.qqbot-person-editor{display:grid;grid-template-columns:minmax(80px,120px) minmax(0,1fr);gap:7px;align-items:center}.qqbot-person-editor .qqbot-person-actions{grid-column:1/-1;justify-content:flex-end}
.qqbot-confirm-inline{display:flex;gap:8px;align-items:center;flex-wrap:wrap;border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 35%,var(--dsw-alias-border-l1));border-radius:9px;padding:10px}
.qqbot-form{display:flex;flex-direction:column;gap:16px}
.qqbot-card{border:1px solid var(--dsw-alias-border-l1);border-radius:16px;background:var(--dsw-alias-bg-layer-1);padding:22px 24px 24px}
.qqbot-section-head{display:flex;align-items:flex-start;gap:12px;margin-bottom:19px}
.qqbot-step{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;min-width:34px;height:25px;padding:0 8px;border-radius:8px;font-size:11px;font-weight:700;letter-spacing:.05em;color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 11%,transparent);border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 20%,var(--dsw-alias-border-l1))}
.qqbot-section-title{font-size:16px;font-weight:680;line-height:1.45;margin:0}
.qqbot-section-desc{font-size:12.5px;color:var(--dsw-alias-label-secondary);margin:3px 0 0}
.qqbot-section-body{display:flex;flex-direction:column;gap:16px}
.qqbot-grid{display:grid;gap:16px}
.qqbot-grid-3{grid-template-columns:repeat(3,minmax(0,1fr))}
.qqbot-grid-2{grid-template-columns:repeat(2,minmax(0,1fr))}
.qqbot-field{display:flex;flex-direction:column;gap:6px;min-width:0}
.qqbot-field-wide{grid-column:1 / -1}
.qqbot-label{display:block;font-size:12.5px;font-weight:600;color:var(--dsw-alias-label-primary)}
.qqbot-label-row{display:inline-flex;align-items:center;gap:7px}
.qqbot-input{width:100%;min-width:0;font:inherit;font-size:13.5px;line-height:1.5;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);border-radius:9px;padding:9px 11px;outline:none;transition:border-color .15s ease,box-shadow .15s ease;appearance:auto}
.qqbot-input::placeholder{color:var(--dsw-alias-label-secondary);opacity:.66}
.qqbot-input:hover:not(:disabled){border-color:var(--dsw-alias-border-l2)}
.qqbot-input:focus{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 16%,transparent)}
.qqbot-input:disabled{opacity:.6;cursor:not-allowed}
.qqbot-input.is-error{border-color:var(--dsw-alias-state-error-primary);box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-state-error-primary) 13%,transparent)}
.qqbot-textarea{display:block;resize:vertical;min-height:154px;line-height:1.65}
.qqbot-counter{font-size:11px;text-align:right;color:var(--dsw-alias-label-secondary);margin-top:-2px}
.qqbot-hint{font-size:11.75px;line-height:1.55;color:var(--dsw-alias-label-secondary)}
.qqbot-persona-guide{border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-base);padding:0 12px}
.qqbot-persona-guide summary{cursor:pointer;padding:9px 0;font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary);user-select:none}
.qqbot-persona-guide summary:hover{color:var(--dsw-alias-brand-primary)}
.qqbot-persona-guide summary:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;border-radius:4px}
.qqbot-persona-guide-body{display:flex;flex-direction:column;gap:9px;padding:0 0 12px;font-size:12px;line-height:1.65;color:var(--dsw-alias-label-secondary)}
.qqbot-persona-guide-body ol{margin:0;padding-left:19px;display:flex;flex-direction:column;gap:3px}
.qqbot-persona-guide-body p{margin:0}
.qqbot-persona-sample{margin:0;padding:10px 12px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);font:inherit;font-size:12px;line-height:1.7;white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-label-primary)}
.qqbot-persona-guide-actions{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
.qqbot-names{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.2fr);gap:18px;align-items:start}
.qqbot-alias-block{display:flex;flex-direction:column;gap:7px;min-width:0}
.qqbot-alias-block>.qqbot-btn{align-self:flex-start}
.qqbot-alias-row{display:flex;gap:6px;align-items:center}
.qqbot-btn{font:inherit;font-size:13px;font-weight:600;line-height:1.4;border-radius:9px;border:1px solid transparent;padding:9px 15px;cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;justify-content:center;gap:6px;transition:filter .15s ease,opacity .15s ease,border-color .15s ease,background .15s ease}
.qqbot-btn:hover:not(:disabled){filter:brightness(1.06)}
.qqbot-btn:focus-visible,.qqbot-input:focus-visible,.qqbot-root button:focus-visible,.qqbot-root input:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.qqbot-btn:disabled{opacity:.5;cursor:not-allowed}
.qqbot-btn-primary{color:var(--dsw-alias-bg-base);background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
.qqbot-btn-secondary{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l1)}
.qqbot-btn-secondary:hover:not(:disabled){border-color:var(--dsw-alias-border-l2)}
.qqbot-btn-ghost{color:var(--dsw-alias-label-secondary);background:transparent;border-color:transparent}
.qqbot-btn-ghost:hover:not(:disabled){color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);filter:none}
.qqbot-btn-small{padding:6px 11px;font-size:12px;border-radius:8px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l1)}
.qqbot-btn-danger{color:var(--dsw-alias-bg-base);background:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.qqbot-btn-danger-ghost{color:var(--dsw-alias-state-error-primary);background:transparent;border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 28%,transparent)}
.qqbot-btn-danger-ghost:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 9%,transparent);filter:none}
.qqbot-icon-btn{padding:6px 10px;font-size:17px;line-height:1.1}
.qqbot-clear-token{margin-top:3px;color:var(--dsw-alias-label-secondary);font-size:12px}
.qqbot-check{display:flex;align-items:center;gap:7px;cursor:pointer;user-select:none}
.qqbot-check input,.qqbot-group-option input{accent-color:var(--dsw-alias-brand-primary);width:15px;height:15px;flex:0 0 auto;cursor:pointer}
.qqbot-check input:disabled,.qqbot-group-option input:disabled{cursor:not-allowed}
.qqbot-badge-success,.qqbot-badge-neutral,.qqbot-badge-info{display:inline-flex;align-items:center;font-size:10.5px;font-weight:650;padding:1px 7px;border-radius:999px;line-height:1.65;white-space:nowrap}
.qqbot-badge-success{color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent)}
.qqbot-badge-neutral{color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2)}
.qqbot-badge-info{color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 11%,transparent)}
.qqbot-unit-input{position:relative;display:flex;align-items:center}
.qqbot-unit-input .qqbot-input{padding-right:66px}
.qqbot-unit{position:absolute;right:11px;font-size:12px;color:var(--dsw-alias-label-secondary);pointer-events:none}
.qqbot-note{display:flex;align-items:flex-start;gap:9px;padding:10px 12px;border-radius:10px;background:var(--dsw-alias-bg-layer-2);font-size:12px;color:var(--dsw-alias-label-secondary)}
.qqbot-note-mark{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;flex:0 0 auto;margin-top:1px;border-radius:50%;font-size:10.5px;font-weight:700;font-style:normal;color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 13%,transparent)}
.qqbot-group-tools{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.qqbot-manual-group{display:flex;align-items:center;gap:7px;flex:1 1 230px;max-width:330px}
.qqbot-manual-group .qqbot-input{padding-top:7px;padding-bottom:7px}
.qqbot-group-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(245px,1fr));gap:9px}
.qqbot-group-option{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:11px;background:var(--dsw-alias-bg-base);cursor:pointer;transition:border-color .15s ease,background .15s ease}
.qqbot-group-option:hover{border-color:var(--dsw-alias-border-l2)}
.qqbot-group-option.is-checked{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 54%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 7%,var(--dsw-alias-bg-base))}
.qqbot-group-copy{display:flex;flex-direction:column;gap:1px;min-width:0}
.qqbot-group-copy strong{font-size:12.8px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.qqbot-group-copy small{font-size:11px;color:var(--dsw-alias-label-secondary)}
.qqbot-empty-inline{padding:13px 14px;border:1px dashed var(--dsw-alias-border-l2);border-radius:11px;color:var(--dsw-alias-label-secondary);font-size:12.5px;background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 48%,transparent)}
.qqbot-empty-warn{color:var(--dsw-alias-state-warn-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 35%,var(--dsw-alias-border-l2));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 7%,transparent)}
.qqbot-selected-head{display:flex;align-items:center;gap:8px;font-size:12.5px;font-weight:600;margin-top:1px}
.qqbot-count-pill{display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:20px;padding:0 6px;border-radius:999px;font-size:11px;font-weight:650;color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 11%,transparent)}
.qqbot-chips{display:flex;flex-wrap:wrap;gap:7px}
.qqbot-chip{display:inline-flex;align-items:center;gap:5px;max-width:100%;padding:3px 9px;border-radius:999px;font-size:11.5px;line-height:1.6;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1)}
.qqbot-chip-removable{padding-right:3px;color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 7%,var(--dsw-alias-bg-layer-2))}
.qqbot-chip-removable.is-manual{border-style:dashed}
.qqbot-chip-remove{border:0;background:transparent;color:var(--dsw-alias-label-secondary);font-size:15px;line-height:1;width:20px;height:20px;border-radius:50%;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0}
.qqbot-chip-remove:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent);color:var(--dsw-alias-state-error-primary)}
.qqbot-chip-remove:disabled{opacity:.4;cursor:not-allowed}
.qqbot-danger-hint{padding-left:2px}
.qqbot-memory-list{display:flex;flex-direction:column;gap:10px}
.qqbot-memory-item{padding:13px 14px;border-radius:12px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base)}
.qqbot-memory-item.has-warning{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 43%,var(--dsw-alias-border-l1))}
.qqbot-memory-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.qqbot-memory-title{display:flex;flex-direction:column;min-width:0;gap:1px}
.qqbot-memory-title strong{font-size:13.5px;font-weight:650;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.qqbot-memory-title small{font-size:11px;color:var(--dsw-alias-label-secondary)}
.qqbot-memory-actions{display:flex;gap:6px;flex:0 0 auto;flex-wrap:wrap;justify-content:flex-end}
.qqbot-memory-stats{display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px;margin-top:9px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.qqbot-stat b{color:var(--dsw-alias-label-primary);font-weight:650}
.qqbot-stat small{font-size:11px;opacity:.8}
.qqbot-stat.is-over b{color:var(--dsw-alias-state-warn-primary)}
.qqbot-stat-muted{font-size:11.5px}
.qqbot-memory-warning{margin-top:9px;padding:8px 10px;border-radius:8px;font-size:12px;color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 9%,transparent);border:1px solid color-mix(in srgb,var(--dsw-alias-state-warn-primary) 24%,transparent);word-break:break-word}
.qqbot-summary-box{margin-top:11px;border-top:1px solid var(--dsw-alias-border-l1);padding-top:11px}
.qqbot-summary-label{font-size:11px;font-weight:650;letter-spacing:.03em;color:var(--dsw-alias-label-secondary);margin-bottom:6px}
.qqbot-summary-text{white-space:pre-wrap;word-break:break-word;font-size:12.8px;line-height:1.75;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);padding:11px 12px;border-radius:9px;max-height:300px;overflow:auto}
.qqbot-memory-footer{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
.qqbot-savebar{position:sticky;bottom:0;z-index:5;display:flex;align-items:center;justify-content:space-between;gap:18px;padding:14px 18px;border-radius:14px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-overlay);box-shadow:0 -8px 26px color-mix(in srgb,var(--dsw-alias-bg-base) 72%,transparent);backdrop-filter:blur(12px)}
.qqbot-saveinfo{display:flex;flex-direction:column;gap:3px;min-width:0}
.qqbot-dirty{font-size:12.5px;font-weight:600;color:var(--dsw-alias-state-warn-primary)}
.qqbot-dirty::before{content:"";display:inline-block;width:6px;height:6px;margin-right:7px;border-radius:50%;background:var(--dsw-alias-state-warn-primary);vertical-align:1px}
.qqbot-clean{font-size:12px;color:var(--dsw-alias-label-secondary)}
.qqbot-save-error{font-size:12px;color:var(--dsw-alias-state-error-primary);word-break:break-word}
.qqbot-save-actions{display:flex;align-items:center;gap:6px;flex:0 0 auto}
.qqbot-btn-save{min-width:122px}
.qqbot-muted{color:var(--dsw-alias-label-secondary);font-size:13px}
.qqbot-toast{position:fixed;left:50%;top:14px;transform:translateX(-50%);width:max-content;z-index:50;display:flex;align-items:flex-start;gap:10px;max-width:min(540px,calc(100vw - 32px));padding:12px 12px 12px 13px;border-radius:12px;font-size:13px;line-height:1.55;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l2);box-shadow:0 14px 38px color-mix(in srgb,var(--dsw-alias-bg-base) 55%,transparent);animation:qqbot-toast-in .18s ease-out}
.qqbot-toast-success{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 38%,var(--dsw-alias-border-l2))}
.qqbot-toast-error{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 42%,var(--dsw-alias-border-l2))}
.qqbot-toast-icon{width:19px;height:19px;flex:0 0 19px;display:inline-flex;align-items:center;justify-content:center;margin-top:1px;border-radius:50%;font-size:11px;font-weight:700;color:var(--dsw-alias-bg-base);background:var(--dsw-alias-brand-primary)}
.qqbot-toast-success .qqbot-toast-icon{background:var(--dsw-alias-state-success-primary)}
.qqbot-toast-error .qqbot-toast-icon{background:var(--dsw-alias-state-error-primary)}
.qqbot-toast-text{flex:1;min-width:0;word-break:break-word}
.qqbot-toast-close{border:0;background:transparent;color:var(--dsw-alias-label-secondary);font-size:17px;line-height:1;cursor:pointer;padding:1px 3px;border-radius:5px}
.qqbot-toast-close:hover{color:var(--dsw-alias-label-primary)}
.qqbot-modal-backdrop{position:fixed;inset:0;z-index:40;display:flex;align-items:center;justify-content:center;padding:24px;background:color-mix(in srgb,var(--dsw-alias-bg-base) 68%,transparent);backdrop-filter:blur(3px)}
.qqbot-modal{width:min(470px,100%);padding:22px 22px 18px;border-radius:16px;background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l2);box-shadow:0 24px 64px color-mix(in srgb,var(--dsw-alias-bg-base) 45%,transparent);animation:qqbot-modal-in .16s ease-out}
.qqbot-modal-title{font-size:16.5px;font-weight:700;line-height:1.4;margin:0 0 8px}
.qqbot-modal-text{margin:0;font-size:13px;line-height:1.7;color:var(--dsw-alias-label-secondary);word-break:break-word}
.qqbot-modal-groups{display:flex;flex-wrap:wrap;gap:6px;margin-top:11px}
.qqbot-modal-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:19px}
@keyframes qqbot-toast-in{from{opacity:0;transform:translate(-50%,-6px)}to{opacity:1;transform:translate(-50%,0)}}
@keyframes qqbot-modal-in{from{opacity:0;transform:translateY(5px) scale(.985)}to{opacity:1;transform:translateY(0) scale(1)}}
@media (max-width:820px){.qqbot-nav{grid-template-columns:repeat(3,minmax(0,1fr))}.qqbot-nav-item small{display:none}.qqbot-shell{padding:22px 18px 84px}.qqbot-grid-3,.qqbot-grid-2{grid-template-columns:1fr}.qqbot-names{grid-template-columns:1fr}.qqbot-runtime-card{align-items:flex-start;flex-direction:column}.qqbot-runtime-actions{width:100%}.qqbot-runtime-actions .qqbot-btn{width:100%}.qqbot-savebar{align-items:stretch;flex-direction:column;gap:10px}.qqbot-save-actions{justify-content:flex-end}.qqbot-title{font-size:21px}.qqbot-memory-head{flex-direction:column}.qqbot-memory-actions{justify-content:flex-start}}
@media (max-width:560px){.qqbot-nav{grid-template-columns:repeat(2,minmax(0,1fr))}.qqbot-nav-item{padding:7px 9px}.qqbot-person-editor{grid-template-columns:1fr}.qqbot-overview{grid-template-columns:repeat(2,minmax(0,1fr))}.qqbot-header{flex-direction:column;gap:10px}.qqbot-status{margin-top:0}.qqbot-card{padding:18px 16px 19px}.qqbot-group-tools{align-items:stretch;flex-direction:column}.qqbot-manual-group{max-width:none;flex-basis:auto;width:100%}.qqbot-toast{top:10px;max-width:calc(100vw - 24px)}.qqbot-logo{width:46px;height:46px;flex-basis:46px;border-radius:14px}}
@media (prefers-reduced-motion:reduce){.qqbot-toast,.qqbot-modal{animation:none}.qqbot-input,.qqbot-btn{transition:none}}
`;

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 40, label: () => 'QQ群机器人',
        }, SidebarEntry));
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: PANEL_ID,
        }, Panel));
      },
    };
  },
});
