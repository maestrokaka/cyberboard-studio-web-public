(function(global){
 'use strict';
 const MAX_WORKSPACE=32*1024*1024, MAX_LINE=16*1024*1024, MAX_REPLY=32*1024*1024;
 const ENDPOINTS={
  'kimi-code':['https://api.kimi.com/coding/v1','https://api.kimi.ai/coding/v1'],
  'kimi-open':['https://api.moonshot.cn/v1','https://api.moonshot.ai/v1'],
  minimax:['https://api.minimax.cn/v1','https://api.minimax.io/v1'],
  deepseek:['https://api.deepseek.com','https://api.deepseek.com/v1']
 };
 const HARDWARE_ACTIONS=new Set(['detect','readConfiguration','confirmDeviceBaseline','keymap','keymapCatalog','keymapPlan','plan','builtInPlan','initializePlan','execute','restorePlan','setTime','history','r6AudioStatus','r6AudioSet','r6AudioCalibrate','r6KeymapRead','r6KeymapPlan','r6KeymapExecute','importDeviceBaseline','clearImportedDeviceBaseline','disconnectDevice','exportDeviceBaseline']);
 const DEFAULTS={'kimi-code':'k3','kimi-open':'kimi-k3',minimax:'DeepSeek-Flash',deepseek:'deepseek-flash'};
 const LOCAL_MUTATIONS=new Set(['saveWorkspace','saveAISettings','generateAI','testAIConnection','setAppearance','importWorkspace','applyWorkspaceImport','audioTestStart','audioTestStop','audioTestCancel']);
 const copy=value=>value===undefined?undefined:JSON.parse(JSON.stringify(value));
 const object=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
 const error=(message,code='browser_operation_failed',details)=>Object.assign(Error(message),{code,...(details?{details}:{})});
 function require(value,message,code){if(!value)throw error(message,code);}
 function text(value,max,nonempty=false){return typeof value==='string'&&value.length<=max&&(!nonempty||!!value.trim());}
 function identifier(value,max=256){return text(value,max,true)&&!/[\u0000-\u001f\u007f]/.test(value);}
 function integer(value,min,max){return Number.isInteger(value)&&value>=min&&value<=max;}
 function onlyKeys(value,keys,label){require(object(value)&&Object.keys(value).every(k=>keys.includes(k)),label+'字段无效。','invalid_workspace');}
 function credentials(value,depth=0){
  require(depth<80,'数据嵌套过深。','invalid_workspace');
  if(Array.isArray(value))return value.some(v=>credentials(v,depth+1));
  if(object(value))return Object.entries(value).some(([k,v])=>['apikey','api_key','authorization','credential','password','__proto__','constructor','prototype'].includes(k.toLowerCase())||credentials(v,depth+1));
  return typeof value==='string'&&/\bsk-(?:cp-)?[A-Za-z0-9_-]{20,}/.test(value);
 }
 function image(image){
  onlyKeys(image,['name','dataUrl'],'参考图');
  require(text(image.name??'参考图',256)&&typeof image.dataUrl==='string'&&image.dataUrl.length<=560000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image.dataUrl),'参考图格式或大小无效。','invalid_workspace');
 }
 function images(value){require(Array.isArray(value)&&value.length<=3,'每条记录最多三张参考图。','invalid_workspace');value.forEach(image);}
 function validateWorkspace(value,M){
  require(object(value),'工作区格式无效。','invalid_workspace');
  onlyKeys(value,['version','savedAt','designs','trash','pending','slotSources','removedBuiltinIds','selectedId','targetSlot','brief','palette','brightness','speedMs','exportFormat','uiTheme','conversations','activeConversationId','keymapDraft','previewAppearanceId'],'工作区');
  require(value.version===undefined||[1,2].includes(value.version),'不支持此工作区版本。','invalid_workspace');
  require(!credentials(value),'作品或对话中包含密钥或不支持的字段，请移除后保存。','workspace_credentials');
  let encoded;
  try{encoded=JSON.stringify(value);}catch{throw error('工作区不能转换为 JSON。','invalid_workspace');}
  require(new TextEncoder().encode(encoded).length<=MAX_WORKSPACE-256,'工作区超过 32 MB，请导出并清理部分作品。','workspace_too_large');
  const p=copy(value), designs=p.designs||[],trash=p.trash||[],pending=p.pending||[],removed=p.removedBuiltinIds||[],conversations=p.conversations||[];
  require(Array.isArray(designs)&&designs.length<=30&&Array.isArray(trash)&&trash.length<=30,'自定义作品与回收站分别最多 30 套。','workspace_limit');
  require(Array.isArray(removed)&&removed.length<=255&&removed.every(x=>identifier(x))&&new Set(removed).size===removed.length,'内置作品删除记录无效。','invalid_workspace');
  const ids=new Set(),trashIds=new Set();
  const design=(d,set)=>{require(M&&typeof M.validate==='function','灯效校验器尚未就绪。','browser_not_ready');M.validate(d);require(!set.has(d.id),'作品编号重复。','invalid_workspace');set.add(d.id);};
  designs.forEach(d=>design(d,ids));trash.forEach(t=>{onlyKeys(t,['design','deletedAt'],'回收站');design(t.design,trashIds);require(text(t.deletedAt,64)&&!isNaN(Date.parse(t.deletedAt)),'回收站日期无效。','invalid_workspace');});
  require(Array.isArray(pending)&&pending.length<=3,'最多保留三个槽位草稿。','invalid_workspace');
  const slots=new Set();
  for(const item of pending){
   onlyKeys(item,['slot','designId','design','brightness','speedMs'],'槽位草稿');
   require(integer(item.slot,1,3)&&!slots.has(item.slot)&&identifier(item.designId)&&integer(item.brightness,0,100)&&integer(item.speedMs,1,32767),'槽位草稿格式无效。','invalid_workspace');
   if(item.design!==undefined){M.validate(item.design);require(item.design.id===item.designId,'槽位作品编号不匹配。','invalid_workspace');}
   else require(!(trashIds.has(item.designId)||removed.includes(item.designId))||ids.has(item.designId),'槽位引用了已删除的作品。','invalid_workspace');
   slots.add(item.slot);
  }
  if(p.slotSources!==undefined){
   require(Array.isArray(p.slotSources)&&p.slotSources.length<=3,'上次槽位来源最多三项。','invalid_workspace');
   const seen=new Set();
   for(const source of p.slotSources){
    onlyKeys(source,['slot','design'],'上次槽位来源');
    require(integer(source.slot,1,3)&&!seen.has(source.slot),'上次槽位来源无效。','invalid_workspace');
    M.validate(source.design);seen.add(source.slot);
   }
  }
  require(p.selectedId==null||identifier(p.selectedId),'选中作品编号无效。','invalid_workspace');
  require(integer(p.targetSlot??1,1,3)&&text(p.brief??'',4000)&&['original','cyan','acid','red','amber'].includes(p.palette??'original')&&['design','config'].includes(p.exportFormat??'design')&&integer(p.brightness??100,0,100)&&integer(p.speedMs??40,1,32767),'工作区显示参数无效。','invalid_workspace');
  require(['miami','dark','island'].includes(p.uiTheme??'miami'),'界面主题无效。','invalid_workspace');
  if(p.previewAppearanceId!==undefined)require(typeof p.previewAppearanceId==='string'&&/^[a-z0-9][a-z0-9-]{0,79}$/.test(p.previewAppearanceId),'预览外观编号无效。','invalid_workspace');
  require(Array.isArray(conversations)&&conversations.length<=20,'最多保留 20 个会话。','workspace_limit');
  const chats=new Set();
  conversations.forEach(c=>{
   onlyKeys(c,['id','title','createdAt','updatedAt','draft','turns','versions','selectedVersionId'],'创作会话');
   require(identifier(c.id,128)&&!chats.has(c.id)&&text(c.title,256)&&text(c.createdAt,64)&&text(c.updatedAt,64),'创作会话编号或描述无效。','invalid_workspace');chats.add(c.id);
   require(Array.isArray(c.versions)&&c.versions.length<=12&&Array.isArray(c.turns)&&c.turns.length<=60,'会话版本或消息已达上限。','workspace_limit');
   const versions=new Set(),turns=new Set();
   c.versions.forEach(v=>{onlyKeys(v,['id','label','createdAt','design','provider','model','savedDesignId','baseVersionId','scope','changeSummary','source'],'创作版本');require(identifier(v.id,128)&&!versions.has(v.id)&&text(v.label??'',256)&&text(v.createdAt??'',64),'创作版本编号无效。','invalid_workspace');require(v.baseVersionId==null||versions.has(v.baseVersionId),'基础版本不存在。','invalid_workspace');
    require(v.source===undefined||v.source==='library'&&!versions.size&&v.baseVersionId==null,'已有作品只能作为会话的初始版本。','invalid_workspace');
    versions.add(v.id);design(v.design,new Set());for(const field of ['provider','model','savedDesignId','baseVersionId'])require(v[field]==null||text(v[field],256),'版本来源无效。','invalid_workspace');require(['both','top','keys'].includes(v.scope??'both')&&text(v.changeSummary??'',2000),'版本修改范围无效。','invalid_workspace');});
   require(c.selectedVersionId==null||versions.has(c.selectedVersionId),'选中版本不存在。','invalid_workspace');
   const draft=c.draft||{};onlyKeys(draft,['brief','images','scope','baseVersionId'],'会话草稿');require(text(draft.brief??'',4000)&&['both','top','keys'].includes(draft.scope??'both')&&(draft.baseVersionId==null||versions.has(draft.baseVersionId)),'会话草稿或基础版本无效。','invalid_workspace');images(draft.images||[]);
   c.turns.forEach(t=>{onlyKeys(t,['id','role','text','createdAt','versionId','status','images','requestId','baseVersionId','provider','model','scope'],'对话记录');require(identifier(t.id,128)&&!turns.has(t.id)&&['user','assistant'].includes(t.role)&&text(t.text??'',6000)&&text(t.createdAt??'',64),'对话记录编号或正文无效。','invalid_workspace');turns.add(t.id);require((t.versionId==null||versions.has(t.versionId))&&(t.baseVersionId==null||versions.has(t.baseVersionId))&&['both','top','keys'].includes(t.scope??'both'),'对话引用版本无效。','invalid_workspace');for(const f of ['status','requestId','baseVersionId','provider','model','scope'])require(t[f]==null||text(t[f],256),'对话来源无效。','invalid_workspace');images(t.images||[]);});
  });
  require(p.activeConversationId==null||chats.has(p.activeConversationId),'当前会话不存在。','invalid_workspace');
  if(p.keymapDraft!=null){const d=p.keymapDraft;require(object(d)&&d.schemaVersion===1&&typeof d.baseHash==='string'&&/^[a-f0-9]{64}$/i.test(d.baseHash)&&object(d.device)&&identifier(d.device.productId)&&identifier(d.device.firmware)&&Array.isArray(d.base)&&d.base.length===7&&d.base.every(layer=>Array.isArray(layer)&&layer.length===200&&layer.every(code=>typeof code==='string'&&/^#[a-f0-9]{8}$/i.test(code)))&&Array.isArray(d.changes)&&d.changes.length<=1400,'键位草稿格式无效。','invalid_workspace');}
  // Copy only workspace fields. Device state and credentials are never accepted here.
  const clean={version:2,savedAt:new Date().toISOString(),designs,trash,pending,removedBuiltinIds:removed,selectedId:p.selectedId??null,targetSlot:p.targetSlot??1,brief:p.brief??'',palette:p.palette??'original',brightness:p.brightness??100,speedMs:p.speedMs??40,exportFormat:p.exportFormat??'design',uiTheme:p.uiTheme??'miami',conversations,activeConversationId:p.activeConversationId??null,keymapDraft:p.keymapDraft??null};
  if(p.slotSources?.length)clean.slotSources=p.slotSources;
  if(p.previewAppearanceId!==undefined)clean.previewAppearanceId=p.previewAppearanceId;
  return clean;
 }
 function createDraftJournal(storage,key){
  // IndexedDB transactions may be suspended at navigation. Only recover small
  // unsent draft fields here; images, versions and the workspace stay in IDB.
  function valid(entry){
   return object(entry)&&Object.keys(entry).length===7&&identifier(entry.id,128)&&text(entry.createdAt,64)&&Number.isFinite(Date.parse(entry.createdAt))&&
    text(entry.updatedAt,64)&&Number.isFinite(Date.parse(entry.updatedAt))&&text(entry.brief,4000)&&!credentials(entry.brief)&&
    ['both','top','keys'].includes(entry.scope)&&(entry.baseVersionId===null||identifier(entry.baseVersionId,128))&&
    typeof entry.fresh==='boolean';
  }
  function read(){
   const raw=storage()?.getItem(key);
   if(!raw||raw.length>520000)return [];
   try{const entries=JSON.parse(raw);return Array.isArray(entries)&&entries.length<=20?entries.filter(valid):[];}
   catch{return [];}
  }
  function write(entries){
   const target=storage();
   if(!target)throw error('浏览器不支持临时草稿存储。','draft_storage_unavailable');
   if(entries.length)target.setItem(key,JSON.stringify(entries));else target.removeItem(key);
  }
  function discard(id){const entries=read(),remaining=entries.filter(entry=>entry.id!==id);if(remaining.length!==entries.length)write(remaining);}
  function remember(conversation){
   const {id,createdAt,updatedAt,draft,turns,versions}=conversation;
   const entry={id,createdAt,updatedAt,brief:draft.brief,scope:draft.scope,baseVersionId:draft.baseVersionId,fresh:!turns.length&&!versions.length};
   if(!valid(entry)){discard(id);return;}
   write([...read().filter(item=>item.id!==id),entry].slice(-20));
  }
  function recover(workspace,savedAt){
   let recovered=null;
   for(const entry of read()){
    const edited=Date.parse(entry.updatedAt);
    let conversation=workspace.conversations.find(item=>item.id===entry.id);
    if(conversation&&conversation.createdAt!==entry.createdAt)continue;
    if(!conversation){
     if(!entry.fresh||edited<(Date.parse(savedAt)||0)||workspace.conversations.length>=20)continue;
     conversation={id:entry.id,title:'新对话',createdAt:entry.createdAt,updatedAt:entry.updatedAt,
      draft:{brief:'',scope:'both',baseVersionId:null,images:[]},turns:[],versions:[],selectedVersionId:null};
     workspace.conversations.push(conversation);
    }else if(edited<Date.parse(conversation.updatedAt))continue;
    const baseVersionId=conversation.versions.some(version=>version.id===entry.baseVersionId)?entry.baseVersionId:null;
    const draft=conversation.draft||{};
    if(draft.brief===entry.brief&&draft.scope===entry.scope&&draft.baseVersionId===baseVersionId)continue;
    conversation.draft={...draft,brief:entry.brief,scope:entry.scope,baseVersionId};
    conversation.updatedAt=entry.updatedAt;
    if(!recovered||edited>=Date.parse(recovered.updatedAt))recovered=entry;
   }
   if(recovered&&Date.parse(recovered.updatedAt)>=(Date.parse(savedAt)||0))workspace.activeConversationId=recovered.id;
   return Boolean(recovered);
  }
  function acknowledge(workspace){
   const entries=read();
   const pending=entries.filter(entry=>{
    const saved=workspace.conversations.find(conversation=>conversation.id===entry.id&&conversation.createdAt===entry.createdAt);
    if(!saved)return true;
    const edited=Date.parse(entry.updatedAt),stored=Date.parse(saved.updatedAt);
    return edited>stored||edited===stored&&(
     saved.draft?.brief!==entry.brief||saved.draft?.scope!==entry.scope||saved.draft?.baseVersionId!==entry.baseVersionId);
   });
   if(pending.length!==entries.length)write(pending);
  }
  return {remember,discard,recover,acknowledge,clear:()=>storage()?.removeItem(key)};
 }
 function createStore(options={}){
  const idb=options.indexedDB??global.indexedDB,name=options.name||'cyberboard-studio-web-v1';let opened;
  function open(){if(opened)return opened;opened=new Promise((resolve,reject)=>{
   if(!idb)return reject(error('浏览器不支持 IndexedDB，无法可靠保存作品；请使用正常浏览窗口。','browser_storage_unavailable'));
   const request=idb.open(name,1);
   request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains('kv'))db.createObjectStore('kv');};
   request.onerror=()=>{opened=null;reject(error('浏览器数据存储无法打开，请检查隐私模式或磁盘空间。','browser_storage_unavailable'));};
   request.onblocked=()=>{opened=null;reject(error('旧标签页占用了数据更新，请关闭其他工作室标签页后重试。','browser_storage_blocked'));};
   request.onsuccess=()=>{const db=request.result;db.onversionchange=()=>{db.close();opened=null;};resolve(db);};
  });return opened;}
  async function operation(mode,run,before){const db=await open();before?.();return new Promise((resolve,reject)=>{let answer;const tx=db.transaction('kv',mode);tx.oncomplete=()=>{try{resolve(copy(answer));}catch{reject(error('浏览器保存的数据无法解析。','browser_storage_failed'));}};tx.onerror=tx.onabort=()=>reject(error('浏览器保存未完成，请检查可用空间并导出需要的作品。','browser_storage_failed'));try{run(tx.objectStore('kv'),v=>{answer=v;});}catch(e){try{tx.abort();}catch{}reject(e);}});}
  return {get(key,fallback){return operation('readonly',(store,done)=>{const req=store.get(key);req.onsuccess=()=>done(req.result===undefined?fallback:req.result);});},set(key,value){return operation('readwrite',store=>{store.put(copy(value),key);});},setGuarded(key,value,before){return operation('readwrite',store=>{store.put(copy(value),key);},before);},delete(key){return operation('readwrite',store=>{store.delete(key);});},async close(){if(opened)(await opened).close();opened=null;}};
 }
 function createDeviceStore(options={}){
  const shared=createStore({...options,name:'cyberboard-studio-web-device-v1'});
  const locks=options.locks??global.navigator?.locks;
  const prefix='browser-device:',migrationKey=prefix+'migration-v1';
  let ready;
  async function migrate(){
   if(await shared.get(migrationKey))return;
   const names=['cyberboard-studio-web-v1','cyberboard-studio-web-spatial-v1','cyberboard-studio-web-floating-v2'];
   const fields=['record','history','imported-baseline','audio'];
   const previous=await Promise.all(names.map(async name=>{
    const source=createStore({...options,name});
    try{
     return Object.fromEntries(await Promise.all(fields.map(async field=>[field,await source.get(prefix+field)])));
    }finally{await source.close();}
   }));
   const byDate=(a,b)=>String(b||'').localeCompare(String(a||''));
   const records=previous.map(item=>item.record).filter(item=>item?.device?.productId);
   const history=previous.flatMap(item=>Array.isArray(item.history)?item.history:[])
    .filter(item=>item?.id).sort((a,b)=>byDate(a.createdAt,b.createdAt));
   const imports=previous.map(item=>item['imported-baseline']).filter(item=>item?.config)
    .sort((a,b)=>byDate(a.at,b.at));
   const audioDate=entry=>Object.values(entry.settings||{}).map(item=>item?.confirmedAt||'').sort().at(-1);
   const audio=previous.map(item=>item.audio).filter(item=>item?.device?.productId)
    .sort((a,b)=>byDate(audioDate(a),audioDate(b)));
   if(records.length)await shared.set(prefix+'legacy-records',records);
   if(history.length){
    const unique=new Map();
    for(const item of history)if(!unique.has(item.id))unique.set(item.id,item);
    await shared.set(prefix+'history',Array.from(unique.values()).slice(0,5));
   }
   if(imports.length)await shared.set(prefix+'imported-baseline',imports[0]);
   if(audio.length)await shared.set(prefix+'audio',audio[0]);
   await shared.set(migrationKey,true);
  }
  function initialize(){
   if(!ready)ready=Promise.resolve().then(()=>typeof locks?.request==='function'
    ?locks.request('cyberboard-studio-web-device-migration-v1',migrate):migrate())
    .catch(error=>{ready=null;throw error;});
   return ready;
  }
  return {
   async get(key,fallback){await initialize();return shared.get(key,fallback);},
   async set(key,value){await initialize();return shared.set(key,value);},
   async close(){try{await ready;}finally{await shared.close();}},
  };
 }
 function configuration(payload={}){
  const provider=payload.provider||'kimi-code';require(Object.hasOwn(ENDPOINTS,provider),'请选择受支持的模型服务。','ai_invalid_config');
  const baseUrl=String(payload.baseUrl||ENDPOINTS[provider][0]).trim().replace(/\/+$/,'');
  const model=String(payload.model||DEFAULTS[provider]).trim();
  require(ENDPOINTS[provider].includes(baseUrl),'API 地址必须是所选服务的官方 HTTPS 地址。','ai_invalid_config');
  require(/^[A-Za-z0-9._:-]{1,128}$/.test(model),'模型名称格式无效。','ai_invalid_config');
  return {provider,baseUrl,model};
 }
 function supportsImages(p){return ['kimi-code','kimi-open'].includes(p.provider)||p.provider==='minimax'&&['DeepSeek-Flash','MiniMax-M4','MiniMax-M3','MiniMax-M3.1-Flash-Preview'].includes(p.model)||p.provider==='deepseek'&&['deepseek-flash','deepseek-v4-flash-vision-exp'].includes(p.model);}
 function safe(value,secrets=[]){
  if(Array.isArray(value))return value.map(v=>safe(v,secrets));
  if(object(value)){const result={};for(const [key,v] of Object.entries(value))if(!['apikey','api_key','authorization','password','credential'].includes(key.toLowerCase()))result[key]=safe(v,secrets);return result;}
  if(typeof value==='string')for(const secret of secrets)if(secret)value=value.split(secret).join('[已隐藏]');
  return value;
 }
 function randomToken(crypto=global.crypto){const data=new Uint8Array(32);require(typeof crypto?.getRandomValues==='function','安全随机组件不可用，请使用 HTTPS 或 localhost。','browser_security');crypto.getRandomValues(data);return Array.from(data,b=>b.toString(16).padStart(2,'0')).join('');}
 function editorLock(locks,name='cyberboard-studio-web-editor-v1'){
  let release=()=>{},closed=false,status;
  if(typeof locks?.request!=='function'){
   status={supported:false,locked:false,warning:'当前浏览器不支持标签页编辑锁；请只在一个标签页编辑，避免旧内容覆盖。'};
   return {ready:Promise.resolve(status),get status(){return status;},release(){closed=true;}};
  }
  status={supported:true,locked:true,pending:true};
  let resolveStatus;const ready=new Promise(resolve=>{resolveStatus=resolve;});
  const holding=new Promise(resolve=>{release=resolve;});
  const failure=()=>{status={supported:true,locked:true,warning:'无法确认标签页编辑锁，请刷新网页后重试。'};resolveStatus(status);};
  try{
   Promise.resolve(locks.request(name,{mode:'exclusive',ifAvailable:true},async lock=>{
    status={supported:true,locked:!lock||closed};resolveStatus(status);
    if(lock&&!closed)await holding;
   })).catch(failure);
  }catch{failure();}
  return {ready,get status(){return status;},release(){closed=true;release();}};
 }
 function create(options={}){
  const store=options.store||createStore(),fetch=options.fetch||global.fetch?.bind(global),emit=options.emit||(event=>global.StudioBridge?.event(event));
  const device=options.device??global.StudioBrowserDevice?.create({store:options.deviceStore||store,emit}),audio=options.audio??global.StudioBrowserAudio;
  const ownership=editorLock(options.locks??global.navigator?.locks,options.editorLockName);let closed=false;
  const active=new Map();let settingsQueue=Promise.resolve(),saving=0,aiPreparing=false,recoveryWorkspace,pendingImport=null,restorationPending=false;
  const draftJournal=createDraftJournal(()=>options.draftStorage??global.localStorage,
   (options.editorLockName||'cyberboard-studio-web-editor-v1')+':chat-drafts-v1');
  function assertEditor(){
   require(!closed,'此页面已经结束，请刷新后继续。','workspace_reload_required');
   require(!ownership.status.pending,'正在确认编辑标签页，请稍候再试。','workspace_lock_pending');
   require(!ownership.status.locked,'另一标签页正在编辑此工作室，请关闭其他标签页并刷新。','workspace_locked');
  }
  function writeLocal(key,value){
   assertEditor();
   if(typeof store.setGuarded==='function')return store.setGuarded(key,value,assertEditor);
   return Promise.resolve().then(()=>{assertEditor();return store.set(key,value);});
  }
  const model=()=>options.model||global.StudioModel;
  function locked(operation){const run=settingsQueue.then(operation,operation);settingsQueue=run.catch(()=>{});return run;}
  const pickedJSON=options.pickJSON||pickJSON,download=options.download||downloadJSON,pickedImages=options.pickImages||pickImages;
  const DEFAULT_PROFILE = {
   provider: 'minimax', baseUrl: ENDPOINTS.minimax[0], model: DEFAULTS.minimax
  };
  function platform() {
   let bridge;
   try {
    require(global.parent !== global && global.parent.location.origin === global.location.origin,
     '创作页面来源不匹配，请从妙搭测试版入口打开。', 'platform_origin');
    bridge = global.parent.CyberboardMiaodaPlatform;
    if (!bridge && global.parent.document?.documentElement?.hasAttribute('data-studio-local-preview')) {
     throw error('此本地预览未接入创作服务，请通过本地开发服务器重新打开工作室。', 'platform_local_preview');
    }
   } catch (failure) {
    if (failure.code) throw failure;
    throw error('创作页面来源不匹配，请从妙搭测试版入口打开。', 'platform_origin');
   }
   require(bridge, '妙搭连接尚未就绪，请刷新测试版页面。', 'platform_not_ready');
   return bridge;
  }
  function platformCall(method, payload, bridge = platform()) {
   require(Object.hasOwn(bridge.endpoints, method), '创作服务接口无效。', 'platform_endpoint');
   const endpoint = bridge.endpoints[method];
   const address = new URL(endpoint.url);
   require(address.origin === global.location.origin && ['GET', 'POST'].includes(endpoint.method),
    '创作服务接口来源不匹配。', 'platform_origin');
   const csrf = bridge.getCsrfToken();
   require(typeof csrf === 'string' && csrf.length > 0 && csrf.length <= 4096 && !/[\r\n]/.test(csrf),
    bridge.mode==='local'?'本机创作连接尚未就绪，请刷新工作室。':'页面安全凭据尚未就绪，请刷新妙搭测试版入口。', 'platform_csrf');
   const body = endpoint.method === 'GET' ? null : JSON.stringify(payload || {});
   require(!body || new TextEncoder().encode(body).length <= 8 * 1024 * 1024,
    '创作请求超过 8 MB，请减少参考图或历史内容。', 'platform_request_limit');
   return new Promise((resolve, reject) => {
    // This iframe has no platform SDK. Its XHR does not enter the SDK's payload telemetry.
    const request = new global.XMLHttpRequest();
    request.open(endpoint.method, address.href, true);
    request.withCredentials = true;
    request.timeout = endpoint.timeoutMs;
    request.setRequestHeader('X-Suda-Csrf-Token', csrf);
    if(body) request.setRequestHeader('Content-Type', 'application/json');
    request.onprogress = event => {
     if(event.loaded > 4 * 1024 * 1024) {
      request.abort();
      reject(error('创作服务回复超过读取上限。', 'platform_reply_limit'));
     }
    };
    request.onload = () => {
     if(request.status===401){
      reject(error(bridge.mode==='local'?'本机创作连接已过期，请刷新工作室后重试。':'请回到妙搭入口完成登录后重试。', 'platform_login_required'));
      return;
     }
     if(request.status===403){
      reject(error(bridge.mode==='local'?'本机创作请求未通过校验，请刷新工作室后重试。':'此请求未获授权，请在妙搭入口确认访问权限并刷新后重试。', 'platform_forbidden'));
      return;
     }
     let response;
     try {
      require(new TextEncoder().encode(request.responseText).length <= 4 * 1024 * 1024,
       '创作服务回复超过读取上限。', 'platform_reply_limit');
      response = JSON.parse(request.responseText);
     } catch(failure) {
      reject(failure.code ? failure : error('创作服务返回格式无效。', 'platform_protocol'));
      return;
     }
     if(request.status >= 200 && request.status < 300) { resolve(response); return; }
     reject(error(response?.error?.message || '创作服务请求失败，请重新检查。',
      response?.error?.code || 'platform_request'));
    };
    request.onerror = () => reject(error('创作服务连接失败，请检查网络后重试。', 'platform_network'));
    request.ontimeout = () => reject(error('创作服务请求超时，请重新检查。', 'platform_timeout'));
    request.onabort = () => reject(error('创作服务请求已结束。', 'platform_aborted'));
    request.send(body);
   });
  }
  async function settingsRecord() {
   return {active: 'minimax', profiles: {minimax: DEFAULT_PROFILE}, keys: {}};
  }
  async function getSettings() {
   const bridge=platform(),local=bridge.mode==='local';
   const health = await platformCall('health',undefined,bridge);
   require(object(health)&&typeof health.configured==='boolean'&&typeof health.pythonReady==='boolean',
    '创作服务状态格式无效，请重新检查。','platform_protocol');
   const configured = health.configured === true;
   const ready = health.pythonReady === true;
   const missingConfiguration=local?'要使用 AI 创作，请在项目根目录的 .env.local 中填写 MINIMAX_API_KEY，然后重启本地服务。':'当前服务未配置 MiniMax 密钥，请联系站点管理员。';
   const missingRuntime=local?'本机 Python/Pillow 尚未就绪，请检查开发服务后重试。':health.error?.message||'创作运行环境尚未就绪，请重新检查。';
   const connection = {...DEFAULT_PROFILE, model: health.model || DEFAULT_PROFILE.model};
   const profile = {...connection, supportsImages: supportsImages(connection), hasKey: configured,
    credentialError: !configured ? missingConfiguration : !ready ? missingRuntime : undefined};
   return {...profile, profiles: {minimax: profile}, credentialStore: local?'本机开发服务端':'妙搭服务端',
    modelMigrated: false, modelDefaultsVersion: 2,
    serverReady: ready, serverConfigured: configured,
    serverError: health.error?.message,
    pythonVersion: health.pythonVersion, pillowVersion: health.pillowVersion,
    runtimeDiagnostics: health.runtimeDiagnostics};
  }
  function applyTaskResponse(response, requestId) {
   require(object(response) && response.requestId === requestId,
    '创作服务返回的任务编号不匹配。', 'platform_protocol');
   if (response.progress) {
    emit({event: 'progress', requestId, stage: response.progress.stage,
     message: response.progress.message});
   }
   if (response.status === 'cancelled') return {cancelled: true, requestId};
   if (response.status === 'failed') {
    throw error(response.error?.message || '灯效创作未完成。', response.error?.code || 'ai_failed');
   }
   if (response.status === 'completed') {
    require(object(response.result) && object(response.result.design),
     '创作结果缺少灯效。', 'platform_protocol');
    model().validate(response.result.design);
    return response.result;
   }
   require(response.status === 'running', '创作任务状态无效。', 'platform_protocol');
   return null;
  }
  async function generate(payload) {
   require(!active.size && !aiPreparing, '已有模型请求正在进行。', 'ai_busy');
   require(typeof payload.requestId === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(payload.requestId),
    '请求编号无效。', 'ai_invalid_request');
   const request = {cancelToken: randomToken(options.crypto), cancelRequested: false};
   active.set(payload.requestId, request);
   const credentials = {requestId: payload.requestId, cancelToken: request.cancelToken};
   const clean = copy(payload);
   for (const field of ['ai', 'apiKey', 'api_key', 'key', 'provider', 'model', 'baseUrl']) delete clean[field];
   try {
    request.startPromise = platformCall('start', {...credentials, payload: clean});
    let response = await request.startPromise;
    const deadline = Date.now() + 350000;
    while (true) {
     if (request.cancelRequested) {
      await platformCall('cancel', credentials);
      return {cancelled: true, requestId: payload.requestId};
     }
     const result = applyTaskResponse(response, payload.requestId);
     if (result) return result;
     require(Date.now() < deadline, '灯效创作等待超时，请重试。', 'ai_timeout');
     await new Promise(resolve => setTimeout(resolve, 1000));
     if (request.cancelRequested) return {cancelled: true, requestId: payload.requestId};
     response = await platformCall('status', credentials);
    }
   } catch (failure) {
    if (request.cancelRequested) return {cancelled: true, requestId: payload.requestId};
    try { await platformCall('cancel', credentials); } catch (_) { /* Preserve the original request error. */ }
    throw failure;
   } finally {
    active.delete(payload.requestId);
   }
  }
  async function testConnection() {
   require(!active.size && !aiPreparing, '已有模型请求正在进行。', 'ai_busy');
   aiPreparing = true;
   try {
    const response = await platformCall('test');
    if (response.error) throw error(response.error.message, response.error.code);
    return response.result;
   } finally { aiPreparing = false; }
  }
  async function cancel(payload) {
   const request = active.get(payload.requestId);
   if (!request) return {cancelled: false, requestId: payload.requestId};
   request.cancelRequested = true;
   if (request.startPromise) await request.startPromise;
   await platformCall('cancel', {requestId: payload.requestId, cancelToken: request.cancelToken});
   return {cancelled: true, requestId: payload.requestId};
  }
  function dispatch(action,payload={}){
   if(LOCAL_MUTATIONS.has(action)||(HARDWARE_ACTIONS.has(action)&&action!=='keymapCatalog'&&action!=='history')){
    assertEditor();
   }
   // Call the device immediately: requestPort() must retain the click's user activation.
   if(HARDWARE_ACTIONS.has(action)&&device?.supports?.(action))return device.dispatch(action,payload);
   if(audio?.supports?.(action))return audio.dispatch(action,payload);
   if(['audioTestDevices','audioTestStart','audioTestStop','audioTestCancel'].includes(action)&&audio?.dispatch)return audio.dispatch(action,payload);
   switch(action){
    case 'bootstrap':return (async()=>{
     const ownershipResult=await ownership.ready;
     let info={device:{productId:null,firmware:null,port:null,connected:false},config:null,keymap:null,history:[],ledSource:'unknown'};
     let deviceWarning;
     try{if(device?.bootstrap)info=await device.bootstrap();}
     catch{deviceWarning='设备记录未能载入。作品库和草稿仍可使用，设备操作请在存储恢复后重试。';}
     let workspace=await store.get('workspace'),workspaceWarning,workspaceRecoveredDrafts=false;
     const savedAt=workspace?.savedAt;
     if(workspace){
      try{workspace=validateWorkspace(workspace,model());}
      catch{recoveryWorkspace=workspace;workspaceWarning='此浏览器的工作区无法载入，原记录已保留，下一次保存前会保留恢复副本。';workspace=null;}
     }
     if(!ownershipResult.locked&&recoveryWorkspace===undefined){
      try{
       const candidate=workspace||validateWorkspace({},model());
       if(draftJournal.recover(candidate,savedAt)){workspace=candidate;workspaceRecoveredDrafts=true;}
      }catch{workspaceWarning='临时草稿无法读取，工作区仍可正常保存。';}
     }
     return {...info,workspace,workspaceRecoveredDrafts,cliVersion:'Web Serial',workspaceLocked:ownershipResult.locked,workspaceLockSupported:ownershipResult.supported,...(ownershipResult.warning?{workspaceLockWarning:ownershipResult.warning}:{}),...(workspaceWarning?{workspaceWarning}:{}),...(deviceWarning?{deviceWarning}:{})};
    })();
    case 'saveWorkspace':return (async()=>{
     require(!restorationPending,'备份已恢复，请刷新网页后继续编辑。','workspace_reload_required');
     const workspace=validateWorkspace(payload,model());
     saving++;
     try{
      const ai=await settingsRecord(),encoded=JSON.stringify(workspace);
      require(!Object.values(ai.keys||{}).some(key=>key&&encoded.includes(key)),'作品或对话包含已保存的 Key，请移除后保存。','workspace_credentials');
      if(recoveryWorkspace!==undefined)await writeLocal('workspace:recovery:'+Date.now().toString(36)+'-'+randomToken(options.crypto).slice(0,8),recoveryWorkspace);
      await writeLocal('workspace',workspace);
      recoveryWorkspace=undefined;
      try{draftJournal.acknowledge(workspace);}catch{ /* IndexedDB already committed. */ }
      return {saved:true,savedAt:workspace.savedAt,designCount:workspace.designs.length,pendingCount:workspace.pending.length,trashCount:workspace.trash.length};
     }finally{saving--;}
    })();
    case 'getAISettings':return getSettings();
    case 'saveAISettings':return Promise.reject(error('此测试版默认使用 MiniMax。', 'model_managed'));
    case 'revealAIKey':return Promise.reject(error('模型连接由测试版服务管理。', 'model_managed'));
    case 'generateAI':return generate(payload);
    case 'testAIConnection':return testConnection(payload);
    case 'cancelAI':return cancel(payload);
    case 'importJSON':return pickedJSON();
    case 'exportJSON':require(object(payload.json)||Array.isArray(payload.json),'没有可导出的 JSON。','invalid_export');require(!credentials(payload.json),'JSON 中包含密钥，已停止导出。','workspace_credentials');return Promise.resolve(download(payload.fileName||'Cyberboard.json',copy(payload.json)));
    case 'importAIImages':return pickedImages();
    case 'setAppearance':return (async()=>{require(['miami','dark','island'].includes(payload.theme),'主题无效。','invalid_theme');await writeLocal('theme',payload.theme);return {theme:payload.theme,saved:true};})();
    case 'voiceSettings':return Promise.resolve({provider:'minimax-asr',profiles:{},hasKey:false,supportsTranscription:false});
    case 'exportWorkspace':return (async()=>{const workspace=await store.get('workspace');require(workspace,'尚无可导出的工作区，请先创作或保存作品。','workspace_missing');const checked=validateWorkspace(workspace,model()),info=device?.bootstrap?await device.bootstrap():null;const backup={format:'cyberboard-studio-web-backup',version:1,exportedAt:new Date().toISOString(),workspace:checked,...(info?.config?{configuration:copy(info.config)}:{})};require(!credentials(backup),'备份中含有凭据，已停止导出。','workspace_credentials');return download('Cyberboard-Web-Backup-'+new Date().toISOString().slice(0,10)+'.json',backup);})();
    case 'importWorkspace':return (async()=>{
     require(!active.size&&!saving&&!aiPreparing&&!restorationPending,'先结束当前创作或保存，再恢复备份。','browser_busy');
     pendingImport=null;const input=payload.json?{json:payload.json}:await pickedJSON();if(input.cancelled)return input;
     const raw=input.json;require(object(raw),'备份格式无效。','invalid_workspace');
     const workspace=validateWorkspace(raw.format==='cyberboard-studio-web-backup'?raw.workspace:raw,model());
     if(raw.format==='cyberboard-studio-web-backup')require(raw.version===1,'不支持此备份版本。','invalid_workspace');
     const token=randomToken(options.crypto);pendingImport={token,workspace,expires:Date.now()+10*60*1000,configurationIncluded:!!raw.configuration};
     return {preview:true,token,designCount:workspace.designs.length,conversationCount:workspace.conversations.length,configurationIncluded:!!raw.configuration,configurationVerified:false};
    })();
    case 'cancelWorkspaceImport':{const cancelled=!!pendingImport&&pendingImport.token===payload.token;if(cancelled)pendingImport=null;return Promise.resolve({cancelled});}
    case 'applyWorkspaceImport':return (async()=>{
     require(!active.size&&!saving&&!aiPreparing&&!restorationPending,'先结束当前创作或保存，再恢复备份。','browser_busy');
     const prepared=pendingImport;require(prepared&&typeof payload.token==='string'&&prepared.token===payload.token&&Date.now()<prepared.expires,'备份恢复计划已失效，请重新选择文件。','workspace_import_expired');
     pendingImport=null;const previous=await store.get('workspace');if(previous)await writeLocal('workspace:before-import',previous);
     await writeLocal('workspace',prepared.workspace);restorationPending=true;
     try{draftJournal.clear();}catch{ /* A committed import is already authoritative. */ }
     return {imported:true,reloadRequired:true,configurationIncluded:prepared.configurationIncluded,configurationVerified:false};
    })();
    case 'history':return (async()=>({history:(await device?.bootstrap?.())?.history||[]}))();
    default:return Promise.reject(error('此功能不在免安装网页版本中。','browser_action_unsupported'));
   }
  }
  return {dispatch,store,device,getSettings,workspaceLockStatus:ownership.ready,
   validateWorkspace:value=>validateWorkspace(value,model()),get busy(){return !!active.size||saving>0||aiPreparing;},
   rememberDraft(conversation){assertEditor();if(!restorationPending)draftJournal.remember(conversation);},
   discardDraft(id){assertEditor();if(!restorationPending)draftJournal.discard(id);},
   async close(){
    if(closed)return;
    closed=true;ownership.release();
    try{
     await Promise.allSettled([...active.keys()].map(requestId=>cancel({requestId})));
     await device?.disconnect?.();
    }finally{await Promise.allSettled([store.close?.(),options.deviceStore?.close?.()]);}
   }
  };
 }
 function pickJSON(){
  return new Promise((resolve,reject)=>{const input=global.document.createElement('input');input.type='file';input.accept='.json,application/json';let settled=false;const finish=value=>{if(settled)return;settled=true;input.remove?.();resolve(value);};input.oncancel=()=>finish({cancelled:true});input.onchange=async()=>{try{const file=input.files?.[0];if(!file)return finish({cancelled:true});require(file.size<=MAX_WORKSPACE,'JSON 文件超过 32 MB。','workspace_too_large');let json;try{json=JSON.parse(await file.text());}catch{throw error('JSON 文件无法解析。','invalid_json');}finish({fileName:file.name,json});}catch(e){settled=true;input.remove?.();reject(e);}};input.click();});
 }
 function downloadJSON(fileName,json){
  const safeName=String(fileName).replace(/[\u0000-\u001f<>:"/\\|?*]/g,'-').slice(0,180)||'Cyberboard.json';
  const blob=new Blob([JSON.stringify(json,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=global.document.createElement('a');a.href=url;a.download=safeName.endsWith('.json')?safeName:safeName+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);return {exported:true,fileName:a.download};
 }
 function pickImages(){
  return new Promise((resolve,reject)=>{const input=global.document.createElement('input');input.type='file';input.accept='image/jpeg,image/png,image/webp,image/gif';input.multiple=true;input.oncancel=()=>resolve({cancelled:true});input.onchange=async()=>{try{const files=Array.from(input.files||[]);if(!files.length)return resolve({cancelled:true});require(files.length<=3,'一次最多三张参考图。','ai_image_limit');const result=[];for(const file of files){require(file.size>0&&file.size<=20*1024*1024,'每张图片最多 20 MB。','ai_image_limit');const url=URL.createObjectURL(file);try{const img=new Image();await new Promise((yes,no)=>{img.onload=yes;img.onerror=()=>no(error('图片格式不支持或文件已损坏。','ai_image_invalid'));img.src=url;});require(img.naturalWidth>0&&img.naturalHeight>0&&img.naturalWidth*img.naturalHeight<=32000000,'图片分辨率过大。','ai_image_limit');const ratio=Math.min(1,1280/Math.max(img.naturalWidth,img.naturalHeight)),canvas=global.document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.naturalWidth*ratio));canvas.height=Math.max(1,Math.round(img.naturalHeight*ratio));const ctx=canvas.getContext('2d');require(ctx,'图片组件不可用。','ai_image_invalid');ctx.fillStyle='#FFFFFF';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);let dataUrl='';for(const quality of [.85,.7,.5,.3]){dataUrl=canvas.toDataURL('image/jpeg',quality);if(dataUrl.length<=560000)break;}const item={name:file.name.slice(0,256),dataUrl};image(item);result.push(item);}finally{URL.revokeObjectURL(url);}}resolve({images:result});}catch(e){reject(e);}finally{input.remove?.();}};input.click();});
 }
 global.StudioBrowserAdapterCore={create,createStore,createDeviceStore,editorLock,validateWorkspace,configuration,supportsImages,MAX_WORKSPACE};
 if(global.STUDIO_WEB_EDITION===true){
  const page=global.document?.documentElement.dataset;
  // The hosted layout reuses the standard workspace and editor lock on this origin.
  const layout=page?.studioWorkspaceScope==='hosted'?undefined:page?.studioLayout;
  const deviceStore=createDeviceStore();
  const core=['spatial-v1','floating-v2'].includes(layout)?create({
   store:createStore({name:'cyberboard-studio-web-'+layout}),
   deviceStore,
   editorLockName:'cyberboard-studio-web-editor-'+layout
  }):create({deviceStore});
  global.StudioBrowserAdapter=core;
  global.StudioNative={workspaceLockStatus:core.workspaceLockStatus,capabilities:{browser:true,miaoCall:false,webSerial:!!global.navigator?.serial},postMessage(message){let result;try{require(object(message)&&typeof message.id==='string'&&typeof message.action==='string','网页请求格式无效。');result=core.dispatch(message.action,message.payload||{});}catch(e){result=Promise.reject(e);}Promise.resolve(result).then(value=>global.StudioBridge?.receive({id:message.id,result:value}),e=>global.StudioBridge?.receive({id:message.id,error:{code:e?.code||'browser_operation_failed',message:String(e?.message||'网页操作未完成。').slice(0,1400),...(e?.details?{details:e.details}:{})}}));}};
  global.addEventListener?.('pageshow',event=>{if(event.persisted)global.location.reload();});
 }
})(typeof window!=='undefined'?window:globalThis);
