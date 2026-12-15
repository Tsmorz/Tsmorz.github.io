(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.P4Dismiss = api.create(root.document, root); root.P4Dismiss.watchDialogs(root.document); }
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  function create(document, window) {
    const entries = [], scopes = new Set(), watched = new WeakSet(), frames = new WeakSet();
    let order = 0, press = null;
    function inside(node, event) {
      if (event.frame) return event.frame === node || !!node.contains?.(event.frame);
      const path = event.composedPath?.() || [], target = path[0] || event.target;
      if (path.includes(node) || node.contains?.(target)) {
        // A modal backdrop targets the dialog, so also check its actual border.
        if (target !== node || node.tagName !== 'DIALOG') return true;
      }
      const box = node.getBoundingClientRect?.();
      return !!box && Number.isFinite(event.clientX) && Number.isFinite(event.clientY) && event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    }
    function opened(entry) {
      const value = entry.element.isConnected !== false && !!entry.isOpen();
      if (value && !entry.wasOpen) entry.order = ++order;
      entry.wasOpen = value; return value;
    }
    function current() {
      // Native popovers dismiss themselves; leave their underlying drawer alone.
      if ([...scopes].some((scope) => scope.querySelector?.(':popover-open'))) return null;
      return entries.filter(opened).sort((a, b) => b.priority - a.priority || b.order - a.order)[0] || null;
    }
    function outside(entry, event) { return !entry.ignore.some((node) => node && inside(node, event)) && !inside(entry.element, event); }
    function down(event) {
      press = null; if (event.isPrimary === false || event.button !== undefined && event.button !== 0) return;
      const entry = current();
      if (entry && outside(entry, event)) press = {entry, id: event.pointerId, order: entry.order};
    }
    function up(event) {
      const previous = press; press = null;
      if (!previous || event.isPrimary === false || event.button !== undefined && event.button !== 0 || event.pointerId !== previous.id) return;
      const entry = current();
      if (entry === previous.entry && entry.order === previous.order && outside(entry, event)) entry.close();
    }
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', () => { press = null; }, true);
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const entry = current(); if (entry?.escape) { event.preventDefault(); entry.close(); }
    });
    function closeDialog(element) {
      // cancel runs synchronously: Voice revokes command consent and Record
      // stops pending capture before a worker can publish a late result.
      if (element.requestClose) element.requestClose();
      else if (!element.dispatchEvent || !window.Event || element.dispatchEvent(new window.Event('cancel', {cancelable: true}))) element.close();
    }
    function bind(element, {isOpen = () => element.open, close = () => closeDialog(element), ignore = [], escape = false, priority = 1} = {}) {
      const entry = {element, isOpen, close, ignore, escape, priority, wasOpen: false, order: 0}; entries.push(entry); opened(entry);
      element.addEventListener?.('close', () => { entry.wasOpen = false; if (press?.entry === entry) press = null; });
      return () => { const index = entries.indexOf(entry); if (index >= 0) entries.splice(index, 1); if (press?.entry === entry) press = null; };
    }
    function watchDialogs(scope, {filter = () => true} = {}) {
      if (!scope || watched.has(scope)) return; watched.add(scope); scopes.add(scope);
      const scan = () => {
        for (const element of scope.querySelectorAll('dialog')) {
          if (watched.has(element)) continue; watched.add(element);
          bind(element, {priority: 3, isOpen: () => element.open && !element.closest?.('[hidden]') && filter(element)});
        }
        entries.forEach(opened);
      };
      scan();
      if (window.MutationObserver) new window.MutationObserver(scan).observe(scope, {subtree: true, childList: true, attributes: true, attributeFilter: ['open']});
    }
    function watchFrame(frame) {
      if (!frame || frames.has(frame)) return; frames.add(frame); let child = null;
      const connect = () => {
        try {
          child = frame.contentWindow; const inner = frame.contentDocument;
          if (!inner) { child = null; return; }
          if (watched.has(inner)) return; watched.add(inner);
          const forwarded = (event) => ({frame, pointerId: event.pointerId, button: event.button, isPrimary: event.isPrimary});
          inner.addEventListener('pointerdown', (event) => down(forwarded(event)), true);
          inner.addEventListener('pointerup', (event) => up(forwarded(event)), true);
          inner.addEventListener('pointercancel', () => { press = null; }, true);
        } catch (_) { child = null; }
      };
      bind(frame, {
        isOpen: () => {
          // A cached WindowProxy can become cross-origin before its next load
          // event. Guard every access, not only the initial attachment.
          try { return frame.isConnected !== false && !frame.closest?.('[hidden]') && !!child?.P4CameraPopups?.isOpen(); }
          catch (_) { return false; }
        },
        close: () => {
          try { if (frame.isConnected !== false) child?.P4CameraPopups?.close(); }
          catch (_) { /* A navigating/disconnected frame owns no live popup. */ }
        }
      });
      frame.addEventListener('load', connect); connect();
    }
    return {bind, watchDialogs, watchFrame};
  }
  return {create};
});
