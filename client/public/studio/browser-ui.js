(function(global){
 'use strict';
 if(!global.STUDIO_WEB_EDITION)return;
 const app=global.StudioApp,$=id=>document.getElementById(id);
 if(!app)return;
 document.documentElement.classList.add('web-edition');
 document.title='Cyberboard Studio · 妙搭测试版';
 const version=document.querySelector('.sidebar .version');
 if(version){version.replaceChildren(document.createTextNode('免安装测试版 '));const badge=document.createElement('span');badge.textContent='妙搭 Test 1';version.append(badge);}
 const brand=document.querySelector('.brand>div>span');if(brand)brand.textContent='STUDIO · WEB';
 for(const selector of ['[data-page="miaocall"]','[data-page="models"]','#page-models','#page-miaocall','#voiceSettingsCard','#voiceInputBtn','#cancelVoiceInputBtn','#voiceInputStatus','#voiceRecovery','.r6-audio-advanced']){
  document.querySelectorAll(selector).forEach(node=>node.hidden=true);
 }
 const voiceCard=$('voiceSettingsBadge')?.closest('.settings-card');if(voiceCard)voiceCard.hidden=true;
 const firmwareCard=$('firmwareCheckBtn')?.closest('.settings-card');if(firmwareCard)firmwareCard.hidden=true;
 for(const item of document.querySelectorAll('.nav-item')){const label=item.textContent.trim();item.title=label;item.setAttribute('aria-label',label);}
 function say(text,error=false){const line=$('browserActionStatus');if(line){line.textContent=text;line.classList.toggle('error',error);}if(error&&$('toast')){$('toast').textContent=text;$('toast').hidden=false;setTimeout(()=>$('toast').hidden=true,6500);}}
 function busy(){return app.state.aiBusy||app.state.executing||app.state.hardwareBusy||app.state.preparingSync||app.state.closing;}
 async function action(run){if(busy()){say('请先完成当前创作、保存或设备操作。',true);return;}try{await run();}catch(error){say(error.message||'操作未完成，请重试。',true);}}
 function button(text,id,run){const node=document.createElement('button');node.className='button';node.type='button';node.id=id;node.textContent=text;node.onclick=()=>action(run);return node;}
 const settings=$('page-settings')?.querySelector('.settings-grid');
 const transport=$('cliVersion')?.closest('.settings-card');
 if(transport){
  transport.replaceChildren();const h=document.createElement('h2');h.textContent='浏览器连接';const badge=document.createElement('span');badge.className='badge';badge.id='cliVersion';badge.textContent='Web Serial';const note=document.createElement('p');note.textContent='USB 直接连接此浏览器。首次连接需要在浏览器弹窗中选择键盘；官网、桌面 App 和其他标签页不能同时占用同一串口。';const support=document.createElement('p');support.id='browserSerialSupport';support.textContent=global.isSecureContext&&'serial' in navigator?'当前浏览器支持串口连接。':'当前浏览器不能直接连接串口。照片预览、创作、作品库与导入导出仍可使用；连接键盘建议使用桌面 Chrome 或 Edge。';transport.append(h,badge,note,support);
 }
 if(settings){
  const card=document.createElement('section');card.className='settings-card browser-data-card';
  card.innerHTML='<h2>浏览器数据与备份</h2><p>作品、对话、参考图和槽位草稿保存在当前浏览器。切换浏览器或清除站点数据会影响这些记录，建议定期导出备份。</p><div class="browser-actions" id="browserBackupActions"></div><p id="browserActionStatus" role="status" aria-live="polite">备份包含作品和会话，不包含任何模型 Key。</p>';
  settings.prepend(card);
  const actions=$('browserBackupActions');
  actions.append(button('导出工作室备份','browserExportBackup',async()=>{await app.saveWorkspace({immediate:true,preserveStatus:true});await app.api('exportWorkspace');say('备份已下载，模型 Key 未包含在内。');}));
  actions.append(button('从备份恢复','browserImportBackup',async()=>{
   const preview=await app.api('importWorkspace',{preview:true});if(preview.cancelled)return;
   if(!global.confirm('将用此备份替换当前浏览器工作室：'+preview.designCount+' 套自定义作品、'+preview.conversationCount+' 个会话。当前记录会保留一份恢复副本。是否继续？')){await app.api('cancelWorkspaceImport',{token:preview.token});return;}
   let closing=false;
   try{await app.flushWorkspace();closing=true;await app.api('applyWorkspaceImport',{token:preview.token});global.location.reload();}
   catch(error){if(closing){global.alert('备份恢复未完成：'+error.message+'。将重新载入当前已保存的数据。');global.location.reload();}throw error;}
  }));
  actions.append(button('保护本地数据','browserPersistData',async()=>{if(!navigator.storage?.persist){say('此浏览器不提供持久存储申请，请导出备份。');return;}const granted=await navigator.storage.persist();say(granted?'此站点已获持久存储许可。手动清除站点数据仍会删除记录，请继续保留备份。':'浏览器尚未授予持久存储，请保留导出备份。');}));

 }
 const policy = document.permissionsPolicy || document.featurePolicy;
 const diagnostics = {
  secureContext: global.isSecureContext,
  serialApi: typeof navigator.serial?.requestPort === 'function',
  serialAllowed: policy?.allowsFeature ? policy.allowsFeature('serial') : null,
  webLocks: typeof navigator.locks?.request === 'function'
 };
 global.StudioMiaodaDiagnostics = diagnostics;
 const devicePage = $('page-device');
 if (devicePage) {
  devicePage.querySelector('.page-heading p').textContent = '通过 USB 连接键盘、校时、查看配置并同步灯效。';
  if (diagnostics.secureContext && diagnostics.serialApi && diagnostics.serialAllowed !== false) {
   const fallback = document.createElement('details');
   fallback.className = 'browser-serial-fallback';
   fallback.innerHTML = '<summary>找不到键盘？</summary><p>用数据线直接连接。如果列表仍为空，可以手动选择名称为 CYBERBOARD 的端口。</p><button class="button" id="allSerialPortsBtn" type="button">显示全部串口</button>';
   devicePage.querySelector('.device-card').append(fallback);
   $('allSerialPortsBtn').onclick = () => app.detect({allPorts: true});
  }
 }
 const support = $('browserSerialSupport');
 if(support) support.textContent = diagnostics.secureContext && diagnostics.serialApi &&
  diagnostics.serialAllowed !== false && diagnostics.webLocks
  ? '串口接口与页面权限可用。请用数据线连接键盘，点击「检查连接」进行设备识别。'
  : '当前页面无法使用串口连接。请在桌面 Chrome 或 Edge 中直接打开测试版链接。';
 if(settings){
  const service = document.createElement('section');
  service.className = 'settings-card';
  service.innerHTML = '<h2>MiniMax 默认创作服务</h2><p>测试版由服务端提供模型连接。描述和参考图仅在点击发送时提交。</p><p id="managedServiceStatus" role="status">正在检查创作服务…</p><p id="managedRuntimeStatus" role="status"></p><button class="button" id="managedRecheckService" type="button">重新检查服务</button><details><summary>运行诊断</summary><p id="managedRuntimeDiagnostics"></p></details><details><summary>设备连接环境</summary><p id="managedDeviceEnvironment"></p></details>';
  settings.prepend(service);
  $('managedDeviceEnvironment').textContent =
   '安全网页 '+(diagnostics.secureContext?'可用':'不可用')+' · 串口接口 '+
   (diagnostics.serialApi?'可用':'不可用')+' · 串口权限 '+
   (diagnostics.serialAllowed===null?'待浏览器确认':diagnostics.serialAllowed?'允许':'受限')+
   ' · 标签页锁 '+(diagnostics.webLocks?'可用':'不可用');
  async function recheckService() {
   const recheck = $('managedRecheckService');
   recheck.disabled = true;
   $('managedServiceStatus').textContent = '正在检查服务配置…';
   $('managedRuntimeStatus').textContent = '';
   $('managedRuntimeDiagnostics').textContent = '';
   try {
    const value = await app.ai.loadSettings({force:true});
    if(!value)throw Error(app.ai.getConnectionIssue()||'创作服务检查失败，请重新检查。');
    $('managedServiceStatus').textContent = value.serverConfigured ?
     '已配置 '+value.credentialStore+' MiniMax 连接。' : value.credentialError;
    $('managedServiceStatus').classList.toggle('error', !value.serverConfigured);
    const runtime = $('managedRuntimeStatus');
    runtime.textContent = value.serverReady ?
     '创作运行环境已就绪 · Python '+(value.pythonVersion||'')+' · Pillow '+(value.pillowVersion||'') :
     value.serverError || '创作运行环境尚未就绪，请稍后重新检查。';
    runtime.classList.toggle('error', !value.serverReady);
    const info = value.runtimeDiagnostics;
    if(info) {
     $('managedRuntimeDiagnostics').textContent = [
      '平台 '+String(info.platform||'未知'), '架构 '+String(info.arch||'未知'),
      '已打包 Python '+(info.packagedPythonExists?'存在':'缺失'),
      '源包 Python '+(info.sourcePackagedPythonExists?'存在':'缺失'),
      '创作模块 '+(info.workerExists?'存在':'缺失'),
      info.failureCode ? '诊断码 '+String(info.failureCode) : '',
      info.exitCode !== undefined ? '进程退出码 '+String(info.exitCode) : ''
     ].filter(Boolean).join(' · ');
    } else $('managedRuntimeDiagnostics').textContent = '服务未提供额外诊断。';
   } catch(failure) {
    $('managedServiceStatus').textContent = failure.message || '创作服务检查失败，请重新检查。';
    $('managedServiceStatus').classList.add('error');
   } finally { recheck.disabled = false;app.chat?.refresh(); }
  }
  $('managedRecheckService').onclick = recheckService;
  recheckService();
 }
 document.querySelectorAll('#nav .nav-group').forEach(group => {
  if(!group.querySelector('.nav-item'))group.hidden=true;
 });
 const config=$('page-device')?.querySelector('.configuration-panel');
 if(config){
  const header=config.querySelector('.configuration-heading>div');if(header){header.querySelector('h2').textContent='完整配置与内置模式';header.querySelector('p').textContent='查看电量、马赛克、时钟、文字和流光，或恢复选中的模式。';}
  const controls=config.querySelector('.configuration-actions');
  controls?.append(button('导入完整配置','browserImportConfiguration',async()=>{
   const input=await app.api('importJSON');if(input.cancelled)return;
   const result=await app.api('importDeviceBaseline',{config:input.json});
   const status=$('browserConfigImportStatus');if(status)status.textContent='已导入 '+(input.fileName||'完整配置')+'。需要核对它是否属于这把键盘，确认来源后才能用于恢复。';say('完整配置参考已保存，尚未写入键盘。');
   if(app.state.device.connected)await app.readConfiguration();
   return result;
  }));
  controls?.append(button('清除导入参考','browserClearConfiguration',async()=>{
   await app.api('clearImportedDeviceBaseline');
   const status=$('browserConfigImportStatus');if(status)status.textContent='导入参考已清除。';
   if(app.state.device.connected)await app.readConfiguration();
  }));
  const note=document.createElement('p');note.id='browserConfigImportStatus';note.className='browser-help';note.textContent='可从桌面 App 导出同一把键盘的完整 JSON。作品 JSON 只包含灯效，无法用于恢复内置模式。';config.append(note);
 }
 const modelButton=$('aiSettingsLink');if(modelButton){modelButton.disabled=true;modelButton.classList.add('managed-model-badge');modelButton.title='MiniMax · 服务端默认配置';}
 const inputLabel=document.querySelector('label[for="r6AudioInput"]');if(inputLabel)inputLabel.textContent='默认麦克风 · 首次录音时授权';
 const disclaimer=$('r6AudioTestPanel')?.querySelector('.r6-audio-disclaimer');if(disclaimer)disclaimer.textContent='试听录音只在此标签页临时保留，不会上传。离开页面后释放麦克风；选择键盘麦克风请先在系统或浏览器中设置 AIROHAChat 为默认输入。';
 const banner=document.createElement('div');banner.className='browser-edition-badge';banner.textContent='WEB · 试用';banner.title='免安装网页版 · 作品与会话保存在此浏览器';document.querySelector('.breadcrumb')?.append(banner);
 global.addEventListener('pagehide',()=>global.StudioBrowserAudio?.cancel?.());
 function showWorkspaceLocked(){
  if($('browserWorkspaceLocked'))return;
  const overlay=document.createElement('div');overlay.className='modal-backdrop';overlay.id='browserWorkspaceLocked';
  overlay.innerHTML='<section class="sync-modal browser-lock-dialog" role="alertdialog" aria-modal="true" aria-labelledby="browserLockTitle"><div class="modal-heading"><h2 id="browserLockTitle">工作室已在另一个标签页打开</h2></div><div class="browser-lock-copy"><p>请切回原标签页继续编辑，或先关闭原标签页，再刷新这里。</p><p>这样可以避免两个页面同时保存，覆盖你的作品、会话或槽位草稿。</p></div><div class="modal-actions"><button class="button primary" id="browserRetryWorkspace" type="button">刷新并重新检查</button></div></section>';
  document.body.append(overlay);$('browserRetryWorkspace').onclick=()=>global.location.reload();$('browserRetryWorkspace').focus();
 }
 global.addEventListener('studio-workspace-locked',showWorkspaceLocked);
 if(global.STUDIO_WEB_WORKSPACE_LOCKED)showWorkspaceLocked();
 global.StudioBrowserUI={say,showWorkspaceLocked};
})(window);
