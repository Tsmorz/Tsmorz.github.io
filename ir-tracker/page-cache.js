(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.P4PageCache = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const TYPE = 'p4ir-page-cache', VERSION = 1;
  const LIMITS = 'This covers the page interface only. Cameras and controllers need their own connection. Whisper and firmware downloads are separate.';
  function summary(value) {
    if (!value || value.type !== TYPE || value.version !== VERSION || !Number.isInteger(value.total) || value.total < 1 || !Number.isInteger(value.cached) || value.cached < 0 || value.cached > value.total) return {text: 'Page cache unverified', ready: false, detail: 'The browser could not verify its saved interface files. ' + LIMITS};
    if (value.cached !== value.total) return {text: 'Page cache incomplete', ready: false, detail: `${value.cached} of ${value.total} interface files are saved. Open the page online to finish saving them. ${LIMITS}`};
    return {text: 'Page cached', ready: true, detail: 'The interface files are saved for offline reload. ' + LIMITS};
  }
  function query(worker, {Channel = globalThis.MessageChannel, timeoutMs = 2500} = {}) {
    if (!worker || typeof Channel !== 'function') return Promise.resolve(null);
    return new Promise((resolve) => {
      const channel = new Channel();
      let done = false;
      const finish = (value) => { if (done) return; done = true; clearTimeout(timer); channel.port1.close(); channel.port2.close(); resolve(value); };
      const timer = setTimeout(() => finish(null), timeoutMs);
      channel.port1.onmessage = (event) => finish(event.data);
      channel.port1.onmessageerror = () => finish(null);
      try { worker.postMessage({type: TYPE, version: VERSION}, [channel.port2]); }
      catch (_) { finish(null); }
    });
  }
  function active(serviceWorker, timeoutMs = 12000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Page cache activation timed out')), timeoutMs);
      Promise.resolve(serviceWorker.ready).then((registration) => { clearTimeout(timer); resolve(registration); }, (error) => { clearTimeout(timer); reject(error); });
    });
  }
  return {TYPE, VERSION, summary, query, active};
});
