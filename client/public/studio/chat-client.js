(function(global){
 'use strict';
 const LIMITS=Object.freeze({conversations:20,versions:12,turns:60,images:3});
 const repairProgress='正在自动修正灯效…';
 const progressLabels={
  ai_request:'正在提交创作描述…',
  ai_receiving:'模型正在编排画面、节奏与转场…',
  ai_compile:'正在展开顶部与轴灯的动画帧…',
  ai_quality:'正在检查亮灯、循环衔接与修改范围…',
  ai_repair:repairProgress,
  ai_repair_request:repairProgress,
  ai_repair_receiving:repairProgress,
  ai_repair_compile:repairProgress,
  ai_repair_quality:repairProgress,
 };
 const copy=value=>JSON.parse(JSON.stringify(value));
 const uid=prefix=>prefix+'-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10);
 const now=()=>new Date().toISOString();
 function freeze(value){if(value&&typeof value==='object'&&!Object.isFrozen(value)){Object.freeze(value);Object.values(value).forEach(freeze);}return value;}
 function fresh(){const stamp=now();return {id:uid('chat'),title:'新对话',createdAt:stamp,updatedAt:stamp,draft:{brief:'',images:[],scope:'both',baseVersionId:null},turns:[],versions:[],selectedVersionId:null};}
 function selected(conversation){return conversation?.versions?.find(version=>version.id===conversation.selectedVersionId)||null;}
 function librarySource(conversation){const first=conversation?.versions?.[0];return first?.source==='library'?first:null;}
 function canGenerate(conversation){return !!conversation&&conversation.versions.length<LIMITS.versions&&conversation.turns.length+2<=LIMITS.turns;}
 function basePayload(version){
  if(!version)return {};
  const {id,name,description,palette,speed_ms,frames,keyframes,frame_count,stages,preview_brightness,ai}=version.design;
  const baseDesign=copy({id,name,description,palette,speed_ms,frames,keyframes,frame_count,stages,preview_brightness});
  return {baseDesign,...(version.source!=='library'&&ai?.recipe?{baseRecipe:copy(ai.recipe)}:{})};
 }
 function restoreConversations(value,M){
  if(!Array.isArray(value))return [];
  // Backend owns strict workspace validation. The UI never synthesizes unavailable results.
  return value.map(item=>{const c=copy(item);c.draft=c.draft||{brief:'',images:[],scope:'both',baseVersionId:null};c.turns=c.turns||[];c.versions=c.versions||[];c.versions.forEach(v=>{M.validate(v.design);freeze(v.design);});c.turns.forEach(t=>{if(t.status==='pending'){t.status='interrupted';t.text='上次创作在应用退出前未完成。描述与参考图已保留，可以重试。';}});if(!c.versions.some(v=>v.id===c.selectedVersionId))c.selectedVersionId=null;if(!c.versions.some(v=>v.id===c.draft.baseVersionId))c.draft.baseVersionId=null;return c;});
 }
 function create(options){
  const {$,api,native,state,M,keyboard,navigate,status,toast,onBusy,ai,saveWorkspace,onPreview,onSave}=options;
  let retryTarget=null,active=null,requestSequence=0,imageBusy=false,saving=false,preview=null,previewDesignId=null,comparePreviews=[];
  const el=id=>$(id),providerName=p=>global.StudioAI?.providerName(p)||'AI';
  const managed=global.STUDIO_WEB_EDITION===true;
  const floatingChat=document.documentElement.dataset.studioLayout==='floating-v2';
  const reducedMotion=floatingChat?global.matchMedia('(prefers-reduced-motion: reduce)'):null;
  const logPositions=new Map();
  let paintedConversation=null,paintedStatuses=new Map();
  function rememberLogPosition(log=el('conversationLog')){
   if(!floatingChat||!paintedConversation||!log.clientHeight)return;
   const offset=Math.max(0,log.scrollTop);
   logPositions.set(paintedConversation,{offset,follows:log.scrollHeight-log.clientHeight-offset<=24});
  }
  function restoreLogPosition(log=el('conversationLog')){
   if(!log.clientHeight)return;
   const position=floatingChat&&logPositions.get(paintedConversation);
   log.scrollTop=position&&!position.follows?position.offset:log.scrollHeight;
  }
  function markTurnArrival(article){
   article.setAttribute('data-turn-arrival','');
   const clear=()=>article.removeAttribute('data-turn-arrival');
   article.addEventListener('animationend',clear,{once:true});
   article.addEventListener('animationcancel',clear,{once:true});
  }
  function isSaved(version){return !!version?.savedDesignId&&state.designs.some(design=>design.id===version.savedDesignId);}
  function current(){return state.conversations.find(c=>c.id===state.activeConversationId)||null;}
  function busy(){return !!(state.aiBusy||(state.voiceBusy||state.miaoCallBusy)||state.executing||state.hardwareBusy||state.preparingSync||state.closing||saving||imageBusy);}
  function compositionBase(c){return c?.versions.find(v=>v.id===c.draft.baseVersionId)||null;}
  function reusableDraft(c){return !!c&&!c.turns.length&&!c.versions.length&&!c.draft.brief&&!c.draft.images.length&&c.draft.scope==='both';}
  function getComposition(){
   const c=current(),base=compositionBase(c);
   const canEdit=!!state.workspaceLoaded&&!busy()&&el('syncModal').hidden;
   return {base,source:librarySource(c),scope:c?.draft.scope||'both',
    canStart:canEdit&&(reusableDraft(c)||state.conversations.length<LIMITS.conversations)};
  }
  function notifyComposition(){global.StudioFloatingV2Tools?.compositionChanged?.(getComposition());}
  function announce(text,error=false){
   const statusLine=el('aiGenerationStatus');
   statusLine.hidden=false;statusLine.textContent=text;statusLine.classList.toggle('error',error);
   delete statusLine.dataset.connectionIssue;
  }
  function failure(error){return String(error?.message||error||'操作未完成').slice(0,1200);}
  function persist(){const promise=saveWorkspace?.();if(promise?.catch)promise.catch(error=>{status('会话保存失败，请导出当前灯效并重试');announce('本机保存未完成：'+failure(error),true);});return promise;}
  async function persistStrict(){try{await saveWorkspace?.({immediate:true,preserveStatus:true});return true;}catch(error){status('会话保存失败，内存中的结果仍可导出');announce('本机保存未完成：'+failure(error)+'。当前结果保留，可以导出 JSON。',true);return false;}}
  function closeHistory(focus=false){el('conversationHistory').hidden=true;el('conversationHistoryBtn').setAttribute('aria-expanded','false');if(focus)el('conversationHistoryBtn').focus?.();}
  function newConversation(){if(busy())return;miamiView='editor';const existing=current();if(existing&&!existing.turns.length&&!existing.versions.length&&!existing.draft.brief&&!existing.draft.images.length){closeHistory();el('creativeBrief').focus?.();return existing;}if(state.conversations.length>=LIMITS.conversations){toast('最多保留 20 个会话，请先导出需要的灯效，再删除旧会话。');return;}const c=fresh();retryTarget=null;state.conversations.push(c);state.activeConversationId=c.id;closeHistory();el('aiGenerationStatus').hidden=true;render();persist();el('creativeBrief').focus?.();return c;}
  async function startFromDesign(design,{trigger}={}){
   if(busy()||!state.workspaceLoaded||!el('syncModal').hidden)return false;
   const previous=current();
   const previousId=state.activeConversationId;
   const previousView=miamiView;
   const reusable=reusableDraft(previous);
   if(!reusable&&state.conversations.length>=LIMITS.conversations){
    toast('最多保留 20 个会话，请先导出需要的灯效，再删除旧会话。');
    return false;
   }
   let snapshot;
   try{snapshot=freeze(M.validate(copy(design)));}
   catch(error){toast('无法选择创作底稿：'+failure(error));return false;}
   if(snapshot.origin==='empty-preview')return false;
   const conversation=fresh();
   const version={id:uid('version'),label:'原作',source:'library',createdAt:conversation.createdAt,
    ...(state.designs.includes(design)?{savedDesignId:snapshot.id}:{}),design:snapshot};
   conversation.title=snapshot.name;
   conversation.versions.push(version);
   conversation.draft.baseVersionId=conversation.selectedVersionId=version.id;
   const index=reusable?state.conversations.indexOf(previous):state.conversations.length;
   saving=true;
   state.conversations[index]=conversation;
   state.activeConversationId=conversation.id;
   miamiView='editor';
   refresh();
   try{
    const result=await saveWorkspace?.({immediate:true,preserveStatus:true});
    if(result?.saved!==true)throw Error('工作区尚未就绪，请稍后重试。');
   }catch(error){
    if(reusable)state.conversations[index]=previous;
    else state.conversations.splice(index,1);
    state.activeConversationId=previousId;
    miamiView=previousView;
    render();
    toast('创作底稿未保存：'+failure(error));
    return false;
   }finally{saving=false;refresh();}
   retryTarget=null;
   closeHistory();
   el('aiGenerationStatus').hidden=true;
   render();
   navigate('create',{trigger});
   return true;
  }
  function switchConversation(id){if(busy())return false;const c=state.conversations.find(item=>item.id===id);if(!c)return false;miamiView='editor';state.activeConversationId=id;retryTarget=null;closeHistory();el('aiGenerationStatus').hidden=true;render();persist();return true;}
  function titleModel(model){const labels={'DeepSeek-Flash':'DeepSeek V4.1 Flash','MiniMax-M4':'M4','MiniMax-M3.1-Flash-Preview':'M3.1 Flash','MiniMax-M3':'M3','MiniMax-M2.7':'M2.7','deepseek-v4-flash-vision-exp':'Flash Vision'};return labels[model]||model||'尚未配置';}
  function renderHistory(){const holder=el('conversationList');holder.innerHTML='';const q=el('conversationSearch').value.trim().toLowerCase();const list=state.conversations.filter(c=>(c.title+' '+c.turns.map(t=>t.text).join(' ')).toLowerCase().includes(q)).slice().sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));
   if(!list.length){const p=document.createElement('p');p.textContent=q?'没有匹配的会话。':'还没有创作会话。';holder.appendChild(p);return;}
   list.forEach(c=>{const row=document.createElement('div');row.className='conversation-history-row';const b=document.createElement('button');b.className='conversation-history-item'+(c.id===state.activeConversationId?' selected':'');b.disabled=busy();const title=document.createElement('b');title.textContent=c.title;const meta=document.createElement('small');meta.textContent=c.versions.length+' 个版本 · '+new Date(c.updatedAt).toLocaleDateString('zh-CN');b.append(title,meta);b.onclick=()=>switchConversation(c.id);const remove=document.createElement('button');remove.className='icon-button';remove.textContent='×';remove.setAttribute('aria-label','删除会话 '+c.title);remove.disabled=busy();remove.onclick=()=>{if(busy())return;const accepted=typeof global.confirm!=='function'||global.confirm('删除会话「'+c.title+'」及其本机版本记录？\n已保存的作品和槽位草稿会保留。');if(!accepted)return;state.conversations=state.conversations.filter(item=>item!==c);options.onConversationDeleted?.(c);if(state.activeConversationId===c.id){state.activeConversationId=state.conversations[0]?.id||null;if(!state.activeConversationId){const empty=fresh();state.conversations.push(empty);state.activeConversationId=empty.id;}}render();persist();};row.append(b,remove);holder.append(row);});
  }
  function renderImages(){const c=current(),holder=el('aiReferenceImages');holder.innerHTML='';const images=c?.draft.images||[];holder.hidden=!images.length;images.forEach((image,index)=>{const item=document.createElement('div');item.className='ai-reference-image';const img=document.createElement('img');img.src=image.dataUrl;img.alt=image.name;const text=document.createElement('span');text.textContent=image.name;text.title=image.name;const remove=document.createElement('button');remove.className='icon-button';remove.textContent='×';remove.setAttribute('aria-label','移除参考图 '+(index+1));remove.disabled=busy();remove.onclick=()=>{if(busy())return;c.draft.images.splice(index,1);c.updatedAt=now();renderImages();refresh();persist();};item.append(img,text,remove);holder.appendChild(item);});el('aiImageHint').textContent=images.length?images.length+' / 3 张 · 本机会话':'最多 3 张参考图';}
  let miamiView = 'featured';
  function isMiamiWelcome() {
   return global.StudioTheme?.get() === 'miami' && miamiView === 'featured';
  }
  function renderWelcome() {
   const welcome = isMiamiWelcome();
   el('page-create').classList.toggle('miami-first-conversation', welcome);
   global.StudioMiamiLive?.refresh();
   return welcome;
  }
  function renderMiamiEditorIntro(log) {
   const box = document.createElement('div');
   box.className = 'conversation-empty';
   const title = document.createElement('h2');
   title.textContent = '你想点亮什么画面？';
   const help = document.createElement('p');
   help.textContent = '写下颜色和动作，也可以点选一个灵感，改好后再发送。';
   const choices = document.createElement('div');
   choices.className = 'conversation-examples';
   const starters = [
    ['海岸日落', '让珊瑚橙的落日沉入海面，青绿色的浪花从左向右掠过键盘。'],
    ['霓虹旅馆', '粉红和海蓝的旅馆招牌从左到右逐个亮起，留几扇暗窗，最后缓缓熄灭。'],
    ['午夜尾灯', '午夜公路上，两束红色尾灯交替变道，冰蓝路标向后飞掠，再从远方驶来。'],
   ];
   for (const [label, prompt] of starters) {
    const button = document.createElement('button');
    button.className = 'button';
    button.type = 'button';
    button.textContent = label;
    button.onclick = () => {
     if (busy()) return;
     el('creativeBrief').value = prompt;
     saveDraft();
     el('creativeBrief').focus();
    };
    choices.append(button);
   }
   box.append(title, help, choices);
   log.append(box);
  }
  function renderLog(){
   const c=current(),log=el('conversationLog');
   rememberLogPosition(log);
   const previous=floatingChat&&!reducedMotion.matches&&log.clientHeight&&paintedConversation===c?.id?paintedStatuses:null;
   paintedConversation=c?.id??null;
   paintedStatuses=new Map((c?.turns||[]).map(turn=>[turn.id,turn.status||'ready']));
   log.innerHTML='';
   if(renderWelcome()){paintedConversation=null;return;}
   if(floatingChat&&!c?.turns.length){
    const box=document.createElement('div');
    box.className='conversation-empty floating-conversation-empty';
    const help=document.createElement('p');
    help.textContent=compositionBase(c)?'生成后可对比原版和新版。':'写下想要的画面、颜色或动作。';
    box.append(help);log.append(box);return;
   }
   const source=librarySource(c);
   if(source&&!c.turns.length){
    const box=document.createElement('div');box.className='conversation-empty';
    const heading=document.createElement('h2');heading.textContent=floatingChat?'你想怎么改？':'原作 · '+source.design.name;
    const help=document.createElement('p');help.textContent=floatingChat?'写下想改的颜色或动作，再选择修改范围。':'描述要修改的灯效，再选择顶部、轴灯或两者。生成结果会另存为一个会话版本。';
    box.append(heading,help);log.append(box);return;
   }
   if(!c?.turns.length && global.StudioTheme?.get()==='miami'){renderMiamiEditorIntro(log);return;}if(!c?.turns.length){const box=document.createElement('div');box.className='conversation-empty';const h=document.createElement('h2');h.textContent='把灵感，变成下一束光。';const p=document.createElement('p');p.textContent='用文字描述节奏和画面，也可以提供参考图。每次修改都会成为独立版本，满意后再保存和同步。';const chips=document.createElement('div');chips.className='conversation-examples';[['紫绿装甲','紫绿装甲从两侧依次点亮，在中央对撞后熄灭，轴灯用纯紫和酸绿呼应，循环紧凑有力。'],['快速上行','让参考图主体等比例铺满长屏，快速从下向上滚动，关键五官短暂停留，轴灯沿主体移动方向追随。'],['硬边几何','黑底上用青紫纯色分区，硬边几何有序展开、错位切分，再逆向合拢，轴灯按行分区呼应。']].forEach(([label,text])=>{const b=document.createElement('button');b.className='button';b.textContent=label;b.disabled=busy();b.onclick=()=>{el('creativeBrief').value=text;saveDraft();el('creativeBrief').focus?.();};chips.append(b);});const mark=document.createElement('div');mark.className='island-welcome-mark';mark.innerHTML='<img src="assets/island/icons/flower.svg" alt=""><span>给今天的灵感，留一点光。</span>';box.append(mark,h,p,chips);log.append(box);return;}
   c.turns.forEach(turn=>{const article=document.createElement('article');article.className='conversation-message '+turn.role+(turn.status?' '+turn.status:'');
    if(previous&&previous.get(turn.id)!==paintedStatuses.get(turn.id))markTurnArrival(article);
    const who=document.createElement('div');who.className='message-byline';who.textContent=turn.role==='user'?'你'+(turn.baseVersionId?' · 基于 '+versionLabel(c,turn.baseVersionId):''):turn.status==='pending'?'正在创作…':'AI · '+(turn.model?titleModel(turn.model):'灯效编排');const p=document.createElement('p');p.textContent=turn.text;article.append(who,p);if(turn.images?.length){const refs=document.createElement('div');refs.className='sent-reference-images';turn.images.forEach(image=>{const img=document.createElement('img');img.src=image.dataUrl;img.alt=image.name;img.title=image.name;refs.append(img);});article.append(refs);}if(turn.versionId){const v=c.versions.find(item=>item.id===turn.versionId);if(v){const b=document.createElement('button');b.className='conversation-output';b.disabled=busy();const badge=document.createElement('span');badge.className='badge';badge.textContent=v.label;const name=document.createElement('b');name.textContent=v.design.name;const arrow=document.createElement('span');arrow.textContent='预览 →';b.append(badge,name,arrow);b.onclick=()=>selectVersion(v.id);article.append(b);}}if(['error','cancelled','interrupted'].includes(turn.status)){const retry=document.createElement('button');retry.className='text-button';retry.textContent='重试这次创作';retry.disabled=busy();retry.onclick=()=>retryTurn(turn);article.append(retry);}log.append(article);});
   restoreLogPosition(log);
  }
  function versionLabel(c,id){return c?.versions.find(v=>v.id===id)?.label||'指定版本';}
  function renderVersions(){const c=current(),holder=el('conversationVersions');holder.innerHTML='';if(!c?.versions.length){const p=document.createElement('p');p.textContent='第一版将在这里出现。';holder.append(p);}else c.versions.slice().reverse().forEach(v=>{const b=document.createElement('button');b.className='conversation-version'+(v.id===c.selectedVersionId?' selected':'');b.setAttribute('aria-pressed',String(v.id===c.selectedVersionId));b.disabled=busy();const label=document.createElement('span');label.textContent=v.label;const info=document.createElement('div');const title=document.createElement('b');title.textContent=v.design.name;title.title=v.design.name;const meta=document.createElement('small');meta.textContent=(v.source==='library'?'作品库原作':titleModel(v.model))+' · '+v.design.frames.length+' 顶部帧 / '+v.design.keyframes.length+' 轴灯帧';meta.title=v.model;info.append(title,meta);b.append(label,info);if(isSaved(v)){const check=document.createElement('span');check.className='version-saved';check.textContent='已保存';b.append(check);}b.onclick=()=>selectVersion(v.id);holder.append(b);});
   const base=el('aiBaseVersion'),value=c?.draft.baseVersionId||'';base.innerHTML='';const empty=document.createElement('option');empty.value='';empty.textContent='全新创作';base.append(empty);(c?.versions||[]).forEach(v=>{const o=document.createElement('option');o.value=v.id;o.textContent=v.label+' · '+v.design.name;base.append(o);});base.value=value;
  }
  function emptyPreview(){preview?.pause();el('chatPreviewEmpty').hidden=false;el('chatKeyboardPreview').hidden=true;el('chatFrameLabel').textContent='—';el('chatFrameSeek').value=0;el('chatPlayBtn').textContent='播放';previewDesignId=null;}
  function makePreview(container,design,onFrame){const p=new global.KeyboardPreview(container,{views:keyboard.views,design,view:keyboard.id,onFrame,onError:()=>toast('键盘预览未完成，灯效版本仍然保留。')});p.setFraming('keyboard');Promise.resolve(p.ready).catch(()=>{});return p;}
  let shownOnHome = null;
  function previewDraftBase(){
   if(!floatingChat||global.StudioToolWindows?.active!=='create'||el('studioToolWindow')?.dataset.floatingAiState!=='compose')return;
   const stage=global.StudioSlotHome,base=compositionBase(current());
   if(base&&stage?.snapshot().design!==base.design)stage?.preview(base.design,{source:'创作底稿 · '+base.label,transition:true});
  }
  function updatePreview(preservePlayback = false, inspectVersion = false) {
   const hadPreview = !!preview;
   const wasPlaying = preview?.playing;
   const conversation = current();
   const version = selected(conversation);
   const design = version?.design;
   const id = version?.id;
   if (global.StudioToolWindows && global.StudioSlotHome) {
    preview?.setVisible(false);
    if (global.StudioFloatingV2Tools) {
     if (global.StudioToolWindows.active !== 'create') return;
     const reply = version ? conversation.turns.findIndex(turn => turn.versionId === version.id && turn.role === 'assistant') : -1;
     const prompt = reply > 0 ? conversation.turns.slice(0, reply).findLast(turn => turn.role === 'user') : null;
     const base=version?.source==='library'?version:conversation?.versions.find(candidate=>candidate.id===(version?.baseVersionId??prompt?.baseVersionId));
     global.StudioFloatingV2Tools.previewAi(version, {
      conversationId: conversation?.id,
      brief: prompt?.text || (prompt?.images?.length ? '根据参考图创作' : ''),
      base: base?.design,
      inspectVersion
     });
     previewDraftBase();
    } else if (global.StudioToolWindows.active === 'create' && global.StudioSpatialV1) {
     global.StudioSpatialV1.previewAi(design);
    } else if (global.StudioToolWindows.active === 'create' && design && shownOnHome !== design) {
     global.StudioSlotHome.preview(design);
     shownOnHome = design;
    }
    return;
   }
   if (state.page !== 'create' || isMiamiWelcome() || el('chatPreviewRegion').hidden) {
    preview?.setVisible?.(false);
    return;
   }
   if (!design) { emptyPreview(); return; }
   el('chatPreviewEmpty').hidden = true;
   el('chatKeyboardPreview').hidden = false;
   try {
    if (!preview) {
     preview = makePreview(el('chatKeyboardPreview'), design, event => {
      el('chatFrameLabel').textContent = (event.tick + 1) + ' / ' + event.combinedFrameCount;
      el('chatFrameSeek').max = event.combinedFrameCount - 1;
      el('chatFrameSeek').value = event.tick;
      el('chatPlayBtn').textContent = event.playing ? '暂停' : '播放';
      el('chatPlayBtn').setAttribute('aria-label', event.playing ? '暂停灯效' : '播放灯效');
     });
    } else if (previewDesignId !== id) preview.setDesign(design);
    previewDesignId = id;
    preview.setVisible?.(true);
    if (preservePlayback && hadPreview) {
     if (wasPlaying) preview.play();
     else preview.pause();
    } else if (!global.matchMedia?.('(prefers-reduced-motion: reduce)').matches) preview.play();
    else preview.pause();
   } catch (error) { announce(failure(error), true); }
  }
  function render(){const c=current();el('conversationTitle').textContent=c?.title||'新对话';el('conversationMeta').textContent=c?.versions.length?c.versions.length+' 个版本 · 本机会话':'从文字或参考图开始';el('creativeBrief').value=c?.draft.brief||'';el('aiScope').value=c?.draft.scope||'both';renderHistory();renderLog();renderImages();renderVersions();updatePreview();refresh();}
  function updateCompositionScope(c,base){
   if(!floatingChat)return;
   const select=el('aiScope');
   for(const option of select.options)option.disabled=!base&&option.value!=='both';
   if(!base){
    select.value='both';
    if(c)c.draft.scope='both';
   }
  }
  function renderConnection(saved,c,base){
   const defaultLabel='MiniMax · 默认创作服务';
   const model=saved?providerName(saved.provider)+' · '+titleModel(saved.model):defaultLabel;
   const issue=managed?ai.getConnectionIssue?.()||'':'';
   const badge=el('aiModelBadge');
   const shortModel=saved?.model==='DeepSeek-Flash'?titleModel(saved.model):model;
   if(saved?.hasKey===false)badge.textContent=shortModel+' · 未配置';
   else if(managed&&saved?.serverReady===false)badge.textContent=shortModel+' · 环境未就绪';
   else badge.textContent=issue&&!saved?'MiniMax · 暂不可用':shortModel;
   badge.title=issue||(saved?model:'配置创作服务与模型');
   const hint=el('aiSendHint');
   if(c&&!canGenerate(c))hint.textContent='当前会话已达 12 个版本或 60 条消息，请新建对话继续创作。';
   else if(issue)hint.textContent=issue;
   else hint.textContent=model+'。'+(base?'基于 '+versionLabel(c,base.id)+' 修改；基础作品、描述与参考图仅在发送时提交。':'描述与参考图仅在发送时提交。');
   const statusLine=el('aiGenerationStatus');
   if(statusLine.hasAttribute('data-connection-issue')&&saved?.serverConfigured===true&&saved.serverReady===true){
    statusLine.hidden=true;statusLine.textContent='';statusLine.classList.remove('error');
    delete statusLine.dataset.connectionIssue;
   }
  }
  function refresh(){const c=current(),v=selected(c),saved=ai?.getSettings?.(),disabled=busy();
   const base=compositionBase(c);
   updateCompositionScope(c,base);
   const chooseWork=el('aiChooseExistingWorkBtn');
   if(chooseWork)chooseWork.disabled=disabled||!state.workspaceLoaded;
   const delivery = el('chatSelectedVersionLabel')?.closest('.creation-result');
   if (delivery) delivery.dataset.hasVersion = String(!!v);
   const inspect = el('chatInspectHome');
   if (inspect) inspect.disabled = disabled || !v;
   const showResult = el('floatingAiShowResult');
   if (showResult) showResult.disabled = disabled || !v;
   for (const b of document.querySelectorAll('[data-chat-slot]')) b.disabled = disabled || !v || !state.workspaceLoaded;
   el('generateAIBtn').disabled=disabled||!c||!canGenerate(c);el('generateAIBtn').textContent=state.aiBusy?'正在制作…':'发送并制作';el('cancelAIBtn').hidden=!state.aiBusy;el('cancelAIBtn').disabled=!active||active.cancelRequested;el('cancelAIBtn').textContent=active?.cancelRequested?'正在停止…':'停止';el('creativeBrief').disabled=disabled;el('aiScope').disabled=disabled;el('aiBaseVersion').disabled=disabled;el('aiUseCurrentStyle').disabled=disabled||Boolean(base&&(base.source==='library'||!base.design.ai?.recipe));el('newConversationBtn').disabled=disabled;el('addAIImagesBtn').disabled=disabled||(c?.draft.images.length||0)>=3;el('conversationHistoryBtn').disabled=!!state.closing;['saveChatVersionBtn','openChatWorkbenchBtn','exportChatVersionBtn','chatPlayBtn','chatFrameSeek'].forEach(id=>{if(el(id))el(id).disabled=disabled||!v;});el('compareChatVersionsBtn').disabled=disabled||(c?.versions.length||0)<2;el('saveChatVersionBtn').textContent=isSaved(v)?'已保存到作品库':'保存到作品库';el('saveChatVersionBtn').disabled=disabled||!v||isSaved(v);el('chatSelectedVersionLabel').textContent=v?v.label+' · '+v.design.name:'尚无灯效版本';el('chatResultMeta').textContent=v?v.design.frames.length+' 顶部帧 · '+v.design.keyframes.length+' 轴灯帧 · '+v.design.speed_ms+' ms / 帧':'生成结果通过检查后显示。';if(el('retryModelNotice')){el('retryModelNotice').hidden=!retryTarget;el('retryModelLabel').textContent=retryTarget?'重试：'+providerName(retryTarget.provider)+' · '+titleModel(retryTarget.model):'';}
   renderConnection(saved,c,base);
   notifyComposition();
  }
  function saveDraft(){
   const c=current();if(!c||state.closing)return;
   if(global.StudioTheme?.get()==='miami'&&!isMiamiWelcome())miamiView='editor';
   c.draft.brief=el('creativeBrief').value.slice(0,4000);
   c.draft.baseVersionId=el('aiBaseVersion').value||null;
   updateCompositionScope(c,compositionBase(c));
   c.draft.scope=el('aiScope').value;
   c.updatedAt=now();options.rememberDraft?.(c);persist();notifyComposition();
  }
  function selectVersion(id){const c=current();if(busy()||!c?.versions.some(v=>v.id===id))return false;c.selectedVersionId=id;c.draft.baseVersionId=id;c.updatedAt=now();options.rememberDraft?.(c);renderVersions();updatePreview(false,true);refresh();persist();return true;}
  async function addImages(){if(busy())return;const c=current();if(!c)return;imageBusy=true;refresh();try{const images=await ai.pickImages();if(images.length+c.draft.images.length>3)throw Error('最多添加 3 张参考图，请减少本次选择。');c.draft.images.push(...copy(images));c.updatedAt=now();renderImages();await persistStrict();}catch(error){announce(failure(error),true);}finally{imageBusy=false;renderImages();refresh();}}
  function retryTurn(turn){const c=current();if(busy()||!c)return;const index=c.turns.indexOf(turn),user=c.turns.slice(0,index).reverse().find(t=>t.role==='user');if(!user)return;c.draft.brief=user.text;c.draft.images=copy(user.images||[]);c.draft.scope=user.scope||'both';c.draft.baseVersionId=user.baseVersionId||null;c.updatedAt=now();options.rememberDraft?.(c);retryTarget={conversationId:c.id,provider:user.provider||turn.provider,model:user.model||turn.model};render();persist();el('creativeBrief').focus?.();}
  async function generate(){
   if(busy())return;const c=current();if(!c)return;if(!native){announce('AI 创作需要在桌面 App 中使用。可先在工作台体验内置作品。',true);return;}
   saveDraft();miamiView='editor';const brief=c.draft.brief.trim(),draftImages=c.draft.images.slice(),scope=c.draft.scope,base=compositionBase(c);
   const images=copy(draftImages);
   if(!brief&&!images.length){announce('先描述想要的灯效，或添加一张参考图。',true);el('creativeBrief').focus?.();return;}
   if(!canGenerate(c)){announce('此会话已达到 12 个版本或 60 条消息，请新建对话继续创作。旧版本保留。',true);return;}
   if(scope!=='both'&&!base){announce('局部修改需要选择一个基础版本。',true);return;}
   const saved=await ai.loadSettings({force:managed});
   if(busy()||current()!==c)return;
   if(managed)refresh();
   if(retryTarget&&retryTarget.conversationId===c.id&&(retryTarget.provider!==saved?.provider||retryTarget.model!==saved?.model))retryTarget=null;
   if(!saved?.hasKey||managed&&saved.serverReady!==true){
    const connection = el('aiSettingsStatus');
    const reason = connection?.classList.contains('error') ? connection.textContent : '';
    announce(ai.getConnectionIssue?.()||reason||'创作服务尚未连接。你的描述和参考图已保留。', true);
    if(managed)el('aiGenerationStatus').dataset.connectionIssue='';
    else navigate('models');
    return;
   }
   if(managed&&(c.draft.brief.trim()!==brief||c.draft.scope!==scope||compositionBase(c)!==base||
     c.draft.images.length!==draftImages.length||c.draft.images.some((image,index)=>image!==draftImages[index]))){
    announce('描述、参考图或底稿已更新，请确认后重新发送。');
    return;
   }
   if(images.length&&!ai.supportsImages(saved)){announce('当前模型不支持参考图。图片已保留，请换模型或移除图片。',true);return;}
   if(el('syncModal')&&!el('syncModal').hidden){announce('关闭同步计划后再开始创作。',true);return;}
   const baseline = global.StudioFloatingV2Tools?.captureOriginal(base?.design);
   let completedVersion;
   const id=uid('ai-request')+'-'+(++requestSequence);active={id,conversationId:c.id,cancelRequested:false};const request=active;state.aiBusy=true;ai.refresh();onBusy?.();
   const stamp=now(),user={id:uid('turn'),role:'user',text:brief,createdAt:stamp,provider:saved.provider,model:saved.model,scope,baseVersionId:base?.id||null,images},reply={id:uid('turn'),role:'assistant',text:'正在编排灯效与转场…',createdAt:stamp,status:'pending',provider:saved.provider,model:saved.model};
   const history=c.turns.filter(t=>['user','assistant'].includes(t.role)&&(!t.status||t.status==='complete')).slice(-10).map(t=>({role:t.role,content:t.text.slice(0,1000)}));if(!c.versions.length&&c.title==='新对话')c.title=brief.slice(0,18)||'参考图创作';c.turns.push(user,reply);c.updatedAt=stamp;renderLog();refresh();announce('正在提交创作描述…');
   try{
    if(!await persistStrict())throw Error('本机会话尚未保存，本次没有提交模型。');
    if(request.cancelRequested)throw Error('已取消');
    const source=basePayload(base);
    const useReference=(!base||source.baseRecipe)&&el('aiUseCurrentStyle').checked&&state.selected?.origin!=='empty-preview';
    const reference=useReference?{name:state.selected.name,description:state.selected.description,palette:state.selected.palette}:null;
    const payload={provider:saved.provider,requestId:id,brief,images,scope,timing:'auto',history,...source,...(reference?{reference}: {})};
    const result=await api('generateAI',payload);
    if(request.cancelRequested||result.cancelled){reply.status='cancelled';reply.text='这次创作已停止。之前的版本、参考图和槽位草稿保留。';announce(reply.text);return;}
    const design=copy(result.design);M.validate(design);if(!design.id||!design.name)throw Error('模型返回的灯效缺少名称或标识。');
    if(c.versions.some(v=>v.design.id===design.id))design.id=String(design.id).slice(0,160)+'-'+uid('revision');
    design.origin=saved.provider.startsWith('kimi-')?'kimi-ai':saved.provider+'-ai';design.ai={...(design.ai||{}),provider:result.provider||saved.provider,model:result.model||saved.model};
    if(base&&scope!=='both'){
     const [changed,unchanged]=scope==='top'?['frames','keyframes']:['keyframes','frames'];
     if(JSON.stringify(design[unchanged])!==JSON.stringify(base.design[unchanged])||
      design[changed].length!==base.design[changed].length||design.speed_ms!==base.design.speed_ms){
      throw Error('局部修改未保留另一灯域与原时序，结果未接受。');
     }
    }
    const number=c.versions.length+(librarySource(c)?0:1);
    const changeSummary=String(result.changeSummary||design.ai.changeSummary||design.description||'灯效已生成。可选择此版本预览，或继续描述下一步修改。').slice(0,2000);
    const v={id:uid('version'),label:'V'+number,createdAt:now(),provider:result.provider||saved.provider,model:result.model||saved.model,
     ...(floatingChat?{baseVersionId:base?.id||null,scope,changeSummary}:{}),design:freeze(design)};
    retryTarget=null;c.versions.push(v);c.selectedVersionId=v.id;c.draft.baseVersionId=v.id;c.draft.brief='';if(c.versions.length===1)c.title=design.name;c.updatedAt=now();reply.status='complete';reply.versionId=v.id;reply.text=changeSummary;
    completedVersion = v;
    if (!global.StudioFloatingV2Tools && !global.StudioSpatialV1 && global.StudioToolWindows && !global.StudioToolWindows.active && state.page === 'create' && current() === c) global.StudioSlotHome?.preview(design);
    announce(v.label+' 已生成。可在键盘上预览、保存到作品库或放入槽位。');status('AI 灯效版本已生成 · 键盘尚未改变');await persistStrict();
   }catch(error){reply.status=request.cancelRequested?'cancelled':'error';reply.text=request.cancelRequested?'这次创作已停止，旧版本与描述保留。':failure(error);announce(reply.text,!request.cancelRequested);status('AI 创作未完成 · 旧版本与描述保留');}
   finally{
    c.updatedAt=now();if(active===request)active=null;state.aiBusy=false;ai.refresh();onBusy?.();
    if (completedVersion) global.StudioFloatingV2Tools?.generationComplete(completedVersion, baseline);
    else if (reply.status === 'error') global.StudioFloatingV2Tools?.generationFailed();
    if(current()===c)render();await persistStrict();
   }
  }
  async function cancel(){const request=active;if(!request||request.cancelRequested)return;request.cancelRequested=true;announce('正在停止本次创作…');refresh();try{await api('cancelAI',{requestId:request.id});}catch(error){announce('已停止接收结果，等待请求结束。');}}
  function progress(event){
   if(!active||active.cancelRequested||event.requestId!==active.id)return;
   if(!Object.hasOwn(progressLabels,event.stage))return;
   const label=progressLabels[event.stage];
   const statusLine=el('aiGenerationStatus');
   if(statusLine.hidden||statusLine.textContent!==label)announce(label);
   const c=current(),reply=c?.turns.find(t=>t.status==='pending');
   if(!reply)return;
   reply.text=label;
   if(floatingChat&&paintedConversation===c.id){
    const log=el('conversationLog');
    const text=log.querySelector('.conversation-message.pending > p');
    if(text&&text.textContent!==label){
     rememberLogPosition(log);
     text.textContent=label;
     restoreLogPosition(log);
    }
   }
  }
  async function saveVersion(){const c=current(),v=selected(c);if(!v||busy()||isSaved(v))return;saving=true;refresh();try{const saved=await onSave(copy(v.design));if(!saved?.id)throw Error('作品没有完成保存。');v.savedDesignId=saved.id;if(!await persistStrict())return;toast(v.label+' 已保存到作品库。');}catch(error){announce('作品保存未完成：'+failure(error),true);}finally{saving=false;renderVersions();refresh();}}
  async function assignSlot(slot) {
   const version = selected(current());
   if (!version || busy() || !state.workspaceLoaded) return;
   const floating = document.documentElement.dataset.studioLayout === 'floating-v2';
   saving = true;
   refresh();
   if (floating) announce('正在装入槽位 ' + slot + '…');
   try {
    await global.StudioApp.slots.assign(slot, version.design);
    const message = floating ? '已装入槽位 ' + slot + '，待同步。' : version.label + ' 已放入槽 ' + slot + '。';
    announce(message);
    if (!floating) toast(message);
   } catch (error) {
    const message = '放入槽位失败：' + failure(error);
    announce(message, true);
    if (!floating) toast(message);
   } finally {
    saving = false;
    refresh();
   }
  }
  async function openWorkbench(){const v=selected(current());if(!v||busy())return;onPreview(copy(v.design));await persistStrict();navigate('workbench');}
  async function exportVersion(){const v=selected(current());if(!v||busy())return;try{const json=copy(v.design),fileName=json.name+'.design.json';if(native){await api('exportJSON',{fileName,json});}else{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(json,null,2)],{type:'application/json'}));a.download=fileName;a.click();URL.revokeObjectURL(a.href);}}catch(error){announce(failure(error),true);}}
  function closeCompare(){comparePreviews.forEach(p=>p.destroy());comparePreviews=[];el('chatCompareModal').hidden=true;el('compareChatVersionsBtn').focus?.();}
  function renderCompare(){if(el('chatCompareSeek'))el('chatCompareSeek').value=0;if(el('chatCompareProgress'))el('chatCompareProgress').textContent='0%';if(el('chatComparePlayBtn'))el('chatComparePlayBtn').textContent='同步播放';comparePreviews.forEach(p=>p.destroy());comparePreviews=[];const c=current();['Left','Right'].forEach(side=>{const id=el('compare'+side+'Version').value,v=c?.versions.find(item=>item.id===id);if(!v)return;const p=makePreview(el('chatCompare'+side),v.design,()=>{});p.pause();p.seek(0);comparePreviews.push(p);el('chatCompare'+side+'Label').textContent=v.label+' · '+v.design.name+' · 第 1 帧';});}
  function openCompare(){const c=current();if(busy()||c.versions.length<2)return;['Left','Right'].forEach(side=>{const select=el('compare'+side+'Version');select.innerHTML='';c.versions.forEach(v=>{const o=document.createElement('option');o.value=v.id;o.textContent=v.label+' · '+v.design.name;select.append(o);});});el('compareLeftVersion').value=c.versions.at(-2).id;el('compareRightVersion').value=c.selectedVersionId||c.versions.at(-1).id;el('chatCompareModal').hidden=false;renderCompare();}
  function restore(){state.conversations=restoreConversations(state.conversations,M);if(!state.conversations.length){const c=fresh();c.draft.brief=el('creativeBrief').value||'';state.conversations.push(c);state.activeConversationId=c.id;}else if(!state.conversations.some(c=>c.id===state.activeConversationId))state.activeConversationId=state.conversations[0].id;render();}
  function scrollAfterActivation(){
   const conversationId=state.activeConversationId;
   if(typeof global.requestAnimationFrame==='function')global.requestAnimationFrame(()=>{
    if(state.page!=='create'||state.activeConversationId!==conversationId)return;
    restoreLogPosition();
   });
  }
  function pageChanged(page, view) {
   if (page !== 'create' || view === 'featured') shownOnHome = null;
   const previousView = miamiView;
   if (view === 'featured' || view === 'editor') miamiView = view;
   if (page !== 'create') {
    closeHistory();
    preview?.setVisible?.(false);
    global.StudioMiamiLive?.refresh();
   } else {
    const wasHome = el('page-create').classList.contains('miami-first-conversation');
    if (!current()?.turns.length || previousView !== miamiView || wasHome !== isMiamiWelcome() || isMiamiWelcome()) renderLog();
    renderVersions();
    refresh();
    updatePreview(true);
    scrollAfterActivation();
    if (native && !isMiamiWelcome()) ai.loadSettings().then(() => refresh());
   }
  }
  function openMiamiView(view) {
   if (busy() || global.StudioTheme?.get() !== 'miami') return;
   navigate(view === 'featured' ? 'miami-home' : 'create', {miamiView: view});
  }
  async function prepareClose(){closeHistory();preview?.pause();if(active){active.cancelRequested=true;await api('cancelAI',{requestId:active.id}).catch(()=>{});}refresh();}
  el('generateAIBtn').onclick=generate;el('cancelAIBtn').onclick=cancel;el('addAIImagesBtn').onclick=addImages;el('newConversationBtn').onclick=newConversation;el('creativeBrief').oninput=saveDraft;el('aiScope').onchange=saveDraft;el('aiBaseVersion').onchange=()=>{saveDraft();refresh();previewDraftBase();};el('conversationHistoryBtn').onclick=()=>{const open=el('conversationHistory').hidden;el('conversationHistory').hidden=!open;el('conversationHistoryBtn').setAttribute('aria-expanded',String(open));if(open){el('conversationSearch').value='';renderHistory();el('conversationSearch').focus?.();}};el('closeConversationHistoryBtn').onclick=()=>closeHistory(true);el('conversationSearch').oninput=renderHistory;el('saveChatVersionBtn').onclick=saveVersion;el('openChatWorkbenchBtn').onclick=openWorkbench;el('compareChatVersionsBtn').onclick=openCompare;el('closeChatCompareBtn').onclick=closeCompare;el('closeChatCompareActionBtn').onclick=closeCompare;el('compareLeftVersion').onchange=renderCompare;el('compareRightVersion').onchange=renderCompare;if(el('chatComparePlayBtn'))el('chatComparePlayBtn').onclick=()=>{const playing=comparePreviews.some(p=>p.playing);comparePreviews.forEach(p=>playing?p.pause():p.play());el('chatComparePlayBtn').textContent=playing?'同步播放':'暂停比较';};if(el('chatCompareSeek'))el('chatCompareSeek').oninput=event=>{const fraction=Number(event.target.value)/1000;comparePreviews.forEach(p=>p.seek(Math.round((M.cycle(p.design)-1)*fraction)));el('chatCompareProgress').textContent=Math.round(fraction*100)+'%';el('chatComparePlayBtn').textContent='同步播放';};el('toggleChatPreviewBtn').onclick=()=>{const hidden=!el('chatPreviewRegion').hidden;el('chatPreviewRegion').hidden=hidden;el('toggleChatPreviewBtn').textContent=hidden?'展开预览':'收起预览';el('toggleChatPreviewBtn').setAttribute('aria-expanded',String(!hidden));preview?.setVisible?.(!hidden&&state.page==='create');if(!hidden)updatePreview(true);};el('chatPlayBtn').onclick=()=>{if(!preview||!selected(current()))return;preview.playing?preview.pause():preview.play();};el('chatFrameSeek').oninput=event=>preview?.seek(Number(event.target.value));
  if(el('exportChatVersionBtn'))el('exportChatVersionBtn').onclick=exportVersion;if(el('clearRetryModelBtn'))el('clearRetryModelBtn').onclick=()=>{retryTarget=null;refresh();};
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!el('chatCompareModal').hidden){event.preventDefault();closeCompare();return;}if(event.key==='Escape'&&!el('conversationHistory').hidden){event.preventDefault();closeHistory(true);}if((event.ctrlKey||event.metaKey)&&event.key==='Enter'&&state.page==='create'&&event.target===el('creativeBrief')){event.preventDefault();generate();}});
  if (el('miamiReturn')) el('miamiReturn').onclick = () => openMiamiView('featured');
  if(floatingChat){
   el('conversationLog').addEventListener('scroll',()=>rememberLogPosition(),{passive:true});
   document.addEventListener('studio-chat-compose',()=>{
    scrollAfterActivation();
    global.requestAnimationFrame(previewDraftBase);
    notifyComposition();
   });
  }
  if(!Array.isArray(state.conversations))state.conversations=[];restore();
  return {restore,render,refresh,pageChanged,openMiamiView,isMiamiHome:isMiamiWelcome,progress,prepareClose,generate,cancel,selectVersion,switchConversation,newConversation,startFromDesign,getComposition,saveVersion,assignSlot,exportVersion,getSelectedDesign:()=>selected(current())?.design||null,getVoiceContext:()=>{const c=current();return c?{id:c.id,brief:c.draft.brief}:null;},insertVoiceTranscript:(id,value)=>{const c=current();if(!c||c.id!==id||state.closing)return false;c.draft.brief=value.slice(0,4000);c.updatedAt=now();el('creativeBrief').value=c.draft.brief;persist();notifyComposition();return true;},serialize:()=>copy(state.conversations),get preview(){return preview;},limits:LIMITS};
 }
 global.StudioChat={create,fresh,selected,canGenerate,restoreConversations,LIMITS};
})(typeof window!=='undefined'?window:globalThis);
