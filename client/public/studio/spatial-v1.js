(function mountSpatialPreview() {
  'use strict';
  const app = window.StudioApp;
  const studio = window.StudioSlotHome;
  const tools = window.StudioToolWindows;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const delivery = document.getElementById('chatInspectHome').closest('.chat-delivery');
  const comparison = document.createElement('div');
  comparison.id = 'spatialAiCompare';
  comparison.setAttribute('role', 'group');
  comparison.setAttribute('aria-label', '在同一把键盘上比较灯效');
  comparison.hidden = true;
  let sheet, openingDesign, original, current, candidate;

  function button(label, action) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'button';
    el.textContent = label;
    el.addEventListener('click', action);
    return el;
  }

  function setVersion(key) {
    if (!candidate || !original) return;
    const active = studio.snapshot();
    const target = key === 'original' ? original : {design: candidate, speedMs: candidate.speed_ms};
    // Preserve elapsed time even if the versions have different frame rates.
    const frame = Math.round(active.frame * active.speedMs / target.speedMs);
    studio.preview(target.design, {...target, frame, playing: false});
    showSelection(key);
  }

  const originalButton = button('原版', () => setVersion('original'));
  const candidateButton = button('新版', () => setVersion('candidate'));
  const continueButton = button('继续修改', () => {
    sheet.dataset.spatialAiState = 'compose';
    document.getElementById('creativeBrief').focus({preventScroll: true});
  });
  continueButton.classList.add('spatial-ai-continue');
  comparison.append(originalButton, candidateButton, continueButton);
  delivery.before(comparison);

  function showSelection(key) {
    originalButton.setAttribute('aria-pressed', String(key === 'original'));
    candidateButton.setAttribute('aria-pressed', String(key === 'candidate'));
  }

  function beginAi(dialog) {
    sheet = dialog;
    sheet.dataset.spatialAiState = 'compose';
    openingDesign = app.chat.getSelectedDesign();
    original = studio.snapshot();
    current = null;
    candidate = null;
    comparison.hidden = true;
  }

  function endAi() {
    if (sheet) delete sheet.dataset.spatialAiState;
    sheet = null;
    comparison.hidden = true;
  }

  function previewAi(design) {
    if (!sheet || design === current) return;
    if (!design) {
      current = candidate = null;
      comparison.hidden = true;
      sheet.dataset.spatialAiState = 'compose';
      return;
    }
    if (candidate) original = {design: candidate, speedMs: candidate.speed_ms};
    current = candidate = design;
    studio.preview(design, {playing: !reducedMotion.matches});
    comparison.hidden = false;
    originalButton.hidden = candidateButton.hidden = original?.design.id === design.id;
    showSelection('candidate');
    if (design !== openingDesign) sheet.dataset.spatialAiState = 'review';
  }

  const oldVersion = button('打开原版工作室', () => {
    window.top.location.assign(new URL('../', location.href));
  });
  document.querySelector('#studioTools .studio-tools-panel').prepend(oldVersion);

  window.StudioSpatialV1 = Object.freeze({
    beginAi, endAi, previewAi,
    closeTool() {
      if (tools.active) tools.close();
      return !tools.active;
    }
  });
})();
