(function mountFloatingWorkspace() {
  'use strict';
  const app = window.StudioApp;
  const station = window.StudioSlotHome;
  if (!app || !station) return;
  const $ = id => document.getElementById(id);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const movingParts = [...$('slotHome').querySelectorAll('.station-display, .station-heading, .station-player, .station-rack')];
  const animations = new Map();
  let workspaceQueued = false;

  // Fit the scene to its final viewport once, then move the composed pieces into place.
  function moveWorkspace() {
    if (workspaceQueued || reducedMotion.matches || !$('studioLaunch').hidden || !Element.prototype.animate) return;
    const from = movingParts.map(part => part.getBoundingClientRect());
    workspaceQueued = true;
    queueMicrotask(() => {
      workspaceQueued = false;
      for (const animation of animations.values()) animation.cancel();
      animations.clear();
      if (reducedMotion.matches) return;
      const to = movingParts.map(part => part.getBoundingClientRect());
      movingParts.forEach((part, i) => {
        const before = from[i], after = to[i];
        if (!before.width || !after.width || !before.height || !after.height) return;
        const x = before.x + before.width / 2 - after.x - after.width / 2;
        const y = before.y + before.height / 2 - after.y - after.height / 2;
        const scale = part.classList.contains('station-display')
          ? Math.min(before.width / after.width, before.height / after.height) : 1;
        if (Math.abs(x) < .5 && Math.abs(y) < .5 && Math.abs(scale - 1) < .005) return;
        const animation = part.animate({
          transform: [`translate(${x}px, ${y}px) scale(${scale})`, 'none']
        }, {duration: 300, easing: 'cubic-bezier(.2,.8,.2,1)'});
        animations.set(part, animation);
      });
    });
  }

  reducedMotion.addEventListener('change', event => {
    if (event.matches) for (const animation of animations.values()) animation.cancel();
  });
  window.StudioFloatingMotion = Object.freeze({moveWorkspace});

  const nav = $('studioNav');
  const tools = $('studioTools');
  const toolsMenu = tools.querySelector('.studio-tools-panel');
  const catalog = document.createElement('button');
  catalog.type = 'button';
  catalog.id = 'floatingCatalogBtn';
  catalog.textContent = '选灯效';
  catalog.addEventListener('click', () => {
    tools.open = false;
    station.openCatalog(catalog);
  });
  nav.querySelector('.station-ai-nav').before(catalog);

  const library = nav.querySelector('[data-page="library"]');
  library.textContent = '管理作品';
  const settings = toolsMenu.querySelector('[data-page="settings"]');

  const replayOpening = $('replayMiamiOpening');
  const themeSettings = replayOpening.closest('.theme-settings');
  const openingHeading = themeSettings.querySelector('h2');
  openingHeading.textContent = '开场动画';
  themeSettings.classList.remove('theme-settings');
  themeSettings.replaceChildren(openingHeading, replayOpening);

  toolsMenu.replaceChildren(library, settings);
  nav.querySelector('[data-page="device"]').remove();

  const devicePages = [
    ['device', '设备与槽位'],
    ['keymap', '键位编辑'],
    ['r6audio', 'R6 声音'],
    ['history', '同步记录'],
  ];
  for (const [current] of devicePages) {
    const section = $('page-' + current);
    const subnav = document.createElement('nav');
    subnav.className = 'device-subnav';
    subnav.setAttribute('aria-label', '设备功能');
    for (const [page, label] of devicePages) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'button';
      item.dataset.page = page;
      item.textContent = label;
      if (page === current) item.setAttribute('aria-current', 'page');
      item.addEventListener('click', () => app.navigate(page, {trigger: item}));
      subnav.append(item);
    }
    const previous = section.querySelector('.device-subnav');
    if (previous) previous.replaceWith(subnav);
    else section.querySelector('.page-heading').after(subnav);
  }

  const status = $('stationConnection');
  const connection = document.createElement('button');
  connection.id = status.id;
  connection.className = status.className + ' floating-device';
  connection.type = 'button';
  const action = document.createElement('strong');
  action.id = 'floatingDeviceAction';
  action.textContent = '管理键盘';
  const connectionState = status.querySelector('span');
  connectionState.id = 'floatingDeviceConnectionState';
  status.querySelector('i').setAttribute('aria-hidden', 'true');
  connection.setAttribute('aria-labelledby', action.id);
  connection.setAttribute('aria-describedby', connectionState.id);
  connection.setAttribute('aria-haspopup', 'dialog');
  connection.setAttribute('aria-controls', 'studioToolWindow');
  connection.append(action, ...status.childNodes);
  status.remove();
  document.querySelector('.studio-wordmark').append(connection);
  connection.addEventListener('click', () => app.navigate('device', {trigger: connection}));
  document.querySelector('.rack-submit').prepend($('slotCount'));

  const viewOptions = document.querySelector('.station-view-options');
  const view = document.createElement('details');
  view.id = 'floatingView';
  const viewToggle = document.createElement('summary');
  viewToggle.textContent = '视图';
  const viewMenu = document.createElement('div');
  viewMenu.className = 'floating-view-menu';
  const focusDisplay = $('stageDisplayFocus');
  viewMenu.append(...viewOptions.children);
  if (focusDisplay) viewMenu.append(focusDisplay);
  view.append(viewToggle, viewMenu);
  viewOptions.append(view);
  function closeView(restoreFocus = false) {
    if (!view.open) return;
    view.open = false;
    if (restoreFocus) viewToggle.focus({preventScroll: true});
  }
  viewMenu.addEventListener('click', event => {
    if (event.target.closest('button:enabled')) closeView(true);
  });
  document.addEventListener('pointerdown', event => {
    if (!view.contains(event.target)) closeView();
  }, true);
  view.addEventListener('focusout', event => {
    if (event.relatedTarget && !view.contains(event.relatedTarget)) closeView();
  });

  const sync = $('syncModal');
  document.addEventListener('keydown', event => {
    if (!sync.hidden || event.key !== 'Escape' || event.defaultPrevented) return;
    if (view.open) closeView(true);
    else if (tools.open) {
      tools.open = false;
      tools.querySelector('summary').focus({preventScroll: true});
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }, true);
})();
