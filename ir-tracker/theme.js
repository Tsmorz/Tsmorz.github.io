(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else {
    root.P4Appearance = api;
    let storage;
    try { storage = root.localStorage; } catch (_) {}
    api.apply(document.documentElement, api.read({storage, search: root.location.search, systemDark: root.matchMedia?.('(prefers-color-scheme: dark)').matches}));
  }
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const STYLES = ['studio'];
  const validStyle = (v) => STYLES.includes(v);
  const validTheme = (v) => v === 'light' || v === 'dark';
  function get(storage, key) { try { return storage?.getItem(key); } catch (_) { return null; } }
  function read({storage, search = '', systemDark = false} = {}) {
    const params = new URLSearchParams(search), queryTheme = params.get('theme');
    const savedTheme = get(storage, 'p4ir-theme');
    // Older links and saved design studies always open the retained Studio UI.
    return {style: 'studio', theme: validTheme(queryTheme) ? queryTheme : validTheme(savedTheme) ? savedTheme : systemDark ? 'dark' : 'light'};
  }
  function save(storage, type, value) {
    if (type === 'style' ? !validStyle(value) : type === 'theme' ? !validTheme(value) : true) throw new Error('Choose a supported appearance.');
    try { storage?.setItem(`p4ir-${type}`, value); } catch (_) {}
    return value;
  }
  function apply(element, value) {
    element.dataset.style = validStyle(value.style) ? value.style : 'studio';
    element.dataset.family = 'studio';
    element.dataset.theme = validTheme(value.theme) ? value.theme : 'light';
  }
  return {STYLES, validStyle, validTheme, read, save, apply};
});
