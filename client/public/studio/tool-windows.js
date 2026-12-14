/* Reuse each Studio tool and its state inside one native dialog. */
(function mountToolWindows() {
  'use strict';
  const app = window.StudioApp;
  if (!app) return;
  const layout = document.documentElement.dataset.studioLayout;
  const isSpatial = layout === 'spatial-v1';
  const isFloating = layout === 'floating-v2';
  const workspaceLayout = isSpatial || isFloating;
  const aiSheet = () => isFloating ? window.StudioFloatingV2Tools : window.StudioSpatialV1;
  const titles = {
    create: 'AI 创作', workbench: '灯效工作台', library: '作品库', device: '我的键盘',
    r6audio: 'R6 声音', keymap: '键位编辑', history: '同步记录', settings: '工作室设置', support: '支持作者',
  };
  const dialog = document.createElement('dialog');
  dialog.id = 'studioToolWindow';
  dialog.setAttribute('aria-labelledby', 'studioToolTitle');
  dialog.innerHTML = '<div class="studio-tool-surface"><header class="studio-tool-heading"><h2 id="studioToolTitle"></h2><button class="studio-tool-close" type="button" aria-label="关闭工具浮窗">×</button></header><div class="studio-tool-content"></div></div>';
  document.body.append(dialog);
  const surface = dialog.firstElementChild;
  const content = dialog.querySelector('.studio-tool-content');
  const title = dialog.querySelector('#studioToolTitle');
  const closeButton = dialog.querySelector('.studio-tool-close');
  const overlays = [...document.querySelectorAll('.modal-backdrop, #toast, #studioLaunch')];
  const anchors = new Map();
  let active = null, returnFocus = null;

  function bring(node, target) {
    const anchor = document.createComment(node.id);
    node.before(anchor);
    anchors.set(node, anchor);
    target.append(node);
  }
  function restore(node) {
    const anchor = anchors.get(node);
    if (anchor) {
      anchor.replaceWith(node);
      anchors.delete(node);
    }
  }
  function childOverlay() {
    return overlays.some(node => (node.classList.contains('modal-backdrop') || node.id === 'studioLaunch') && !node.hidden);
  }
  function present(page, trigger) {
    if (dialog.open && childOverlay()) return false;
    if (isFloating && page !== 'home' && document.getElementById('syncModal')?.hidden === false) return false;
    if (page === 'home') {
      if (!dialog.open) return true;
      window.StudioFloatingMotion?.moveWorkspace();
      if (workspaceLayout && dialog.dataset.tool === 'create') aiSheet()?.endAi();
      dialog.close();
      restore(active);
      overlays.forEach(restore);
      active = null;
      delete document.body.dataset.studioTool;
      const fallback = isFloating ? '#studioNav [data-page="create"]' : '#studioNav [data-page="miami-home"]';
      const focus = returnFocus?.isConnected && returnFocus.getClientRects().length ? returnFocus : document.querySelector(fallback);
      focus?.focus({preventScroll:true});
      returnFocus = null;
      return true;
    }
    const node = document.getElementById('page-' + page);
    if (!Object.hasOwn(titles, page) || !node) return false;
    if (active === node && dialog.open) return true;
    window.StudioFloatingMotion?.moveWorkspace();
    if (workspaceLayout && window.StudioSlotHome?.closePanels?.() === false) return false;
    const useSheet = workspaceLayout && page === 'create';
    if (workspaceLayout && dialog.open && (dialog.dataset.tool === 'create') !== useSheet) {
      if (dialog.dataset.tool === 'create') aiSheet()?.endAi();
      dialog.close();
    }
    if (active) restore(active);
    else {
      const button = trigger || document.activeElement;
      const menu = button?.closest('details');
      returnFocus = menu ? menu.querySelector('summary') : button;
      overlays.forEach(overlay => bring(overlay, dialog));
    }
    active = node;
    title.textContent = titles[page];
    dialog.dataset.tool = page;
    document.body.dataset.studioTool = page;
    bring(node, content);
    if (!dialog.open) {
      if (useSheet) {
        aiSheet()?.beginAi(dialog);
        dialog.show();
      } else {
        dialog.showModal();
      }
    }
    content.scrollTop = 0;
    return true;
  }
  function close() { app.navigate('miami-home'); }
  function open(tool, trigger) {
    if (tool === 'garage') {
      const garage = window.StudioMiamiGarage;
      if (!garage) return;
      if (dialog.open) close();
      if (!dialog.open) garage.open();
      return;
    }
    app.navigate(tool === 'ai' ? 'create' : tool, {trigger});
  }
  closeButton.onclick = close;
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (!childOverlay()) close();
  });
  // The original confirmation handlers receive Escape. Canceling its default
  // here keeps the enclosing tool open after the confirmation has dismissed.
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape' && childOverlay()) event.preventDefault();
  }, true);
  if (workspaceLayout) {
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.defaultPrevented && dialog.open && dialog.dataset.tool === 'create' && !childOverlay()) {
        event.preventDefault();
        if (!isFloating || !aiSheet()?.dismissAiMenu()) close();
      }
    });
  }
  dialog.addEventListener('click', event => {
    if (event.target !== dialog || childOverlay()) return;
    const {left,right,top,bottom} = dialog.getBoundingClientRect();
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) close();
  });
  const observer = new MutationObserver(() => {
    surface.inert = dialog.open && childOverlay();
  });
  overlays.forEach(node => observer.observe(node, {attributes:true,attributeFilter:['hidden']}));

  const delivery = document.querySelector('.chat-delivery');
  const actions = delivery.querySelector(':scope > div');
  const inspect = document.createElement('button');
  inspect.id = 'chatInspectHome';
  inspect.type = 'button';
  inspect.className = 'button primary';
  inspect.textContent = '在键盘上查看';
  inspect.onclick = () => {
    const design = app.chat?.getSelectedDesign();
    if (!design) return;
    close();
    if (!dialog.open) window.StudioSlotHome?.preview(design);
  };
  actions.prepend(inspect);
  const slots = document.createElement('div');
  slots.className = 'chat-target-slots';
  slots.setAttribute('role', 'group');
  slots.setAttribute('aria-label', '将此版本放入槽位');
  const caption = document.createElement('span');
  caption.textContent = '放入槽位';
  slots.append(caption);
  for (const slot of [1, 2, 3]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button';
    button.dataset.chatSlot = String(slot);
    button.textContent = '槽 ' + slot;
    button.setAttribute('aria-label', '放入槽 ' + slot);
    button.onclick = () => app.chat.assignSlot(slot);
    slots.append(button);
  }
  actions.after(slots);
  const hint = delivery.querySelector('small');
  if (hint) hint.remove();
  window.StudioToolWindows = Object.freeze({open, close, present, get active() {return dialog.open ? dialog.dataset.tool : null;}});
  app.chat?.refresh();
})();
