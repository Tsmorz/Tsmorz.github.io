(function (root, factory) {
  const api = factory(root.document?.currentScript?.src);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.P4WorkspaceNews = api; api.ready = api.mount(root.document, root); }
})(typeof globalThis === 'object' ? globalThis : this, function (source) {
  'use strict';
  async function mount(document, window, {load = () => import(new URL('nrf/whats-new.js', source || document.baseURI).href)} = {}) {
    const key = document.getElementById('whats-new-key'), panel = document.getElementById('whats-new'), state = document.getElementById('workspaceNewsState');
    if (!key || !panel || !state) return null;
    panel.setAttribute('aria-busy', 'true');
    try {
      const news = await load();
      const controls = news.initWhatsNew({getBoards: () => (window.P4NrfWorkspace?.devices?.() || []).map((device) => ({
        connected: device.connected === true, firmwareVersion: device.version
      }))});
      state.hidden = true;
      window.addEventListener('storage', (event) => { if (event.key === null || event.key === news.SEEN_KEY) controls?.refresh(); });
      return controls;
    } catch (_) {
      state.textContent = 'Changes could not be loaded. Reconnect and refresh to try again.';
      state.hidden = false;
      return null;
    } finally { panel.setAttribute('aria-busy', 'false'); }
  }
  return {mount};
});
