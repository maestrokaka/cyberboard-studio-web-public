(function installGarage() {
  'use strict';
  const byId = id => document.getElementById(id);
  const dialog = byId('miamiGarage');
  const ids = ['gta-vi-sunset', 'gta-vi-ocean-drive', 'gta-vi-midnight'];
  if (document.documentElement.dataset.studioLayout === 'floating-v2' || !window.STUDIO_DATA.designs.some(design => ids.includes(design.id))) {
    byId('studioToolsGarage')?.remove();
    dialog?.remove();
    return;
  }
  const app = window.StudioApp;
  const model = window.StudioModel;
  let preview, stock, mix, saved, saving = false, revision = 0;
  let originalView = false;
  let colorCache = null;
  const status = message => { byId('garageStatus').textContent = message; };
  const sources = () => app.state.designs.filter(design => ids.includes(design.id));
  const viewing = () => originalView ? stock : mix;

  function addSignature(design, signature) {
    // Trade a few frames of the final held title for a dedicated signature.
    // Keep the full three-word credits, all key timing, and the loop seam.
    const start = design.stages.indexOf('AUTO VI');
    const end = design.frames.length - 7;
    if (start < 0 || end <= start) return;
    const from = start + Math.floor((end - start) / 2);
    const ink = window.StudioMiamiTitles.frame(signature, [design.palette[0], design.palette[1]]);
    for (let index = from; index < end; index++) {
      design.frames[index] = ink.slice();
      design.stages[index] = '签名 · ' + signature;
    }
    // Crossfade the signature into the opening shot over the existing seven frames.
    for (let index = end; index < design.frames.length; index++) {
      const progress = (index - end + 1) / (design.frames.length - end);
      design.frames[index] = ink.map((color, led) => {
        let value = '#';
        for (const channel of [1, 3, 5]) {
          const a = parseInt(color.slice(channel, channel + 2), 16);
          const b = parseInt(design.frames[0][led].slice(channel, channel + 2), 16);
          value += Math.round(a + (b - a) * progress).toString(16).padStart(2, '0');
        }
        return value.toUpperCase();
      });
      design.stages[index] = '签名 · ' + signature;
    }
  }

  function syncButtons() {
    for (const button of dialog.querySelectorAll('[data-garage-view]')) {
      button.setAttribute('aria-pressed', String((button.dataset.garageView === 'original') === originalView));
    }
    byId('garageSave').disabled = !mix || saving || !!saved;
    byId('garageSave').textContent = saved ? '已存入作品库' : '存入作品库';
    byId('garageBench').disabled = !mix || saving;
  }

  function paint(seek = 0) {
    const design = viewing();
    if (!design) return;
    if (preview) preview.setDesign(design);
    else {
      const keyboard = window.StudioKeyboard;
      const options = { views: keyboard.views, view: keyboard.id, design, onFrame: frame => {
        byId('garageTimeline').value = String(frame.frame);
        byId('garageMoment').textContent = frame.stage || '';
        byId('garagePlay').textContent = frame.playing ? '暂停' : '播放';
      }};
      preview = new window.KeyboardPreview(byId('garageKeyboard'), options);
      const instance = preview;
      instance.ready.catch(() => {
        if (dialog.open && preview === instance) status('键盘预览暂未载入。可以保存作品或重新打开预览。');
      });
    }
    byId('garageTimeline').max = design.frames.length - 1;
    preview.seek(Math.max(0, Math.min(seek, design.frames.length - 1)));
    syncButtons();
  }

  function rebuild(signatureFocus = false) {
    revision++;
    saved = null;
    const input = byId('garageSignature');
    const signature = input.value.toUpperCase().trim();
    const allowed = /^[A-Z0-9 ]{0,6}$/.test(signature);
    input.setAttribute('aria-invalid', String(!allowed));
    if (!allowed) {
      mix = null;
      status('签名可以使用 1–6 个英文字母、数字或空格。');
      syncButtons();
      return;
    }
    const speed = Math.max(1, Math.round(stock.speed_ms / Number(byId('garageTempo').value)));
    const palette = byId('garagePalette').value;
    if (colorCache?.stock !== stock || colorCache.palette !== palette) {
      colorCache = {stock, palette, base: model.variant(stock, palette, stock.speed_ms, '')};
    }
    // The signature replaces whole frames. Share unchanged RGB rows and keyframes
    // with this private color variant while keeping its arrays immutable.
    const base = colorCache.base;
    mix = {...base, speed_ms: speed, frames: base.frames.slice(), stages: base.stages.slice()};
    mix.id = 'miami-mix-' + crypto.randomUUID();
    mix.name = stock.name + ' · ' + (signature || '我的改装');
    mix.description = stock.name + '的改装版，' + byId('garagePalette').selectedOptions[0].textContent +
      '，' + byId('garageTempo').selectedOptions[0].textContent + (signature ? '，片尾签名 ' + signature : '') + '。';
    if (signature) addSignature(mix, signature);
    model.validate(mix);
    originalView = false;
    paint(signatureFocus && signature ? mix.stages.indexOf('签名 · ' + signature) : 0);
    status('');
  }

  function open(designId) {
    const designs = sources();
    if (!app.state.workspaceLoaded || app.state.closing || app.state.executing || saving || dialog.open) return;
    stock = designs.find(design => design.id === designId) || designs[0];
    dialog.showModal();
    byId('garageEmpty').hidden = !!stock;
    byId('garageContent').hidden = !stock;
    if (!stock) return;
    const selector = byId('garageSource');
    selector.replaceChildren(...designs.map(design => new Option(design.name.replace('GTA VI · ', ''), design.id)));
    selector.value = stock.id;
    byId('garagePalette').value = 'original';
    byId('garageTempo').value = '1';
    byId('garageSignature').value = '';
    rebuild();
  }

  async function save(openWorkbench) {
    if (!mix || saving) return;
    saving = true;
    const snapshot = mix, token = revision;
    dialog.querySelector('fieldset').disabled = true;
    syncButtons();
    try {
      const stored = saved || await app.saveDesign(snapshot);
      if (revision !== token || !dialog.open) return;
      saved = stored;
      status('已保存「' + saved.name + '」。');
      if (openWorkbench) {
        dialog.close();
        app.openDesignInWorkbench(stored);
      }
    } catch (error) {
      if (revision === token && dialog.open) status('保存未完成。' + error.message);
    } finally {
      saving = false;
      dialog.querySelector('fieldset').disabled = false;
      syncButtons();
    }
  }

  byId('garageClose').onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    revision++;
    colorCache = null;
    preview?.destroy();
    preview = null;
    mix = null;
    saved = null;
  });
  byId('garageSource').onchange = event => {
    stock = sources().find(design => design.id === event.target.value);
    if (stock) rebuild();
  };
  byId('garagePalette').onchange = () => rebuild();
  byId('garageTempo').onchange = () => rebuild();
  byId('garageSignature').oninput = () => rebuild(true);
  dialog.querySelectorAll('[data-garage-view]').forEach(button => button.onclick = () => {
    if (!mix) return;
    originalView = button.dataset.garageView === 'original';
    paint(Number(byId('garageTimeline').value));
  });
  byId('garageTimeline').oninput = event => preview?.seek(Number(event.target.value));
  byId('garagePlay').onclick = () => preview?.playing ? preview.pause() : preview?.play();
  byId('garageEnding').onclick = () => {
    if (!viewing()) return;
    preview.seek(viewing().stages.indexOf('GRAND'));
    preview.play();
  };
  byId('garageSave').onclick = () => save(false);
  byId('garageBench').onclick = () => save(true);
  window.StudioMiamiGarage = Object.freeze({open});
})();
