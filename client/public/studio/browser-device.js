(function(global){
 'use strict';
 const P=global.StudioBrowserProtocol;
 if(!P)throw Error('Browser protocol module must load before the device adapter.');
 const {require,fail,copy,integer,frame,validFrame,hash,matrix,canonical}=P;
 const ACTIONS=new Set(['detect','disconnectDevice','keymap','keymapCatalog','readConfiguration','history','plan','builtInPlan','initializePlan','execute','restorePlan','setTime','r6KeymapRead','keymapPlan','r6KeymapPlan','r6KeymapExecute','r6AudioStatus','r6AudioSet','importDeviceBaseline','clearImportedDeviceBaseline','exportDeviceBaseline','confirmDeviceBaseline']);
 // USB descriptor observed on the wired CYBERBOARD R6. The protocol still checks the device identity.
 const CYBERBOARD_USB_FILTER={usbVendorId:0x05ac,usbProductId:0x0256};
 const KEY='browser-device:',OPTIONS={speaker:[6,[0,1,2,3]],noise_reduction:[8,[0,1,2]],mic_tone:[9,[1,2,3]],mic_direction:[10,[21,32,48]]};
 const BUILT_IN_NAMES=['电量','马赛克','时钟','文字','流光'];
 const UNKNOWN_BASELINE='上一次写入结果待确认，无法沿用旧配置。请先处理该设备的同步记录。';
 const CONFIRM_BASELINE='请在「设备与槽位 → 读取配置 JSON」核对并确认当前键盘的完整配置，再准备同步。';
 const sleep=ms=>new Promise(resolve=>global.setTimeout(resolve,ms));
 const token=()=>Array.from(global.crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('');
 const isR6=d=>['AM01R6','CB06','CB_06','CBR6','CB_R6'].includes(String(d?.productId||'').toUpperCase());
 const modelMatches=(a,b)=>!!a&&!!b&&a.productId===b.productId&&a.firmware===b.firmware;
 const deviceMatches=(a,b)=>modelMatches(a,b)&&a.port===b.port;
 const stable=d=>({productId:d.productId,firmware:d.firmware,port:d.port,connected:true});
 const configCore=c=>{const v=copy(c);delete v._provenance;return v;};
 function overlayFields(current, replacement){
  for(const [field,value] of Object.entries(replacement)){
   if(value&&typeof value==='object'&&!Array.isArray(value)&&current[field]&&typeof current[field]==='object'&&!Array.isArray(current[field])){
    overlayFields(current[field],value);
   } else current[field]=copy(value);
  }
 }
 function withLiveKeymap(config,live){
  const result=configCore(config);
  result.key_layer.valid=1;
  result.key_layer.layer_data.forEach((row,index)=>{row.layer=copy(live.layer_data[index].layer);});
  return result;
 }
 class SerialChannel{
  constructor(port,delay=sleep){this.port=port;this.delay=delay;this.frames=[];this.pending=new Uint8Array();this.waiter=null;this.failure=null;this.closed=false;}
  async open(){try{await this.port.open({baudRate:9600,dataBits:8,stopBits:1,parity:'none',flowControl:'none',bufferSize:65536});this.reader=this.port.readable.getReader();this.writer=this.port.writable.getWriter();this.pumpTask=this.pump();await this.delay(100);this.frames=[];}catch(error){await this.close();throw error;}}
  async pump(){try{while(!this.closed){const {value,done}=await this.reader.read();if(done)break;if(!value)continue;require(value.length<=65536,'serial_overflow','串口数据超过读取上限。');this.pending=P.concat([this.pending,new Uint8Array(value)]);while(this.pending.length>=64){const p=this.pending.slice(0,64);this.pending=this.pending.slice(64);if(this.waiter){const w=this.waiter;this.waiter=null;global.clearTimeout(w.timer);w.resolve(p);}else{require(this.frames.length<256,'serial_overflow','串口应答超过读取上限。');this.frames.push(p);}}}if(!this.closed)this.forceError(Error('USB 连接已断开。'));}catch(error){if(!this.closed)this.forceError(error);}}
  forceError(error){this.failure=error;if(this.waiter){global.clearTimeout(this.waiter.timer);this.waiter.reject(error);this.waiter=null;}}
  async write(packet){require(validFrame(packet),'invalid_frame','指令分包校验失败。');if(this.failure)throw this.failure;let timer;try{await Promise.race([this.writer.write(packet),new Promise((_,reject)=>{timer=global.setTimeout(()=>reject(Error('USB 发送超时，设备状态需要重新确认。')),10000);})]);}finally{global.clearTimeout(timer);}}
  next(timeout=2500){if(this.failure)return Promise.reject(this.failure);if(this.frames.length)return Promise.resolve(this.frames.shift());return new Promise((resolve,reject)=>{const timer=global.setTimeout(()=>{this.waiter=null;const e=Error('未收到完整设备应答，请检查 USB 连接。');e.code='serial_timeout';reject(e);},timeout);this.waiter={resolve,reject,timer};});}
  async matching(category,command,timeout=2500){const end=Date.now()+timeout;while(Date.now()<end){const p=await this.next(Math.max(1,end-Date.now()));require(validFrame(p),'serial_crc_failed','设备应答校验失败，已停止操作。');if(p[0]===category&&p[1]===command)return p;}fail('serial_timeout','设备应答超时。');}
  async query(category,command,payload=[],timeout=2500){this.frames=[];await this.write(frame(category,command,payload));return this.matching(category,command,timeout);}
  async close(){this.closed=true;this.forceError(Error('串口已关闭。'));try{await Promise.race([this.reader?.cancel(),sleep(500)]);}catch{}try{this.reader?.releaseLock();}catch{}try{this.writer?.releaseLock();}catch{}try{await Promise.race([this.port.close(),sleep(1000)]);}catch{} }
 }
 function create(options={}){
  const store=options.store,emit=options.emit||(()=>{}),serial=options.serial||global.navigator?.serial,locks=options.locks||global.navigator?.locks,delay=options.delay||sleep,model=options.model||global.StudioModel;
  require(store&&typeof store.get==='function'&&typeof store.set==='function','storage_required','浏览器设备存储尚未准备好。');
  let port=null,portId=null,device=null,generation=0,channel=null,layout=options.layout,catalog=options.catalog,builtinPages=options.builtinPages,busy=false,assetTask=null;
  let baselineOffers=[],confirmedBaseline=null;
  const plans=new Map();
  const event=(stage,transferred=0,total=0,extra={})=>emit({event:'progress',stage,transferred,total,...extra});
  const readStore=async(name,fallback=null)=>{const v=await store.get(KEY+name);return v===undefined||v===null?fallback:v;};
  const writeStore=(name,value)=>store.set(KEY+name,copy(value));
  async function assets(){if(layout&&catalog&&builtinPages)return;if(assetTask)return assetTask;assetTask=(async()=>{const fetchJSON=async path=>{const r=await global.fetch(path,{credentials:'same-origin'});require(r.ok,'resource_missing','网页缺少公开键盘配置资源。');return r.json();};if(!layout){const d=await fetchJSON('assets/keymap-layout.json');layout=d.keys||d;}if(!catalog)catalog=await fetchJSON('assets/browser-keymap-catalog.json');if(!builtinPages){const d=await fetchJSON('assets/builtin-default-pages.json');require(d?.kind==='cyberboard-standard-builtin-pages'&&d.schema_version===1&&Array.isArray(d.pages)&&d.source?.url?.startsWith('https://diy.angrymiao.com/')&&await hash(d.pages)===d.source.pages_sha256,'builtin_defaults_invalid','官网标准内置模式来源或校验无效。');builtinPages=d.pages;}require(Array.isArray(layout)&&layout.length===81&&new Set(layout.map(x=>x.matrix_index)).size===81&&Array.isArray(catalog?.entries)&&Array.isArray(builtinPages)&&builtinPages.length===5,'resource_invalid','网页键盘资源不完整。');})().catch(error=>{assetTask=null;throw error;});return assetTask;}
  function binding(code){const upper=String(code).toUpperCase(),known=catalog?.entries?.find(x=>x.code.toUpperCase()===upper);if(known)return{code,short:known.short,name:known.name,token:known.token,category:known.category};if(/^#[0-9a-f]{8}$/i.test(code)&&upper.slice(1,3)!=='00'){const base=catalog?.entries?.find(x=>x.code.toUpperCase()==='#00'+upper.slice(3));if(base&&base.category!=='unassigned'){const mask=parseInt(upper.slice(1,3),16),mods=(catalog.modifiers||[]).filter(x=>mask&x.mask);if(mods.length)return{code,short:mods.map(x=>x.short).concat(base.short).join('+'),name:mods.map(x=>x.name).concat(base.name).join(' + ')};}}return{code,short:code,name:'原始功能 '+code};}
  async function view(keymap,source='live'){return{...copy(keymap),keys:layout.map(k=>({...copy(k),bindings:keymap.layer_data.map(row=>binding(row.layer[k.matrix_index]))})),source,physicalKeyCount:81,keymapHash:await hash(matrix(keymap))};}
  function selected(){require(port&&device?.connected,'device_missing','请先点击「连接键盘」，在浏览器中选择 USB 串口。');return device;}
  async function locked(fn){require(locks?.request,'browser_unsupported','当前浏览器缺少设备独占能力，请使用桌面 Chrome 或 Edge。');require(!busy,'device_busy','正在进行其他设备操作，请等待完成。');busy=true;try{return await locks.request('cyberboard-studio-usb',{ifAvailable:true},async lock=>{require(lock,'device_busy','另一个网页正在操作键盘，请先断开或完成同步。');return fn();});}finally{busy=false;}}
  async function connected(fn){selected();return locked(async()=>{const current=port,epoch=generation,c=new SerialChannel(current,delay);channel=c;try{await c.open();require(epoch===generation,'device_changed','USB连接已改变。');return await fn(c);}catch(error){if(['NotFoundError','NetworkError','InvalidStateError'].includes(error?.name)){device={...device,connected:false};emit({event:'browserDeviceState',connected:false,device:copy(device),message:'USB连接不可用，请关闭官网等配置软件后重新连接。'});}throw error;}finally{await c.close();if(channel===c)channel=null;}});}
  async function identity(c){const productId=P.stringReply(await c.query(1,1),1,1);require(!/DONGLE/i.test(productId),'wireless_sync_unsupported','检测到 2.4G 无线接收器。当前网页版尚不支持通过接收器同步，请用数据线直接连接键盘。');require(/^CB/i.test(productId)||productId.toUpperCase()==='AM01R6','device_not_supported','所选端口不是受支持的 CYBERBOARD 键盘，请选择有线键盘。');const firmware=P.stringReply(await c.query(1,2),1,2);const pages=await c.query(2,6);return{productId,firmware,port:portId,connected:true,pages:pages[2]};}
  async function ensureIdentity(c,expected=device){const actual=await identity(c);require(deviceMatches(actual,expected),'device_changed','当前键盘或固件已变化，请重新连接并审核。');return actual;}
  async function readMatrix(c){c.frames=[];await c.write(frame(6,9));const frames=[];for(let i=0;i<94;i++)frames.push(await c.matching(6,9,5000));require(!c.frames.some(p=>p[0]===6&&p[1]===9),'incomplete_keymap','USB键位回读出现多余分包。');return P.keymapFromFrames(frames);}
  async function readAdvancedTable(c,command){c.frames=[];await c.write(frame(6,command,[0]));const first=await c.matching(6,command,3000),total=command===14?(first[2]<<8|first[3]):first[2];require(total<=255,'advanced_read_invalid','高级功能表过大。');const data=[first];for(let i=1;i<total;i++)data.push(await c.matching(6,command,3000));return command===10?P.parseMacros(data):P.parseHolds(data);}
  async function snapshot(c,{advanced=true}={}){const keymap=await readMatrix(c),result={keymap,keymapHash:await hash(matrix(keymap)),advanced:null,advancedError:null};if(advanced&&isR6(device)){try{result.advanced={macros:await readAdvancedTable(c,10),pressHolds:await readAdvancedTable(c,14)};result.advancedHash=await hash(result.advanced);}catch(error){result.advancedError=error.message;}}return result;}
  function advancedView(s){return{...(s.advanced?copy(s.advanced):{}),source:'live',available:!!s.advanced,verification:s.advanced?'readback-verified':'unavailable',snapshotHash:s.advancedHash||null,reason:s.advancedError};}
  async function currentRecord(){const record=await readStore('record');return deviceMatches(record?.device,device)?record:null;}
  async function legacyRecords(){
   const records=await readStore('legacy-records',[]);
   return Array.isArray(records)?records:[];
  }
  async function bootstrap(){
   let record=await readStore('record');
   if(!record){
    const previous=await legacyRecords();
    // Only an unambiguous historical record is useful in the disconnected preview.
    if(previous.length===1)record=previous[0];
   }
   let config=null;
   try{if(record?.verified&&!record.unknown){P.validateConfig(record.config);config=copy(record.config);}}catch{}
   return {device:record?.device?{...copy(record.device),connected:false,port:null}:{productId:null,firmware:null,connected:false,port:null},
    config,keymap:record?.keymap?{...copy(record.keymap),source:'cached'}:null,
    history:await readStore('history',[]),ledSource:config?'last-written':'unknown',cliVersion:'Web Serial / browser-1'};
  }
  function detect(allPorts){require(serial?.requestPort,'serial_unsupported','当前浏览器不支持 Web Serial，请使用桌面 Chrome 或 Edge。');require(!busy,'device_busy','请等待当前设备操作完成。');if(port&&device?.connected)return connected(async c=>{await ensureIdentity(c);const s=await snapshot(c,{advanced:false});const r=await currentRecord();const config=r?.verified&&!r.unknown?configCore(r.config):null;if(config)config.key_layer=copy(s.keymap);return{connected:true,device:copy(device),keymap:await view(s.keymap),config,ledSource:config?'last-written':'unknown'};});const chosen=(allPorts?serial.requestPort():serial.requestPort({filters:[CYBERBOARD_USB_FILTER]})).catch(error=>{
    if(error.name==='NotFoundError'||error.name==='AbortError')fail('port_selection_cancelled','已取消选择键盘，槽位草稿已保留。');
    throw error;
   }); // Request the port in the click's user activation.
   return chosen.then(async selection=>{port=selection;portId='web-serial-'+token();generation++;plans.clear();device={productId:null,firmware:null,port:portId,connected:true};try{return await connected(async c=>{device=await identity(c);await assets();const s=await snapshot(c,{advanced:false}),r=await currentRecord();let config=r?.verified&&!r.unknown?configCore(r.config):null;if(config)config.key_layer=copy(s.keymap);const keymap=await view(s.keymap);return{connected:true,device:copy(device),keymap,config,ledSource:config?'last-written':'unknown'};});}catch(error){device={...device,connected:false};throw error;}});
  }
  async function disconnect(){require(!busy,'device_busy','请等待设备操作完成后再断开。');await channel?.close();port=null;generation++;plans.clear();if(device)device.connected=false;return{connected:false};}
  serial?.addEventListener?.('disconnect',e=>{if(e.target!==port&&e.port!==port)return;generation++;if(device)device.connected=false;channel?.forceError(Error('USB连接已断开，设备结果可能未知。'));plans.clear();emit({event:'browserDeviceState',connected:false,device:device?copy(device):{connected:false},message:'USB连接已断开；若正在写入，请重新检查设备。'});});
  async function keymapRead(direct=false){await assets();return connected(async c=>{await ensureIdentity(c);const s=await snapshot(c,{advanced:direct});const v=await view(s.keymap),r=await currentRecord();if(r){r.keymap=v;if(r.unknown?.kind==='keymap'&&(!r.unknown.advanced||s.advanced)){r.unknown=r.unknown.previousFull||null;}await writeStore('record',r);}return{connected:true,device:copy(device),keymap:v,advanced:advancedView(s),directKeymapSupported:isR6(device)};});}
  function builtInSummary(config,indices=BUILT_IN_NAMES.map((_,index)=>index)){
   return indices.map(index=>{
    const page=config.page_data.find(item=>item.page_index===index);
    return {pageIndex:index,name:BUILT_IN_NAMES[index],enabled:!!page.valid,brightness:page.lightness,speedMs:page.speed_ms};
   });
  }
  function validBaseline(config){
   if(config?.product_info?.product_id!==device.productId)return false;
   try{P.validateConfig(config);return true;}catch(_){return false;}
  }
  async function matchesStoredKeymap(record,s){
   // Matching keycodes are necessary here, but only the user can confirm the keyboard.
   let keymap;
   try{keymap=matrix(record.keymap||record.config.key_layer);}catch{return false;}
   return await hash(keymap)===s.keymapHash;
  }
  async function browserBaselines(records,s){
   const references=[];
   for(const record of records){
    if(!record.verified||!validBaseline(record.config)||!await matchesStoredKeymap(record,s))continue;
    const recordHash=await hash(record);
    if(!references.some(item=>item.recordHash===recordHash))references.push({source:'browser',config:record.config,
     updatedAt:record.updatedAt||null,recordHash,firmware:record.device.firmware});
   }
   return references.sort((a,b)=>String(b.updatedAt||'').localeCompare(String(a.updatedAt||'')));
  }
  async function availableBaselines(source,context,s){
   if(source==='browser')return browserBaselines(context.records,s);
   const imported=await readStore('imported-baseline');
   return validBaseline(imported?.config)?[{source,config:imported.config,updatedAt:imported.at||null,recordHash:await hash(imported)}]:[];
  }
  async function baselineContext(s){
   const record=await readStore('record');
   const sameModel=modelMatches(record?.device,device);
   const latest=sameModel&&record.verified&&validBaseline(record.config);
   // Legacy configurations are references until confirmed on this connection.
   const records=latest?[record]:[...(sameModel?[record]:[]),
    ...(modelMatches(record?.lightingReference?.device,device)?[record.lightingReference]:[]),
    ...(await legacyRecords()).filter(item=>modelMatches(item?.device,device))];
   const context={record,records};
   if(records.some(item=>item.unknown))return {...context,blocked:UNKNOWN_BASELINE};
   if(latest&&deviceMatches(record.device,device)){
    return {...context,config:record.config,source:'last-written',recordHash:await hash(record)};
   }
   if(confirmedBaseline?.epoch===generation&&confirmedBaseline.keymapHash===s.keymapHash&&
     confirmedBaseline.sharedRecordHash===await hash(record)){
    const candidates=await availableBaselines(confirmedBaseline.source,context,s);
    const candidate=candidates.find(item=>item.recordHash===confirmedBaseline.recordHash);
    if(candidate){
     return {...context,...candidate,source:candidate.source==='browser'?'last-written':'imported-confirmed'};
    }
   }
   return context;
  }
  async function configurationResult(s){
   const context=await baselineContext(s),keymap=await view(s.keymap);
   baselineOffers=[];
   if(context.config){
    const config=withLiveKeymap(context.config,s.keymap);
    return {device:copy(device),connected:true,config,keymap,sourceHash:await hash(configCore(context.config)),
     builtInModes:builtInSummary(config),canWrite:true,unsupportedPaths:[],baselineCandidates:[],
     configurationSource:context.source==='last-written'?'browser-last-written-json+live-keymap':'browser-confirmed-import+live-keymap',
     ledSource:context.source};
   }
   if(!context.blocked){
    const sharedRecordHash=await hash(context.record);
    for(const source of ['browser','import']){
     const candidates=await availableBaselines(source,context,s);
     for(const candidate of candidates)baselineOffers.push({source,token:token(),epoch:generation,keymapHash:s.keymapHash,
      recordHash:candidate.recordHash,sharedRecordHash,updatedAt:candidate.updatedAt,productId:device.productId,
      ...(candidate.firmware?{firmware:candidate.firmware}:{})});
    }
   }
   return {device:copy(device),connected:true,config:null,keymap,canWrite:false,builtInModes:[],ledSource:'unknown',
    baselineCandidates:baselineOffers.map(({epoch,keymapHash,recordHash,sharedRecordHash,...candidate})=>candidate),
    ...(context.blocked?{baselineBlocked:context.blocked}:{})};
  }
  async function readConfiguration(){
   await assets();
   return connected(async c=>{
    await ensureIdentity(c);
    return configurationResult(await snapshot(c,{advanced:false}));
   });
  }
  async function confirmDeviceBaseline(payload){
   require(payload.confirmed===true,'baseline_confirmation_required','请先确认完整配置来自当前连接的这把键盘且仍是最近的记录。');
   const offer=baselineOffers.find(item=>item.token===payload.token&&item.source===payload.source&&item.epoch===generation);
   require(offer,'baseline_changed','配置候选已过期，请重新读取配置。');
   await assets();
   return connected(async c=>{
    await ensureIdentity(c);
    const s=await snapshot(c,{advanced:false}),context=await baselineContext(s);
    require(!context.blocked,'device_state_unknown',UNKNOWN_BASELINE);
    const candidates=await availableBaselines(offer.source,context,s);
    require(offer.epoch===generation&&offer.keymapHash===s.keymapHash&&offer.sharedRecordHash===await hash(context.record)&&
     candidates.some(item=>item.recordHash===offer.recordHash),
     'baseline_changed','候选记录或设备当前键位已变化，请重新读取配置。');
    confirmedBaseline=offer;
    return configurationResult(s);
   });
  }
  function validateAssignments(assignments){require(Array.isArray(assignments)&&assignments.length>=1&&assignments.length<=3,'invalid_slots','请选择1至3个槽位草稿。');const seen=new Set();for(const a of assignments){require(a&&integer(a.slot,1,3)&&!seen.has(a.slot),'invalid_slots','槽位不能重复。');seen.add(a.slot);require(model?.validate,'model_missing','网页灯效校验器尚未载入。');model.validate(a.design);require(integer(a.brightness??100,0,100)&&integer(a.speedMs??a.design.speed_ms,1,32767),'invalid_slots','亮度或节奏无效。');}return assignments;}
  function initialConfiguration(live){return{product_info:{product_id:device.productId},page_num:8,page_data:[...copy(builtinPages),...Array.from({length:3},(_,i)=>({valid:false,page_index:i+5,lightness:0,speed_ms:40,color:{default:false,back_rgb:'#000000',rgb:'#000000'},word_page:{valid:0,word_len:0,unicode:[]},frames:{valid:0,frame_num:1,frame_data:[{frame_index:0,frame_RGB:Array(200).fill('#000000')}]},keyframes:{valid:0,frame_num:1,frame_data:[{frame_index:0,frame_RGB:Array(90).fill('#000000')}]}}))],key_layer:copy(live),exchange_num:0,exchange_key:[],swap_key_num:0,swap_key:[]};}
  function mergeAssignments(base,assignments){const target=copy(base);target.key_layer.valid=1;for(const a of assignments){const page=target.page_data.find(p=>p.page_index===a.slot+4);require(page,'invalid_config','完整配置缺少槽位。');page.valid=true;page.lightness=a.brightness??100;page.speed_ms=a.speedMs??a.design.speed_ms;page.word_page={valid:0,word_len:0,unicode:[]};for(const field of ['frames','keyframes'])page[field]={valid:1,frame_num:a.design[field].length,frame_data:a.design[field].map((row,i)=>({frame_index:i,frame_RGB:copy(row)}))};page['//']=String(a.design.name||'自定义灯效').slice(0,256);}return target;}
  function publicPlan(plan){const {before,target,snapshot,beforeRecordHash,targetHash,frameHash,epoch,baselineApprovalHash,...result}=plan;return copy(result);}
  async function persistPlan(plan){const saved=await readStore('plans',[]),items=Array.isArray(saved)?saved.filter(x=>x?.token!==plan.token):[];items.push(plan);await writeStore('plans',items.slice(-2));}
  async function savePlan(plan){await persistPlan(plan);while(plans.size>=2)plans.delete(plans.keys().next().value);plans.set(plan.token,plan);return plan;}
  function ensureAdvancedPreservation(s,code='r6_advanced_preservation_required'){
   if(isR6(device))require(s.advanced&&s.advanced.macros.length===0&&s.advanced.pressHolds.length===0,
    code,'R6 宏或长短按表非空或未完整读回，无法安全进行完整配置写入。');
  }
  function keymapPreservation(base,live){
   const physical=new Set(layout.map(key=>key.matrix_index));
   let differentFromStored=0,differentPhysicalBindings=0;
   for(const [layerIndex,row] of base.key_layer.layer_data.entries()){
    for(const [keyIndex,code] of row.layer.entries()){
     if(code.toUpperCase()===live.layer_data[layerIndex].layer[keyIndex].toUpperCase())continue;
     differentFromStored++;
     if(physical.has(keyIndex))differentPhysicalBindings++;
    }
   }
   return {source:'live',comparedKeycodes:1400,preservedKeycodes:1400,differentFromStored,
    differentPhysicalBindings,differentInternalKeycodes:differentFromStored-differentPhysicalBindings,refreshApplied:differentFromStored>0};
  }
  async function builtInPlan(payload){
   const {sourceHash,pageIndices}=payload;
   require(typeof sourceHash==='string'&&/^[a-f0-9]{64}$/.test(sourceHash),
    'baseline_changed','请先读取这把键盘的完整配置，再准备恢复。');
   require(Array.isArray(pageIndices)&&pageIndices.length>=1&&pageIndices.length<=5&&
    pageIndices.every(index=>integer(index,0,4))&&new Set(pageIndices).size===pageIndices.length,
    'invalid_builtin_pages','请选择不重复的内置模式。');
   require((payload.assignments===undefined||Array.isArray(payload.assignments)&&!payload.assignments.length)&&
    (payload.keyChanges===undefined||Array.isArray(payload.keyChanges)&&!payload.keyChanges.length)&&
    (payload.preserveCurrentKeymap===undefined||payload.preserveCurrentKeymap===true),
    'invalid_builtin_pages','内置模式恢复不能混入槽位、键位或其他配置修改。');
   const indices=[...pageIndices].sort((a,b)=>a-b);
   await assets();
   require(BUILT_IN_NAMES.every((_,index)=>builtinPages.filter(page=>page.page_index===index).length===1),
    'builtin_defaults_invalid','官网标准内置模式页面不完整。');
   return connected(async c=>{
    await ensureIdentity(c);
    const s=await snapshot(c),context=await baselineContext(s);
    require(!context.blocked,'device_state_unknown',UNKNOWN_BASELINE);
    require(context.config&&await hash(configCore(context.config))===sourceHash,
     'baseline_changed','完整配置记录已变化，请重新读取。');
    ensureAdvancedPreservation(s);
    const before=withLiveKeymap(context.config,s.keymap),target=copy(before);
    for(const index of indices){
     const page=target.page_data.find(item=>item.page_index===index);
     overlayFields(page,builtinPages.find(item=>item.page_index===index));
    }
    const packets=P.encodeConfig(target),id=token();
    const plan={token:id,kind:'builtin-modes',status:'prepared',created:Date.now(),epoch:generation,device:stable(device),
     before,target,snapshot:s,beforeRecordHash:await hash(context.record),baselineApprovalHash:context.recordHash,
     targetHash:await hash(target),frameHash:await hash(P.concat(packets)),sourceHash,ledSource:context.source,
     changedSlots:[],appliedSlots:[],summary:[],builtinSummary:builtInSummary(target,indices),totalFrames:packets.length};
    await savePlan(plan);
    return {...publicPlan(plan),config:copy(target),keymap:await view(s.keymap),keyChangeCount:0,
     keymapPreservation:keymapPreservation(context.config,s.keymap),estimatedSeconds:Math.ceil(packets.length*.005+20),
     backupScope:'full-configuration',backupPath:'浏览器本地备份 '+id};
   });
  }
  async function requireFullBaseline(context,s){
   if(context.config)return;
   const references=context.blocked?[]:await availableBaselines('browser',context,s);
   require(!references.length,'baseline_confirmation_required',CONFIRM_BASELINE);
   fail('baseline_missing',context.blocked||'浏览器没有这把键盘的可信完整配置记录，不能保留未知灯效。请明确准备首次配置。');
  }
  async function fullPlan(payload,initialization=false,restore=false){
   const assignments=restore?[]:validateAssignments(payload.assignments);
   require(!payload.keyChanges?.length,'invalid_keymap_policy','灯效计划不能混入改键。');
   await assets();
   return connected(async c=>{
    await ensureIdentity(c);
    const s=await snapshot(c),context=await baselineContext(s);
    ensureAdvancedPreservation(s);
    let base,source,approvalHash,initializationSource;
    if(initialization){
     require(!context.config,'initialization_record_exists','已有可信完整配置记录，请使用普通同步。');
     if(!context.blocked){
      require(!(await availableBaselines('browser',context,s)).length,'baseline_confirmation_required',CONFIRM_BASELINE);
     }
     const imported=await readStore('imported-baseline');
     if(imported?.config){
      require(validBaseline(imported.config),'baseline_device_mismatch','导入配置的设备型号与当前键盘不同。请导入本键盘的配置，或明确清除导入资料后使用标准首次配置。');
      base=withLiveKeymap(imported.config,s.keymap);
      initializationSource='imported';
     }else{
      base=initialConfiguration(s.keymap);
      initializationSource='standard';
     }
     approvalHash=await hash(imported);
     source='unknown-before-initialization';
    }else{
     await requireFullBaseline(context,s);
     base=withLiveKeymap(context.config,s.keymap);
     source=context.source;
     approvalHash=context.recordHash;
    }
    const target=restore?copy(base):mergeAssignments(base,assignments);
    if(restore){
     const item=(await readStore('history',[])).find(entry=>entry.id===payload.snapshotId);
     require(item?.device?.productId===device.productId&&validBaseline(item.config),'history_unavailable','这份记录不是可恢复的完整灯效配置。');
     for(let index=5;index<8;index++){
      target.page_data[target.page_data.findIndex(page=>page.page_index===index)]=copy(item.config.page_data.find(page=>page.page_index===index));
     }
    }
    const packets=P.encodeConfig(target),id=token();
    const appliedSlots=assignments.map(a=>a.slot).sort();
    const plan={token:id,kind:'lighting',initialization,status:'prepared',created:Date.now(),epoch:generation,
     device:stable(device),before:base,target,snapshot:s,initializationSource,ledSource:source,
     beforeRecordHash:await hash(context.record),baselineApprovalHash:approvalHash,
     targetHash:await hash(target),frameHash:await hash(P.concat(packets)),
     changedSlots:initialization||restore?[1,2,3]:appliedSlots,appliedSlots,totalFrames:packets.length,summary:[]};
    const names=new Map(assignments.map(a=>[a.slot,a.design.name]));
    for(const slot of plan.changedSlots){
     const page=target.page_data.find(item=>item.page_index===slot+4);
     plan.summary.push({slot,name:names.get(slot)||page['//']||'自定义 '+slot,topFrames:page.frames.frame_num,keyFrames:page.keyframes.frame_num,
      brightness:page.lightness,speedMs:page.speed_ms,enabled:!!page.valid,applied:names.has(slot),wordEnabled:!!page.word_page.valid});
    }
    await savePlan(plan);
    return {...publicPlan(plan),config:copy(target),keymap:await view(s.keymap),keyChangeCount:0,
     keymapPreservation:keymapPreservation(context.config||base,s.keymap),estimatedSeconds:Math.ceil(packets.length*.005+20),
     backupScope:initialization?'live-keymap-only':'full-configuration',backupPath:'浏览器本地备份 '+id,builtinSummary:[],
     limitations:initialization?['首次配置会替换无法从USB读回的旧灯效与模式。']:[]};
   });
  }
  function validateChanges(changes){require(Array.isArray(changes)&&changes.length<=567,'invalid_key_change','改键数量无效。');const seen=new Set(),positions=new Set(layout.map(k=>k.matrix_index));for(const x of changes){require(x&&Object.keys(x).sort().join(',')==='code,layer,matrixIndex'&&integer(x.layer,0,6)&&positions.has(x.matrixIndex)&&typeof x.code==='string'&&/^#[0-9a-f]{8}$/i.test(x.code),'invalid_key_change','只能修改实体键七层绑定。');const id=x.layer+':'+x.matrixIndex;require(!seen.has(id),'invalid_key_change','同一键位不能重复修改。');seen.add(id);require(!/^#00951[45]/i.test(x.code),'advanced_binding_required','高级触发码请使用宏与长短按编辑器创建。');}return changes;}
  function applyAdvanced(target,edit){const type=edit?.type,isMacro=String(type).includes('macro'),tableName=isMacro?'macros':'pressHolds',prefix=isMacro?'#009515':'#009514',limit=isMacro?32:200;require(['macro','press-hold','remove-macro','remove-press-hold'].includes(type),'invalid_advanced_edit','高级编辑操作无效。');const allowed=['type','layer','matrixIndex',...(type==='macro'?['events']:type==='press-hold'?['tapCode','holdCode','intervalMs']:['replacementCode'])].sort();require(Object.keys(edit).sort().join(',')===allowed.join(','),'invalid_advanced_edit','高级编辑字段无效。');validateChanges([{layer:edit.layer,matrixIndex:edit.matrixIndex,code:P.ZERO}]);const row=target.keymap.layer_data[edit.layer].layer,old=row[edit.matrixIndex].toUpperCase(),table=target.advanced[tableName],existing=table.find(x=>x.trigger===old),refs=target.keymap.layer_data.flatMap((r,l)=>r.layer.flatMap((code,i)=>code.toUpperCase()===old?[[l,i]]:[]));if(existing)require(refs.length===1,'shared_trigger','该高级功能被多个键引用，请先拆分引用。');if(type.startsWith('remove-')){require(existing,'advanced_missing','此键没有对应高级功能。');P.bytes(edit.replacementCode);require(!/^#00951[45]/i.test(edit.replacementCode),'invalid_advanced_edit','删除后请选择普通功能。');target.advanced[tableName]=table.filter(x=>x.trigger!==old);row[edit.matrixIndex]=edit.replacementCode;return;}const used=new Set([...table.map(x=>x.trigger),...target.keymap.layer_data.flatMap(r=>r.layer.map(x=>x.toUpperCase()))]);const trigger=existing?old:Array.from({length:limit},(_,i)=>prefix+i.toString(16).padStart(2,'0').toUpperCase()).find(x=>!used.has(x));require(trigger,'advanced_limit','高级功能编号已用完。');let item;if(type==='macro'){require(Array.isArray(edit.events)&&edit.events.length>=1&&edit.events.length<=200,'invalid_macro','宏需要1至200个事件。');const held=new Set();for(const e of edit.events){require(e&&Object.keys(e).sort().join(',')==='code,delayMs','invalid_macro','宏事件字段无效。');const b=P.bytes(e.code),id=Array.from(b.subarray(1)).join(':');require([16,17].includes(b[0])&&[7,12].includes(b[1])&&integer(e.delayMs,1,15000),'invalid_macro','宏需要普通或媒体键的按下/松开事件与有效延时。');if(b[0]===17){require(!held.has(id),'macro_unbalanced','同一按键连续按下。');held.add(id);}else{require(held.has(id),'macro_unbalanced','松开事件没有对应按下。');held.delete(id);}}require(!held.size,'macro_unbalanced','宏结束前需要松开全部按键。');item={trigger,events:copy(edit.events)};}else{for(const f of ['tapCode','holdCode']){P.bytes(edit[f]);require(edit[f]!==P.ZERO&&!/^#00951[45]/i.test(edit[f]),'invalid_hold','点击与长按请选择普通功能。');}require(integer(edit.intervalMs,10,15000),'invalid_hold','长短按间隔需10至15000ms。');item={trigger,tapCode:edit.tapCode,holdCode:edit.holdCode,intervalMs:edit.intervalMs};}target.advanced[tableName]=table.filter(x=>x.trigger!==trigger).concat(item).sort((a,b)=>a.trigger.localeCompare(b.trigger));require(target.advanced.macros.reduce((n,x)=>n+x.events.length,0)<=200,'macro_limit','全部宏最多200事件。');row[edit.matrixIndex]=trigger;}
  async function keymapPlan(payload){await assets();require(typeof payload.expectedKeymapHash==='string'&&/^[0-9a-f]{64}$/i.test(payload.expectedKeymapHash),'keymap_snapshot_required','请先读取完整键位。');return connected(async c=>{await ensureIdentity(c);require(isR6(device),'r6_device_required','独立改键当前只支持R6。');require(device.productId===payload.expectedProductId&&device.firmware===payload.expectedFirmware,'device_changed','设备与草稿基底不同。');const record=await readStore('record');require(!deviceMatches(record?.device,device)||record?.unknown?.kind!=='keymap','device_state_unknown','上一次键位写入结果未知，请先完整读取设备。');const before=await snapshot(c);require(before.keymapHash===payload.expectedKeymapHash,'keymap_changed','设备键位与编辑基底不同，请重新读取。');const target=copy(before),changes=validateChanges(payload.keyChanges||[]);for(const x of changes)target.keymap.layer_data[x.layer].layer[x.matrixIndex]=x.code;if(payload.edit){require(!changes.length&&before.advanced&&before.advancedHash===payload.expectedAdvancedHash,'advanced_changed','高级功能表未完整读取或已变化。');applyAdvanced(target,payload.edit);}const packets=P.directPackets(before,target);require(packets.length,'no_changes','没有实际键位变化。');const keyChanges=[];for(let l=0;l<7;l++)for(let i=0;i<200;i++){const a=before.keymap.layer_data[l].layer[i],b=target.keymap.layer_data[l].layer[i];if(a.toUpperCase()!==b.toUpperCase())keyChanges.push({layer:l,matrixIndex:i,before:binding(a),after:binding(b)});}const id=token(),plan={token:id,kind:'keymap',mode:'r6-direct',created:Date.now(),epoch:generation,status:'prepared',device:stable(device),before,target,snapshot:before,beforeRecordHash:await hash(record),targetHash:await hash(target),frameHash:await hash(P.concat(packets)),expectedKeymapHash:before.keymapHash,keyChanges,keyChangeCount:keyChanges.length,totalFrames:packets.length,advancedEdit:payload.edit?copy(payload.edit):null};await savePlan(plan);return{...publicPlan(plan),changedSlots:[],summary:[],targetKeymap:await view(target.keymap,'prepared'),advancedBefore:copy(before.advanced),advancedTarget:copy(target.advanced),ledTransmitted:false,requiresDeviceAck:false,estimatedSeconds:Math.ceil(packets.length*.005+8),backupPath:'浏览器本地键位备份 '+id,verification:{keymap:'pending',advanced:before.advanced?'pending':'unavailable',led:'not-transmitted'}};});}
  async function legacyKeymapPlan(payload){await assets();return connected(async c=>{await ensureIdentity(c);require(!isR6(device),'r6_direct_required','R6请使用独立改键计划。');require(device.productId===payload.expectedProductId&&device.firmware===payload.expectedFirmware,'device_changed','键盘型号或固件与草稿不同。');const s=await snapshot(c,{advanced:false});require(s.keymapHash===payload.expectedKeymapHash,'keymap_changed','设备键位与草稿基底不同。');const changes=validateChanges(payload.keyChanges);require(changes.length,'no_changes','没有需要同步的键位。');const context=await baselineContext(s);await requireFullBaseline(context,s);const before=withLiveKeymap(context.config,s.keymap),target=copy(before);for(const x of changes)target.key_layer.layer_data[x.layer].layer[x.matrixIndex]=x.code;const keyChanges=changes.filter(x=>s.keymap.layer_data[x.layer].layer[x.matrixIndex].toUpperCase()!==x.code.toUpperCase()).map(x=>({...x,before:binding(s.keymap.layer_data[x.layer].layer[x.matrixIndex]),after:binding(x.code)}));require(keyChanges.length===changes.length,'no_changes','部分键位没有实际变化，请重新读取草稿。');const packets=P.encodeConfig(target),id=token(),plan={token:id,kind:'keymap-full',status:'prepared',created:Date.now(),epoch:generation,device:stable(device),before,target,snapshot:s,beforeRecordHash:await hash(context.record),baselineApprovalHash:context.recordHash,ledSource:context.source,targetHash:await hash(target),frameHash:await hash(P.concat(packets)),changedSlots:[],totalFrames:packets.length,summary:[],keyChanges,keyChangeCount:keyChanges.length,expectedKeymapHash:s.keymapHash};await savePlan(plan);return{...publicPlan(plan),kind:'keymap',config:copy(target),targetKeymap:await view(target.key_layer,'prepared'),estimatedSeconds:Math.ceil(packets.length*.005+20),backupPath:'浏览器完整配置备份 '+id};});}
  async function persistUnknown(plan,kind,stage='started'){
   const prior=await readStore('record');
   const sameConnection=deviceMatches(prior?.device,device);
   const r=sameConnection?prior:{device:stable(device),config:null,verified:false};
   const previous=modelMatches(prior?.device,device)?prior.unknown:null;
   const previousFull=kind==='keymap'?(previous?.kind==='full'?previous:previous?.previousFull):null;
   if(kind==='keymap'&&!sameConnection&&prior){
    // Direct keymap packets leave the LEDs alone. Keep the old source without
    // treating a new serial connection as the same physical keyboard.
    const previousLightingUnknown=prior.unknown?.kind==='full'||prior.unknown?.previousFull;
    if(prior.verified&&prior.config&&!previousLightingUnknown){
     r.lightingReference={device:prior.device,config:prior.config,keymap:prior.keymap,updatedAt:prior.updatedAt,verified:true};
    }else if(prior.lightingReference)r.lightingReference=prior.lightingReference;
   }
   r.revision=plan.token;
   r.unknown={kind,token:plan.token,stage,advanced:!!plan.advancedEdit,at:new Date().toISOString(),...(previousFull?{previousFull}:{})};
   await writeStore('record',r);
   plan.status='executing';
   plan.transferState=stage;
   await persistPlan(plan);
   return r;
  }
  async function checkPlanBaseline(plan,s,direct){
   const record=await readStore('record');
   require(await hash(record)===plan.beforeRecordHash,'baseline_changed','另一项操作已更新设备配置记录，请重新准备。');
   if(!direct){
    if(plan.initialization){
     require(await hash(await readStore('imported-baseline'))===plan.baselineApprovalHash,
      'baseline_changed','导入的配置参考已变化，请重新准备首次配置。');
    }else{
     const context=await baselineContext(s);
     require(!context.blocked&&context.config&&context.source===plan.ledSource&&context.recordHash===plan.baselineApprovalHash,
      'baseline_changed','完整配置来源已改变，请重新读取和审核。');
    }
    ensureAdvancedPreservation(s,'advanced_preservation_required');
   }
   require(!deviceMatches(record?.device,device)||record?.unknown?.kind!=='keymap',
    'device_state_unknown','上一项键位操作结果未知，请先完整读取设备。');
   return record;
  }
  async function execute(payload,direct=false){require(payload&&Object.keys(payload).every(k=>['token','confirmInitialization'].includes(k))&&typeof payload.token==='string','invalid_plan','同步计划无效。');const plan=plans.get(payload.token);require(plan&&plan.status==='prepared'&&plan.epoch===generation&&Date.now()-plan.created<=1800000,'plan_expired','计划已执行、过期或连接已改变，请重新准备。');require((plan.kind==='keymap')===direct,'invalid_plan','计划类型与执行动作不匹配。');require(!plan.initialization||payload.confirmInitialization===true,'initialization_confirmation_required','首次配置需要确认覆盖未知旧灯效后才能写入。');return connected(async c=>{await ensureIdentity(c,plan.device);const s=await snapshot(c);require(s.keymapHash===(direct?plan.before.keymapHash:plan.snapshot.keymapHash)&&canonical(s.advanced)===canonical(direct?plan.before.advanced:plan.snapshot.advanced),'device_changed','设备键位或高级表已改变，计划未执行。');const priorRecord=await checkPlanBaseline(plan,s,direct);const packets=direct?P.directPackets(plan.before,plan.target):P.encodeConfig(plan.target);require(await hash(plan.target)===plan.targetHash&&await hash(P.concat(packets))===plan.frameHash,'plan_tampered','同步计划内容已改变。');let sent=0,ack=false,record,started=false,bookkeepingWarning=false;try{record=await persistUnknown(plan,direct?'keymap':'full');started=true;if(!direct){const start=await c.query(1,5,[],10000);require(start[2]===1,'start_ack_failed','设备没有确认开始接收，状态未知。');}for(const packet of packets){await delay(5);await c.write(packet);sent++;if(sent%32===0||sent===packets.length)event('sending',sent,packets.length);}if(!direct){const total=packets.length;await delay(5);await c.write(frame(1,6,[total>>>24,total>>>16&255,total>>>8&255,total&255]));try{await persistUnknown(plan,'full','sent');}catch{bookkeepingWarning=true;}event('committing',sent,packets.length);let end=await c.matching(1,6,10000);for(let n=0;end[2]===2&&n<15;n++)end=await c.matching(1,6,1500);require(end[2]===1,'end_ack_failed','设备未返回有效完成回执，实际状态未知。');ack=true;try{await persistUnknown(plan,'full','acknowledged');}catch{bookkeepingWarning=true;}await delay(2000);}else await delay(250);event('verifying',sent,packets.length);await ensureIdentity(c,plan.device);const after=await snapshot(c);require(await hash(matrix(after.keymap))===await hash(matrix(direct?plan.target.keymap:plan.target.key_layer)),'keymap_unverified','设备指令已发送，但1400个键码回读不一致。');if(direct&&plan.before.advanced)require(canonical(after.advanced)===canonical(plan.target.advanced),'advanced_unverified','高级功能表回读不一致。');if(plan.kind==='builtin-modes'&&s.advanced)require(canonical(after.advanced)===canonical(s.advanced),'advanced_unverified','内置模式同步后，高级功能表未能读回一致。');const keymap=await view(after.keymap),advanced=advancedView(after);try{record=await currentRecord()||record;}catch{bookkeepingWarning=true;}const oldUnknown=record.unknown;if(!direct){
    record.config=copy(plan.target);
    record.verified=true;
    record.unknown=null;
    if(modelMatches(record.lightingReference?.device,device))delete record.lightingReference;
   }else{
    if(record.config)record.config.key_layer=copy(after.keymap);
    const reference=record.lightingReference;
    if(modelMatches(reference?.device,device)&&await matchesStoredKeymap(reference,s))reference.keymap=copy(keymap);
    record.unknown=oldUnknown?.kind==='full'?oldUnknown:oldUnknown?.previousFull||null;
   }record.device=stable(device);record.keymap=keymap;record.updatedAt=new Date().toISOString();let stored=true,warning=bookkeepingWarning?'部分传输阶段记录未保存；设备回执与键码读回已确认。':'';try{await writeStore('record',record);}catch{stored=false;warning='设备读回已验证，但浏览器记录保存失败；请保留导出的配置并重新检查。';}plan.status='complete';plan.transferState=direct?'sent':'acknowledged';try{await persistPlan(plan);const history=await readStore('history',[]);history.unshift({id:plan.token,snapshotId:plan.token,filename:'同步前备份',createdAt:new Date().toISOString(),snapshotScope:plan.initialization?'live-keymap-only':'before-write',device:copy(device),config:direct||plan.initialization?null:copy(plan.before),keymap:direct?copy(plan.before.keymap):copy(plan.snapshot.keymap),transferState:plan.transferState,keymapVerification:'verified',deviceMayHaveChanged:true,deviceState:'acknowledged'});await writeStore('history',history.slice(0,5));}catch{warning+=(warning?' ':'')+'同步报告未能完整保存。';}plans.delete(plan.token);return{success:true,changedSlots:copy(plan.changedSlots||[]),appliedSlots:copy(plan.appliedSlots||[]),deviceAck:direct?null:ack,keymapMatch:true,keymap:{...keymap,verifiedReadback:true},advanced,device:copy(device),config:!direct?copy(plan.target):record.config,transferState:plan.transferState,keymapVerification:'verified',ledVerification:direct?'not-transmitted':'not-readable',deviceState:'acknowledged',deviceMayHaveChanged:true,stateStored:stored,reportStored:!warning,warning:warning||undefined,totalFrames:packets.length,backupPath:'浏览器本地备份 '+plan.token,ledTransmitted:!direct,verification:{keymap:'readback-verified',advanced:after.advanced?'readback-verified':'unavailable',led:direct?'not-transmitted':'not-readable'}};}catch(error){if(!started){plan.status='failed';plans.delete(plan.token);try{await writeStore('record',priorRecord);}catch{}fail('storage_failed_before_write','浏览器无法保存同步前记录，未向键盘写入配置。',{deviceMayHaveChanged:false,transferState:'not-started'});}plan.status='unknown';plan.transferState=sent===packets.length?'sent':'started';try{await persistPlan(plan);}catch{}plans.delete(plan.token);const details={deviceMayHaveChanged:true,transferState:plan.transferState,deviceAck:ack,sentFrames:sent,deviceState:'unknown'};if(device)device.connected=false;emit({event:'browserDeviceState',connected:false,device:copy(device),stateUnknown:true,message:'设备写入结果未知，请重新检测；不能继续使用旧灯效基线。'});fail('device_state_unknown','同步未完成，键盘可能已接收部分指令。草稿与备份已保留，请先重新读取设备，不要直接重复写入。',details);}});}
  async function setTime(){
   const clock=global.StudioBrowserClock;
   require(clock?.set,'clock_module_missing','校时模块未载入，请刷新工作室。');
   return connected(async c=>{
    await ensureIdentity(c);
    return {...await clock.set(c),device:copy(device)};
   });
  }
  async function audioHistory(){const r=await readStore('audio');return r?.device&&deviceMatches(r.device,device)&&r.settings?r.settings:{};}
  async function audioStatus(){return connected(async c=>{await ensureIdentity(c);return{connected:true,device:copy(device),supportsAudio:device.productId.toUpperCase()==='AM01R6',settings:{speaker:null,mic_direction:null,noise_reduction:null,mic_tone:null},lastConfirmed:await audioHistory(),verification:'unknown',canReadSettings:false,directionReference:'沿用官网前向/后向命名，物理方向需按固件实测。'};});}
  async function audioSet(payload){const setting=payload.setting,value=payload.value;require(Object.hasOwn(OPTIONS,setting)&&OPTIONS[setting][1].includes(value)&&Number.isInteger(value),'invalid_audio_setting','声音参数无效。');return connected(async c=>{await ensureIdentity(c);require(device.productId.toUpperCase()==='AM01R6','audio_unsupported','声音设置仅支持R6。');require(deviceMatches(device,payload.expectedDevice),'device_changed','声音页的设备或固件已变化，请刷新。');const history=await audioHistory();history[setting]={value:null,state:'unknown',confirmedAt:new Date().toISOString()};await writeStore('audio',{device:stable(device),settings:history});const response=await c.query(7,OPTIONS[setting][0],[value],3000);require(response[2]===value&&(setting==='speaker'||response[3]===0),'audio_rejected','设备没有确认声音设置，实际值未知。');history[setting]={value,state:'acknowledged',confirmedAt:new Date().toISOString()};await writeStore('audio',{device:stable(device),settings:history});return{setting,value,state:'acknowledged',verification:'set_echo',acousticVerified:false,canReadSettings:false,device:copy(device)};});}
  async function writeImportedBaseline(reference){
   async function update(){
    await writeStore('imported-baseline',reference);
    baselineOffers=[];
    if(confirmedBaseline?.source==='import')confirmedBaseline=null;
   }
   if(locks?.request)return locked(update);
   return update();
  }
  async function importBaseline(payload){
   P.validateConfig(payload.config);
   const config=configCore(payload.config);
   await writeImportedBaseline({config,verified:false,at:new Date().toISOString()});
   return{imported:true,verified:false,message:'导入配置参考已保存。请核对来源后再用于恢复或同步。'};
  }
  async function history(){return{history:(await readStore('history',[])).map(({config,keymap,...item})=>({...item,canRestore:!!config}))};}
  function dispatch(action,payload={}){require(ACTIONS.has(action),'browser_action_unsupported','此设备操作尚未在网页版提供。');switch(action){case'detect':return detect(payload.allPorts===true);case'disconnectDevice':return disconnect();case'keymap':return keymapRead(false);case'keymapCatalog':return assets().then(()=>({...copy(catalog),r6DirectKeymapSupported:true}));case'r6KeymapRead':return keymapRead(true);case'readConfiguration':return readConfiguration();case'history':return history();case'plan':return fullPlan(payload);case'builtInPlan':return builtInPlan(payload);case'setTime':return setTime();case'initializePlan':return fullPlan(payload,true);case'execute':return execute(payload);case'keymapPlan':return legacyKeymapPlan(payload);case'r6KeymapPlan':return keymapPlan(payload);case'r6KeymapExecute':return execute(payload,true);case'r6AudioStatus':return audioStatus();case'r6AudioSet':return audioSet(payload);case'importDeviceBaseline':return importBaseline(payload);case'confirmDeviceBaseline':return confirmDeviceBaseline(payload);case'clearImportedDeviceBaseline':return writeImportedBaseline(null).then(()=>({cleared:true}));case'exportDeviceBaseline':return readConfiguration().then(result=>{require(result.config,'baseline_confirmation_required',CONFIRM_BASELINE);return{config:result.config,device:result.device};});case'restorePlan':return fullPlan(payload,false,true);}}
  return{dispatch,supports:action=>ACTIONS.has(action),bootstrap,disconnect,assets,_testing:{SerialChannel,view,binding}};
 }
 global.StudioBrowserDevice={create,SerialChannel};if(typeof module!=='undefined')module.exports=global.StudioBrowserDevice;
})(typeof window==='undefined'?globalThis:window);
