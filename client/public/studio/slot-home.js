(function mountSlotHome() {
  'use strict';

  const app = window.StudioApp;
  const model = window.StudioModel;
  const $ = id => document.getElementById(id);
  const home = $('slotHome');
  const keyboard = window.StudioKeyboard;
  const arrivals = window.StudioArrivalPrograms;
  const demos = [...arrivals, ...window.StudioAtelierPrograms];
  const slots = [1, 2, 3];
  const layout = document.documentElement.dataset.studioLayout;
  const floating = layout === 'floating-v2';
  const spatial = floating || layout === 'spatial-v1';
  const clearCapsKey = 'cyberboard-preview-clear-caps' + (spatial ? '-' + layout : '');
  const clearCaps = $('clearCaps');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const picker = $('effectBrowser');
  const mixer = $('stationMixer');
  const rackStatus = $('rackStatus');
  const moveWorkspace = () => window.StudioFloatingMotion?.moveWorkspace();
  const lightFadeMs = 180;
  const deviceConnect = floating ? $('deviceDetectBtn') : null;
  const paletteNames = {
    original: '原作',
    cyan: '冰蓝',
    amber: '琥珀',
    red: '热红',
    acid: '荧光'
  };
  const tempoNames = {
    '0.75': '0.75×',
    '1': '1×',
    '1.25': '1.25×'
  };
  let design = arrivals.find(item => item.id === 'vice-arrival-flapboard');
  let frame = Math.min(106, design.frames.length - 1);
  let speed = design.speed_ms,
    brightness = 100,
    length = model.cycle(design);
  let playing = !reducedMotion.matches,
    clock = 0,
    lastTime = 0,
    animationJob = 0;
  let activeSlot = null,
    chosenByUser = false,
    restored = false,
    busy = false,
    reportedSlot = null;
  let stage,
    flat,
    ready = false,
    bottom = false,
    clear = false;
  let targetSlot,
    group = 'all',
    miniatures = [],
    lastMini = 0, miniElapsed = 0, miniTime = 0;
  let shownLights, lightFade;
  let showMiniatureKeys = !floating;
  let spatialDraft, beforeAudition, pickerOpener, mixerOpener, displayFocused = false;
  let spatialAssign, spatialChoiceStatus, focusDisplay;
  let cancelTrial, slotTargets, adjustedTrial, pickerReturn, beforeAdjustment, returnToPicker, applyAdjustment, mixBrightness;
  let draftBase, draft, draftSpeed, draftPalette, draftTempo, paletteDraft, storedDraft;
  const slotRows = new Map();
  const builtins = new Set([...demos, ...window.STUDIO_DATA.designs].map(item => item.id));
  const zones = keyboard.views[keyboard.id].keyZones.map(zone => {
    const [[x, y],, [right, lower]] = zone.quad;
    return {
      index: zone.index,
      x: 4 + x / 1520 * 312,
      y: 40 + (y - 172) / 641 * 36,
      width: Math.max(2, (right - x) / 1520 * 312 - 1),
      height: Math.max(2, (lower - y) / 641 * 36 - 1)
    };
  });
  function nameOf(effect) {
    return effect.styleName || effect.name;
  }
  function button(text, action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.onclick = action;
    return b;
  }
  function time(milliseconds) {
    const seconds = Math.floor(milliseconds / 1000);
    return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
  }
  function blendLights(from, to, level, amount, output) {
    const fromBytes = from instanceof Uint8Array;
    for (let i = 0; i < to.length; i++) {
      const color = Number.parseInt(to[i].slice(1), 16);
      const prior = fromBytes ? 0 : Number.parseInt(from[i].slice(1), 16);
      for (let channel = 0; channel < 3; channel++) {
        const j = i * 3 + channel;
        const shift = (2 - channel) * 8;
        const a = fromBytes ? from[j] : (prior >> shift & 255) * level;
        const b = (color >> shift & 255) * brightness / 100;
        output[j] = Math.round(a + (b - a) * amount);
      }
    }
  }
  function renderFrame(now = performance.now()) {
    if (stage) {
      const top = design.frames[frame % design.frames.length];
      const keys = design.keyframes[frame % design.keyframes.length];
      const amount = lightFade ? Math.min(1, Math.max(0, (now - lightFade.start) / lightFadeMs)) : 1;
      if (amount < 1) {
        const {from, mixed} = lightFade;
        const eased = amount * amount * (3 - 2 * amount);
        blendLights(from.top, top, from.brightness / 100, eased, mixed.top);
        blendLights(from.keys, keys, from.brightness / 100, eased, mixed.keys);
        shownLights = mixed;
      } else {
        lightFade = null;
        shownLights = {top, keys, brightness};
      }
      stage.setFrame(shownLights.top, shownLights.keys, shownLights.brightness);
    } else if (flat && (!floating || !bottom)) flat.seek(frame);
    $('stationSeek').value = frame;
    const text = time(frame * speed) + ' / ' + time(length * speed);
    if ($('stationTime').textContent !== text) $('stationTime').textContent = text;
  }
  function playback() {
    $('stationPlay').setAttribute('aria-pressed', String(playing));
    $('stationPlay').setAttribute('aria-label', playing ? '暂停预览' : '播放预览');
    clock = 0;
    lastTime = 0;
    scheduleAnimation();
  }
  function snapshot() {
    return {
      design, slot: activeSlot, frame, playing, speedMs: speed, brightness, length,
      ...(floating ? {elapsedMs: frame * speed + clock, source: $('playingSource').textContent} : {})
    };
  }
  function preview(effect, options = {}) {
    if (!effect?.frames?.length || !effect.keyframes?.length) return;
    const switching = floating && options.transition && !reducedMotion.matches && !bottom && design !== effect;
    if (switching && stage && shownLights) {
      lightFade = {
        start: performance.now(), from: shownLights,
        mixed: {top: new Uint8Array(600), keys: new Uint8Array(270), brightness: 100}
      };
    } else if (design !== effect) {
      lightFade = null;
    }
    chosenByUser = true;
    design = effect;
    activeSlot = options.slot || null;
    speed = options.speedMs ?? design.speed_ms;
    brightness = options.brightness ?? design.preview_brightness ?? 100;
    length = model.cycle(design);
    const elapsed = floating && Number.isFinite(options.elapsedMs) ? Math.max(0, options.elapsedMs) : 0;
    frame = Math.min(Math.max(0, options.frame ?? Math.floor(elapsed / speed) % length), length - 1);
    playing = options.playing ?? !reducedMotion.matches;
    if (flat) {
      flat.setDesign(design);
      flat.setBrightness(brightness);
      flat.pause();
      if (switching) for (const layer of [flat.overlay, flat.keyOverlay]) {
        layer.getAnimations?.().forEach(animation => animation.cancel());
        layer.animate?.({opacity: [.36, 1]}, {duration: lightFadeMs, easing: 'ease-out'});
      }
    }
    $('playingSource').textContent = options.source ?? (activeSlot ? '槽位 ' + String(activeSlot).padStart(2, '0') + ' · 预览' : '灯效预览');
    const title = $('playingName');
    if (title.textContent !== nameOf(design)) {
      title.textContent = nameOf(design);
      if (switching) {
        title.getAnimations?.().forEach(animation => animation.cancel());
        title.animate?.({opacity: [.45, 1], transform: ['translateY(3px)', 'none']}, {duration: lightFadeMs, easing: 'ease-out'});
      }
    }
    $('stationSeek').max = length - 1;
    playback();
    if (elapsed) clock = elapsed % speed;
    renderFrame();
    refreshSlots();
  }
  function drawMini(canvas, effect, tick, keys) {
    const ctx = canvas.getContext('2d');
    const top = effect?.frames[tick % effect.frames.length];
    ctx.fillStyle = '#19161e';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < 200; i++) {
      const c = top?.[i];
      ctx.fillStyle = c && c.toLowerCase() !== '#000000' ? c : '#352f39';
      ctx.fillRect(2 + i % 40 * 8, 2 + Math.floor(i / 40) * 7, 6, 5);
    }
    if (keys) {
      const row = effect.keyframes[tick % effect.keyframes.length];
      for (const z of zones) {
        const c = row[z.index];
        ctx.fillStyle = c && c.toLowerCase() !== '#000000' ? c : '#302a35';
        ctx.fillRect(z.x, z.y, z.width, z.height);
      }
    }
  }
  function paintEffectCard({canvas, item, tick}) {
    const height = showMiniatureKeys ? 79 : 38;
    if (canvas.height !== height) canvas.height = height;
    drawMini(canvas, item, tick, showMiniatureKeys);
  }
  function busyNow() {
    const s = app.state;
    return busy || !s.workspaceLoaded || s.savingSlot || s.closing || s.executing || s.hardwareBusy || s.preparingSync;
  }
  function closeExternalTool() {
    return (floating ? window.StudioFloatingV2Tools : window.StudioSpatialV1)?.closeTool?.() !== false;
  }
  function syncOpen() {
    const modal = $('syncModal');
    return floating && modal && !modal.hidden;
  }
  for (const n of slots) {
    const card = document.createElement('article');
    card.className = 'station-slot';
    card.dataset.slot = n;
    const line = floating ? 'button' : 'div';
    const lineAttributes = floating ? ' type="button" class="slot-line slot-primary"' : ' class="slot-line"';
    card.innerHTML = `<${line}${lineAttributes}><span class="slot-index"></span><strong></strong></${line}><canvas class="slot-strip" width="320" height="38" aria-hidden="true"></canvas><div class="slot-actions"></div>`;
    card.setAttribute('aria-label', '槽位 ' + n);
    card.querySelector('.slot-index').textContent = floating ? '槽位 ' + n : String(n).padStart(2, '0');
    const load = button(floating ? '换灯效' : '加载', () => openPicker(n, load));
    const play = floating ? card.querySelector('.slot-primary') : button('预览');
    play.onclick = () => {
      if (floating && (syncOpen() || busyNow())) return;
      const record = app.slots.get(n);
      if (floating && !record) {
        openPicker(n, play);
        return;
      }
      if (spatial && record && (!closeExternalTool() || !closePanels())) return;
      if (record) preview(record.design, {
        ...record,
        slot: n,
        transition: true
      });
    };
    load.dataset.slotAction = 'load';
    play.dataset.slotAction = 'preview';
    load.setAttribute('aria-label', floating ? '更换槽位 ' + n + ' 的灯效' : '加载灯效到槽位 ' + n);
    if (spatial) {
      load.setAttribute('aria-expanded', 'false');
      load.setAttribute('aria-controls', picker.id);
    }
    play.setAttribute('aria-label', '预览槽位 ' + n);
    const actions = card.querySelector('.slot-actions');
    actions.append(load);
    if (!floating) actions.append(play);
    $('stationSlots').append(card);
    slotRows.set(n, {
      card,
      load,
      play,
      canvas: card.querySelector('canvas'),
      name: card.querySelector('strong')
    });
  }
  function refreshSlots() {
    let count = 0;
    for (const n of slots) {
      const row = slotRows.get(n);
      const record = app.slots.get(n);
      if (record) count++;
      row.record = record;
      row.card.classList.toggle('empty', !record);
      row.card.classList.toggle('is-previewing', !!record && activeSlot === n && record.design.id === design.id);
      row.name.textContent = record ? nameOf(record.design) : floating ? '选灯效' : '未加载灯效';
      row.load.disabled = busyNow();
      row.play.disabled = floating ? busyNow() : !record;
      if (floating) {
        row.load.hidden = !record;
        row.play.setAttribute('aria-label', '槽位 ' + n + ' · ' + (record ? '预览 ' + nameOf(record.design) : '选灯效'));
        if (record) {
          row.play.removeAttribute('aria-expanded');
          row.play.removeAttribute('aria-controls');
        } else {
          row.play.setAttribute('aria-expanded', String(pickerOpener === row.play));
          row.play.setAttribute('aria-controls', picker.id);
        }
      }
      const effect = record?.design;
      drawMini(row.canvas, effect, effect ? Math.min(48, effect.frames.length - 1) : 0, false);
    }
    const online = app.state.device?.connected === true;
    $('stationConnection').classList.toggle('online', online);
    $('stationConnection').querySelector('span').textContent = online ? 'USB 已连接' : '设备未连接';
    if (deviceConnect) {
      const action = online ? '刷新连接' : '连接键盘';
      if (deviceConnect.textContent !== action) deviceConnect.textContent = action;
    }
    $('slotCount').textContent = floating ? '已装入 ' + count + '/3' : count + ' / 3';
    if (spatial) home.dataset.spatialReady = String(count === 3);
    $('rackSync').disabled = count !== 3 || busyNow();
    if (reportedSlot && !slotRows.get(reportedSlot).record?.pending) clearRackMessage();
    if (!busy && !rackStatus.dataset.message) {
      const incomplete = floating ? '装满三槽可同步' : '加载三个槽位后即可同步。';
      const message = count === 3 ? online ? '三个槽位已就绪。' : '同步时请选择有线连接的键盘。' : incomplete;
      if (rackStatus.textContent !== message) rackStatus.textContent = message;
    }
    if (!restored && app.state.workspaceLoaded) {
      restored = true;
      if (!chosenByUser) {
        const first = slots.find(n => slotRows.get(n).record);
        if (first) preview(slotRows.get(first).record.design, {
          ...slotRows.get(first).record,
          slot: first
        });
      }
    }
  }
  function rackMessage(text, slot = null) {
    rackStatus.textContent = text;
    rackStatus.dataset.message = 'true';
    reportedSlot = slot;
  }
  function clearRackMessage() {
    reportedSlot = null;
    delete rackStatus.dataset.message;
  }
  function reportSlotAssignment(slot) {
    if (floating) {
      rackMessage('已装入槽位 ' + slot + '，待同步。', slot);
      if (!reducedMotion.matches) {
        slotRows.get(slot).card.animate?.([
          {boxShadow: '0 0 0 2px #a1e9ebbf'},
          {boxShadow: '0 0 0 5px #a1e9eb00'}
        ], {duration: 340, easing: 'ease-out'});
      }
    } else delete rackStatus.dataset.message;
  }
  $('rackSync').onclick = async () => {
    if (busyNow() || syncOpen()) return;
    if (floating && (!closeExternalTool() || !closePanels())) return;
    busy = true;
    clearRackMessage();
    refreshSlots();
    try {
      await app.slots.synchronize();
    } catch (error) {
      rackMessage(error.message);
    } finally {
      busy = false;
      refreshSlots();
    }
  };
  function catalog() {
    const all = new Map();
    const assigned = floating ? [] : slots.map(n => app.slots.get(n)?.design).filter(Boolean);
    for (const item of [...demos, ...assigned, ...app.state.designs]) {
      if (!app.state.removedBuiltinIds.has(item.id) && !app.isRetiredCatalogDesign(item) && item.frames?.length && item.keyframes?.length) all.set(item.id, item);
    }
    return [...all.values()];
  }
  const visibleCards = new Set();
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) visibleCards.add(entry.target);else visibleCards.delete(entry.target);
    }
  }, {
    root: $('effectList')
  });
  function clearCards() {
    observer.disconnect();
    visibleCards.clear();
    miniatures = [];
  }
  function updateSpatialChoice() {
    if (!spatial) return;
    for (const {card, item} of miniatures) card.setAttribute('aria-pressed', String(item.id === spatialDraft?.id));
    if (floating) {
      const selected = Boolean(spatialDraft);
      spatialChoiceStatus.textContent = selected ? '预览 ' + nameOf(adjustedTrial || spatialDraft) : '';
      spatialAssign.textContent = targetSlot ? '装入槽位 ' + targetSlot : '装入槽位';
      spatialAssign.disabled = !selected || busy;
      cancelTrial.hidden = !targetSlot;
      cancelTrial.disabled = busy;
      if (!selected || targetSlot) hideSlotTargets();
      for (const choice of slotTargets.children) {
        const n = Number(choice.dataset.slot);
        const record = app.slots.get(n);
        choice.textContent = '槽位 ' + n + (record ? ' · 替换' : '');
        choice.setAttribute('aria-label', '装入槽位 ' + n + (record ? '，替换 ' + nameOf(record.design) : ''));
        choice.disabled = busy;
      }
      return;
    }
    spatialChoiceStatus.textContent = spatialDraft ? '正在试播 · ' + nameOf(spatialDraft) : '选择一款灯效试播';
    spatialAssign.textContent = '装入槽位 ' + targetSlot;
    spatialAssign.disabled = !spatialDraft || busy;
  }
  function hideSlotTargets() {
    slotTargets.hidden = true;
    if (spatialAssign.hasAttribute('aria-controls')) spatialAssign.setAttribute('aria-expanded', 'false');
  }
  function confirmPickerChoice() {
    if (!floating || targetSlot) {
      loadChoice(adjustedTrial || spatialDraft);
      return;
    }
    slotTargets.hidden = !slotTargets.hidden;
    spatialAssign.setAttribute('aria-expanded', String(!slotTargets.hidden));
    if (!slotTargets.hidden) slotTargets.firstElementChild.focus();
  }
  function updatePickerAnchor() {
    if (floating || !picker.open || !pickerOpener) return;
    const panel = picker.getBoundingClientRect();
    const anchor = pickerOpener.closest('.station-slot').getBoundingClientRect();
    if (panel.width) picker.style.setProperty('--spatial-anchor-x',
      (anchor.left + anchor.width / 2 - panel.left) / panel.width * 100 + '%');
  }
  function clearSpatialPicker() {
    const previous = beforeAudition;
    const changed = !!spatialDraft;
    beforeAudition = spatialDraft = null;
    if (pickerOpener) {
      pickerOpener.setAttribute('aria-expanded', 'false');
      pickerOpener.closest('.station-slot')?.classList.remove('is-selecting');
    }
    pickerOpener = null;
    if (home.dataset.spatialPanel === 'picker') delete home.dataset.spatialPanel;
    if (floating) {
      targetSlot = null;
      adjustedTrial = null;
      hideSlotTargets();
    }
    if (previous && (changed || floating)) preview(previous.design, {...previous, transition: changed});
  }
  function dismissPicker(returnFocus) {
    moveWorkspace();
    const opener = pickerOpener;
    clearSpatialPicker();
    picker.close();
    if (floating) picker.inert = true;
    if (returnFocus && opener?.isConnected) opener.focus({preventScroll: true});
  }
  function dismissMixer(returnFocus) {
    moveWorkspace();
    const opener = pickerReturn ? pickerOpener : mixerOpener;
    if (pickerReturn) {
      pickerReturn = null;
      clearSpatialPicker();
      clearCards();
    }
    mixerOpener = null;
    beforeAdjustment = null;
    if (home.dataset.spatialPanel === 'mixer') delete home.dataset.spatialPanel;
    mixer.close();
    if (floating) mixer.inert = true;
    if (returnFocus && opener?.isConnected) opener.focus({preventScroll: true});
  }
  function closePanels(returnFocus = false) {
    if (busy && (picker.open || mixer.open)) return false;
    if (picker.open) dismissPicker(returnFocus);
    if (mixer.open) {
      if (floating && beforeAdjustment && (!pickerReturn || !targetSlot)) preview(beforeAdjustment.design, beforeAdjustment);
      dismissMixer(returnFocus);
    }
    return true;
  }
  function listEffects() {
    clearCards();
    const list = $('effectList');
    list.replaceChildren();
    const search = $('effectSearch').value.trim().toLowerCase();
    for (const item of catalog()) {
      if (group === 'stock' && !builtins.has(item.id) || group === 'mine' && builtins.has(item.id)) continue;
      if (search && !(item.name + ' ' + (item.english || '')).toLowerCase().includes(search)) continue;
      const start = Math.min(window.STUDIO_DATA.presetPreviews?.[item.id] ?? 48, item.frames.length - 1);
      const card = button('', () => {
        if (!spatial) {
          loadChoice(item);
          return;
        }
        if (busyNow() || syncOpen()) return;
        spatialDraft = item;
        adjustedTrial = null;
        const source = floating ? (targetSlot ? '槽位 ' + targetSlot + ' · 试播' : undefined) : '试播 · 槽位 ' + targetSlot;
        preview(item, {frame: start, source, transition: true});
        $('effectStatus').textContent = '';
        updateSpatialChoice();
      });
      card.className = 'effect-card';
      card.dataset.effectId = item.id;
      card.setAttribute('aria-label', (spatial ? floating && !targetSlot ? '预览 ' : '试播 ' : '加载 ') + nameOf(item));
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.textContent = nameOf(item);
      card.append(canvas, label);
      list.append(card);
      const miniature = {card, canvas, item, start, tick: start + Math.floor(miniElapsed / item.speed_ms)};
      paintEffectCard(miniature);
      miniatures.push(miniature);
      observer.observe(card);
    }
    $('effectStatus').textContent = miniatures.length ? '' : '没有符合条件的灯效。';
    for (const item of $('effectGroups').children) item.setAttribute('aria-pressed', String(item.dataset.group === group));
    updateSpatialChoice();
  }
  function openPicker(n, opener, initialGroup = floating ? 'stock' : 'all') {
    if (busyNow() || syncOpen()) return;
    if (spatial) {
      if (picker.open && targetSlot === n) {
        dismissPicker(true);
        return;
      }
      moveWorkspace();
      if (!closeExternalTool() || !closePanels()) return;
      beforeAudition = n ? snapshot() : null;
      pickerOpener = opener || slotRows.get(n)?.load;
      pickerOpener?.setAttribute('aria-expanded', 'true');
      pickerOpener?.closest('.station-slot')?.classList.add('is-selecting');
      home.dataset.spatialPanel = 'picker';
    }
    targetSlot = n;
    group = initialGroup;
    $('effectSearch').value = '';
    if (floating) {
      if (reportedSlot) {
        clearRackMessage();
        refreshSlots();
      }
      picker.dataset.slotMode = n ? 'targeted' : 'browse';
      $('browserSlot').textContent = '';
      $('browserTitle').textContent = n ? '给槽位 ' + n + ' 选灯效' : '选灯效';
      if (n && app.slots.get(n)) $('browserTitle').textContent = '槽位 ' + n + ' · 换灯效';
      if (n) {
        spatialAssign.removeAttribute('aria-expanded');
        spatialAssign.removeAttribute('aria-controls');
      } else {
        spatialAssign.setAttribute('aria-expanded', 'false');
        spatialAssign.setAttribute('aria-controls', slotTargets.id);
      }
    } else {
      $('browserSlot').textContent = '槽位 ' + String(n).padStart(2, '0');
    }
    miniElapsed = miniTime = 0;
    listEffects();
    if (spatial) {
      if (floating) picker.inert = false;
      picker.show();
      updatePickerAnchor();
    } else {
      picker.showModal();
    }
    scheduleAnimation();
  }
  function openCatalog(trigger, source = 'stock') {
    openPicker(null, trigger, source);
  }
  async function loadChoice(item, n = targetSlot) {
    if (busyNow() || syncOpen() || !item || !slots.includes(n)) return;
    busy = true;
    $('effectStatus').textContent = '正在载入槽位…';
    picker.querySelector('form button').disabled = true;
    if (spatial) {
      updateSpatialChoice();
      $('effectSearch').disabled = true;
      picker.setAttribute('aria-busy', 'true');
    }
    refreshSlots();
    try {
      const saved = await app.slots.assign(n, item);
      const audition = spatial && design === item ? {frame, playing} : {};
      if (spatial) {
        beforeAudition = null;
        dismissPicker(true);
      } else {
        picker.close();
      }
      reportSlotAssignment(n);
      preview(saved.design, {
        ...saved,
        ...audition,
        slot: n,
        transition: true
      });
    } catch (error) {
      $('effectStatus').textContent = error.message;
    } finally {
      busy = false;
      picker.querySelector('form button').disabled = false;
      if (spatial) {
        $('effectSearch').disabled = false;
        picker.removeAttribute('aria-busy');
        updateSpatialChoice();
      }
      refreshSlots();
      if (spatial && !picker.open) {
        const row = slotRows.get(n);
        (floating ? row.play : row.load).focus({preventScroll: true});
      }
    }
  }
  $('effectSearch').oninput = listEffects;
  for (const item of $('effectGroups').children) item.onclick = () => {
    if (!busy && item.dataset.group !== group) {
      group = item.dataset.group;
      listEffects();
      if (floating && !reducedMotion.matches) {
        const list = $('effectList');
        list.getAnimations?.().forEach(animation => animation.cancel());
        list.animate?.({opacity: [.58, 1]}, {duration: 150, easing: 'ease-out'});
      }
    }
  };
  picker.addEventListener('close', () => {
    if ((spatial && picker.open) || pickerReturn) return;
    if (spatial) clearSpatialPicker();
    clearCards();
  });
  picker.addEventListener('cancel', event => {
    if (busy || floating) event.preventDefault();
    if (floating && !busy) dismissPicker(true);
  });
  if (spatial) {
    const footer = document.createElement('footer');
    footer.className = 'spatial-picker-footer';
    spatialChoiceStatus = document.createElement('p');
    spatialChoiceStatus.id = 'spatialChoiceStatus';
    spatialChoiceStatus.setAttribute('role', 'status');
    spatialAssign = button('装入槽位', confirmPickerChoice);
    spatialAssign.id = 'spatialAssignBtn';
    spatialAssign.disabled = true;
    footer.append(spatialChoiceStatus);
    if (floating) {
      $('effectGroups').querySelector('[data-group="all"]').hidden = true;
      $('effectGroups').querySelector('[data-group="stock"]').textContent = '预设';
      const previewKeys = button('灯板 + 轴灯', () => {
        showMiniatureKeys = !showMiniatureKeys;
        previewKeys.setAttribute('aria-pressed', String(showMiniatureKeys));
        miniatures.forEach(paintEffectCard);
      });
      previewKeys.id = 'effectPreviewKeys';
      previewKeys.setAttribute('aria-controls', 'effectList');
      previewKeys.setAttribute('aria-pressed', 'false');
      $('effectSearch').after(previewKeys);
      cancelTrial = button('取消试播', () => dismissPicker(true));
      cancelTrial.id = 'floatingCancelTrial';
      slotTargets = document.createElement('div');
      slotTargets.id = 'floatingSlotTargets';
      slotTargets.hidden = true;
      slotTargets.setAttribute('role', 'group');
      slotTargets.setAttribute('aria-label', '选择装入槽位');
      for (const n of slots) {
        const option = button('槽位 ' + n, () => loadChoice(adjustedTrial || spatialDraft, n));
        option.dataset.slot = n;
        slotTargets.append(option);
      }
      footer.append(cancelTrial, spatialAssign, slotTargets);
    } else {
      footer.append(spatialAssign);
    }
    picker.append(footer);
    picker.querySelector('form').addEventListener('submit', event => {
      event.preventDefault();
      if (!busy) dismissPicker(true);
    });
    window.addEventListener('resize', updatePickerAnchor);
  }
  function updateDraft() {
    const lightness = floating ? Number(mixBrightness.value) : brightness;
    const speedMs = Math.max(1, Math.min(32767, Math.round(draftSpeed / draftTempo)));
    let effect = draftBase;
    if (draftPalette !== 'original') {
      if (!floating || paletteDraft?.palette !== draftPalette) {
        const base = floating ? {...draftBase, name: draftBase.name.slice(0, 220)} : draftBase;
        paletteDraft = {palette: draftPalette, design: model.variant(base, draftPalette, speedMs, '')};
      }
      effect = paletteDraft.design;
    }
    const modified = draftPalette !== 'original' || draftTempo !== 1 || speedMs !== draftBase.speed_ms ||
      (floating && lightness !== (draftBase.preview_brightness ?? 100));
    if (modified) {
      const suffix = ' · ' + paletteNames[draftPalette] + ' · ' + draftTempo + '×';
      const title = nameOf(draftBase);
      effect = {
        ...effect,
        id: 'mix-' + crypto.randomUUID(),
        name: (floating ? title.slice(0, 256 - suffix.length) : title) + suffix,
        styleName: undefined,
        speed_ms: speedMs,
        ...(floating ? {preview_brightness: lightness} : {}),
        liveMix: undefined,
        origin: 'template-variant'
      };
    }
    draft = effect;
    storedDraft = null;
    preview(draft, {
      frame,
      playing,
      brightness: lightness,
      source: floating ? pickerReturn && targetSlot ? beforeAdjustment.source : '调整中' : undefined
    });
    if (floating) $('floatingBrightnessValue').textContent = lightness + '%';
    $('mixSave').disabled = false;
    $('mixStatus').textContent = '';
    for (const el of $('mixPalette').children) el.setAttribute('aria-pressed', String(el.dataset.value === draftPalette));
    for (const el of $('mixTempo').children) el.setAttribute('aria-pressed', String(Number(el.dataset.value) === draftTempo));
  }
  function finishMixer(apply = false) {
    if (busy) return;
    if (!pickerReturn) {
      closePanels(true);
      return;
    }
    moveWorkspace();
    const previous = beforeAdjustment;
    const {scrollTop} = pickerReturn;
    pickerReturn = beforeAdjustment = mixerOpener = null;
    mixer.close();
    mixer.inert = true;
    if (apply) {
      adjustedTrial = draft;
      preview(draft, {...previous, elapsedMs: undefined, speedMs: draft.speed_ms, brightness});
    } else {
      preview(previous.design, previous);
    }
    home.dataset.spatialPanel = 'picker';
    picker.inert = false;
    miniTime = 0;
    picker.show();
    $('effectList').scrollTop = scrollTop;
    updateSpatialChoice();
    const selected = miniatures.find(({item}) => item.id === spatialDraft?.id);
    (selected?.card || picker.querySelector('form button')).focus({preventScroll: true});
    scheduleAnimation();
  }
  function edit(effect) {
    if (floating && (busyNow() || syncOpen())) return;
    moveWorkspace();
    if (spatial) {
      const opener = document.activeElement;
      if (mixer.open || !closeExternalTool()) return;
      if (floating && picker.open && spatialDraft) {
        pickerReturn = {scrollTop: $('effectList').scrollTop};
        picker.close();
        picker.inert = true;
      } else if (!closePanels()) return;
      mixerOpener = opener;
    }
    if (effect === undefined) effect = design;
    if (!effect?.frames?.length || mixer.open) return;
    draftBase = effect;
    draftSpeed = effect === design ? speed : effect.speed_ms;
    draftPalette = 'original';
    draftTempo = 1;
    paletteDraft = null;
    if (floating) {
      if (reportedSlot) clearRackMessage();
      beforeAdjustment = snapshot();
      mixBrightness.value = effect === design ? brightness : effect.preview_brightness ?? 100;
      returnToPicker.hidden = !pickerReturn;
      applyAdjustment.hidden = !pickerReturn;
      $('mixToSlot').hidden = Boolean(pickerReturn);
    }
    $('mixSource').textContent = nameOf(effect);
    updateDraft();
    if (spatial) {
      home.dataset.spatialPanel = 'mixer';
      if (floating) mixer.inert = false;
      mixer.show();
    } else {
      mixer.showModal();
    }
  }
  for (const [value, label] of Object.entries(paletteNames)) {
    const el = button(label, () => {
      draftPalette = value;
      updateDraft();
    });
    el.dataset.value = value;
    $('mixPalette').append(el);
  }
  for (const value of [0.75, 1, 1.25]) {
    const el = button(tempoNames[value], () => {
      draftTempo = value;
      updateDraft();
    });
    el.dataset.value = value;
    $('mixTempo').append(el);
  }
  async function deliverDraft(n) {
    if (busyNow() || syncOpen() || !draft) return;
    const effect = draft;
    busy = true;
    for (const el of mixer.querySelectorAll('button, input')) el.disabled = true;
    try {
      if (n) {
        const record = await app.slots.assign(n, effect, {
          brightness,
          speedMs: effect.speed_ms
        });
        const audition = floating ? {frame, playing} : {};
        if (floating) beforeAudition = null;
        if (spatial) dismissMixer(!floating);
        else mixer.close();
        reportSlotAssignment(n);
        preview(record.design, {
          ...record,
          ...audition,
          slot: n
        });
      } else {
        storedDraft = app.state.designs.find(d => d.id === effect.id) || (await app.saveDesign(effect));
        $('mixStatus').textContent = '已存入作品库。';
      }
    } catch (error) {
      $('mixStatus').textContent = error.message;
    } finally {
      busy = false;
      for (const el of mixer.querySelectorAll('button, input')) el.disabled = false;
      $('mixSave').disabled = !!storedDraft;
      refreshSlots();
      if (floating && n && !mixer.open) slotRows.get(n).play.focus({preventScroll: true});
    }
  }
  $('mixSave').onclick = () => deliverDraft(0);
  for (const n of slots) {
    const target = button((floating ? '装入槽位 ' : '槽 ') + n, () => deliverDraft(n));
    $('mixToSlot').append(target);
  }
  if (floating) {
    const brightnessControl = document.createElement('fieldset');
    brightnessControl.className = 'floating-mix-brightness';
    brightnessControl.innerHTML = '<legend>亮度</legend><input id="floatingMixBrightness" type="range" min="0" max="100" aria-label="灯效亮度"><output id="floatingBrightnessValue" for="floatingMixBrightness"></output>';
    const mixActions = $('mixSave').closest('.mix-actions');
    mixActions.before(brightnessControl);
    mixBrightness = $('floatingMixBrightness');
    mixBrightness.oninput = updateDraft;
    returnToPicker = button('返回选灯效', () => finishMixer());
    returnToPicker.id = 'floatingReturnToPicker';
    applyAdjustment = button('应用调整', () => finishMixer(true));
    applyAdjustment.id = 'floatingApplyAdjustment';
    mixActions.prepend(returnToPicker, applyAdjustment);
  }
  mixer.addEventListener('cancel', event => {
    if (busy || floating) event.preventDefault();
    if (floating) finishMixer();
  });
  if (spatial) {
    mixer.querySelector('form').addEventListener('submit', event => {
      event.preventDefault();
      if (floating) finishMixer();
      else if (!busy) dismissMixer(true);
    });
    mixer.addEventListener('close', () => {
      if (mixer.open) return;
      mixerOpener = null;
      if (home.dataset.spatialPanel === 'mixer') delete home.dataset.spatialPanel;
    });
  }
  if (floating) $('stationEdit').textContent = '调整';
  $('stationEdit').onclick = () => edit();
  $('stationPlay').onclick = () => {
    playing = !playing;
    playback();
  };
  $('stationSeek').oninput = e => {
    playing = false;
    lightFade = null;
    frame = Number(e.target.value);
    playback();
    renderFrame();
  };
  function angleChanged(name) {
    bottom = name === 'bottom';
    $('stageFront').setAttribute('aria-pressed', String(name === 'hero'));
    $('stageBottom').setAttribute('aria-pressed', String(bottom));
  }
  function setAngle(back) {
    angleChanged(back ? 'bottom' : 'hero');
    if (stage) {
      if (back) stage.setView('bottom');else stage.reset();
    } else if (flat) {
      $('stageFallback').hidden = back;
      $('stageBack').hidden = !back;
      flat.setVisible(!back);
      if (floating && !back) flat.seek(frame);
    }
  }
  $('stageBottom').onclick = () => setAngle(true);
  $('stageFront').onclick = () => setAngle(false);
  function displayFocusChanged(enabled) {
    displayFocused = enabled;
    focusDisplay.setAttribute('aria-pressed', String(enabled));
    if (!floating) focusDisplay.textContent = enabled ? '退出顶屏特写' : '顶屏特写';
    home.toggleAttribute('data-spatial-display-focus', enabled);
  }
  if (spatial) {
    focusDisplay = button('顶屏特写', () => stage?.setDisplayFocus?.(!displayFocused));
    focusDisplay.id = 'stageDisplayFocus';
    focusDisplay.setAttribute('aria-controls', 'stageSurface');
    focusDisplay.setAttribute('aria-pressed', 'false');
    focusDisplay.disabled = true;
    $('stageBottom').after(focusDisplay);
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const otherDialog = [...document.querySelectorAll('dialog[open]')].some(dialog => dialog !== picker && dialog !== mixer);
      if (otherDialog || document.querySelector('.modal-backdrop:not([hidden])')) return;
      if (picker.open || mixer.open) {
        event.preventDefault();
        if (floating && mixer.open) finishMixer();
        else closePanels(true);
      } else if (displayFocused) {
        event.preventDefault();
        stage.setDisplayFocus(false);
      }
    });
  }
  if (floating) {
    clearCaps.remove();
  } else {
    try {
      clear = localStorage.getItem(clearCapsKey) === 'true';
    } catch {}
    clearCaps.onclick = () => {
      if (!stage) return;
      clear = !clear;
      stage.setTransparentCaps(clear);
      clearCaps.setAttribute('aria-checked', String(clear));
      try {
        localStorage.setItem(clearCapsKey, String(clear));
      } catch {}
    };
  }
  window.StudioSlotHome = Object.freeze({
    preview,
    edit,
    ...(spatial ? {snapshot, closePanels} : {}),
    ...(floating ? {
      openCatalog,
      getSourceChoices: () => catalog().map(design => ({design, builtIn: builtins.has(design.id)}))
    } : {})
  });
  async function useFlatPreview(reason) {
    if (flat) return;
    stage?.dispose();
    stage = null;
    shownLights = lightFade = null;
    $('stageSurface').hidden = true;
    $('stageFallback').hidden = bottom;
    $('stageBack').hidden = !bottom;
    $('stageGesture').textContent = '平面预览 · 3D 暂不可用';
    if (!floating) {
      clearCaps.disabled = true;
      clearCaps.setAttribute('aria-checked', 'false');
      clearCaps.title = '透明键帽需要可用的 3D 渲染';
    }
    if (spatial) {
      focusDisplay.hidden = true;
      displayFocusChanged(false);
    }
    if (floating) angleChanged(bottom ? 'bottom' : 'hero');
    flat = new window.KeyboardPreview($('stageFallback'), {
      views: keyboard.views,
      view: keyboard.id,
      design
    });
    flat.pause();
    await flat.ready;
    flat.setVisible(!bottom);
    flat.setBrightness(brightness);
    home.dataset.renderer = 'flat';
    renderFrame();
    console.warn('Miami 305 使用校准平面预览', reason);
  }
  async function mountKeyboard() {
    try {
      stage = await window.StudioStage3D.mount($('stageSurface'), {
        onProgress: window.StudioLaunch.progress,
        ...(spatial ? {spatial: true, onDisplayFocusChange: displayFocusChanged} : {}),
        ...(floating ? {animateEntrance: true, onViewChange: angleChanged} : {})
      });
      if (floating && bottom) stage.setView('bottom');
      if (!floating) {
        stage.setTransparentCaps(clear);
        clearCaps.setAttribute('aria-checked', String(clear));
      }
      home.dataset.renderer = '3d';
      if (spatial) focusDisplay.disabled = typeof stage.setDisplayFocus !== 'function';
      renderFrame();
    } catch (error) {
      await useFlatPreview(error);
    }
    ready = true;
    lastTime = 0;
    scheduleAnimation();
    window.StudioLaunch.stageReady(floating ? () => stage?.playEntrance?.() : undefined);
  }
  $('stageSurface').addEventListener('studio-3d-error', event => {
    useFlatPreview(event.detail).catch(() => rackMessage('键盘预览载入失败，请刷新页面。'));
  }, {
    once: true
  });
  function scheduleAnimation() {
    const needed = !document.hidden && (ready && (lightFade || playing && length > 1) || picker.open && !reducedMotion.matches);
    if (needed && !animationJob) animationJob = requestAnimationFrame(animate);else if (!needed && animationJob) {
      cancelAnimationFrame(animationJob);
      animationJob = 0;
    }
  }
  function animate(now) {
    animationJob = 0;
    if (!document.hidden) {
      let advanced = false;
      if (ready && playing && lastTime) {
        clock += Math.min(now - lastTime, 250);
        if (clock >= speed) {
          const steps = Math.floor(clock / speed);
          clock -= steps * speed;
          frame = (frame + steps) % length;
          advanced = true;
        }
      }
      if (advanced || lightFade) renderFrame(now);
      if (picker.open && !reducedMotion.matches) {
        if (miniTime) miniElapsed += Math.min(now - miniTime, 100);
        miniTime = now;
      } else miniTime = 0;
      if (now - lastMini >= 75) {
        if (!reducedMotion.matches && picker.open) for (const miniature of miniatures) {
          if (!visibleCards.has(miniature.card)) continue;
          miniature.tick = miniature.start + Math.floor(miniElapsed / miniature.item.speed_ms);
          paintEffectCard(miniature);
        }
        if (playing && activeSlot) {
          const row = slotRows.get(activeSlot);
          if (row.record?.design.id === design.id) drawMini(row.canvas, design, frame, false);
        }
        lastMini = now;
      }
    }
    lastTime = now;
    scheduleAnimation();
  }
  document.addEventListener('visibilitychange', () => {
    lastTime = miniTime = 0;
    stage?.setVisible(!document.hidden);
    scheduleAnimation();
  });
  reducedMotion.addEventListener('change', event => {
    if (event.matches) {
      playing = false;
      lightFade = null;
      renderFrame();
    }
    playback();
  });
  window.addEventListener('studio:slots-changed', refreshSlots);
  $('stationSeek').max = length - 1;
  playback();
  renderFrame();
  refreshSlots();
  mountKeyboard().catch(() => window.StudioLaunch.showError('键盘预览未能载入，请重新打开工作室。'));
})();
