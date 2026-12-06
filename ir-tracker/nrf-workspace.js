(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.P4NrfWorkspace = api;
})(typeof globalThis === 'object' ? globalThis : this, function (root) {
  'use strict';
  const source = root.document?.currentScript?.src;
  const base = source ? new URL('./nrf/', source) : null;
  let host = null, shadow = null, context = null, pending = null, active = false, theme = 'light';
  let mode = 'controllers', layoutEpoch = 0, updateSelection = '', updateContainer = null;
  const controller = () => root.P4CentralControllers;
  function setTheme(value) {
    theme = value === 'dark' ? 'dark' : 'light';
    if (host) host.dataset.theme = theme;
  }
  function setActive(value) { active = !!value; context?.setActive(active); }
  function canonicalizeAssets(container, origin) {
    for (const element of container.querySelectorAll('[src],[href],[poster]')) {
      for (const name of ['src', 'href', 'poster']) {
        const value = element.getAttribute(name);
        if (!value || value.startsWith('#') || /^(?:data:|blob:|https?:|mailto:)/i.test(value)) continue;
        element.setAttribute(name, new URL(value, origin).href);
      }
    }
  }
  async function mount(element) {
    if (!element || !base) throw new Error('The nRF workspace is unavailable in this page.');
    if (host && host !== element) throw new Error('The nRF workspace is already mounted elsewhere.');
    if (pending) return pending;
    host = element; setTheme(root.document.documentElement.dataset.theme);
    shadow = host.shadowRoot || host.attachShadow({mode: 'open'});
    pending = (async () => {
      const templateURL = new URL('central/template.html', base), contextURL = new URL('central/central-context.js', base);
      const [response, module] = await Promise.all([root.fetch(templateURL), import(contextURL.href)]);
      if (!response.ok) throw new Error('The nRF workspace could not be loaded. Refresh while online once.');
      shadow.innerHTML = await response.text(); canonicalizeAssets(shadow, base);
      context = module; context.configure({root: shadow, host, body: shadow.querySelector('.nrf-body'), actualDocument: root.document, actualWindow: root, active});
      await import(new URL('central/app.js', base).href);
      root.P4Dismiss?.watchDialogs(shadow, {filter: (dialog) => active && (dialog.id !== 'fw-dialog' || !host.hasAttribute('data-central-firmware'))});
      const drawer = shadow.getElementById('settings-drawer'), close = shadow.getElementById('settings-close');
      if (drawer && close) root.P4Dismiss?.bind(drawer, {isOpen: () => !drawer.hidden && active && !host.hasAttribute('data-central-firmware'), close: () => close.click(), ignore: [shadow.getElementById('settings')], escape: true});
      return {host, root: shadow};
    })();
    return pending;
  }
  function devices() { return controller()?.devices?.() || []; }
  function health() { return controller()?.health?.() || []; }
  async function refreshDevices() { return await controller()?.refreshDevices?.() || []; }
  function selectDevice(key) { return controller()?.selectDevice?.(key) || false; }
  function showControllers() {
    ++layoutEpoch; mode = 'controllers'; updateSelection = ''; updateContainer = null;
    controller()?.inline?.(false);
    const panel = root.document?.getElementById('nrfPanel');
    if (host && panel && host.parentNode !== panel) panel.append(host);
    setActive(!!panel && !panel.hidden);
  }
  async function showUpdates(container, options = {}) {
    if (!container) throw new Error('The shared controller updater needs its Updates panel.');
    const signature = JSON.stringify([options.deviceKey || '', options.transport || '']);
    if (mode === 'updates' && updateContainer === container && updateSelection === signature && host?.parentNode === container) {
      setActive(!root.document.getElementById('updatesPanel')?.hidden); return {host, root: shadow};
    }
    const epoch = ++layoutEpoch; mode = 'updates'; updateContainer = container; updateSelection = signature;
    const element = host || root.document.getElementById('nrfApp');
    const mounted = await mount(element);
    if (epoch !== layoutEpoch) return mounted;
    container.append(host); controller()?.inline?.(true, options);
    setActive(!root.document.getElementById('updatesPanel')?.hidden);
    return mounted;
  }
  async function openSpeech() {
    root.document?.getElementById('nrfTab')?.click();
    showControllers();
    await mount(host || root.document?.getElementById('nrfApp'));
    controller()?.openSpeech?.();
  }
  function speechDevices() { return controller()?.speechDevices?.() || []; }
  function audioSource(key) { return controller()?.audioSource?.(key) || null; }
  async function startSpeech(key) { return await controller()?.startSpeech?.(key) || false; }
  async function startRelayedSpeech(source) { return await controller()?.startRelayedSpeech?.(source) || false; }
  async function startComputerSpeech(source) { return await controller()?.startComputerSpeech?.(source) || false; }
  async function stopSpeech() { await controller()?.stopSpeech?.(); }
  function speechState() { return controller()?.speechState?.() || {phase: 'idle', starting: false, listening: false, transcribing: false,
    boardKey: null, boardName: null, message: 'Connect a controller microphone to use Whisper.', error: null, seconds: 0,
    model: {loaded: false, loading: false, progress: 0}}; }
  function initialize() {
    const panel = root.document?.getElementById('nrfPanel'), element = root.document?.getElementById('nrfApp');
    if (!panel || !element) return;
    const state = root.document.getElementById('controllerState'), fallback = root.document.getElementById('controllerStandalone');
    const update = () => {
      setTheme(root.document.documentElement.dataset.theme);
      if (!panel.hidden && mode === 'updates') showControllers();
      setActive(mode === 'updates' ? !root.document.getElementById('updatesPanel')?.hidden : !panel.hidden);
      if (panel.hidden) return;
      if (state && !pending) { state.hidden = false; state.textContent = 'Loading controllers…'; }
      void mount(element).then(() => { if (state) state.hidden = true; if (fallback) fallback.hidden = true; })
        .catch((error) => { if (state) { state.hidden = false; state.textContent = error.message; } if (fallback) fallback.hidden = false; });
    };
    new root.MutationObserver(update).observe(panel, {attributes: true, attributeFilter: ['hidden']});
    const updates = root.document.getElementById('updatesPanel');
    if (updates) new root.MutationObserver(() => setActive(mode === 'updates' ? !updates.hidden : !panel.hidden)).observe(updates, {attributes: true, attributeFilter: ['hidden']});
    new root.MutationObserver(() => setTheme(root.document.documentElement.dataset.theme)).observe(root.document.documentElement, {attributes: true, attributeFilter: ['data-theme']});
    update();
  }
  if (root.document) initialize();
  return {mount, showUpdates, showControllers, openSpeech, speechDevices, audioSource, startSpeech, startRelayedSpeech, startComputerSpeech, stopSpeech, speechState, devices, health, refreshDevices, selectDevice, setTheme, setActive, canonicalizeAssets, get root() { return shadow; }};
});
