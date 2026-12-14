(function mountFloatingTools() {
  'use strict';
  if (document.documentElement.dataset.studioLayout !== 'floating-v2') return;
  const studio = window.StudioSlotHome;
  const tools = window.StudioToolWindows;
  const app = window.StudioApp;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const $ = id => document.getElementById(id);
  const delivery = $('chatSelectedVersionLabel').closest('.chat-delivery');
  const status = $('aiGenerationStatus');
  const composeStatus = document.createComment('AI compose status');
  status.before(composeStatus);
  const originals = new WeakMap();
  let sheet, selection, review, readyVersion, playhead;
  let sourceReturnMode, sourceGroup, sourceChoices = [], selecting = false;

  function button(id, label, action) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'button';
    if (id) el.id = id;
    el.textContent = label;
    el.addEventListener('click', action);
    return el;
  }

  function disclosure(id, label) {
    const details = document.createElement('details');
    details.id = id;
    const summary = document.createElement('summary');
    summary.className = 'button';
    summary.textContent = label;
    details.append(summary);
    return {details, summary};
  }

  const creationLayout = $('page-create').querySelector('.creation-layout');
  const newCreation = $('newConversationBtn');
  newCreation.textContent = '新创作';
  const chooseSource = $('aiChooseExistingWorkBtn');
  chooseSource.textContent = '基于已有作品';
  chooseSource.classList.remove('text-button');
  chooseSource.classList.add('button');
  chooseSource.hidden = false;
  chooseSource.setAttribute('aria-controls', 'floatingAiSources');
  chooseSource.setAttribute('aria-expanded', 'false');
  chooseSource.addEventListener('click', () => {
    if (sheet?.dataset.floatingAiState === 'source') closeSources();
    else openSources();
  });
  newCreation.addEventListener('click', () => { if (sheet) setMode('compose'); });
  const entry = document.createElement('div');
  entry.className = 'floating-ai-entry';
  entry.setAttribute('role', 'group');
  entry.setAttribute('aria-label', '开始创作');
  entry.append(newCreation, chooseSource);
  creationLayout.before(entry);

  const sources = document.createElement('section');
  sources.id = 'floatingAiSources';
  sources.hidden = true;
  sources.setAttribute('aria-labelledby', 'floatingAiSourceTitle');
  sources.innerHTML = `
    <div class="floating-ai-source-heading">
      <h3 id="floatingAiSourceTitle">选择二次创作底稿</h3>
      <button class="button" type="button" id="floatingAiSourceBack">返回</button>
    </div>
    <div class="floating-ai-source-groups" role="group" aria-label="作品来源">
      <button class="button" type="button" data-ai-source-group="mine">我的作品</button>
      <button class="button" type="button" data-ai-source-group="preset">内置预设</button>
    </div>
    <input type="search" id="floatingAiSourceSearch" aria-label="搜索底稿" placeholder="搜索灯效名称">
    <div id="floatingAiSourceList" role="group" aria-label="可选的灯效底稿"></div>
    <p id="floatingAiSourceStatus" role="status" hidden></p>`;
  creationLayout.before(sources);
  const sourceBack = $('floatingAiSourceBack');
  const sourceSearch = $('floatingAiSourceSearch');
  const sourceList = $('floatingAiSourceList');
  const sourceStatus = $('floatingAiSourceStatus');
  const sourceTabs = [...sources.querySelectorAll('[data-ai-source-group]')];
  const sourceLabels = {mine: '我的作品', preset: '内置预设'};
  sourceBack.onclick = () => closeSources();
  sourceSearch.oninput = renderSources;
  for (const tab of sourceTabs) tab.onclick = () => {
    if (sourceGroup === tab.dataset.aiSourceGroup) return;
    sourceGroup = tab.dataset.aiSourceGroup;
    renderSources();
  };

  const baseNotice = document.createElement('div');
  baseNotice.className = 'floating-ai-base';
  const baseName = document.createElement('strong');
  const baseMessage = document.createElement('small');
  baseNotice.append(baseName, baseMessage);
  const brief = $('creativeBrief');
  brief.closest('.chat-compose').prepend(baseNotice);

  function compositionChanged(info) {
    baseNotice.hidden = !info.base;
    if (info.base) {
      baseName.textContent = '基于 ' + info.base.design.name;
      baseMessage.textContent = info.base.label + ' · 生成独立版本';
    }
    brief.placeholder = info.base ? '例如：只把轴灯换成青色，顶屏保持原样。' : '描述想要的灯效，或添加参考图。';
    $('aiScope').closest('.chat-scope-control').hidden = !info.base;
    $('aiBaseVersion').closest('.chat-base-control').hidden = !info.base && $('aiBaseVersion').options.length <= 1;
    newCreation.disabled = chooseSource.disabled = !info.canStart || selecting;
  }

  function updateSourceControls() {
    sourceBack.disabled = sourceSearch.disabled = selecting;
    for (const tab of sourceTabs) {
      tab.setAttribute('aria-pressed', String(tab.dataset.aiSourceGroup === sourceGroup));
      tab.disabled = selecting;
    }
    for (const control of sourceList.querySelectorAll('button')) control.disabled = selecting;
    sourceList.setAttribute('aria-busy', String(selecting));
    compositionChanged(app.chat.getComposition());
  }

  function showSourceStatus(message = '', error = false) {
    sourceStatus.textContent = message;
    sourceStatus.hidden = !message;
    sourceStatus.classList.toggle('error', error);
  }

  function sourceRow(design, currentFrame) {
    const current = currentFrame !== undefined;
    const row = button(null, '', async () => {
      if (selecting || !app.chat.getComposition().canStart) return;
      selecting = true;
      showSourceStatus('正在载入底稿…');
      updateSourceControls();
      let opened;
      try {
        opened = await app.chat.startFromDesign(design, {trigger: chooseSource});
      } catch (_) {
        opened = false;
      } finally {
        selecting = false;
        if (sheet) updateSourceControls();
      }
      if (!sheet) return;
      if (opened) {
        if (!sources.hidden) setMode('compose');
        brief.focus();
      } else if (!sources.hidden) {
        showSourceStatus('底稿未打开。请重试，或选择另一份作品。', true);
        row.focus({preventScroll: true});
      }
    });
    row.classList.add('floating-ai-source');
    row.setAttribute('aria-label', (current ? '使用当前预览 ' : '以此作品创作 ') + design.name);
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    const label = document.createElement('strong');
    label.textContent = design.name;
    text.append(label);
    if (current) {
      const detail = document.createElement('small');
      detail.textContent = '当前预览';
      text.append(detail);
    }
    app.thumbnail(canvas, design, currentFrame);
    row.append(canvas, text);
    return row;
  }

  function renderSources() {
    const query = sourceSearch.value.trim().toLocaleLowerCase();
    const groups = {mine: [], preset: []};
    for (const {design, builtIn} of sourceChoices) {
      if (!query || [design.name, design.styleName, design.english].some(name =>
        typeof name === 'string' && name.toLocaleLowerCase().includes(query))) groups[builtIn ? 'preset' : 'mine'].push(design);
    }
    for (const tab of sourceTabs) {
      const group = tab.dataset.aiSourceGroup;
      tab.textContent = sourceLabels[group] + (query ? ` (${groups[group].length})` : '');
    }
    const matches = groups[sourceGroup];
    const {design, speedMs, brightness, frame} = studio.snapshot();
    const rows = matches.map(item => sourceRow(item));
    if (!query && design?.origin !== 'empty-preview' && design?.frames?.length && design?.keyframes?.length && !app.isRetiredCatalogDesign(design)) {
      const current = speedMs === design.speed_ms && brightness === (design.preview_brightness ?? 100)
        ? design : {...design, speed_ms: speedMs, preview_brightness: brightness};
      rows.unshift(sourceRow(current, frame));
    }
    sourceList.replaceChildren(...rows);
    sourceList.scrollTop = 0;
    const other = sourceGroup === 'mine' ? 'preset' : 'mine';
    if (matches.length) showSourceStatus();
    else if (query) {
      const count = groups[other].length;
      showSourceStatus(count ? `「${sourceLabels[other]}」有 ${count} 项匹配，切换即可查看。` : '没有匹配的作品。');
    } else showSourceStatus(sourceGroup === 'mine' ? '暂无个人作品，可以从内置预设开始。' : '暂无可选的内置预设。');
    updateSourceControls();
  }

  function openSources() {
    if (!sheet || !app.chat.getComposition().canStart) return;
    sourceReturnMode = sheet.dataset.floatingAiState;
    if (!$('conversationHistory').hidden) $('closeConversationHistoryBtn').click();
    sourceChoices = studio.getSourceChoices();
    sourceGroup = sourceChoices.some(({builtIn}) => !builtIn) ? 'mine' : 'preset';
    sourceSearch.value = '';
    renderSources();
    setMode('source');
    sourceSearch.focus();
  }

  function closeSources() {
    if (selecting) return;
    setMode(sourceReturnMode === 'review' ? 'review' : 'compose');
    chooseSource.focus({preventScroll: true});
  }

  const summary = document.createElement('div');
  summary.className = 'floating-ai-summary';
  const resultHeading = document.createElement('div');
  resultHeading.className = 'floating-ai-result-heading';
  const resultName = document.createElement('h3');
  const resultVersion = document.createElement('span');
  resultVersion.className = 'badge';
  const resultTiming = document.createElement('p');
  const resultNotes = document.createElement('p');
  resultHeading.append(resultName, resultVersion, resultTiming, resultNotes);
  const actions = disclosure('floatingAiActions', '创作依据与版本');
  actions.summary.id = 'floatingAiPrompt';
  const actionMenu = document.createElement('div');
  actionMenu.className = 'floating-ai-action-menu';
  const fullPrompt = document.createElement('p');
  fullPrompt.className = 'floating-ai-full-prompt';
  fullPrompt.hidden = true;
  actionMenu.append(fullPrompt, $('conversationVersions'), $('exportChatVersionBtn'), $('openChatWorkbenchBtn'));
  actions.details.append(actionMenu);

  const comparison = document.createElement('div');
  comparison.id = 'floatingAiCompare';
  const toggle = document.createElement('div');
  toggle.className = 'floating-ai-toggle';
  toggle.setAttribute('role', 'group');
  toggle.setAttribute('aria-label', '在同一把键盘和同一时间点比较原版与新版');
  const originalButton = button(null, '原版', () => compare('original'));
  const revisionButton = button(null, '新版', () => compare('revision'));
  originalButton.dataset.floatingAiView = 'original';
  revisionButton.dataset.floatingAiView = 'revision';
  toggle.append(originalButton, revisionButton);
  const continueButton = button('floatingAiContinue', '继续修改', () => {
    setMode('compose');
    if (!status.classList.contains('error')) status.hidden = true;
    $('creativeBrief').focus({preventScroll: true});
  });
  comparison.append(toggle, continueButton);
  summary.append(resultHeading, actions.details, comparison);
  delivery.before(summary);

  const save = $('saveChatVersionBtn');
  save.classList.add('primary');
  const slots = disclosure('floatingAiSlots', '装入槽位');
  slots.details.className = 'floating-ai-slots';
  slots.details.append(delivery.querySelector('.chat-target-slots'));
  slots.details.querySelectorAll('[data-chat-slot]').forEach(el => el.addEventListener('click', () => {
    slots.details.open = false;
    slots.summary.focus({preventScroll: true});
  }));
  save.before(slots.details);
  delivery.prepend(save.parentElement);
  for (const [menu, other] of [[actions.details, slots.details], [slots.details, actions.details]]) {
    menu.addEventListener('toggle', () => {
      if (menu.open) other.open = false;
    });
  }

  const showResult = button('floatingAiShowResult', '查看已生成版本', () => {
    if (selection?.version) show(selection);
  });
  $('conversationLog').before(showResult);
  showResult.hidden = true;
  $('chatPreviewRegion').hidden = true;
  $('compareChatVersionsBtn').hidden = true;
  $('chatInspectHome').hidden = true;

  const notification = document.createElement('div');
  notification.id = 'floatingAiNotification';
  notification.setAttribute('aria-live', 'polite');
  const ready = button('floatingAiReady', '灯效已生成，查看结果', event => tools.open('ai', event.currentTarget));
  ready.hidden = true;
  notification.append(ready);
  document.querySelector('.station-stage').append(notification);

  function setMode(mode) {
    const previousMode = sheet.dataset.floatingAiState;
    sheet.dataset.floatingAiState = mode;
    creationLayout.hidden = mode === 'source';
    sources.hidden = mode !== 'source';
    chooseSource.setAttribute('aria-expanded', String(mode === 'source'));
    if (mode === 'review') {
      delivery.after(status);
    } else {
      composeStatus.after(status);
      slots.details.open = actions.details.open = false;
      if (mode === 'compose' && (previousMode === 'review' || previousMode === 'source')) {
        sheet.dispatchEvent(new Event('studio-chat-compose', {bubbles: true}));
      }
    }
  }

  function captureOriginal(base) {
    return base ? {design: base, speedMs: base.speed_ms} : null;
  }

  function setSide(side) {
    originalButton.setAttribute('aria-pressed', String(side === 'original'));
    revisionButton.setAttribute('aria-pressed', String(side === 'revision'));
  }

  function compare(side) {
    const target = review?.[side];
    if (!target) return;
    const current = studio.snapshot();
    const unchanged = playhead?.design === current.design &&
      playhead.position === current.elapsedMs && playhead.speedMs === current.speedMs;
    // A shorter design may wrap during comparison. Keep the shared cursor
    // until playback or scrubbing explicitly selects a new position.
    const elapsedMs = unchanged ? playhead.elapsedMs : current.elapsedMs;
    studio.preview(target.design, {
      elapsedMs,
      speedMs: target.speedMs,
      brightness: current.brightness,
      playing: false
    });
    playhead = {design: target.design, position: studio.snapshot().elapsedMs, speedMs: target.speedMs, elapsedMs};
    setSide(side);
  }
  $('stationSeek').addEventListener('input', () => { playhead = null; });
  $('stationPlay').addEventListener('click', () => { playhead = null; });

  function show({version, brief, base}) {
    const focusedInTool = sheet.contains(document.activeElement);
    if (review?.revision.design !== version.design) {
      review = {
        original: originals.get(version.design) || captureOriginal(base),
        revision: {design: version.design, speedMs: version.design.speed_ms}
      };
      playhead = null;
      studio.preview(version.design, {brightness: studio.snapshot().brightness, playing: !reducedMotion.matches});
      setSide('revision');
    }
    toggle.hidden = !review.original || review.original.design.id === version.design.id;
    const design = version.design;
    resultName.textContent = design.name;
    resultVersion.textContent = version.label;
    const topFrames = design.frames.length, keyFrames = design.keyframes.length;
    const seconds = window.StudioModel.cycle(design) * design.speed_ms / 1000;
    const frameLabel = topFrames === keyFrames ? `${topFrames} 帧` : `顶屏 ${topFrames} 帧 / 轴灯 ${keyFrames} 帧`;
    resultTiming.textContent = `${frameLabel} · ${seconds.toLocaleString('zh-CN', {maximumFractionDigits: 3})} 秒循环`;
    const notes = version.changeSummary || (version.source !== 'library' && design.ai?.changeSummary) || '';
    resultNotes.textContent = notes;
    resultNotes.hidden = !notes;
    fullPrompt.hidden = !brief;
    fullPrompt.textContent = brief || '';
    slots.details.open = actions.details.open = false;
    setMode('review');
    if (focusedInTool) actions.summary.focus({preventScroll: true});
  }

  function beginAi(dialog) {
    sheet = dialog;
    selection = review = playhead = null;
    showResult.hidden = true;
    if (!readyVersion) ready.hidden = true;
    setMode('compose');
    compositionChanged(app.chat.getComposition());
  }

  function endAi() {
    if (!sheet) return;
    setMode('compose');
    delete sheet.dataset.floatingAiState;
    sheet = selection = review = playhead = null;
  }

  function dismissAiMenu() {
    if (!sheet) return false;
    if (!sources.hidden) {
      closeSources();
      return true;
    }
    const menu = Array.from(sheet.querySelectorAll('details[open]')).find(el => el.getClientRects().length);
    if (!menu) return false;
    const focusedInMenu = menu.contains(document.activeElement);
    menu.open = false;
    if (focusedInMenu) menu.querySelector('summary').focus({preventScroll: true});
    return true;
  }

  function generationComplete(version, baseline) {
    if (baseline) originals.set(version.design, baseline);
    readyVersion = version;
    ready.textContent = '灯效已生成，查看结果';
    ready.hidden = Boolean(sheet);
  }

  function generationFailed() {
    readyVersion = null;
    ready.textContent = '灯效创作未完成，查看详情';
    ready.hidden = Boolean(sheet);
  }

  function previewAi(version, details) {
    if (!sheet) return;
    if (selection?.conversationId !== details.conversationId) {
      review = playhead = null;
      setMode('compose');
    }
    selection = {...details, version};
    showResult.hidden = !version;
    showResult.textContent = version?.source === 'library' ? '查看原作' : '查看已生成版本';
    if (!version) return;
    if (version === readyVersion) {
      readyVersion = null;
      ready.hidden = true;
      show(selection);
    } else if (details.inspectVersion) {
      show(selection);
    }
  }

  window.StudioFloatingV2Tools = Object.freeze({
    beginAi, endAi, previewAi, captureOriginal, generationComplete, generationFailed, dismissAiMenu, compositionChanged,
    closeTool() {
      if (tools.active) tools.close();
      return !tools.active;
    }
  });
})();
