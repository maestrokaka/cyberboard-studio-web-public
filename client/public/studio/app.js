(function(){
 'use strict';
 const $=id=>document.getElementById(id), M=window.StudioModel,D=window.STUDIO_DATA;
 const keyboard=window.StudioKeyboard;
 const browser=window.STUDIO_WEB_EDITION===true;
 const floatingLayout=document.documentElement.dataset.studioLayout==='floating-v2';
 const nativeAdapter=typeof window.StudioNative?.postMessage==='function'?window.StudioNative:window.webkit?.messageHandlers?.studio;
 const native=typeof nativeAdapter?.postMessage==='function', requests=new Map();let requestId=0,toastTimer,saveTimer,aiUI,chatUI,voiceUI,miaoUI,libraryUI,keymapUI,r6AudioUI,planRequest=0,designSequence=0,configurationRequest=0,loadedConfiguration=null,configurationError='',configurationRequiresRead=false;
 let themeUI,reviewedSlotSources=[];
 let slotWrites=0, slotWriteQueue=Promise.resolve(), slotUpdateScheduled=false;
 function notifySlots(){
  if(slotUpdateScheduled)return;
  slotUpdateScheduled=true;
  queueMicrotask(()=>{slotUpdateScheduled=false;window.dispatchEvent(new CustomEvent('studio:slots-changed'));});
 }
 let workspaceRevision=0,savedWorkspaceRevision=0,workspaceSave=null;
 let draftRecoveryWarning=false;
 const builtinSelection=new Set();
 const builtinModeNames=['电量','马赛克','时钟','文字','流光'];
 let clockStatus=null,baselineOptions=null;
 // Retired built-ins resolve saved references without joining the main library.
 const legacyDesigns=Array.isArray(D.legacyDesigns)?D.legacyDesigns:[];
 const retiredPresetIds=new Set(D.retiredPresetIds);
 const retiredSunset=legacyDesigns.find(design=>design.id==='gta-vi-sunset');
 const emptyDesign={id:'studio-empty-preview',name:'暂无作品',description:'作品库为空。可以导入灯效、制作 AI 作品，或从回收站恢复。',origin:'empty-preview',frames:[Array(200).fill('#000000')],keyframes:[Array(90).fill('#000000')],speed_ms:40,palette:[],stages:['暂无作品']};
 const paths={studio:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 17h7m-3.5-3.5v7"/>',library:'<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M7 5V3h10v2M3 10h18"/>',device:'<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h1m3 0h1m3 0h1m3 0h1M6 12h1m3 0h1m3 0h1m3 0h1M7 16h10"/>',keymap:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',history:'<path d="M3 10a9 9 0 1 1 2 8M3 4v6h6M12 7v5l3 2"/>',model:'<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M12 3v4m9 5h-4m-5 9v-4M3 12h4"/><circle cx="12" cy="3" r="1"/><circle cx="21" cy="12" r="1"/><circle cx="12" cy="21" r="1"/><circle cx="3" cy="12" r="1"/>',settings:'<path d="m9 3-.5 2-2 1-2-.5-2 3 1.5 1.5v3L2.5 15l2 3 2-.5 2 1 .5 2h6l.5-2 2-1 2 .5 2-3-1.5-2v-3L21.5 9l-2-3-2 .5-2-1-.5-2Z"/><circle cx="12" cy="12" r="3"/>',import:'<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>',sparkle:'<path d="m12 3 2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4ZM20 2v4m-2-2h4"/>',play:'<path d="m8 5 11 7-11 7Z" fill="currentColor"/>',pause:'<path d="M8 5v14m8-14v14" stroke-width="3"/>',restart:'<path d="M4 8a8 8 0 1 1-1 7M4 3v5h5"/>',check:'<path d="m5 12 4 4L19 6"/>',loader:'<path d="M21 12a9 9 0 1 1-9-9"/>',heart:'<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/>'};
 paths.audio='<rect x="8" y="2" width="8" height="13" rx="4"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/>';
 const islandIcons={studio:'grid',library:'folder',device:'keyboard',audio:'microphone',keymap:'key',history:'clock',model:'bulb',settings:'settings',import:'download',sparkle:'star',play:'play',pause:'pause',restart:'refresh',check:'check',loader:'sun',heart:'heart'};
 const icon=n=>'<svg class="classic-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(paths[n]||paths.studio)+'</svg><img class="island-icon" src="assets/island/icons/'+(islandIcons[n]||'grid')+'.svg" alt="" aria-hidden="true">';
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const state={page:'create',designs:D.designs.slice(),selected:D.designs[0]||emptyDesign,removedBuiltinIds:new Set(),brightness:100,speedMs:40,targetSlot:1,trash:[],libraryView:'works',pending:new Map(),slots:[],config:D.baseConfig,device:{...D.snapshot,connected:false},history:[],keymap:null,layer:0,selectedKey:null,plan:null,executing:false,aiBusy:false,voiceBusy:false,hardwareBusy:false,preparingSync:false,cached:true,frame:0,workspaceLoaded:false,baselineMissing:!D.baseConfig,conversations:[],activeConversationId:null,closing:false};
 // An existing custom work keeps priority over a compatibility-only identity.
 function resolveDesign(id){return state.designs.find(d=>d.id===id)||state.conversations.flatMap(c=>c.versions||[]).find(v=>v.design.id===id)?.design||(!state.removedBuiltinIds.has(id)&&legacyDesigns.find(d=>d.id===id));}
 function isLegacyDesign(design){return legacyDesigns.includes(design)&&!state.removedBuiltinIds.has(design.id);}
 function isEmptyDesign(design){return design===emptyDesign;}
 function isRetiredSunsetVariant(design){
  return !!retiredSunset&&design?.origin==='template-variant'&&/^variant-\d{13}$/.test(design.id)&&
   design.name===retiredSunset.name+' · 节奏变体'&&
   design.description==='基于「'+retiredSunset.name+'」的本地模板变体。保留原动画结构，调整配色与播放节奏。'&&
   sameLights(design,retiredSunset);
 }
 function isRetiredCatalogDesign(design){return retiredPresetIds.has(design?.id)||isRetiredSunsetVariant(design);}
 function fallbackDesign(){return state.designs.find(design=>!isRetiredCatalogDesign(design))||emptyDesign;}
 function refreshSelectionActions(){const empty=isEmptyDesign(state.selected),busy=state.aiBusy||(state.voiceBusy||state.miaoCallBusy)||state.executing||state.preparingSync||state.closing;for(const id of ['playBtn','restartBtn','frameSeek','brightness','speedNumber'])if($(id))$(id).disabled=empty||state.closing;$('variantBtn').disabled=empty||busy;$('exportBtn').disabled=state.closing||(empty&&$('exportFormat').value!=='config');if($('speed'))$('speed').disabled=state.closing||isEmptyDesign(state.selected)||state.speedMs<10||state.speedMs>100;if(empty)$('aiUseCurrentStyle').checked=false;}
 function toast(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,4800);}
 function status(message){$('globalStatus').textContent=message;}
 function api(action,payload={}){if(!native)return Promise.reject(Error('设备操作需要在 Cyberboard Studio 桌面 App 中执行。'));const id='studio-'+(++requestId);return new Promise((resolve,reject)=>{requests.set(id,{resolve,reject});try{nativeAdapter.postMessage({id,action,payload});}catch(e){requests.delete(id);reject(e);}});}
 window.StudioBridge={receive(message){const req=requests.get(message.id);if(!req)return;requests.delete(message.id);if(message.error){const raw=message.error,error=Error(typeof raw==='string'?raw:raw.message||'设备操作未完成，请重新检查。');if(raw&&typeof raw==='object'){error.code=raw.code;error.details=raw.details;}req.reject(error);}else req.resolve(message.result);},event(message){voiceUI?.event?.(message);miaoUI?.event?.(message);r6AudioUI?.event?.(message);if(browser&&message.event==='browserDeviceState'){state.device={...state.device,...(message.device||{}),connected:message.connected===true};if(message.stateUnknown){state.config=null;state.baselineMissing=true;fitSlots(null);markConfigurationForRead('设备状态尚未确认，请重新检查连接与配置记录。');}if(!state.device.connected)state.keymap=null;renderSlots();renderConnection();renderKeys();if(message.message)status(message.message);return;}if(message.event==='workspaceExit'){if(message.phase==='failed'){setClosing(false);}return;}if(message.event==='menu'){if(message.action==='importJSON')importJSON();else if(message.action==='exportJSON')exportJSON();return;}if(message.event==='progress'){chatUI?.progress(message);keymapUI?.progress(message);handleProgress(message);}}};
 function navigate(page, options = {}) {
  if (page === 'models' || (browser && page === 'miaocall')) page = 'create';
  if (page === 'appearances') page = 'workbench';
  const requestedView = page === 'miami-home' ? 'featured' : options.miamiView || (page === 'create' ? 'editor' : undefined);
  if (page === 'miami-home') page = 'create';
  if(state.r6AudioBusy&&!state.voiceBusy){toast('声音操作正在进行，请等待完成。');return;}if(state.voiceBusy||(state.miaoCallBusy&&page!=='miaocall')){toast('先结束或取消语音输入，再切换页面。');return;}if(state.executing){toast('正在同步键盘，请等待设备提交完成。');return;}if(state.closing)return;if(state.page==='device'&&page!=='device')configurationRequest++;
  const home = page === 'create' && requestedView === 'featured';
  const tools = window.StudioToolWindows;
  if (tools && !tools.present(home ? 'home' : page, options.trigger)) return;
  state.page=page;aiUI?.pageChanged(page);voiceUI?.pageChanged(page);r6AudioUI?.pageChanged(page);if(page==='miaocall')miaoUI?.load();keymapUI?.pageChanged(page);document.querySelectorAll('.page').forEach(el=>el.classList.toggle('active',el.id==='page-'+page));preview.setVisible?.(page==='workbench');
  chatUI?.pageChanged(page, requestedView);
  const miamiHome = home;
  const visiblePage = miamiHome ? 'miami-home' : page;
  const parent = page === 'history' ? 'device' : visiblePage;
  document.querySelectorAll('[data-page]').forEach(link => {
   const navLink = !!link.closest('#nav, #studioNav');
   const selected = link.dataset.page === visiblePage || (navLink && link.dataset.page === parent);
   link.classList.toggle('active', selected);
   if (navLink && selected) link.setAttribute('aria-current', 'page');
   else if (navLink) link.removeAttribute('aria-current');
  });
  const titles = {create:'AI 创作',workbench:'灯效工作台',library:'灯效作品库',device:'设备与槽位',r6audio:'R6 声音',keymap:'键位编辑',history:'同步历史',models:'模型配置',miaocall:'喵唤 · Beta',settings:'工作室设置',support:'支持作者'};
  $('pageTitle').textContent = miamiHome ? '灯效工作室' : titles[page];
  if(page==='library')renderLibrary();if(page==='history')loadHistory();if(page==='keymap')renderKeys();if(page==='device')renderDevice();if(page==='models')aiUI?.loadSettings();
  $('main').scrollTop = 0;
  const target = miamiHome ? null : page === 'create'
   ? (requestedView === 'editor' && !$('creativeBrief').disabled ? $('creativeBrief') : $('conversationTitle'))
   : $('page-'+page)?.querySelector('h1,h2');
  if (target) {
   if (target.tagName !== 'TEXTAREA') target.setAttribute('tabindex', '-1');
   target.focus?.({preventScroll:true});
  }
 }
 const navGroups=[['创作',[['create','sparkle','AI 创作'],['workbench','studio','灯效工作台'],['library','library','灯效作品库']]],['键盘',[['keymap','keymap','键位编辑'],['device','device','设备与槽位'],['r6audio','audio','R6 声音']]],['设置',[['miaocall','sparkle','喵唤 · Beta']]]];
 if(browser)for(const group of navGroups)group[1]=group[1].filter(item=>item[0]!=='miaocall');
 $('nav').innerHTML=navGroups.map(([label,items])=>`<div class="nav-group"><div class="nav-group-label">${label}</div>${items.map(([p,i,n])=>`<button class="nav-item ${p==='create'?'active':''}" data-page="${p}" ${p==='create'?'aria-current="page"':''}>${icon(i)}${n}${p==='library'?'<span class="nav-badge" id="navCount">'+state.designs.length+'</span>':''}</button>`).join('')}</div>`).join('');
 for(const page of ['device','history']){const section=$('page-'+page),heading=section?.querySelector('.page-heading');if(heading){const tabs=document.createElement('div');tabs.className='device-subnav';tabs.setAttribute('aria-label','设备功能');tabs.innerHTML=[['device','设备与槽位'],['history','同步记录']].map(([p,n])=>`<button class="button" data-page="${p}" aria-current="${p===page?'page':'false'}">${n}</button>`).join('');heading.after?.(tabs);}}
 $('settingsNav').innerHTML=icon('settings')+'设置';if($('supportNav'))$('supportNav').innerHTML=icon('heart')+'支持作者';$('importBtn').innerHTML=icon('import')+'导入';$('sparkleIcon').innerHTML=icon('sparkle');$('restartBtn').innerHTML=icon('restart');$('keyboardIcon').innerHTML=icon('device');
 document.querySelectorAll('[data-page]').forEach(button=>button.addEventListener('click', () => {
  const editor = button.dataset.page === 'create' && button.closest('#nav, #studioNav') && window.StudioTheme?.get() === 'miami';
  navigate(button.dataset.page, {miamiView:editor ? 'editor' : undefined, trigger:button});
 }));
 $('deviceMini').onclick=()=>navigate('device');$('deviceLink').onclick=()=>navigate('device');
 const preview=new window.KeyboardPreview($('keyboardPreview'),{view:keyboard.id,views:keyboard.views,design:state.selected,onFrame:frame=>{state.frame=frame.frame;if(isEmptyDesign(state.selected)){$('frameSeek').max=0;$('frameSeek').value=0;$('frameLabel').textContent='暂无作品';$('stageName').textContent='导入、创作或恢复一套灯效';return;}const top=frame.frameCount,key=frame.keyFrameCount||state.selected.keyframes.length,tick=frame.tick??frame.frame,total=frame.combinedFrameCount||M.cycle(state.selected),pad=n=>String(n+1).padStart(3,'0');$('frameSeek').max=total-1;$('frameSeek').value=tick;$('frameLabel').textContent=top===key?'顶屏 / 轴灯 '+pad(frame.frame)+' / '+top:'顶屏 '+pad(frame.frame)+' / '+top+' · 轴灯 '+pad(frame.keyFrame??tick%key)+' / '+key+' · 循环 '+pad(tick)+' / '+total;$('frameLabel').setAttribute('title','共同循环进度 '+(tick+1)+' / '+total+'；顶屏与轴灯按各自帧数循环');$('stageName').textContent=frame.stage||'灯效循环';$('playBtn').innerHTML=icon(frame.playing?'pause':'play');$('playBtn').setAttribute('aria-label',frame.playing?'暂停动画':'播放动画');}});
 preview.setVisible?.(false);
 preview.ready.catch(e=>{status('键盘预览加载失败');$('keyboardPreview').insertAdjacentHTML('afterend','<div class="sync-error preview-error">键盘预览失败：'+esc(e.message)+'</div>');toast(e.message);});
 $('playBtn').innerHTML=icon(preview.playing?'pause':'play');$('playBtn').onclick=()=>preview.playing?preview.pause():preview.play();$('restartBtn').onclick=()=>{preview.seek(0);preview.play();};$('frameSeek').oninput=e=>preview.seek(Number(e.target.value));
 $('rendererSelect').onchange=e=>preview.setRenderer(e.target.value);$('keyModeSelect').onchange=e=>preview.setKeyMode(e.target.value);
 $('brightness').oninput=e=>{if(state.closing)return;state.brightness=Number(e.target.value);preview.setBrightness(state.brightness);updateParameters();saveWorkspace();};
 function applySpeed(value){if(state.closing)return false;const speed=Number(value);if(!String(value).trim()||!Number.isInteger(speed)||speed<1||speed>32767)return false;state.speedMs=speed;preview.setSpeed(speed);updateParameters();saveWorkspace();return true;}
 $('speed').oninput=e=>applySpeed(e.target.value);
 if($('speedNumber')){$('speedNumber').oninput=e=>{if(!applySpeed(e.target.value))e.target.setCustomValidity?.('请输入 1–32767 的整数');else e.target.setCustomValidity?.('');};$('speedNumber').onchange=e=>{if(!applySpeed(e.target.value)){e.target.value=state.speedMs;e.target.setCustomValidity?.('');toast('每帧时间必须为 1–32767 毫秒的整数。');}};}
 function updateParameters(){$('brightness').value=state.brightness;$('brightnessLabel').textContent=state.brightness+'%';const common=state.speedMs>=10&&state.speedMs<=100&&!isEmptyDesign(state.selected);$('speed').disabled=!common;if(common)$('speed').value=state.speedMs;$('speed').setAttribute('title',common?'常用节奏 10–100 ms / 帧':'当前使用自定义节奏 '+state.speedMs+' ms / 帧，请在数值框调整');if($('speedNumber'))$('speedNumber').value=state.speedMs;if($('speedModeNote'))$('speedModeNote').textContent=common?'常用节奏 10–100 ms；自定义值按原值播放。':'当前使用自定义节奏 '+state.speedMs+' ms / 帧；按原值播放，可在数值框调整。';$('speedLabel').textContent=state.speedMs+' ms / 帧';$('durationLabel').textContent=(isEmptyDesign(state.selected)?0:M.cycle(state.selected)*state.speedMs/1000).toFixed(2)+' s';$('draftBadge').textContent=window.StudioAI?.isAIWork(state.selected)?'AI 作品':state.selected.origin==='template-variant'?'模板变体':(state.brightness!==100||state.speedMs!==state.selected.speed_ms)?'参数草稿':'原始作品';}
 function selectDesign(design,options={}){if(state.closing)return;if(!design){toast(options.mode==='disabled'?'此槽位已停用，没有可预览的动画；可以放入新作品覆盖。':options.mode==='text'?'此槽位使用文字模式，不属于动画预览；可以放入新作品覆盖。':'此槽位暂无可预览的本机灯效，请从作品库选择。');return;}const wasEmpty=isEmptyDesign(state.selected);state.selected=design;state.brightness=options.brightness??design.preview_brightness??100;state.speedMs=options.speedMs??design.speed_ms;preview.setDesign(design);preview.setBrightness(state.brightness);preview.setSpeed(state.speedMs);if(isEmptyDesign(design))preview.pause();else if(wasEmpty&&!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)preview.play();$('designTitle').textContent=design.name;$('designDescription').textContent=design.description||'顶部与轴灯同步编排。';$('framesCount').textContent=isEmptyDesign(design)?0:design.frames.length;$('frameSeek').max=M.cycle(design)-1;$('frameSeek').value=0;$('palette').innerHTML=(design.palette||[]).slice(0,5).map(c=>`<span class="color-chip" data-color="${esc(c)}" style="background:${esc(c)}" title="${esc(c)}"></span>`).join('');renderDesignSelect();updateParameters();aiUI?.showCreation(design);libraryUI?.refreshSelection();document.querySelectorAll('.name-editor').forEach(el=>el.hidden=D.designs.some(original=>original.id===design.id)||isLegacyDesign(design)||isEmptyDesign(design));refreshSelectionActions();saveWorkspace();}
 function renderDesignSelect(){
  const designs=state.designs.filter(design=>!isRetiredCatalogDesign(design));
  $('navCount').textContent=designs.length;
  $('designSelect').disabled=isEmptyDesign(state.selected);
  if(isEmptyDesign(state.selected)){$('designSelect').innerHTML='<option value="" selected>暂无作品</option>';return;}
  $('designSelect').innerHTML=designs.map(d=>`<option value="${esc(d.id)}" ${d.id===state.selected.id?'selected':''}>${esc(d.name)}</option>`).join('');
  if(!designs.some(d=>d.id===state.selected.id))$('designSelect').insertAdjacentHTML('beforeend',`<option value="${esc(state.selected.id)}" selected>${esc(state.selected.name)}</option>`);
 }
 $('designSelect').onchange=e=>selectDesign(resolveDesign(e.target.value)||state.selected);
 function chooseTarget(slot){if(!Number.isInteger(slot)||slot<1||slot>3||state.aiBusy||(state.voiceBusy||state.miaoCallBusy)||state.executing||state.hardwareBusy||state.preparingSync||state.closing)return;state.targetSlot=slot;renderSlots();saveWorkspace();}
 function discardSlot(slot){if(state.savingSlot||state.aiBusy||(state.voiceBusy||state.miaoCallBusy)||state.executing||state.hardwareBusy||state.preparingSync||state.closing)return;if(!state.pending.delete(slot))return;renderSlots();saveWorkspace();toast('槽位 '+String(slot).padStart(2,'0')+' 草稿已撤销；键盘上的灯效未改变。');}
 function sameLights(first,second){
  return first===second || !!first && !!second && ['frames','keyframes'].every(field=>{
   const a=first[field],b=second[field];
   return a.length===b.length&&a.every((row,i)=>row.length===b[i].length&&row.every((color,j)=>color===b[i][j]));
  });
 }
 function fitSlots(config,sources=[]){
  const previous=state.slots;
  const catalogue=[...state.designs,...legacyDesigns.filter(isLegacyDesign)];
  state.slots=[1,2,3].map(slot=>{
   const page=config?.page_data?.find(p=>Number(p.page_index)===slot+4);
   const enabled=!!page&&page.valid!==false&&page.valid!==0,wordEnabled=!!page?.word_page?.valid;
   const extracted=page?M.fromPage(page,slot):null;
   const prior=previous[slot-1]?.design;
   const candidates=[sources.find(item=>item.slot===slot)?.design,prior?.origin==='last-written'?null:prior,...catalogue,prior];
   const match=extracted&&candidates.find(design=>sameLights(design,extracted));
   const known=match&&(catalogue.find(design=>design.id===match.id&&design.name===match.name&&sameLights(design,match))||match);
   if(extracted&&!known){extracted.name='已同步灯效 '+slot;extracted.origin='last-written';}
   return {slot,design:known||extracted,enabled,wordEnabled,mode:page&&!enabled?'disabled':wordEnabled?'text':extracted?'animation':'empty',
    brightness:page?.lightness??100,speedMs:page?.speed_ms??40};
  });
 }
 function currentSlot(slot){
  if(!state.workspaceLoaded||!Number.isInteger(slot)||slot<1||slot>3)return null;
  const pending=state.pending.get(slot),item=pending||state.slots[slot-1];
  return item?.design?{slot,design:item.design,brightness:item.brightness,speedMs:item.speedMs,pending:!!pending}:null;
 }
 function requireSlotAccess(){
  if(!state.workspaceLoaded)throw Error('工作区尚未就绪，请稍后再试。');
  if(configurationBusy()||!$('syncModal').hidden)throw Error('请先完成或关闭当前操作，再更改槽位。');
 }
 function slotParameters(design,options){
  const brightness=options.brightness??design.preview_brightness??100,speedMs=options.speedMs??design.speed_ms;
  if(!Number.isInteger(brightness)||brightness<0||brightness>100||!Number.isInteger(speedMs)||speedMs<1||speedMs>32767)throw Error('槽位亮度或速度超出范围。');
  return {brightness,speedMs};
 }
 function assignSlot(slot,design,options={}){
  const write=async()=>{
   requireSlotAccess();
   if(!Number.isInteger(slot)||slot<1||slot>3)throw Error('请选择槽位 1、2 或 3。');
   M.validate(design);
   const parameters=slotParameters(design,options);
   const previous=state.pending.get(slot);
   const libraryDesign=state.designs.find(item=>item.id===design.id);
   // A version can go directly from the conversation to a slot, without occupying a library entry.
   const stored=libraryDesign&&libraryDesign.name===design.name&&sameLights(libraryDesign,design)?libraryDesign:M.copy(design);
   const draft={slot,design:stored,...parameters};
   state.pending.set(slot,draft);
   try{
    const result=await saveWorkspace({immediate:true,preserveStatus:true});
    if(!result?.saved)throw Error('槽位草稿未能保存到本机。');
   }catch(error){
    if(state.pending.get(slot)===draft){
     if(previous)state.pending.set(slot,previous);else state.pending.delete(slot);
    }
    throw error;
   }
   return currentSlot(slot);
  };
  slotWrites++;state.savingSlot=true;notifySlots();
  const operation=slotWriteQueue.then(write);
  slotWriteQueue=operation.catch(()=>{});
  return operation.finally(()=>{state.savingSlot=--slotWrites>0;renderSlots();});
 }
 async function synchronizeSlots(){
  requireSlotAccess();
  if(slotWrites)throw Error('槽位草稿正在保存，请稍后再同步。');
  const choices=[1,2,3].map(currentSlot);
  if(choices.some(item=>!item))throw Error('请先为三个槽位分别加载灯效。');
  const assignments=choices.map(({slot,design,brightness,speedMs})=>({slot,design,brightness,speedMs}));
  // Request the port in the original click's activation, then prepare a reviewable plan.
  if(!state.device.connected)await detect({propagate:true});
  return prepareSync(null,null,assignments);
 }
 function slotName(slot){return slot.design?.name||({disabled:'停用',text:'文字模式',empty:'空槽'}[slot.mode]||'空槽');}
 function thumbnail(canvas,design,index){if(!design)return;const requested=index??D.presetPreviews?.[design.id]??48;const at=Number.isInteger(requested)?Math.max(0,Math.min(requested,design.frames.length-1)):Math.min(48,design.frames.length-1);canvas.width=800;canvas.height=100;const ctx=canvas.getContext('2d');ctx.fillStyle='#050607';ctx.fillRect(0,0,800,100);const frame=design.frames[at];frame.forEach((c,i)=>{const x=(i%40)*20+2,y=Math.floor(i/40)*20+2;ctx.fillStyle=c;ctx.fillRect(x,y,15,15);});}
 function renderSlots(){
  notifySlots();
  const busy=state.savingSlot||state.aiBusy||(state.voiceBusy||state.miaoCallBusy)||state.executing||state.hardwareBusy||state.preparingSync||state.closing;
  $('workbenchSlots').innerHTML=state.slots.map(slot=>{const pending=state.pending.get(slot.slot),s=pending||slot,selected=state.targetSlot===slot.slot;return `<article class="slot-card ${selected?'selected':''}"><button type="button" class="slot-target" data-target-slot="${slot.slot}" aria-pressed="${selected}" aria-label="选择目标槽位 ${String(slot.slot).padStart(2,'0')}" ${busy?'disabled':''}><div class="slot-meta"><span>SLOT ${String(slot.slot).padStart(2,'0')}</span><span class="badge ${pending?'pending':''}">${pending?'待同步':state.baselineMissing?'未记录':'上次同步'}</span></div><canvas class="led-thumbnail" data-thumb-slot="${slot.slot}" aria-label="${esc(slotName(s))} 灯屏缩略图"></canvas><div class="slot-title"><b>${esc(slotName(s))}</b><span>${s.design?.frames.length||0} 帧</span></div></button><div class="slot-card-actions"><button type="button" class="text-button" data-preview-slot="${slot.slot}" ${!s.design||busy?'disabled':''}>预览</button>${pending?`<button type="button" class="text-button" data-discard-slot="${slot.slot}" ${busy?'disabled':''}>撤销草稿</button>`:''}</div></article>`;}).join('');
  $('workbenchSlots').querySelectorAll('[data-thumb-slot]').forEach(c=>{const s=state.pending.get(Number(c.dataset.thumbSlot))||state.slots[Number(c.dataset.thumbSlot)-1];thumbnail(c,s.design);});
  $('workbenchSlots').querySelectorAll('[data-target-slot]').forEach(b=>b.onclick=()=>chooseTarget(Number(b.dataset.targetSlot)));
  $('workbenchSlots').querySelectorAll('[data-preview-slot]').forEach(b=>b.onclick=()=>{if(busy)return;const slot=Number(b.dataset.previewSlot),s=state.pending.get(slot)||state.slots[slot-1];if(!s.design)return;selectDesign(s.design,s);chooseTarget(slot);});
  $('workbenchSlots').querySelectorAll('[data-discard-slot]').forEach(b=>b.onclick=()=>discardSlot(Number(b.dataset.discardSlot)));
  const target=state.pending.get(state.targetSlot)||state.slots[state.targetSlot-1],targetDraft=state.pending.has(state.targetSlot),label=String(state.targetSlot).padStart(2,'0'),online=state.device.connected;
  $('targetSlotLabel').textContent='目标槽位 '+label;$('targetSlotContents').textContent=(target?slotName(target):'空槽')+(targetDraft?' · 待同步':'');
  $('assignBtn').textContent=(targetDraft?'更新槽位 '+label+' 草稿':'放入槽位 '+label);$('assignBtn').disabled=busy||isEmptyDesign(state.selected);
  $('syncSingleBtn').disabled=!targetDraft||busy||!online;$('syncSingleBtn').textContent='同步槽位 '+label;
  $('syncBtn').hidden=state.pending.size<2;$('syncBtn').disabled=$('deviceSyncBtn').disabled=!state.pending.size||busy||!online;
  $('syncBtn').textContent=$('deviceSyncBtn').textContent='同步全部'+(state.pending.size?' ('+state.pending.size+')':'');
  $('pendingHint').textContent=online?'先保存草稿，再同步到键盘。':'先保存草稿，再同步到键盘；请先检查连接。';
  $('slotsSource').textContent=state.pending.size?`${state.pending.size} 个草稿等待同步`:state.baselineMissing?'暂无同步记录':'上次同步记录';if(state.page==='device')renderDevice();refreshSelectionActions();renderKeys();r6AudioUI?.refresh();
 }
 function uniqueDesignId(id,used=new Set([...state.designs.map(d=>d.id),...state.trash.map(item=>item.design.id)])){let candidate=id;while(used.has(candidate)||D.designs.some(d=>d.id===candidate)||legacyDesigns.some(d=>d.id===candidate)||state.removedBuiltinIds.has(candidate)||candidate===emptyDesign.id)candidate=id.slice(0,215)+'-'+Date.now().toString(36)+'-'+(++designSequence);used.add(candidate);return candidate;}
 $('assignBtn').onclick=async()=>{
  if(isEmptyDesign(state.selected))return;
  const slot=state.targetSlot;
  try{await assignSlot(slot,state.selected,{brightness:state.brightness,speedMs:state.speedMs});status('槽位 '+slot+' 草稿已保存');toast('已放入槽位 '+slot+' 草稿。');}
  catch(error){toast(error.message);}
 };
 $('variantBtn').onclick=()=>{if(state.closing||state.aiBusy||(state.voiceBusy||state.miaoCallBusy)||state.executing)return;if(isEmptyDesign(state.selected)){toast('先导入、创作或恢复一套作品，再生成变体。');return;}try{if(state.designs.filter(d=>!D.designs.some(o=>o.id===d.id)).length>=30)throw Error('自定义作品已达 30 套，请先将部分作品移入回收站。');const d=M.variant(state.selected,$('paletteSelect').value,state.speedMs,$('creativeBrief').value.trim());d.id=uniqueDesignId(d.id);state.designs.push(d);selectDesign(d,{brightness:state.brightness,speedMs:state.speedMs});toast('模板变体已加入作品库，尚未同步到键盘。');status('本地模板变体已生成');navigate('workbench');}catch(e){toast(e.message);}};
 function downloadJSON(fileName,json){const blob=new Blob([JSON.stringify(json,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=fileName;link.click();setTimeout(()=>URL.revokeObjectURL(url),5000);}
 async function exportJSON(){if(state.closing)return;try{const full=$('exportFormat').value==='config';let json,fileName;if(full){if(!state.config||state.baselineMissing)throw Error('缺少完整配置基线，无法导出键盘配置。');json=M.merge(state.config,Array.from(state.pending.values()));fileName='Cyberboard-'+(state.device.productId||'draft')+'.json';}else{if(isEmptyDesign(state.selected))throw Error('暂无可导出的灯效作品，请先导入、创作或恢复。');json={...M.copy(state.selected),speed_ms:state.speedMs,preview_brightness:state.brightness};fileName=window.StudioLibrary.fileName(state.selected.name);}if(native){const result=await api('exportJSON',{fileName,json});if(result?.cancelled)return;}else downloadJSON(fileName,json);toast(full?'键盘配置已导出，包含已放入槽位的草稿与本机键位。':'灯效 JSON 已导出。');}catch(e){toast(e.message);}}
 $('exportBtn').onclick=exportJSON;
 async function importJSON(){if(state.aiBusy||(state.voiceBusy||state.miaoCallBusy)||state.executing||state.preparingSync||state.closing){toast('请先完成当前操作，再导入作品。');return;}try{let input;if(native){input=await api('importJSON');if(!input||input.cancelled)return;}else{input=await new Promise((resolve,reject)=>{const f=document.createElement('input');f.type='file';f.accept='.json';f.oncancel=()=>resolve(null);f.onchange=async()=>{try{const file=f.files[0];if(!file)return resolve(null);resolve({fileName:file.name,json:JSON.parse(await file.text())});}catch(e){reject(e);}};f.click();});if(!input)return;}if(state.aiBusy||(state.voiceBusy||state.miaoCallBusy)||state.executing||state.preparingSync||state.closing)throw Error('当前操作尚未完成，请稍后重新导入。');const designs=M.importDesigns(input.json,input.fileName);if(state.designs.filter(d=>!D.designs.some(o=>o.id===d.id)).length+designs.length>30)throw Error('导入后将超过 30 套自定义作品，请先整理作品库。');const used=new Set([...state.designs.map(d=>d.id),...state.trash.map(item=>item.design.id)]);designs.forEach(d=>{d.id=uniqueDesignId(d.id,used);M.validate(d);});state.designs.push(...designs);selectDesign(designs[0]);navigate('workbench');toast('已导入 '+designs.length+' 套灯效；原文件键位未导入。');}catch(e){toast('导入失败：'+e.message);}}
 $('importBtn').onclick=importJSON;$('libraryImportBtn').onclick=importJSON;
 async function exportPrompt(){if(state.closing)return;const base=state.page==='create'?(chatUI?.getSelectedDesign()||emptyDesign):state.selected,useReference=!!$('aiUseCurrentStyle').checked&&!isEmptyDesign(base);const json={kind:'cyberboard-ai-creative-brief',reference:useReference?base.name:null,prompt:M.prompt($('creativeBrief').value.trim(),base,{useReference})};try{if(native){const r=await api('exportJSON',{fileName:'cyberboard-creative-brief.json',json});if(r?.cancelled)return;}else downloadJSON('cyberboard-creative-brief.json',json);toast('创作规格与提示词已导出，可交给 AI 生成 JSON。');}catch(e){toast(e.message);}}
 $('promptBtn').onclick=exportPrompt;$('settingsPromptBtn').onclick=exportPrompt;
 function renderLibrary(){libraryUI?.render();}
 $('librarySearch').oninput=renderLibrary;
 function deviceLabel(){const id=state.device.productId,round=typeof id==='string'&&/^AM\d+R(\d+)$/.exec(id);return round?'CYBERBOARD R'+round[1]:id||'CYBERBOARD';}
 function renderMiniDeviceName(){if($('miniDeviceName'))$('miniDeviceName').textContent=deviceLabel()+(!state.device.connected&&state.device.productId?' · 记录':'');}
 function usedImportedConfiguration(){return browser&&loadedConfiguration?.ledSource==='imported-confirmed'&&configurationWritable();}
 function renderConnection(){notifySlots();const online=state.device.connected;renderMiniDeviceName();$('connectionBadge').classList.toggle('connected',online);$('connectionBadge').innerHTML='<span class="status-dot"></span>'+(online?'USB 已连接':'未连接');$('deviceMini').classList.toggle('connected',online);$('miniStatus').textContent=online?'USB 已连接 · '+state.device.productId:'尚未连接 · 缓存可预览';$('detectBtn').textContent=online?'刷新连接':'检查连接';$('sourceStatus').textContent=(state.baselineMissing?'灯效：暂无记录 · 键位：':usedImportedConfiguration()?'灯效：已确认的导入配置 · 键位：':'灯效：上次同步记录 · 键位：')+(state.keymap?.source==='live'&&online?'实时读取':state.baselineMissing?'尚未读取':'缓存');if(state.page==='device')renderDevice();}
 async function detect({propagate=false,allPorts=false}={}){if(browser&&!state.workspaceLoaded){toast('浏览器数据尚未载入，请稍后再连接。');return;}if(state.executing||state.aiBusy||(state.voiceBusy||state.miaoCallBusy)||state.hardwareBusy||state.preparingSync||state.closing)return;state.hardwareBusy=true;aiUI?.refresh();renderSlots();const buttons=[$('detectBtn'),$('deviceDetectBtn'),$('readKeysBtn'),$('allSerialPortsBtn')].filter(Boolean);buttons.forEach(b=>b.disabled=true);status('正在检查 USB 设备与键位…');try{const r=await api('detect',browser&&allPorts?{allPorts:true}:undefined);state.device={...state.device,...r.device,connected:!!r.connected};state.keymap=r.connected&&r.keymap?{...r.keymap,source:'live'}:null;if(r.config){state.config=r.config;state.baselineMissing=false;fitSlots(r.config);renderSlots();}else if(r.connected){state.config=null;state.baselineMissing=true;fitSlots(null);renderSlots();}renderConnection();renderKeys();status(r.connected?'设备已连接，键位读取完成':'未发现 Cyberboard USB 设备');if(!r.connected){if(propagate)throw Error('未发现键盘，请确认 USB 连接后重新检查。');toast('未发现键盘，请确认 USB 连接后重新检查。');}}catch(e){state.device.connected=false;state.keymap=null;renderConnection();renderKeys();status('设备检查未完成');if(propagate)throw e;toast(e.message);}finally{state.hardwareBusy=false;buttons.forEach(b=>b.disabled=false);aiUI?.refresh();renderSlots();}}
 $('detectBtn').onclick=detect;$('deviceDetectBtn').onclick=detect;
 function renderDevice(){const d=state.device;renderMiniDeviceName();$('deviceName').textContent=deviceLabel();$('deviceState').textContent=d.connected?'USB 已连接 · 键位可实时读取':'尚未连接 · 显示本地记录';$('deviceConnection').textContent=d.connected?'USB 在线':'离线';$('deviceDetails').innerHTML=`<dt>产品 ID</dt><dd class="mono">${esc(d.productId||'—')}</dd><dt>固件版本</dt><dd class="mono">${esc(d.firmware||'—')}</dd><dt>端口</dt><dd class="mono">${esc(d.connected?d.port||'已连接':'未检查')}</dd><dt>灯效数据来源</dt><dd>${state.baselineMissing?'缺少完整配置记录':usedImportedConfiguration()?'已确认的导入配置':browser?'此浏览器上次写入的完整配置':'CLI 上次写入的完整配置'}</dd>`;$('timeBtn').disabled=!d.connected||state.aiBusy||(state.voiceBusy||state.miaoCallBusy)||state.executing||state.hardwareBusy||state.preparingSync||state.closing;$('firmwareSetting').textContent=d.firmware?d.firmware+(d.connected?' · 当前设备':' · 上次记录'):'尚未读取';$('deviceSlotSource').textContent=usedImportedConfiguration()?'灯效来自已确认的导入配置；USB 无法读回灯效。':'灯效来自上次同步记录；顶部像素不支持读回。';$('deviceSlots').innerHTML=state.slots.map(original=>{const pending=state.pending.get(original.slot),s=pending||original;return`<div class="device-slot-row"><span class="mono">0${s.slot}</span><div><h3>${esc(slotName(s))}</h3><p>${s.design?`${s.design.frames.length} 顶屏帧 · ${s.design.keyframes.length} 轴灯帧 · ${s.speedMs} ms · ${s.brightness}% 亮度`:s.mode==='disabled'?'灯效页已停用；本机配置内容保留。':s.mode==='text'?'保留文字模式；没有可预览的灯效动画。':'没有可预览的顶部与轴灯动画。'}</p></div><canvas class="led-thumbnail" data-device-thumb="${s.slot}"></canvas><div><span class="badge ${pending?'pending':''}">${pending?'待同步':state.baselineMissing?'未记录':'上次同步'}</span><button class="text-button" data-edit-slot="${s.slot}" style="display:block;margin-top:8px">在工作台预览 ↗</button>${pending?`<button class="button" data-sync-slot="${s.slot}" style="margin-top:8px">同步此槽位</button><button class="text-button" data-discard-slot="${s.slot}" style="display:block">撤销草稿</button>`:''}</div></div>`;}).join('');document.querySelectorAll('[data-device-thumb]').forEach(c=>thumbnail(c,(state.pending.get(Number(c.dataset.deviceThumb))||state.slots[Number(c.dataset.deviceThumb)-1]).design));document.querySelectorAll('[data-edit-slot]').forEach(b=>b.onclick=()=>{const s=state.pending.get(Number(b.dataset.editSlot))||state.slots[Number(b.dataset.editSlot)-1];selectDesign(s.design,s);chooseTarget(s.slot);navigate('workbench');});document.querySelectorAll('[data-sync-slot]').forEach(b=>{b.disabled=!state.device.connected||state.aiBusy||(state.voiceBusy||state.miaoCallBusy)||state.executing||state.hardwareBusy||state.preparingSync||state.closing;b.onclick=()=>prepareSync(null,Number(b.dataset.syncSlot));});$('deviceSlots').querySelectorAll('[data-discard-slot]').forEach(b=>{b.disabled=state.aiBusy||(state.voiceBusy||state.miaoCallBusy)||state.executing||state.hardwareBusy||state.preparingSync||state.closing;b.onclick=()=>discardSlot(Number(b.dataset.discardSlot));});renderConfigurationPanel();renderClockStatus();}
 function configurationBusy(){return state.aiBusy||(state.voiceBusy||state.miaoCallBusy)||state.executing||state.hardwareBusy||state.preparingSync||state.closing;}
 function configurationWritable(loaded=loadedConfiguration){
  return loaded?.canWrite===true&&!configurationRequiresRead&&(!browser||
   (state.device.connected&&loaded.device?.port===state.device.port));
 }
 function configurationCandidates(result){
  return (result.baselineCandidates||[]).filter(item=>['browser','import'].includes(item.source)&&typeof item.token==='string');
 }
 function baselineChoiceList(candidates,busy){
  if(!candidates.length)return '';
  return '<div class="baseline-options" aria-label="确认完整配置来源">'+candidates.map((candidate,index)=>{
   const label=candidate.source==='import'?'已导入的完整 JSON':'此浏览器上次写入的记录';
   const details=[candidate.productId,candidate.firmware,candidate.updatedAt&&formatDate(candidate.updatedAt)].filter(Boolean).join(' · ');
   return `<div class="baseline-option"><div><strong>${label}</strong>${details?'<p>'+esc(details)+'</p>':''}</div><button class="button" type="button" data-baseline-option="${index}" ${busy?'disabled':''}>确认使用这份配置</button></div>`;
  }).join('')+'</div>';
 }
 function renderBaselineOptions(busy){
  if(!browser||!state.device.connected||baselineOptions?.port!==state.device.port)return '';
  if(baselineOptions.blocked)return '<p class="sync-error configuration-warning">'+esc(baselineOptions.blocked)+'</p>';
  return baselineChoiceList(baselineOptions.candidates,busy);
 }
 function renderConfigurationPanel(){
  const busy=configurationBusy(),loaded=loadedConfiguration,writable=configurationWritable(loaded);
  const current=loaded&&!configurationRequiresRead&&(!browser||
   (state.device.connected&&loaded.device?.port===state.device.port));
  $('readConfigurationBtn').disabled=!native||busy||(browser&&!state.device.connected);$('readConfigurationBtn').textContent=state.hardwareBusy?'正在读取…':'读取配置 JSON';
  $('exportConfigurationBtn').disabled=!loaded||busy;$('restoreBuiltinDefaultsBtn').disabled=!writable||busy;$('prepareBuiltinPlanBtn').disabled=!writable||!builtinSelection.size||busy;
  const source='<p class="configuration-source">灯效状态来自完整配置记录。USB 可读取当前 1400 个键码，无法读回完整灯效。</p>';
  const notice=configurationError?'<div class="sync-error configuration-warning">'+esc(configurationError)+'</div>':'';
  if(!browser&&!loaded){$('configurationContent').innerHTML=source+(notice||'<p class="configuration-hint">读取后可检查五个内置模式，导出完整 JSON，或选择需要恢复官网标准的模式。</p>');return;}
  const modes=browser?builtinModeNames.map((name,pageIndex)=>({
   ...(current?loaded.builtInModes.find(mode=>mode.pageIndex===pageIndex):undefined),name,pageIndex
  })):loaded.builtInModes;
  const rows=modes.map(mode=>{
   const known=typeof mode.enabled==='boolean';
   return `<label class="builtin-mode-row"><input type="checkbox" data-builtin-page="${mode.pageIndex}" ${builtinSelection.has(mode.pageIndex)&&writable?'checked':''} ${!writable||busy?'disabled':''}><span class="builtin-mode-name">${esc(mode.name)}</span><span class="badge">${known?(mode.enabled?'已启用':'已停用'):'状态未知'}</span><span>${known?esc(mode.brightness)+'% 亮度':'—'}</span><span>${known?esc(mode.speedMs)+' ms':'—'}</span></label>`;
  }).join('');
  const warning=loaded?.canWrite===false?'<div class="sync-error configuration-warning">'+esc(loaded.writeError?.message||(loaded.unsupportedPaths?.length?'暂无法安全写入 '+loaded.unsupportedPaths.join('、')+'。':'这份配置包含当前无法安全写入的项目。'))+'</div>':'';
  const provenance=current&&browser&&loaded.ledSource==='imported-confirmed'?'<p class="configuration-hint">灯效状态来自你确认的导入文件。键位已从当前设备读取。</p>':'';
  const hint=writable?'勾选要恢复到官网标准的模式。未勾选的模式和三个自定义槽位沿用这份完整配置。':browser&&!state.device.connected?'连接键盘后读取配置。':'读取并核对这把键盘的完整配置后，可准备恢复计划。';
  $('configurationContent').innerHTML=source+provenance+'<div class="builtin-mode-list">'+rows+'</div>'+notice+warning+renderBaselineOptions(busy)+'<p class="configuration-hint">'+hint+'</p>';
  $('configurationContent').querySelectorAll('[data-builtin-page]').forEach(box=>{box.onchange=()=>{if(loaded!==loadedConfiguration||configurationBusy()||!writable)return;const page=Number(box.dataset.builtinPage);if(box.checked)builtinSelection.add(page);else builtinSelection.delete(page);$('prepareBuiltinPlanBtn').disabled=!builtinSelection.size;};});
  $('configurationContent').querySelectorAll('[data-baseline-option]').forEach(button=>button.onclick=()=>{
   if(configurationBusy()||!state.device.connected||baselineOptions?.port!==state.device.port)return;
   const candidate=baselineOptions.candidates[Number(button.dataset.baselineOption)];
   if(candidate&&window.confirm('请确认这份完整配置属于当前连接的键盘，并且仍与键盘上最近一次完整写入一致。USB 无法读回灯效来核实。确认只会为本次连接选定配置来源，写入仍需单独确认。')){
    readConfiguration(candidate);
   }
  });
 }
 async function readConfiguration(candidate=null){
  if(configurationBusy()){toast('当前操作完成后再读取配置。');return;}
  const currentRequest=++configurationRequest;loadedConfiguration=null;baselineOptions=null;configurationError='';configurationRequiresRead=false;builtinSelection.clear();state.hardwareBusy=true;aiUI?.refresh();renderSlots();renderConfigurationPanel();status('正在读取本机完整配置记录与设备当前键码…');
  try{
   const result=candidate?await api('confirmDeviceBaseline',{source:candidate.source,token:candidate.token,confirmed:true}):await api('readConfiguration');
   if(currentRequest!==configurationRequest||state.page!=='device')return;
   if(!result.config){
    state.config=null;state.baselineMissing=true;fitSlots(null);
    state.device={...state.device,...result.device,connected:true};
    if(result.keymap){state.keymap={...result.keymap,source:'live'};renderKeys();}
    const candidates=configurationCandidates(result);
    baselineOptions={port:state.device.port,candidates,blocked:result.baselineBlocked};
    configurationError='当前键码已从 USB 读取。此设备还没有已确认的完整配置。';
    renderConnection();status('没有完整配置记录 · 当前键码已读取');return;
   }
   const indices=new Set((result.builtInModes||[]).map(mode=>mode.pageIndex));
   if(typeof result.sourceHash!=='string'||!result.sourceHash||result.builtInModes.length!==5||indices.size!==5||![0,1,2,3,4].every(page=>indices.has(page)))throw Error('配置 JSON 或内置模式记录不完整，请重新读取。');
   loadedConfiguration=M.copy(result);state.device={...state.device,...result.device,connected:true};
   if(browser&&result.canWrite===true){state.config=M.copy(result.config);state.baselineMissing=false;fitSlots(state.config);}
   if(result.keymap){state.keymap={...result.keymap,source:'live'};renderKeys();}
   renderConnection();status(result.canWrite===true?'配置 JSON 已确认 · 可准备同步或恢复计划':'配置 JSON 已读取 · 存在当前不能安全写入的项目');
  }catch(error){if(currentRequest===configurationRequest&&state.page==='device'){configurationError=error.message+(error.code==='baseline_missing'?' 没有生成完整配置 JSON；未知灯效无法从 USB 读回。':'');status('配置 JSON 未读取完成');}}finally{state.hardwareBusy=false;aiUI?.refresh();renderSlots();renderConfigurationPanel();}
 }
 async function exportConfiguration(){
  if(configurationBusy()||!loadedConfiguration)return;
  const json=M.copy(loadedConfiguration.config),fileName='Cyberboard-'+(loadedConfiguration.device?.productId||state.device.productId||'configuration')+'-read.json';
  try{if(native){const result=await api('exportJSON',{fileName,json});if(result?.cancelled)return;}else downloadJSON(fileName,json);toast('完整 JSON 已导出。灯效来自确认的配置，键码来自读取时的设备。');}catch(error){toast(error.message);}
 }
 function markConfigurationForRead(message){if(!loadedConfiguration)return;configurationRequiresRead=true;builtinSelection.clear();configurationError=message||'配置已更新，请重新读取配置 JSON 后再准备修改。';renderConfigurationPanel();}
 async function prepareBuiltinPlan(){
  if(configurationBusy()){toast('当前操作完成后再准备修改计划。');return;}
  const loaded=loadedConfiguration,pageIndices=[...builtinSelection].sort((a,b)=>a-b);
  if(!configurationWritable(loaded)){toast('请先读取可安全写入的配置 JSON。');return;}
  if(!pageIndices.length){toast('先勾选需要恢复官网标准的内置模式。');return;}
  const currentRequest=++planRequest;state.plan=null;state.preparingSync=true;aiUI?.refresh();renderSlots();openSync();$('syncTitle').textContent='内置模式修改计划';$('syncContent').innerHTML='<div class="loading-line">'+icon('loader')+'核对读取来源与当前键码，准备指定内置模式…</div>';
  try{
   const plan=await api('builtInPlan',{sourceHash:loaded.sourceHash,pageIndices});
   if(currentRequest!==planRequest||$('syncModal').hidden||loaded!==loadedConfiguration)return;
   const reviewed=plan.builtinSummary?.map(mode=>mode.pageIndex);
   if(plan.kind!=='builtin-modes'||reviewed?.length!==pageIndices.length||!pageIndices.every(page=>reviewed.includes(page)))throw Error('内置模式计划与所选项目不一致，尚未写入键盘。');
   acceptPlan(plan);
  }catch(error){if(currentRequest===planRequest&&!$('syncModal').hidden){$('syncContent').innerHTML='<div class="sync-error">'+esc(error.message)+'</div><p class="sync-note">请重新读取配置 JSON 后再准备计划；尚未写入键盘。</p>';markConfigurationForRead('上次读取的来源需要重新确认，请重新读取配置 JSON。');status('内置模式计划未通过检查 · 请重新读取配置');}}finally{state.preparingSync=false;aiUI?.refresh();renderSlots();renderConfigurationPanel();}
 }
 $('readConfigurationBtn').onclick=()=>readConfiguration();$('exportConfigurationBtn').onclick=exportConfiguration;$('prepareBuiltinPlanBtn').onclick=prepareBuiltinPlan;
 $('restoreBuiltinDefaultsBtn').onclick=()=>{if(configurationBusy()||!configurationWritable())return;builtinSelection.clear();[0,1,2].forEach(page=>builtinSelection.add(page));renderConfigurationPanel();status('已选择电量、马赛克和时钟 · 准备计划后再同步');};
 function renderClockStatus(){
  const label=$('deviceClockStatus');
  if(!label)return;
  const active=browser&&state.device.connected&&clockStatus?.port===state.device.port?clockStatus:null;
  label.hidden=!active;
  label.textContent=active?.message||'';
 }
 $('timeBtn').onclick=async()=>{
  if(!state.device.connected||configurationBusy())return;
  const port=state.device.port;
  state.hardwareBusy=true;aiUI?.refresh();renderSlots();
  $('timeBtn').disabled=true;
  clockStatus={port,message:'正在发送电脑当前时间…'};
  renderClockStatus();
  try{
   const result=await api('setTime',browser?{}:{timezone:'Asia/Shanghai'});
   if(result.success!==true||result.deviceAck!==true)throw Error('键盘未确认校时。');
   clockStatus={port,message:'键盘已确认校时 · 时间未读回'};
   if(!browser)toast('键盘已确认校时。');
  }catch(error){
   clockStatus={port,message:error.message||'键盘未确认校时。'};
   toast(clockStatus.message);
  }finally{
   state.hardwareBusy=false;aiUI?.refresh();renderSlots();renderDevice();
  }
 };
 function renderKeys(){keymapUI?.render();}
 async function loadHistory(){if(native){try{const r=await api('history');state.history=r.history||[];}catch(e){toast(e.message);}}renderHistory();}
 function formatDate(s){if(!s)return'本地配置快照';const date=new Date(s);return isNaN(date)?s:date.toLocaleString('zh-CN',{hour12:false});}
 function syncStateText(value){if(value?.deviceState==='unknown'||value?.deviceMayHaveChanged&&value?.transferState!=='acknowledged')return '设备状态未知 · 需重新检查';if(value?.keymapVerification==='verified')return '设备已回执 · 键位已验证 · 灯效无回读';if(value?.transferState==='sent')return '数据已发送 · 尚未验证';if(value?.transferState==='not-started')return '尚未向设备写入';return '历史记录 · 验证状态未记录';}
 function renderHistory(){$('historyList').innerHTML=state.history.length?state.history.map(h=>`<article class="history-row"><span class="history-glyph">${icon('history')}</span><div><h3>${esc(formatDate(h.createdAt))}</h3><p>${esc(h.filename||h.id)} · ${esc(h.snapshotScope==='before-write'?'写入前备份':'本机记录')}<br>${esc(syncStateText(h))}</p></div><button class="button" data-restore="${esc(h.snapshotId||h.id)}" ${browser&&h.canRestore===false?'disabled title="这份记录不包含可恢复的旧灯效完整配置"':''}>${browser&&h.canRestore===false?'仅键码记录':'准备恢复灯效'}</button></article>`).join(''):'<div class="empty-state"><h3>暂未读取到本地同步历史</h3><p>在桌面 App 中完成同步后，完整配置备份会出现在这里。</p></div>';document.querySelectorAll('[data-restore]').forEach(b=>b.onclick=()=>prepareSync(b.dataset.restore));}
 $('firmwareCheckBtn').onclick=async()=>{if(configurationBusy())return;$('firmwareCheckBtn').disabled=true;$('firmwareCheckStatus').textContent='正在识别 R6 并查询官网版本…';state.hardwareBusy=true;try{const result=await api('r6FirmwareStatus');$('firmwareCheckStatus').textContent=(result.currentVersion?'当前：'+result.currentVersion+'。':'')+(result.latestVersion?'官网：'+result.latestVersion+'。':'')+(result.message||'版本状态未知，请在官网核对。');}catch(error){$('firmwareCheckStatus').textContent=error.message||'版本检查未完成。';}finally{state.hardwareBusy=false;$('firmwareCheckBtn').disabled=!native;renderSlots();}};
 if(!native)$('firmwareCheckBtn').disabled=true;
 $('historyRefreshBtn').onclick=loadHistory;
 function openSync(stationReview=false){
  window.StudioFloatingMotion?.moveWorkspace();
  $('syncModal').toggleAttribute('data-floating-slot-review',stationReview);
  $('syncModal').hidden=false;
  $('executeBtn').hidden=false;
  $('executeBtn').disabled=true;
  $('executeBtn').textContent=stationReview?'确认写入':'同步到键盘';
  $('syncTitle').textContent=stationReview?'同步到键盘':'同步计划';
  $('closeSyncBtn').disabled=false;$('cancelSyncBtn').disabled=false;
 }
 function closeSync(){if(state.executing)return;window.StudioFloatingMotion?.moveWorkspace();planRequest++;$('syncModal').hidden=true;state.plan=null;$('executeBtn').disabled=true;}
 $('closeSyncBtn').onclick=closeSync;$('cancelSyncBtn').onclick=closeSync;
 function firstSetupLimitations(){return '<div class="sync-note first-setup-limitations">首次配置会覆盖无法读回的旧灯效、文字和其他灯光模式；独立宏、交换键和换键表无法保留。<br>本次只保留当前 1400 个键码，并原样重写、读回校验；不能保证所有特殊功能都被保留。</div>';}
 function renderFirstSetup(assignments,currentRequest){
  $('syncTitle').textContent='这台键盘尚无完整配置记录';
  $('syncContent').innerHTML='<div class="first-setup-panel"><h3>可以直接在 App 中建立首次配置</h3><p>这台键盘在本机没有完整配置记录，可以直接建立新配置。不要用另一把键盘的配置记录代替。</p>'+firstSetupLimitations()+'<div class="sync-note">本次选中的草稿会填入对应槽位；其他自定义槽位将停用并写为黑屏，电量、马赛克、时钟采用官网标准内置模式；文字和流光采用官网标准设置（默认停用）。<br>准备计划只会检查设备、读取当前键码并保存键码快照；不会写入键盘。</div><button type="button" class="button" id="prepareInitializationBtn">准备首次配置</button><p class="sync-note">如果你已有这台键盘自己的完整配置记录，也可以迁移该记录后使用普通同步。</p></div>';
  $('executeBtn').disabled=true;
  $('prepareInitializationBtn').onclick=()=>prepareInitialization(assignments,currentRequest);
  if(browser){const panel=$('syncContent').querySelector('.first-setup-panel');if(panel){panel.querySelector('h3').textContent='在浏览器中建立配置记录';panel.querySelector('p').textContent='此浏览器没有已确认的完整配置。可以先在设备页导入这台键盘的完整 JSON 作为写入参考，再准备计划；导入不会写入设备。';const note=panel.querySelector('.sync-note');if(note)note.textContent='准备计划会列出三个槽位的实际目标，并读取和保留当前 1400 个键码。使用导入配置时，以导入内容及草稿作为目标；没有导入配置时，未选中槽位停用并写黑屏，内置模式采用官网标准。只有确认计划后才会写入键盘。';}}
  status('缺少这台键盘的完整配置记录 · 可准备首次配置');
 }
 function acceptPlan(plan,sources=[]){reviewedSlotSources=sources;state.plan=plan;state.device={...state.device,...plan.device,connected:true};if(plan.keymap){state.keymap={...plan.keymap,source:'live'};renderKeys();}renderConnection();renderPlan(plan);}
 function renderPlan(plan){
  const imported=browser&&plan.initializationSource==='imported';
  const preservation=plan.keymapPreservation,live=preservation?.source==='live'&&preservation.comparedKeycodes===1400&&plan.keyChangeCount===0,initialization=plan.initialization===true;
  const reviewedSlots=new Set((plan.summary||[]).map(s=>s.slot));
  if(!live||initialization&&(plan.backupScope!=='live-keymap-only'||plan.ledSource!=='unknown-before-initialization'||reviewedSlots.size!==3||![1,2,3].every(slot=>reviewedSlots.has(slot)))){$('syncContent').innerHTML='<div class="sync-error">同步计划未确认完整当前键位或全部首次配置槽位，请重新准备计划；尚未写入键盘。</div>';$('executeBtn').disabled=true;return;}
  const difference=preservation.differentFromStored||0,physical=preservation.differentPhysicalBindings||0;
  if(plan.kind==='builtin-modes'){
   const modes=plan.builtinSummary;
   if(!Array.isArray(modes)||!modes.length||(plan.changedSlots||[]).length||(plan.appliedSlots||[]).length||modes.some(mode=>!Number.isInteger(mode.pageIndex)||mode.pageIndex<0||mode.pageIndex>4)){$('syncContent').innerHTML='<div class="sync-error">指定内置模式的修改范围未通过检查；尚未写入键盘。</div>';$('executeBtn').disabled=true;return;}
   const importedSource=plan.ledSource==='imported-confirmed';
   $('syncTitle').textContent='内置模式修改计划';$('executeBtn').textContent=browser?'确认写入':'同步指定内置模式';
   const source=importedSource?'灯效来自你确认的完整 JSON。':'灯效来自上次写入的完整配置。';
   $('syncContent').innerHTML=modes.map(mode=>`<div class="plan-item"><b>${esc(mode.name)} · 官网标准${mode.enabled?'启用':'停用'}</b><span>${esc(mode.brightness)}% · ${esc(mode.speedMs)} ms</span></div>`).join('')+`<div class="sync-note">上方模式将应用官网标准。其余内置模式和三个自定义槽位沿用这份完整配置。待同步槽位草稿留在浏览器。</div><div class="sync-check">${icon('check')}<b>变更前的完整配置已备份</b></div><div class="sync-check">${icon('check')}<b>已读取当前 1400 个键码，计划原样保留</b></div>${difference>0?`<div class="sync-note">当前键码与旧记录有 ${esc(difference)} 个不同，本次采用刚读取的当前键码。</div>`:''}<div class="sync-note">${source} 灯效无法通过 USB 完整读回。<br>完整传输约 ${Math.ceil(plan.estimatedSeconds||0)} 秒，${plan.totalFrames||0} 个数据包。</div>`;
   $('executeBtn').disabled=false;return;
  }
  const items=(plan.summary||[]).map(s=>`<div class="plan-item"><b>槽位 0${s.slot} · ${esc(s.name||(initialization?'黑屏':'恢复灯效'))}${s.enabled===false?' · 停用':''}${initialization&&s.enabled===false?' / 黑屏':''}${s.wordEnabled===true?' · 文字模式':''}</b><span>${s.topFrames} / ${s.keyFrames} 帧</span></div>`).join('');
  const transfer=`<div class="sync-note">完整传输约 ${Math.ceil(plan.estimatedSeconds||0)} 秒，${plan.totalFrames||0} 个数据包。</div>`;
  const stationReview=$('syncModal').hasAttribute('data-floating-slot-review');
  $('syncTitle').textContent=initialization?(imported?'导入配置应用计划':'首次配置计划'):stationReview?'同步到键盘':'同步计划';
  $('executeBtn').textContent=initialization?'建立配置并同步':stationReview?'确认写入':'同步到键盘';
  if(initialization){
   const initializationNote=imported?'将导入文件的完整配置应用到这台键盘，并叠加本次选中的槽位草稿。上方列出三个槽位的实际目标；当前 1400 个键码仍按刚读取的设备原样保留。导入文件未通过灯效读回验证，不代表设备现有内容。':'三个自定义槽位都会写入；选中草稿以外的槽位停用并写为黑屏，电量、马赛克、时钟采用官网标准内置模式；文字和流光采用官网标准设置（默认停用）。';
   $('syncContent').innerHTML=items+'<div class="sync-note">'+esc(initializationNote)+'</div>'+firstSetupLimitations()+transfer+`<div class="sync-check">${icon('check')}<b>当前 1400 个键码已读取，键码快照已保存</b></div><div class="sync-note">这份快照只含键码，不是旧灯效或原完整配置的备份，无法恢复未知旧灯效。首次同步成功后会建立新的完整配置记录。</div><label class="initialization-acknowledgement"><input type="checkbox" id="initializationAcknowledged"><span>${imported?'我确认将导入配置作为写入目标，设备现有灯效无法读回备份；同意按上方计划建立新的完整配置记录。':'我理解旧灯效、文字、其他模式，以及独立宏、交换键和换键表无法保留，同意按上方三个槽位计划建立首次配置。'}</span></label>`;
   $('executeBtn').disabled=true;
   const acknowledgement=$('initializationAcknowledged');
   acknowledgement.onchange=()=>{if(state.plan!==plan||$('syncModal').hidden)return;$('executeBtn').disabled=!acknowledgement.checked||state.executing||state.preparingSync;};
   return;
  }
  const configurationSource=browser&&plan.ledSource==='imported-confirmed'?'已确认的导入配置':'本机上次写入记录';
  $('syncContent').innerHTML=items+`<div class="sync-note">${(plan.changedSlots||[]).length} 个自定义槽位将改变；其他灯效与配置沿用${configurationSource}。</div>`+transfer+`<div class="sync-check">${icon('check')}<b>完整配置备份已创建</b></div><div class="sync-check">${icon('check')}<b>当前 1400 个键码已读取，本次原样保留，键位修改 0</b></div>${difference>0?`<div class="sync-note">与旧记录 ${esc(difference)} 个键码不同，其中实体键绑定 ${esc(physical)} 个；本次采用刚读取的当前键位。</div>`:''}<div class="sync-note">USB 无法读回灯效像素。同步完成依据是协议确认，全部当前键码会读回校验。</div>`;
  $('executeBtn').disabled=false;
 }
 async function prepareInitialization(assignments,sourceRequest){
  if(sourceRequest!==planRequest||$('syncModal').hidden)return;
  if(state.aiBusy||(state.voiceBusy||state.miaoCallBusy)||state.executing||state.hardwareBusy||state.preparingSync||state.closing){toast('当前操作完成后再准备同步。');return;}
  const currentRequest=++planRequest;state.plan=null;state.preparingSync=true;aiUI?.refresh();renderSlots();$('executeBtn').disabled=true;$('syncTitle').textContent='准备首次配置';$('syncContent').innerHTML='<div class="loading-line">'+icon('loader')+'读取当前键码，准备三个槽位并保存键码快照…</div>';
  try{const r=await api('initializePlan',{assignments,preserveCurrentKeymap:true});if(currentRequest!==planRequest||$('syncModal').hidden)return;if(r.initialization!==true)throw Error('首次配置计划未通过检查；尚未写入键盘。');acceptPlan(r,assignments);}catch(e){if(currentRequest===planRequest&&!$('syncModal').hidden){$('syncContent').innerHTML='<div class="sync-error">'+esc(e.message)+'</div>';status('首次配置计划未通过检查');}}finally{state.preparingSync=false;aiUI?.refresh();renderSlots();}
 }
 function syncReviewOpen(request){return request===planRequest&&!$('syncModal').hidden;}
 function renderSyncBaselineReview(request,continuePlan,candidates=[],message=''){
  const content=$('syncContent');
  $('executeBtn').hidden=true;
  $('syncTitle').textContent='核对键盘配置';
  content.innerHTML='<p class="sync-note">USB 可以读取当前键位。要保留原有灯效和内置模式，需要确认这台键盘最近一次完整写入的配置记录。</p>'+
   (message?'<div class="sync-error" role="status">'+esc(message)+'</div>':'')+
   (candidates.length?'<p class="sync-note">只在确定记录属于当前这把键盘、且仍与它最近一次完整写入一致时确认。接下来会显示写入清单。</p>'+baselineChoiceList(candidates,false):'')+
   '<button class="button" type="button" data-sync-baseline-read>'+ (candidates.length||message?'重新读取配置':'读取并核对配置') +'</button>';
  const read=content.querySelector('[data-sync-baseline-read]');
  const choices=content.querySelectorAll('[data-baseline-option]');
  read.onclick=()=>checkSyncBaseline(request,continuePlan);
  choices.forEach(button=>{button.onclick=()=>checkSyncBaseline(request,continuePlan,candidates[Number(button.dataset.baselineOption)]);});
  (choices[0]||read).focus({preventScroll:true});
 }
 async function checkSyncBaseline(request,continuePlan,candidate){
  if(!syncReviewOpen(request)||configurationBusy())return;
  state.preparingSync=true;aiUI?.refresh();renderSlots();
  $('syncContent').innerHTML='<div class="loading-line" role="status">'+icon('loader')+
   (candidate?'正在确认记录和当前键位…':'正在读取当前键位及完整配置记录…')+'</div>';
  $('cancelSyncBtn').focus({preventScroll:true});
  try{
   const result=candidate?await api('confirmDeviceBaseline',{source:candidate.source,token:candidate.token,confirmed:true}):await api('readConfiguration');
   if(!syncReviewOpen(request))return;
   if(result.canWrite===true&&result.config){
    $('syncContent').innerHTML='<div class="loading-line" role="status">'+icon('loader')+'正在准备写入清单…</div>';
    await continuePlan();
   }else{
    const candidates=configurationCandidates(result);
    renderSyncBaselineReview(request,continuePlan,candidates,result.baselineBlocked||
     (candidates.length?'':'未找到可确认的记录。可在「管理键盘」导入这台键盘的完整配置后再试。'));
   }
  }catch(error){
   if(syncReviewOpen(request))renderSyncBaselineReview(request,continuePlan,[],error.message);
  }finally{state.preparingSync=false;aiUI?.refresh();renderSlots();}
 }
 async function prepareSync(snapshotId,onlySlot,requestedAssignments){
  if(state.savingSlot||configurationBusy()){toast('当前操作完成后再准备同步。');return;}
  const assignments=M.copy(requestedAssignments||Array.from(state.pending.values()).filter(item=>!onlySlot||item.slot===onlySlot));
  if(!snapshotId&&!assignments.length){
   toast(onlySlot?'先把作品放入槽位 '+String(onlySlot).padStart(2,'0')+' 草稿。':'请先准备槽位草稿。');
   return;
  }
  const currentRequest=++planRequest;
  const stationReview=!!requestedAssignments&&document.documentElement.dataset.studioLayout==='floating-v2';
  state.plan=null;state.preparingSync=true;aiUI?.refresh();renderSlots();openSync(stationReview);
  $('syncContent').innerHTML='<div class="loading-line">'+icon('loader')+'检查设备、键位和完整配置，创建备份…</div>';
  const continuePlan=async()=>{
   const plan=snapshotId?await api('restorePlan',{snapshotId,preserveKeymap:true,preserveCurrentKeymap:true})
    :await api('plan',{assignments,preserveCurrentKeymap:true});
   if(!syncReviewOpen(currentRequest))return;
   if(requestedAssignments){
    const reviewed=new Set((plan.summary||[]).map(item=>item.slot));
    if(reviewed.size!==3||!assignments.every(item=>reviewed.has(item.slot)))throw Error('同步计划缺少所选槽位，请重新准备。');
   }
   $('executeBtn').hidden=false;
   $('syncTitle').textContent=stationReview?'同步到键盘':'同步计划';
   acceptPlan(plan,assignments);
  };
  try{
   await continuePlan();
  }catch(error){
   if(!syncReviewOpen(currentRequest))return;
   if(browser&&!snapshotId&&error.code==='baseline_confirmation_required'){
    renderSyncBaselineReview(currentRequest,continuePlan);
    status('请先核对这台键盘的完整配置记录');
   }
   else if(!snapshotId&&error.code==='baseline_missing')renderFirstSetup(assignments,currentRequest);
   else{$('syncContent').innerHTML='<div class="sync-error">'+esc(error.message)+'</div>';status('同步计划未通过检查');}
  }finally{state.preparingSync=false;aiUI?.refresh();renderSlots();}
 }
 $('syncSingleBtn').onclick=()=>prepareSync(null,state.targetSlot);$('syncBtn').onclick=()=>prepareSync();$('deviceSyncBtn').onclick=()=>prepareSync();
 function handleProgress(p){aiUI?.progress(p);if(!state.executing)return;const descriptions={checking:'检查设备',backup:state.plan?.initialization?'当前键码快照':'完整配置备份',transfer:'传输完整配置',commit:'等待设备提交',verify:'读取键位并验证',complete:'同步完成',start:'开始传输',readback:'读取设备键位'};const realStages={starting:'开始传输',committing:'等待设备提交',verifying:'读取键位并验证',completed:'同步完成'};const stage=realStages[p.stage]||descriptions[p.stage]||(p.transferred>=0&&p.total>0?'传输完整配置':'设备处理中');status(stage);const label=$('syncStage');if(label)label.textContent=stage;const fill=$('syncProgressFill'),count=$('syncProgressCount');if(fill&&Number.isFinite(p.transferred)&&p.total>0){fill.style.width=(Math.min(100,p.transferred/p.total*100)).toFixed(1)+'%';count.textContent=p.transferred+' / '+p.total+' 包';}}
 $('executeBtn').onclick=async()=>{
  if(!state.plan||state.executing||state.aiBusy||(state.voiceBusy||state.miaoCallBusy)||state.hardwareBusy||state.preparingSync||state.closing||$('syncModal').hidden||$('executeBtn').disabled)return;
  const plan=state.plan,initialization=plan.initialization===true,builtin=plan.kind==='builtin-modes';
  if(initialization&&!$('initializationAcknowledged')?.checked)return;
  let synced=false;state.executing=true;aiUI?.refresh();renderSlots();$('executeBtn').disabled=true;$('cancelSyncBtn').disabled=true;$('closeSyncBtn').disabled=true;$('syncTitle').textContent='正在同步键盘';$('syncContent').innerHTML='<div class="sync-note">保持键盘 USB 连接，设备提交完成前请等待。</div><div class="progress-track"><div class="progress-fill" id="syncProgressFill"></div></div><div class="sync-progress-label"><span id="syncStage">开始传输</span><span class="mono" id="syncProgressCount">0 包</span></div>';
  try{
   const r=await api('execute',{token:plan.token,...(initialization?{confirmInitialization:true}:{})});
   if(!r.success||!r.deviceAck||!r.keymapMatch)throw Error('设备确认或键位校验未完成，请检查设备状态。');
   const recordStored=r.stateStored!==false;
   const applied=new Set(r.appliedSlots||plan.appliedSlots||r.changedSlots||[]);
   const sources=reviewedSlotSources.filter(item=>applied.has(item.slot));
   state.config=recordStored?(r.config||plan.config):null;state.baselineMissing=!state.config;
   state.device={...state.device,...r.device,connected:true};
   if(!builtin&&recordStored)for(const slot of applied)state.pending.delete(slot);
   markConfigurationForRead();fitSlots(state.config,sources);renderSlots();renderConnection();$('syncTitle').textContent='同步完成';
   const recordNote=initialization?(recordStored?'首次配置已同步，新的完整配置记录已建立。灯效像素不支持设备读回。':'首次配置已同步，但新的完整配置记录尚未保存。键码快照无法恢复未知旧灯效。'):'完整配置备份已保存。灯效像素不支持设备读回。';
   $('syncContent').innerHTML='<div class="success-line">'+icon('check')+(builtin?'指定内置模式已收到设备回执':'灯效传输已收到设备回执')+'</div><div class="success-line">'+icon('check')+'1400 个键码读回一致</div><div class="sync-note">'+recordNote+'</div>';
   if(r.warning||r.stateStored===false||r.reportStored===false){$('syncContent').insertAdjacentHTML('beforeend','<div class="sync-error">设备已同步，本机记录或报告保存未完成：'+esc(r.warning||(initialization?'请重新检查本机记录；键码快照不能恢复旧灯效。':'请保留备份并重新检查本机记录。'))+'</div>');status('设备已同步 · 本机记录或报告保存未完成');}else status('同步成功 · 设备确认与键位校验通过');state.history=[];synced=true;
  }catch(e){
   $('syncTitle').textContent='同步未完成';
   const baselineChanged=browser&&e.code==='baseline_changed';
   const details=baselineChanged?{transferState:'not-started'}:e.details||{};
   if(baselineChanged){
    state.config=null;state.baselineMissing=true;fitSlots(null);
    markConfigurationForRead('设备配置记录已变化，请重新读取配置 JSON 后再准备计划。');
    renderConnection();
   }
   const review=builtin&&details.deviceMayHaveChanged?'<p class="sync-note">设备写入回执：'+(details.deviceAck===true?'已收到':'未确认')+'<br>设备读回验证：未通过</p>':'';
   $('syncContent').innerHTML='<div class="sync-error">'+esc(e.message)+'</div><p class="sync-note">'+esc(syncStateText(details))+'</p>'+review+'<p class="sync-note">'+(baselineChanged?'请关闭此计划，重新读取设备配置后再准备同步。':initialization?'首次配置未完成，请保留键码快照与目标配置，并按错误提示处理。传输已开始或结果不确定时，不能直接再次初始化；未知旧灯效无法恢复。':'写入前备份与目标配置已保留。状态未知时先重新检查；App 会阻止直接复用旧灯效记录。')+'</p>';status('同步未完成，请检查设备状态');}finally{
   state.executing=false;aiUI?.refresh();renderSlots();
   if(synced){
    try{await saveWorkspace({immediate:true,preserveStatus:true});}
    catch(error){
     $('syncContent').insertAdjacentHTML('beforeend','<div class="sync-error">键盘已确认同步，但本机槽位草稿状态保存失败：'+esc(error.message)+'</div>');
     status('设备已确认同步 · 本机槽位草稿状态保存失败');
    }
   }
   $('cancelSyncBtn').disabled=false;$('closeSyncBtn').disabled=false;$('executeBtn').hidden=true;
  }
 };

 function serializedPending(){
  return Array.from(state.pending.values(),({slot,design,brightness,speedMs})=>{
   const item={slot,designId:design.id,brightness,speedMs};
   if(!state.designs.includes(design)&&!isLegacyDesign(design))item.design=design;
   return item;
  });
 }
 function slotSources(){
  return state.slots.filter(item=>item.design&&item.design.origin!=='last-written'&&!state.designs.includes(item.design)&&!isLegacyDesign(item.design))
   .map(({slot,design})=>({slot,design}));
 }
 function workspacePayload(){return {uiTheme:window.StudioTheme?.get()||'miami',removedBuiltinIds:Array.from(state.removedBuiltinIds),trash:M.copy(state.trash),designs:state.designs.filter(d=>!D.designs.some(original=>original.id===d.id)),pending:serializedPending(),slotSources:slotSources(),selectedId:isEmptyDesign(state.selected)?null:state.selected.id,targetSlot:state.targetSlot,brief:$('creativeBrief').value,palette:$('paletteSelect').value,exportFormat:$('exportFormat').value,brightness:state.brightness,speedMs:state.speedMs,previewAppearanceId:keyboard.id,conversations:chatUI?.serialize?.()||M.copy(state.conversations),activeConversationId:state.activeConversationId,keymapDraft:keymapUI?.serialize()||null};}
 async function drainWorkspace(options={}){
  clearTimeout(saveTimer);saveTimer=null;if(!native||!state.workspaceLoaded)return {saved:false,previewOnly:!native};
  if(state.executing)throw Error('设备提交完成后才能保存工作区。');
  if(workspaceSave){await workspaceSave;return savedWorkspaceRevision<workspaceRevision?drainWorkspace(options):{saved:true};}
  const run=(async()=>{
   while(savedWorkspaceRevision<workspaceRevision){
    const revision=workspaceRevision,payload=workspacePayload();
    try{const result=await api('saveWorkspace',payload);if(result.saved!==true)throw Error('本机文件尚未保存。');savedWorkspaceRevision=revision;if(!options.preserveStatus)status('作品、会话与草稿已保存到本机');}
    catch(error){status('本机保存失败，结果仍可导出 JSON');toast(error.message);throw error;}
   }
   return {saved:true};
  })();
  workspaceSave=run;try{return await run;}finally{workspaceSave=null;}
 }
 function saveWorkspace(options={}){
  if(!native||!state.workspaceLoaded||state.executing)return Promise.resolve({saved:false,previewOnly:!native});
  workspaceRevision++;clearTimeout(saveTimer);
  if(options.immediate)return drainWorkspace(options);
  saveTimer=setTimeout(()=>{drainWorkspace(options).catch(()=>{});},200);
  return Promise.resolve({scheduled:true});
 }
 function updateDraftRecovery(method,value){
  if(!browser||!state.workspaceLoaded||state.closing)return;
  try{window.StudioBrowserAdapter?.[method]?.(value);}
  catch{
   if(!draftRecoveryWarning){
    draftRecoveryWarning=true;
    toast('浏览器无法保留临时草稿，请等待保存完成后离开。');
   }
  }
 }
 function setClosing(value){state.closing=value;themeUI?.refresh();const shell=document.querySelector('.app-shell');if(shell)shell.inert=value;aiUI?.refresh();chatUI?.refresh();voiceUI?.refresh();r6AudioUI?.refresh();renderSlots();renderKeys();}
 async function flushWorkspace(){
  setClosing(true);
  try{keymapUI?.prepareClose?.();await r6AudioUI?.prepareClose?.();await voiceUI?.prepareClose?.();await chatUI?.prepareClose?.();workspaceRevision++;return await drainWorkspace({preserveStatus:true});}
  catch(error){setClosing(false);throw error;}
 }
 async function saveDesign(design){
  M.validate(design);let stored=state.designs.find(d=>d.id===design.id&&JSON.stringify(d.frames)===JSON.stringify(design.frames)&&JSON.stringify(d.keyframes)===JSON.stringify(design.keyframes)&&d.speed_ms===design.speed_ms);
  const isNew = !stored;
  if(isNew){if(state.designs.filter(d=>!D.designs.some(o=>o.id===d.id)).length>=30)throw Error('作品库已有 30 套自定义作品，请先整理或导出。');stored=M.copy(design);stored.id=uniqueDesignId(stored.id);state.designs.push(stored);renderDesignSelect();}
  try {
   const result = await saveWorkspace({immediate:true,preserveStatus:true});
   if (result?.saved === false) throw Error('工作区尚未就绪，请稍后重试。');
  } catch (error) {
   if (isNew) {
    const index = state.designs.indexOf(stored);
    if (index >= 0) state.designs.splice(index, 1);
    renderDesignSelect();
    if (state.page === 'library') renderLibrary();
   }
   throw error;
  }
  if(state.page==='library')renderLibrary();return stored;
 }
 function restoreWorkspace(workspace){
  if(!workspace)return false;
  window.StudioTheme?.apply(workspace.uiTheme||'miami');
  keymapUI?.restore(workspace.keymapDraft);
  state.conversations=Array.isArray(workspace.conversations)?M.copy(workspace.conversations):[];state.activeConversationId=workspace.activeConversationId||null;
  const removed=workspace.removedBuiltinIds===undefined?[]:workspace.removedBuiltinIds;
  if(Array.isArray(removed)&&removed.length<=255&&new Set(removed).size===removed.length&&removed.every(id=>typeof id==='string'&&id.trim()&&id.length<=256&&!/[\u0000-\u001F\u007F]/.test(id))){state.removedBuiltinIds=new Set(removed);state.designs=state.designs.filter(d=>!state.removedBuiltinIds.has(d.id));}
  else toast('忽略无效的内置作品删除记录。');
  const builtinIds=new Set(D.designs.map(d=>d.id)),activeIds=new Map(),archivedVariants=new Map();let migrated=false;
  // Reserve both collections before assigning replacements, so a new id cannot
  // collide with a not-yet-loaded custom work. Only active ids remap drafts.
  const used=new Set([...state.designs.map(d=>d.id),...(workspace.designs||[]).map(d=>d?.id),...(workspace.trash||[]).map(item=>item?.design?.id)]);
  for(const item of workspace.designs||[]){try{
   M.validate(item);if(activeIds.has(item.id))continue;
   const design=M.copy(item);
   if(isRetiredSunsetVariant(design)&&state.trash.length+(workspace.trash?.length||0)<30){
    // An explicit restore keeps the new ID, so only the old generated ID migrates.
    archivedVariants.set(item.id,design);
    const archiveId=uniqueDesignId(design.id+'-retired',used);
    state.trash.push({design:{...design,id:archiveId},deletedAt:new Date().toISOString()});
    migrated=true;
    continue;
   }
   if(builtinIds.has(design.id)){design.id=uniqueDesignId(design.id,used);migrated=true;}
   else if(state.designs.some(d=>d.id===design.id))continue;
   state.designs.push(design);activeIds.set(item.id,design.id);
  }catch(e){toast('忽略无效的本地作品：'+e.message);}}
  for(const item of workspace.trash||[]){try{
   M.validate(item.design);if(typeof item.deletedAt!=='string'||isNaN(new Date(item.deletedAt)))continue;
   const archived=M.copy(item);
   if(!state.removedBuiltinIds.has(archived.design.id)&&(builtinIds.has(archived.design.id)||legacyDesigns.some(d=>d.id===archived.design.id))){archived.design.id=uniqueDesignId(archived.design.id,used);migrated=true;}
   state.trash.push(archived);
  }catch(e){toast('忽略无效的回收站作品：'+e.message);}}
  if(state.config)fitSlots(state.config,workspace.slotSources||[]);
  for(const item of workspace.pending||[]){const design=item.design||archivedVariants.get(item.designId)||resolveDesign(activeIds.get(item.designId)||item.designId);if(design)state.pending.set(item.slot,{slot:item.slot,design,brightness:item.brightness,speedMs:item.speedMs});}
  const selected=resolveDesign(activeIds.get(workspace.selectedId)||workspace.selectedId);
  if(selected&&!isRetiredCatalogDesign(selected))selectDesign(selected,{brightness:workspace.brightness??selected.preview_brightness??100,speedMs:workspace.speedMs??selected.speed_ms});else selectDesign(fallbackDesign());
  if(workspace.targetSlot)chooseTarget(workspace.targetSlot);$('creativeBrief').value=workspace.brief||'';$('paletteSelect').value=workspace.palette||'original';$('exportFormat').value=workspace.exportFormat||'design';renderSlots();return migrated;
 }
 $('creativeBrief').oninput=saveWorkspace;$('paletteSelect').onchange=saveWorkspace;$('exportFormat').onchange=()=>{refreshSelectionActions();saveWorkspace();};
 async function bootstrap(){
  fitSlots(state.config);selectDesign(state.selected);renderSlots();renderKeys();renderConnection();
  if(!native){
   chatUI?.restore();navigate('miami-home');status('界面预览模式 · AI 与设备操作需使用桌面 App');themeUI?.refresh();return;
  }
  try{
   const r=await api('bootstrap');
   if(browser&&r.workspaceLocked){
    state.closing=true;state.workspaceLoaded=false;window.STUDIO_WEB_WORKSPACE_LOCKED=true;
    const shell=document.querySelector('.app-shell');if(shell)shell.inert=true;
    window.dispatchEvent(new CustomEvent('studio-workspace-locked'));return;
   }
   const warnings=[browser&&r.workspaceLockWarning,r.workspaceWarning,r.deviceWarning].filter(Boolean);
   if(warnings.length)toast(warnings.join(' '));
   state.device={...state.device,...r.device,connected:false};state.history=r.history||[];
   state.keymap=r.keymap?{...r.keymap,source:'cached'}:null;
   state.config=r.config||null;state.baselineMissing=!state.config;
   fitSlots(state.config);renderSlots();
   $('cliVersion').textContent=browser?'浏览器 Web Serial':'cyberboard-cli '+(r.cliVersion||'已安装');
   const migrated=restoreWorkspace(r.workspace);
   state.workspaceLoaded=true;chatUI?.restore();renderKeys();renderConnection();navigate('miami-home');
   status(browser?'浏览器作品、会话与槽位草稿已载入':'本地 CLI、作品、会话与草稿已载入');themeUI?.refresh();
   api('setAppearance',{theme:window.StudioTheme?.get()||'miami'}).catch(()=>{});
   if(r.workspaceRecoveredDrafts)saveWorkspace({immediate:true,preserveStatus:true}).catch(()=>{});
   else if(migrated)saveWorkspace({preserveStatus:true});
  }catch(e){
   state.workspaceLoaded=!browser;chatUI?.restore();navigate('miami-home');
   status(browser?'浏览器数据未载入，请检查存储权限':'示例作品可预览 · CLI 初始化失败');toast(e.message);themeUI?.refresh();
  }
 }
 document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeSync();libraryUI?.closeConfirmation();keymapUI?.closeConfirmation();}});
 aiUI=window.StudioAI?.create({$,api,native,state,M,navigate,status,toast,builtInIds:new Set(D.designs.map(d=>d.id)),saveBrief:saveWorkspace,onBusy:()=>{renderSlots();libraryUI?.refreshSelection();if(state.page==='library')renderLibrary();if(state.page==='device')renderDevice();},acceptDesign:design=>{design.id=uniqueDesignId(design.id);state.designs.push(design);selectDesign(design);preview.seek(0);preview.play();if(state.page==='library')renderLibrary();}});
 libraryUI=window.StudioLibrary.create({$,state,M,builtInIds:new Set(D.designs.map(d=>d.id)),fallbackDesign,isEmptyDesign,isRetiredCatalogDesign,builtInDesign:id=>D.designs.find(d=>d.id===id)||legacyDesigns.find(d=>d.id===id),esc,thumbnail,selectDesign,renderSlots,renderDesignSelect,saveWorkspace,navigate,toast,
  startFromDesign:floatingLayout?(design,options)=>chatUI?.startFromDesign?.(design,options):null});
 chatUI=window.StudioChat?.create({$,api,native,state,M,keyboard,navigate,status,toast,ai:aiUI,onBusy:()=>{renderSlots();libraryUI?.refreshSelection();},saveWorkspace,rememberDraft:conversation=>updateDraftRecovery('rememberDraft',conversation),onPreview:design=>selectDesign(design),onSave:saveDesign,onConversationDeleted:conversation=>{updateDraftRecovery('discardDraft',conversation.id);if(!resolveDesign(state.selected.id))selectDesign(fallbackDesign());}});
 keymapUI=window.StudioKeymap?.create({$,api,native,state,D,esc,toast,status,saveWorkspace,onBusy:()=>{aiUI?.refresh();chatUI?.refresh();renderSlots();renderConnection();},onRead:()=>{markConfigurationForRead();fitSlots(state.config);renderSlots();},onApplied:()=>{markConfigurationForRead();fitSlots(state.config);renderSlots();renderConnection();state.history=[];}});
 voiceUI=window.StudioVoiceInput?.create({$,api,native,state,navigate,toast,getContext:()=>chatUI?.getVoiceContext?.(),insertTranscript:(id,value)=>chatUI?.insertVoiceTranscript?.(id,value),onBusy:()=>{aiUI?.refresh();chatUI?.refresh();keymapUI?.refresh?.();renderSlots();}});
 miaoUI=window.StudioMiaoCall?.create({$,api,native:native&&(!!window.webkit?.messageHandlers?.studio||window.StudioNative?.capabilities?.miaoCall===true),state,navigate,toast,onBusy:()=>{aiUI?.refresh();chatUI?.refresh();voiceUI?.refresh();keymapUI?.refresh?.();libraryUI?.refreshSelection();renderSlots();refreshSelectionActions();renderConnection();}});
 r6AudioUI=window.StudioR6Audio?.create({$,api,native,state,toast,onBusy:()=>{aiUI?.refresh();chatUI?.refresh();voiceUI?.refresh();keymapUI?.refresh?.();miaoUI?.refresh?.();renderSlots();},onDevice:result=>{if(result.connected&&result.device)state.device={...state.device,...result.device,connected:true};else if(result.connected===false)state.device.connected=false;renderConnection();}});
 voiceUI?.loadSettings();
 bootstrap().then(() => {
  if (window.STUDIO_WEB_WORKSPACE_LOCKED) return;
  if (browser && (!native || !state.workspaceLoaded)) {
   window.StudioLaunch?.showError('无法打开工作室资料，请检查浏览器的存储权限后重新打开。');
  } else {
   window.StudioLaunch?.finish();
  }
 }).catch(() => window.StudioLaunch?.showError('工作室没有成功打开，请重新加载。'));
 themeUI=window.StudioTheme?.mount({canChange:()=>!state.closing&&!state.executing&&(!native||state.workspaceLoaded),onSelect:async theme=>{const previous=window.StudioTheme.get();window.StudioTheme.apply(theme);try{if(native)await api('setAppearance',{theme});await saveWorkspace({immediate:true,preserveStatus:true});}catch(error){window.StudioTheme.apply(previous);if(native)api('setAppearance',{theme:previous}).catch(()=>{});toast('风格未能保存，请重试。');throw error;}}});
 if(browser){
  window.addEventListener('beforeunload',event=>{if(workspaceRevision>savedWorkspaceRevision||state.executing||state.aiBusy||state.hardwareBusy){event.preventDefault();event.returnValue='';}});
  function drainBrowserWorkspace(){
   if(state.workspaceLoaded&&!state.executing&&workspaceRevision>savedWorkspaceRevision)return drainWorkspace({preserveStatus:true});
  }
  document.addEventListener('visibilitychange',()=>{
   if(document.visibilityState==='hidden')drainBrowserWorkspace()?.catch(()=>{});
  });
  window.addEventListener('pagehide',()=>{
   const close=()=>window.StudioBrowserAdapter?.close().catch(()=>{});
   const saving=drainBrowserWorkspace();
   if(saving)saving.catch(()=>{}).finally(close);else close();
  });
 }
 window.StudioApp={slots:Object.freeze({get:currentSlot,assign:assignSlot,synchronize:synchronizeSlots}),thumbnail,saveDesign,isRetiredCatalogDesign,openDesignInWorkbench:design=>{selectDesign(design);navigate('workbench');},state,navigate,preview,api,detect,readConfiguration,importJSON,exportJSON,ai:aiUI,chat:chatUI,library:libraryUI,keymap:keymapUI,r6audio:r6AudioUI,voice:voiceUI,miaocall:miaoUI,saveWorkspace,flushWorkspace,workspacePayload};
})();
