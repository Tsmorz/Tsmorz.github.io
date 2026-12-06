(function () {
  'use strict';
  const api = window.P4VoiceNotes, $ = (id) => document.getElementById(id), openButton = $('voiceOpen');
  if (!api || !openButton) return;
  let storage; try { storage = localStorage; } catch (_) {}
  const notes = new api.NotesStore({storage}), dialog = document.createElement('dialog');
  dialog.id = 'voiceDialog'; dialog.className = 'voice-dialog'; dialog.setAttribute('aria-labelledby', 'voiceHeading');
  dialog.innerHTML = `<div class="voice-heading"><div><p class="eyebrow">WORDS + ACTIONS</p><h2 id="voiceHeading">Voice &amp; notes</h2></div><button type="button" class="button quiet" id="voiceClose">Done</button></div>
    <div class="voice-toolbar"><div class="voice-tabs" role="tablist" aria-label="Voice mode"><button type="button" role="tab" id="voiceNotesTab" aria-selected="true" aria-controls="voiceNotesPane">Notes</button><button type="button" role="tab" id="voiceCommandsTab" aria-selected="false" aria-controls="voiceCommandsPane" tabindex="-1">Commands</button></div><label for="voiceSource">Input<select id="voiceSource"><option value="controller">Whisper · microphones</option><option value="external">Typing / pasted text</option></select></label></div>
    <div class="voice-controller-input" id="voiceControllerInput"><div class="voice-controller-controls"><label for="voiceControllerDevice">Microphone<select id="voiceControllerDevice"><option value="">Checking microphones…</option></select></label><button type="button" class="button primary" id="voiceTalk" disabled>Talk</button><button type="button" class="button quiet" id="voiceControllerSpeech">Connect controller</button></div><p id="voiceSpeechStatus" role="status">Open this panel to choose a microphone.</p><label class="voice-optin"><input id="voiceReceive" type="checkbox">Receive completed transcripts</label><p>Whisper runs on this computer. Use its default microphone, a camera relay, or Bluetooth. Computer microphone access begins when you press Talk. Controller IMU transmission pauses while its microphone is recorded.</p></div>
    <section id="voiceNotesPane" role="tabpanel" aria-labelledby="voiceNotesTab"><label class="voice-editor-label" for="voiceNotes">Notes</label><textarea id="voiceNotes" maxlength="100000" spellcheck="true" placeholder="Press Talk and dictate a note, or write here."></textarea><div class="voice-note-footer"><span id="voiceSaved"></span><span id="voiceCount"></span><button type="button" class="button quiet" id="voiceCopy">Copy</button><button type="button" class="button quiet" id="voiceExport">Export .txt</button></div></section>
    <section id="voiceCommandsPane" role="tabpanel" aria-labelledby="voiceCommandsTab" hidden><label class="voice-editor-label" for="voiceCommand">Page command</label><div class="voice-command-line"><textarea id="voiceCommand" maxlength="200" rows="2" placeholder="For example: open View"></textarea><button type="button" class="button primary" id="voiceRun" disabled>Run command</button></div><p class="voice-command-list">Open View, Camera, Controllers or Updates · full screen / exit full screen · show / hide devices · stop video</p><p class="voice-command-note">Typed commands run after you press Run command. Opted-in speech commands run when a complete transcript arrives.</p></section>
    <p id="voiceLastTranscript" class="voice-last" hidden></p><p id="voiceStatus" class="voice-status" role="status">Notes stay in this browser. Whisper loads when you press Talk.</p>`;
  document.body.append(dialog);
  function status(text, bad = false) { $('voiceStatus').textContent = text; $('voiceStatus').classList.toggle('bad', bad); }
  function renderNotes() {
    const editor = $('voiceNotes'), start = editor.selectionStart, end = editor.selectionEnd, wasEnd = start === editor.value.length && end === start;
    if (editor.value !== notes.text) { editor.value = notes.text; editor.setSelectionRange(wasEnd ? notes.text.length : Math.min(start, notes.text.length), wasEnd ? notes.text.length : Math.min(end, notes.text.length)); }
    $('voiceSaved').textContent = notes.saved ? 'Saved in this browser' : 'In this tab · export to keep';
    $('voiceSaved').classList.toggle('unsaved', !notes.saved);
    $('voiceCount').textContent = `${notes.text.length.toLocaleString()} / ${api.MAX_NOTES.toLocaleString()}`;
    $('voiceCopy').disabled = $('voiceExport').disabled = !notes.text;
  }
  function send(command, source) { window.dispatchEvent(new CustomEvent('p4-voice-command', {detail: {command, source}})); }
  const input = new api.ControllerTranscripts({notes, onCommand: (command, take) => send(command, {kind: take.sourceKind, name: take.name})});
  const sharedAudio = window.P4AudioSources;
  const computer = sharedAudio?.computer || (window.P4ComputerAudio ? new window.P4ComputerAudio.Source() : null);
  const devices = new api.SpeechDeviceChoice({fallbackKey: window.P4ComputerAudio?.KEY});
  let speechMount = null, speechReady = false, speechError = '', speechBusy = false, speechAction = '', speechActionEpoch = 0, speechTimer = null, devicesSignature = '';
  const speech = () => window.P4NrfWorkspace;
  function modeLocked(state = speech()?.speechState?.() || {}) { return speechBusy || !!(state.starting || state.listening || state.stopping || state.transcribing || ['loading', 'transcribing'].includes(state.phase)); }
  function pollSpeech() {
    clearTimeout(speechTimer);
    let state = speechReady ? speech()?.speechState?.() || {} : {};
    for (const id of ['voiceNotesTab', 'voiceCommandsTab']) $(id).disabled = modeLocked(state);
    if (!dialog.open || $('voiceSource').value !== 'controller') return;
    const taking = !!(state.listening || state.starting || state.stopping), working = !!state.transcribing || ['loading', 'transcribing'].includes(state.phase);
    const available = speechReady ? sharedAudio ? sharedAudio.devices().filter((device) => device.key !== 'none') : [...(speech()?.speechDevices?.() || []), ...(window.P4CameraAudioWorkspace?.devices?.() || []), ...(computer ? [computer.device({busy: taking || working})] : [])] : [];
    if (speechReady) void window.P4CameraAudioWorkspace?.refresh?.();
    devices.update(available);
    if (sharedAudio) devices.selected = sharedAudio.selected();
    if (!taking && !working && state.errorBoardKey && state.errorBoardKey !== devices.selected) state = {...state, message: '', error: null};
    const signature = JSON.stringify(devices.devices);
    if (signature !== devicesSignature) {
      devicesSignature = signature;
      const picker = $('voiceControllerDevice'); picker.replaceChildren(new Option(devices.devices.length ? 'Choose a microphone…' : 'No microphone available', ''));
      for (const device of devices.devices) { const option = new Option(device.name + (device.available ? '' : ` · ${device.reason || 'busy'}`), device.key); option.disabled = !device.available; picker.add(option); }
    }
    $('voiceControllerDevice').value = devices.selected;
    $('voiceControllerDevice').disabled = speechBusy || taking || !!sharedAudio?.locked;
    $('voiceTalk').textContent = state.stopping ? 'Stopping…' : taking ? 'Stop' : state.phase === 'loading' ? 'Loading Whisper…' : working ? 'Transcribing…' : 'Talk';
    $('voiceTalk').setAttribute('aria-pressed', String(taking));
    $('voiceTalk').disabled = taking ? state.stopping || speechAction === 'stopping' : speechBusy || !!sharedAudio?.locked || !speechReady || !devices.devices.some((device) => device.key === devices.selected && device.available) || working;
    const unavailable = available.find((device) => device.available !== true)?.reason;
    const computerReady = speechReady && devices.selected === computer?.key && !taking && !working && !state.error;
    $('voiceSpeechStatus').textContent = speechError || (computerReady ? 'Press Talk, speak, then Stop. The first take downloads Whisper.' : state.message) || (!speechReady ? 'Loading speech controls…' : !devices.devices.some((device) => device.available) ? unavailable || 'Connect a microphone to dictate.' : !devices.selected ? 'Choose a microphone to dictate through.' : 'Press Talk, speak, then Stop. The first take downloads Whisper.');
    $('voiceSpeechStatus').classList.toggle('bad', !!(speechError || state.error));
    speechTimer = setTimeout(pollSpeech, 250);
  }
  async function ensureSpeech() {
    if (speechReady) return;
    if (!speechMount) speechMount = (async () => {
      if (!speech()?.mount) throw new Error('Whisper speech is unavailable in this page.');
      await speech().mount($('nrfApp'));
      if (!speech().speechDevices || !speech().speechState || !speech().startSpeech || !speech().stopSpeech || computer && !speech().startComputerSpeech) throw new Error('Refresh the page to load speech support.');
      speechReady = true; speechError = '';
    })();
    try { await speechMount; } catch (error) { speechError = error.message; }
  }
  async function openSpeechInput() {
    pollSpeech(); await ensureSpeech(); pollSpeech();
  }
  async function execute(command) {
    if (!api.validCommand(command)) throw new Error('That page command is not supported.');
    const tabs = {view: 'workspaceTab', camera: 'cameraToolsTab', controllers: 'nrfTab', updates: 'updatesTab'};
    if (command.type === 'tab') $(tabs[command.tab]).click();
    else if (command.type === 'devices') { $('workspaceTab').click(); window.P4Workspace?.showDevices?.(command.open); }
    else if (command.type === 'stop-video') window.P4Workspace?.stopWebcam?.();
    else if (command.type === 'exit-fullscreen') { if (document.fullscreenElement) await document.exitFullscreen(); }
    else if (command.type === 'fullscreen') {
      const state = window.P4Workspace?.previewSessions?.();
      if (!state?.connections().some((c) => c.phase === 'live')) throw new Error('Connect a webcam before opening full screen.');
      $('workspaceTab').click();
      const target = window.P4Workspace.previewMode() === 'stereo' ? $('previewStage') : $('viewfinder');
      if (!target.requestFullscreen) throw new Error('This browser does not support full screen.');
      try { await target.requestFullscreen(); }
      catch (_) { throw new Error('The browser needs a click for full screen. Use Full screen in View.'); }
    }
  }
  window.addEventListener('p4-voice-command', (event) => {
    const command = event.detail?.command;
    if (!api.validCommand(command)) return status('That page command is not supported. No action was taken.', true);
    // Close the modal before changing the underlying view or requesting full screen.
    if (dialog.open) closeVoice();
    void execute(command).then(() => status('Page command completed.')).catch((error) => { if (!dialog.open) dialog.showModal(); status(error.message, true); });
  });
  function mode(name, focus = true) {
    if (name !== input.mode && modeLocked()) { status('Finish the current take before switching between Notes and Commands.'); return; }
    input.setMode(name);
    for (const [key, pane] of [['notes', 'Notes'], ['commands', 'Commands']]) {
      const active = name === key; $(`voice${pane}Tab`).setAttribute('aria-selected', String(active)); $(`voice${pane}Tab`).tabIndex = active ? 0 : -1; $(`voice${pane}Pane`).hidden = !active;
    }
    if (focus && dialog.open) $(name === 'notes' ? 'voiceNotes' : 'voiceCommand').focus();
    if (input.enabled) enabled();
  }
  function enabled() {
    const active = $('voiceSource').value === 'controller' && $('voiceReceive').checked;
    input.setEnabled(active); openButton.classList.toggle('input-enabled', active); openButton.setAttribute('aria-label', active ? 'Voice & notes, speech input enabled' : 'Voice & notes');
    status(active ? `Receiving transcripts as ${input.mode === 'notes' ? 'notes' : 'page commands'}.` : 'Transcript input is off. Press Talk to dictate or type directly.');
  }
  function stopCapture() {
    const state = speech()?.speechState?.() || {};
    if (!(state.starting || state.listening || state.stopping)) return;
    void Promise.resolve(speech()?.stopSpeech?.()).catch((error) => { speechError = error.message; status(error.message, true); }).finally(pollSpeech);
  }
  function closeVoice() { clearTimeout(speechTimer); stopCapture(); if (dialog.open) dialog.close(); }
  $('voiceSource').addEventListener('change', () => { const controller = $('voiceSource').value === 'controller'; $('voiceControllerInput').hidden = !controller; $('voiceReceive').checked = false; speechError = ''; enabled(); clearTimeout(speechTimer); if (controller) void openSpeechInput(); else { stopCapture(); pollSpeech(); } });
  $('voiceReceive').addEventListener('change', enabled);
  $('voiceControllerDevice').addEventListener('change', () => { if (sharedAudio) sharedAudio.choose($('voiceControllerDevice').value); else devices.choose($('voiceControllerDevice').value); speechError = ''; pollSpeech(); });
  window.addEventListener('p4-audio-selectionchange', () => { if (dialog.open) pollSpeech(); });
  $('voiceTalk').addEventListener('click', async () => {
    const state = speech()?.speechState?.() || {}, stopping = !!(state.listening || state.starting || state.stopping), wasEnabled = input.enabled;
    if (speechAction === 'stopping' || speechBusy && !stopping) return;
    const epoch = ++speechActionEpoch;
    speechBusy = true; speechAction = stopping ? 'stopping' : 'starting'; speechError = ''; pollSpeech();
    try {
      await ensureSpeech();
      if (!speechReady) throw new Error(speechError || 'Whisper speech is unavailable.');
      if (stopping) await speech().stopSpeech();
      else {
        if (!devices.selected) throw new Error('Choose an available microphone first.');
        $('voiceReceive').checked = true; enabled();
        const started = devices.selected === window.P4ComputerAudio?.KEY ? await speech().startComputerSpeech(computer) : devices.selected.startsWith('camera:') ? await window.P4CameraAudioWorkspace.start(devices.selected) : await speech().startSpeech(devices.selected);
        if (!started) { $('voiceReceive').checked = wasEnabled; enabled(); throw new Error(speech().speechState()?.message || 'The microphone could not start.'); }
      }
    } catch (error) { speechError = error.message; status(error.message, true); }
    finally { if (epoch === speechActionEpoch) { speechBusy = false; speechAction = ''; } pollSpeech(); }
  });
  window.addEventListener('p4-transcript', (event) => {
    const result = input.receive(event.detail);
    if (['ignored', 'duplicate'].includes(result.kind)) return;
    $('voiceLastTranscript').hidden = false;
    $('voiceLastTranscript').textContent = typeof event.detail?.text === 'string' ? event.detail.text.slice(0, api.MAX_TRANSCRIPT) : '';
    $('voiceLastTranscript').classList.toggle('partial', !!result.partial);
    if (result.kind === 'notes') { renderNotes(); status(result.truncated ? 'Notes reached their size limit. Export or edit them before adding more.' : result.partial ? 'Partial audio added to notes for review. Some words may be missing.' : `Added a note from ${result.name}.`, result.partial || result.truncated); }
    else if (result.kind === 'blocked') status(result.message, true);
  });
  $('voiceNotes').addEventListener('input', () => { const result = notes.set($('voiceNotes').value); renderNotes(); if (result.truncated) status('Notes reached their size limit. Export or edit them before adding more.', true); });
  $('voiceCommand').addEventListener('input', () => { $('voiceRun').disabled = !$('voiceCommand').value.trim(); });
  function run() { const command = api.parseCommand($('voiceCommand').value); if (!command) return status('Use one of the listed page commands. No action was taken.', true); send(command, {kind: 'external'}); }
  $('voiceRun').addEventListener('click', run);
  $('voiceCommand').addEventListener('keydown', (event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); run(); } });
  for (const [id, name] of [['voiceNotesTab', 'notes'], ['voiceCommandsTab', 'commands']]) {
    $(id).addEventListener('click', () => mode(name));
    $(id).addEventListener('keydown', (event) => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) { event.preventDefault(); const next = event.key === 'Home' ? 'notes' : event.key === 'End' ? 'commands' : name === 'notes' ? 'commands' : 'notes'; mode(next, false); $(next === 'notes' ? 'voiceNotesTab' : 'voiceCommandsTab').focus(); } });
  }
  $('voiceCopy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(notes.text); status('Notes copied.'); } catch (_) { $('voiceNotes').focus(); $('voiceNotes').select(); status('Copy was unavailable. The notes are selected for copying.', true); } });
  $('voiceExport').addEventListener('click', () => { const url = URL.createObjectURL(new Blob([notes.text], {type: 'text/plain;charset=utf-8'})), link = document.createElement('a'); link.href = url; link.download = 'ir-tracker-notes.txt'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); status('Notes exported.'); });
  $('voiceControllerSpeech').addEventListener('click', async () => { closeVoice(); $('nrfTab').click(); try { if (!window.P4NrfWorkspace?.openSpeech) throw new Error('Open Audio & speech in Controllers to use Talk.'); await window.P4NrfWorkspace.openSpeech(); } catch (error) { dialog.showModal(); status(error.message, true); } });
  $('voiceClose').addEventListener('click', closeVoice);
  function open(name = input.mode) { if (!dialog.open) dialog.showModal(); mode(name); renderNotes(); if ($('voiceSource').value === 'controller') void openSpeechInput(); }
  openButton.addEventListener('click', () => open());
  // close is queued by the browser. An earlier close can arrive after this
  // dialog has reopened and a new take has begun; it owns neither that take nor
  // the reopened panel's poll timer. Owned close actions stop synchronously.
  dialog.addEventListener('cancel', () => { clearTimeout(speechTimer); stopCapture(); });
  dialog.addEventListener('close', () => { if (!dialog.open) { clearTimeout(speechTimer); stopCapture(); } });
  window.addEventListener('pagehide', () => { input.setEnabled(false); clearTimeout(speechTimer); stopCapture(); void computer?.stopAudioStream(); });
  window.P4VoiceWorkspace = {open, notes: () => notes.text, audioBusy: () => modeLocked(), transcriptIntent: () => ({mode: input.mode, enabled: input.enabled})};
  renderNotes();
})();
