(() => {
  'use strict';
  const screen = document.getElementById('studioLaunch');
  const status = document.getElementById('studioLaunchStatus');
  const retry = document.getElementById('studioLaunchRetry');
  retry.addEventListener('click', () => window.location.reload());
  let workspaceReady = false;
  let previewReady = false;
  let revealed = false;
  let onReveal;
  const slowTimer = window.setTimeout(() => {
    status.textContent = '工作室仍在加载。你可以稍等片刻，或重新打开。';
    retry.hidden = false;
  }, 12000);
  function onScriptError(event) {
    if (!(event.target instanceof HTMLScriptElement)) return;
    if (/\/stage3d(?:-[\w-]+)?\.js(?:\?|$)/.test(event.target.src)) return;
    showError('工作室资源加载失败，请检查网络后重新打开。');
  }
  function stopWaiting() {
    window.clearTimeout(slowTimer);
    window.removeEventListener('error', onScriptError, true);
  }
  function showError(message) {
    stopWaiting();
    screen.setAttribute('data-error', '');
    status.textContent = message;
    retry.hidden = false;
  }
  function dismiss() {
    stopWaiting();
    screen.hidden = true;
  }
  function finish() {
    workspaceReady = true;
    if (!previewReady || revealed || screen.hasAttribute('data-error')) return;
    revealed = true;
    if (document.documentElement.dataset.studioLayout === 'floating-v2') screen.dataset.startupReveal = '';
    dismiss();
    const reveal = onReveal;
    onReveal = undefined;
    reveal?.();
  }
  function stageReady(afterReveal) {
    previewReady = true;
    onReveal = afterReveal;
    if (workspaceReady) finish();
  }
  function progress(fraction) {
    if (!Number.isFinite(fraction) || screen.hasAttribute('data-error') || retry.hidden === false) return;
    status.textContent = fraction < 1 ? '正在载入 Miami 305 · ' + Math.round(fraction * 100) + '%' : '正在准备键盘材质…';
  }
  window.addEventListener('DOMContentLoaded', () => {
    const replay = document.getElementById('replayMiamiOpening');
    const back = document.getElementById('studioLaunchReturn');
    const meter = screen.querySelector('.studio-launch-meter');
    replay.addEventListener('click', () => {
      delete screen.dataset.startupReveal;
      screen.removeAttribute('data-compact');
      screen.removeAttribute('aria-label');
      screen.setAttribute('aria-labelledby', 'studioLaunchTitle');
      screen.hidden = false;
      meter.hidden = true;
      status.hidden = true;
      back.hidden = false;
      back.focus();
    });
    function leave() {
      screen.hidden = true;
      back.hidden = true;
      replay.focus();
    }
    back.addEventListener('click', leave);
    screen.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !back.hidden) leave();
    });
  }, {once: true});
  window.addEventListener('error', onScriptError, true);
  window.addEventListener('studio-workspace-locked', dismiss, { once: true });
  window.StudioLaunch = Object.freeze({ finish, stageReady, progress, showError });
  if (window.parent !== window) window.parent.postMessage('cyberboard:launch-visible', window.location.origin);
})();
