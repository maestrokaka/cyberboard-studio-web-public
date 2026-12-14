(function registerWebKeyboard() {
  'use strict';

  const view = window.StudioMiami305View;
  window.StudioKeyboard = Object.freeze({
    id: view.id,
    name: 'CYBERBOARD R6 · Miami 305',
    views: Object.freeze({[view.id]: view}),
  });
})();
