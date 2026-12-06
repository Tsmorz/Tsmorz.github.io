(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.P4VoiceNotes = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const MAX_NOTES = 100000, MAX_TRANSCRIPT = 10000, MAX_RECENT = 256;
  const COMMANDS = new Map([
    ...['view', 'camera', 'controllers', 'updates'].flatMap((tab) => [tab, `open ${tab}`, `show ${tab}`, `go to ${tab}`].map((phrase) => [phrase, {type: 'tab', tab}])),
    ...['cameras', 'open cameras', 'show cameras', 'go to cameras'].map((phrase) => [phrase, {type: 'tab', tab: 'camera'}]),
    ['full screen', {type: 'fullscreen'}], ['fullscreen', {type: 'fullscreen'}], ['enter full screen', {type: 'fullscreen'}],
    ['exit full screen', {type: 'exit-fullscreen'}], ['exit fullscreen', {type: 'exit-fullscreen'}],
    ['show devices', {type: 'devices', open: true}], ['hide devices', {type: 'devices', open: false}],
    ['stop video', {type: 'stop-video'}], ['stop preview', {type: 'stop-video'}],
  ]);
  function parseCommand(text) {
    if (typeof text !== 'string' || text.length > 200) return null;
    const phrase = text.trim().toLowerCase().replace(/[.!?]+$/, '').replace(/\s+/g, ' ');
    const command = COMMANDS.get(phrase);
    return command ? {...command} : null;
  }
  function validCommand(command) {
    return !!command && [...COMMANDS.values()].some((known) => known.type === command.type && known.tab === command.tab && known.open === command.open);
  }
  class NotesStore {
    constructor({storage, key = 'p4ir-voice-notes-v1'} = {}) {
      this.storage = storage; this.key = key; this.text = ''; this.saved = false;
      try {
        const stored = storage?.getItem(key);
        if (stored) {
          const value = JSON.parse(stored);
          if (value?.version === 1 && typeof value.text === 'string') this.text = value.text.slice(0, MAX_NOTES);
        }
        this.saved = !!storage;
      } catch (_) {}
    }
    set(text) {
      if (typeof text !== 'string') throw new Error('Notes must contain text.');
      const truncated = text.length > MAX_NOTES;
      this.text = text.slice(0, MAX_NOTES); this.saved = false;
      try { this.storage?.setItem(this.key, JSON.stringify({version: 1, text: this.text})); this.saved = !!this.storage; } catch (_) {}
      return {text: this.text, saved: this.saved, truncated};
    }
    append(text, {partial = false, name = ''} = {}) {
      const prefix = partial ? `[Partial audio${name ? ' · ' + name.slice(0, 64) : ''}] ` : '';
      return this.set([this.text.trimEnd(), prefix + text.trim()].filter(Boolean).join('\n\n'));
    }
  }
  function transcript(value) {
    if (!value || value.engine !== 'whisper' || !['controller', 'computer', 'camera'].includes(value.source?.kind) || typeof value.text !== 'string' || !value.text.trim() || value.text.length > MAX_TRANSCRIPT || !Number.isSafeInteger(value.lostSamples) || value.lostSamples < 0) return null;
    const computer = value.source.kind === 'computer';
    if (computer && (value.source.key !== 'computer:default' || value.source.boardId)) return null;
    if (value.source.kind === 'camera') { const found = /^camera:([0-9a-f]{12}):native$/.exec(value.source.key || ''); if (!found || found[1] !== value.source.boardId) return null; }
    const id = typeof value.id === 'string' ? value.id : Number.isSafeInteger(value.id) && value.id >= 0 ? String(value.id) : '';
    const sourceId = typeof value.source.key === 'string' && value.source.key || typeof value.source.boardId === 'string' && value.source.boardId;
    if (!id || id.length > 128 || !sourceId || sourceId.length > 128) return null;
    if (value.intent !== undefined && (!value.intent || !['notes', 'commands'].includes(value.intent.mode) || typeof value.intent.enabled !== 'boolean' || value.intent.generation !== undefined && (!Number.isSafeInteger(value.intent.generation) || value.intent.generation < 0))) return null;
    return {id, sourceId, sourceKind: value.source.kind, intent: value.intent ? {mode: value.intent.mode, enabled: value.intent.enabled, ...(value.intent.generation === undefined ? {} : {generation: value.intent.generation})} : null, text: value.text.trim(), partial: value.lostSamples > 0 || value.incomplete === true, name: computer ? 'Computer microphone' : typeof value.source.name === 'string' ? value.source.name.slice(0, 64) : 'Controller'};
  }
  class ControllerTranscripts {
    constructor({notes, onCommand = () => {}, commandsOnly = false}) {
      this.notes = notes; this.onCommand = onCommand; this.enabled = false; this.commandsOnly = commandsOnly; this.mode = commandsOnly ? 'commands' : 'notes'; this.generation = 0; this.recent = new Set(); this.order = [];
    }
    setEnabled(enabled) { this.enabled = enabled === true; }
    setGeneration(generation) { if (!Number.isSafeInteger(generation) || generation < 0) throw new Error('Invalid command consent generation.'); this.generation = generation; }
    setMode(mode) { if (!['notes', 'commands'].includes(mode)) throw new Error('Choose Notes or Commands.'); this.mode = mode; }
    receive(value) {
      if (!this.enabled) return {kind: 'ignored'};
      const take = transcript(value);
      if (!take) return {kind: 'blocked', message: 'The transcript was incomplete or unsupported.'};
      if (take.intent?.enabled === false) return {kind: 'ignored'};
      if (this.commandsOnly && (!take.intent || take.intent.mode !== 'commands' || take.intent.generation !== this.generation)) return {kind: 'blocked', message: 'This take was not armed for the current spoken-command session. No command was run.'};
      const key = JSON.stringify([take.sourceId, take.id]);
      if (this.recent.has(key)) return {kind: 'duplicate'};
      this.recent.add(key); this.order.push(key);
      if (this.order.length > MAX_RECENT) this.recent.delete(this.order.shift());
      const destination = take.intent?.mode || this.mode;
      if (destination === 'notes') {
        const result = this.notes.append(take.text, take);
        return {kind: 'notes', partial: take.partial, name: take.name, ...result};
      }
      if (this.mode !== 'commands') return {kind: 'blocked', message: 'This take was recorded for Commands. No command was run after changing modes.'};
      if (take.partial) return {kind: 'blocked', partial: true, message: 'Partial audio: review the transcript. No command was run.'};
      const command = parseCommand(take.text);
      if (!command) return {kind: 'blocked', message: 'That phrase is not a page command. No action was taken.'};
      this.onCommand(command, take);
      return {kind: 'command', command, name: take.name};
    }
  }
  class SpeechDeviceChoice {
    constructor({fallbackKey = ''} = {}) { this.devices = []; this.selected = ''; this.fallbackKey = fallbackKey; }
    update(devices) {
      const seen = new Set();
      this.devices = (Array.isArray(devices) ? devices : []).filter((device) => {
        if (!device || typeof device.key !== 'string' || !device.key || device.key.length > 128 || typeof device.available !== 'boolean' || seen.has(device.key)) return false;
        seen.add(device.key); return true;
      }).map((device) => ({key: device.key, name: typeof device.name === 'string' ? device.name.slice(0, 64) : 'Controller', available: device.available, reason: typeof device.reason === 'string' ? device.reason.slice(0, 200) : ''}));
      const ready = this.devices.filter((device) => device.available);
      const microphones = ready.filter((device) => device.key !== this.fallbackKey), fallback = ready.find((device) => device.key === this.fallbackKey);
      if (!this.devices.some((device) => device.key === this.selected)) this.selected = microphones.length === 1 ? microphones[0].key : fallback?.key || '';
      return this.selected;
    }
    choose(key) { this.selected = this.devices.some((device) => device.key === key && device.available) ? key : ''; return this.selected; }
  }
  return {MAX_NOTES, MAX_TRANSCRIPT, MAX_RECENT, parseCommand, validCommand, NotesStore, ControllerTranscripts, SpeechDeviceChoice, transcript};
});
