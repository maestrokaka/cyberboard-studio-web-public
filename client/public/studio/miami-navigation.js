(function () {
  'use strict';

  const tools = document.getElementById('studioTools');
  const summary = tools.querySelector('summary');

  document.getElementById('studioToolsGarage')?.addEventListener('click', () => {
    tools.open = false;
    summary.focus();
    window.StudioMiamiGarage?.open();
  });
  tools.addEventListener('click', event => {
    if (event.target.closest('[data-page]')) tools.open = false;
  });
  document.addEventListener('click', event => {
    if (tools.open && !tools.contains(event.target)) tools.open = false;
  });
  tools.addEventListener('keydown', event => {
    if (event.key === 'Escape' && tools.open) {
      tools.open = false;
      summary.focus();
    }
  });
})();
