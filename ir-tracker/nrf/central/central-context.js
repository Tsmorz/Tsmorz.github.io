// Generated module copies import this scope instead of the page-wide DOM.
// Device APIs remain the browser's own APIs; this adapter scopes only UI state.
let scope = null;
const scopedEvents = new Set(['click', 'dblclick', 'pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'keydown', 'keyup', 'dragenter', 'dragleave', 'dragover', 'drop']);
const bindings = new Map();
function current() { if (!scope) throw new Error('Mount the nRF workspace before loading its UI.'); return scope; }
function hidden() {
  const {active, host, actualDocument} = current();
  return !active || actualDocument.hidden || !!host.closest?.('[hidden]');
}
function eventTarget(type) { return scopedEvents.has(type) ? current().root : current().actualWindow; }
function bind(object, key) {
  const value = Reflect.get(object, key, object);
  if (typeof value !== 'function') return value;
  if (!bindings.has(key)) bindings.set(key, value.bind(object));
  return bindings.get(key);
}
export const document = new Proxy(Object.create(null), {
  get(_target, key) {
    const state = current();
    if (key === 'documentElement') return state.host;
    if (key === 'body') return state.body;
    if (key === 'head') return state.root;
    if (key === 'defaultView') return window;
    if (key === 'activeElement') return state.root.activeElement;
    if (key === 'hidden') return hidden();
    if (key === 'visibilityState') return hidden() ? 'hidden' : 'visible';
    if (key === 'hasFocus') return () => !hidden() && state.actualDocument.hasFocus();
    if (key === 'getElementById') return (id) => state.root.getElementById(id);
    if (key === 'querySelector') return (selector) => state.root.querySelector(selector);
    if (key === 'querySelectorAll') return (selector) => state.root.querySelectorAll(selector);
    if (key === 'addEventListener') return (...args) => state.root.addEventListener(...args);
    if (key === 'removeEventListener') return (...args) => state.root.removeEventListener(...args);
    if (key === 'dispatchEvent') return (event) => state.root.dispatchEvent(event);
    const value = Reflect.get(state.actualDocument, key, state.actualDocument);
    return typeof value === 'function' ? value.bind(state.actualDocument) : value;
  },
  set(_target, key, value) { return Reflect.set(current().actualDocument, key, value); }
});
export const window = new Proxy(Object.create(null), {
  get(_target, key) {
    const state = current();
    if (key === 'P4_CENTRAL_WORKSPACE') return true;
    if (key === 'innerWidth') return state.host.clientWidth;
    if (key === 'innerHeight') return state.host.clientHeight;
    if (key === 'document') return document;
    if (key === 'window' || key === 'self') return window;
    if (key === 'addEventListener') return (type, ...args) => eventTarget(type).addEventListener(type, ...args);
    if (key === 'removeEventListener') return (type, ...args) => eventTarget(type).removeEventListener(type, ...args);
    if (key === 'dispatchEvent') return (event) => eventTarget(event.type).dispatchEvent(event);
    return bind(state.actualWindow, key);
  },
  set(_target, key, value) { return Reflect.set(current().actualWindow, key, value); }
});
export function configure({root, host, body, actualDocument, actualWindow, active = true}) {
  if (scope) {
    if (scope.root !== root || scope.host !== host) throw new Error('The nRF workspace is already mounted.');
    return;
  }
  if (!root || !host || !body || !actualDocument || !actualWindow) throw new Error('The nRF workspace needs its mounted DOM.');
  scope = {root, host, body, actualDocument, actualWindow, active};
  actualDocument.addEventListener('visibilitychange', () => root.dispatchEvent(new Event('visibilitychange')));
}
export function setActive(active) {
  if (!scope || scope.active === !!active) return;
  scope.active = !!active; scope.root.dispatchEvent(new Event('visibilitychange'));
}
