(function(global){
 'use strict';
 if(!global.STUDIO_WEB_EDITION)return;
 const LIMIT=30,MAX_BYTES=6*1024*1024;
 let active=null,generation=0;
 function failure(message){const e=Error(message);e.code='browser_audio_error';return e;}
 function release(request){
  if(!request)return;
  global.clearTimeout(request.timer);global.clearTimeout(request.stopTimer);
  for(const track of request.stream?.getTracks?.()||[])track.stop();
  request.stream=null;
 }
 function notify(request,reason,message){global.StudioBridge?.event?.({event:'audioTestRecording',requestId:request.id,reason,...(message?{message}:{})});}
 function cancel(id){
  if(!active||id&&active.id!==id)return {cancelled:true};
  const request=active;active=null;generation++;request.cancelled=true;
  try{if(request.recorder?.state!=='inactive')request.recorder?.stop();}catch(_){}
  release(request);request.chunks=[];request.rejectStop?.(failure('录音已取消。'));
  return {requestId:request.id,cancelled:true};
 }
 async function devices(){
  const media=global.navigator?.mediaDevices;
  if(!global.isSecureContext||typeof media?.getUserMedia!=='function')throw failure('麦克风试听需要 HTTPS 或 localhost，以及支持录音的浏览器。');
  const listed=await media.enumerateDevices();
  const inputs=listed.filter(d=>d.kind==='audioinput');
  const current=inputs.find(d=>d.deviceId==='default')||inputs[0];
  const defaultId=current?.deviceId||'default';
  // A default route remains selectable before permission; it is not a claim
  // that a physical microphone has already been opened or verified.
  const choices=current?[{id:defaultId,name:current.label||'默认麦克风（录音时授权）',isDefault:true}]:[{id:'default',name:'默认麦克风（待授权检查）',isDefault:true}];
  const output=listed.find(d=>d.kind==='audiooutput'&&d.deviceId==='default')||listed.find(d=>d.kind==='audiooutput');
  return {inputs:choices,outputs:[{id:'default',name:output?.label||'浏览器默认输出',isDefault:true}],defaultInputId:defaultId,defaultOutputId:'default',selection:'browser-default',permissionPending:!current?.label};
 }
 async function start(payload){
  if(active)throw failure('已有录音正在进行，请先结束或取消。');
  if(typeof payload.requestId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(payload.requestId))throw failure('录音请求无效。');
  if(global.document?.visibilityState==='hidden')throw failure('请保持网页在前台，再开始录音。');
  if(typeof global.MediaRecorder!=='function')throw failure('当前浏览器不支持录音试听，请使用新版 Chrome 或 Edge。');
  const media=global.navigator?.mediaDevices;
  if(!global.isSecureContext||!media?.getUserMedia)throw failure('麦克风试听需要 HTTPS 或 localhost。');
  const request={id:payload.requestId,generation:++generation,stream:null,chunks:[],bytes:0,cancelled:false,recorder:null};active=request;
  try{
   const stream=await media.getUserMedia({audio:true,video:false});
   if(active!==request||request.cancelled){for(const track of stream.getTracks())track.stop();throw failure('录音已取消。');}
   request.stream=stream;
   const formats=['audio/webm;codecs=opus','audio/mp4','audio/webm','audio/ogg;codecs=opus'];
   const mime=formats.find(value=>global.MediaRecorder.isTypeSupported?.(value));
   const recorder=new global.MediaRecorder(stream,{...(mime?{mimeType:mime}:{}),audioBitsPerSecond:96000});request.recorder=recorder;
   request.mime=(recorder.mimeType||mime||'audio/webm').split(';')[0];
   recorder.ondataavailable=event=>{
    if(request.cancelled||!event.data?.size)return;
    request.bytes+=event.data.size;
    if(request.bytes>MAX_BYTES){cancel(request.id);notify(request,'error','录音超出本地试听大小限制，已停止并清除。');return;}
    request.chunks.push(event.data);
   };
   recorder.onerror=()=>{cancel(request.id);notify(request,'error','录音设备意外中止，请检查麦克风后重试。');};
   recorder.onstop=()=>{request.stopped=true;release(request);request.resolveStop?.();};
   recorder.start(500);
   request.timer=global.setTimeout(()=>{
    if(active!==request||request.cancelled)return;
    try{if(recorder.state!=='inactive')recorder.stop();}catch(_){cancel(request.id);}
    // Stop at the capture boundary even if the UI is no longer listening.
    notify(request,'limit');
   },LIMIT*1000);
   return {requestId:request.id,recording:true,maximumDuration:LIMIT};
  }catch(error){if(active===request)active=null;release(request);throw failure(error.name==='NotAllowedError'?'麦克风未获允许，请在浏览器地址栏的权限设置中允许。':error.name==='NotFoundError'?'没有可用麦克风，请检查系统声音设置。':error.message||'麦克风无法打开。');}
 }
 async function toDataURL(blob){
  const data=new Uint8Array(await blob.arrayBuffer());let text='';
  for(let i=0;i<data.length;i+=16384)text+=String.fromCharCode(...data.subarray(i,i+16384));
  return 'data:'+blob.type+';base64,'+global.btoa(text);
 }
 async function stop(payload){
  const request=active;
  if(!request||request.id!==payload.requestId||request.cancelled)throw failure('这次录音已结束或取消，请重新录制。');
  if(request.stopPromise)return request.stopPromise;
  global.clearTimeout(request.timer);
  request.stopPromise=(async()=>{
   try{
    await new Promise((resolve,reject)=>{
     request.rejectStop=reject;request.resolveStop=resolve;
     request.stopTimer=global.setTimeout(()=>reject(failure('录音没有完整结束，请重新录制。')),2500);
     if(request.stopped)resolve();else if(request.recorder.state!=='inactive')request.recorder.stop();
    });
    if(request.cancelled||active!==request)throw failure('录音已取消。');
    const blob=new Blob(request.chunks,{type:request.mime});
    if(!blob.size||blob.size>MAX_BYTES)throw failure('没有收到有效录音，请检查麦克风后重试。');
    return {requestId:request.id,audio:{dataUrl:await toDataURL(blob),mimeType:request.mime},localOnly:true};
   }finally{release(request);request.chunks=[];request.rejectStop=null;if(active===request)active=null;}
  })();return request.stopPromise;
 }
 global.addEventListener?.('pagehide',()=>cancel());
 global.StudioBrowserAudio={dispatch(action,payload={}){
  if(action==='audioTestDevices')return devices();
  if(action==='audioTestStart')return start(payload);
  if(action==='audioTestStop')return stop(payload);
  if(action==='audioTestCancel')return Promise.resolve(cancel(payload.requestId));
  return Promise.reject(failure('网页版暂不支持这项音频操作。'));
 },cancel};
})(window);
