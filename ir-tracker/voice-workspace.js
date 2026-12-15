(function () {
  'use strict';
  const api = window.P4VoiceNotes, $ = (id) => document.getElementById(id), openButton = $('voiceOpen');
  if (!api || !openButton) return;
  const sharedAudio = window.P4AudioSources;
  const computer = sharedAudio?.computer || (window.P4ComputerAudio ? new window.P4ComputerAudio.Source() : null);
  const dialog = document.createElement('dialog');
  dialog.id = 'voiceDialog'; dialog.className = 'voice-dialog'; dialog.setAttribute('aria-labelledby', 'voiceHeading');
  dialog.innerHTML = `<div class="voice-heading"><h2 id="voiceHeading">Audio &amp; voice</h2><button type="button" class="button quiet" id="voiceClose">Done</button></div>
    <div class="voice-controller-input" id="voiceControllerInput"><div class="voice-controller-controls"><label for="voiceControllerDevice">Microphone<select id="voiceControllerDevice"><option value="none">No microphone</option></select></label><button type="button" class="button quiet" id="voiceControllerSpeech">Connect controller</button></div><p id="voiceAudioStatus" role="status">This source is shared with recordings in Cameras. Choose No microphone for video and tracking only.</p><p>Choosing a source does not start it. Controller microphone streaming pauses its IMU transmission.</p></div>
    <section class="voice-command-section" aria-labelledby="voiceCommandHeading"><h3 id="voiceCommandHeading">Page commands</h3><div class="voice-enable-row"><label class="voice-optin"><input id="voiceReceive" type="checkbox">Enable spoken page commands</label><button type="button" class="button primary" id="voiceTalk" disabled>Talk</button></div><p id="voiceSpeechStatus" role="status">Talk creates a transcript for review. Whisper loads on first use and runs on this computer.</p><label class="voice-editor-label" for="voiceCommand">Type or paste a command</label><div class="voice-command-line"><textarea id="voiceCommand" maxlength="200" rows="2" placeholder="For example: open Cameras"></textarea><button type="button" class="button primary" id="voiceRun" disabled>Run command</button></div><p class="voice-command-list">Open View, Cameras, Controllers or Updates · full screen / exit full screen · show / hide devices · stop video</p><p class="voice-command-note">Run command acts on the text above. Spoken commands run automatically only when enabled before the take; partial audio never runs a command.</p></section>
    <p id="voiceLastTranscript" class="voice-last" hidden></p><p id="voiceStatus" class="voice-status" role="status">Microphone access begins only when you press Talk or Record.</p>`;
  document.body.append(dialog);
  let generation = 0, selected = sharedAudio?.selected() || computer?.key || 'none';
  let speechMount = null, speechReady = false, speechError = '', speechBusy = false, speechAction = '', speechActionEpoch = 0, timer = null, signature = '';
  const speech = () => window.P4NrfWorkspace;
  const state = () => speech()?.speechState?.() || {};
  const input = new api.ControllerTranscripts({commandsOnly: true, onCommand: (command, take) => send(command, {kind: take.sourceKind, name: take.name})});
  function status(text, bad = false) { $('voiceStatus').textContent = text; $('voiceStatus').classList.toggle('bad', bad); }
  function send(command, source) { window.dispatchEvent(new CustomEvent('p4-voice-command', {detail: {command, source}})); }
  function locked(value = state()) { return speechBusy || !!(value.starting || value.listening || value.stopping || value.transcribing || ['loading', 'transcribing'].includes(value.phase)); }
  function captureActive(value = state()) { return !!(value.starting || value.listening || value.stopping) || speechAction === 'starting'; }
  function inventory() {
    if (sharedAudio) return sharedAudio.devices();
    return [{key: 'none', name: 'No microphone', available: true}, ...(speech()?.speechDevices?.() || []), ...(window.P4CameraAudioWorkspace?.devices?.() || []), ...(computer ? [computer.device()] : [])];
  }
  function poll() {
    clearTimeout(timer); if (!dialog.open) return;
    let value = state(); const taking = captureActive(value), working = !!value.transcribing || ['loading', 'transcribing'].includes(value.phase), devices = inventory();
    const next = JSON.stringify(devices);
    if (signature !== next) {
      signature = next; $('voiceControllerDevice').replaceChildren();
      for (const device of devices) { const option = new Option(device.name + (device.available ? '' : ` · ${device.reason || 'unavailable'}`), device.key); option.disabled = !device.available; $('voiceControllerDevice').add(option); }
    }
    if (sharedAudio) selected = sharedAudio.selected();
    const choice = devices.find((device) => device.key === selected);
    $('voiceControllerDevice').value = selected; $('voiceControllerDevice').disabled = locked(value) || !!sharedAudio?.locked;
    $('voiceAudioStatus').textContent = sharedAudio?.locked ? 'Finish the camera recording before changing microphones.' : 'Shared with recordings in Cameras. No microphone records video and tracking only.';
    if (!taking && !working && value.errorBoardKey && value.errorBoardKey !== selected) value = {...value, error: null, message: ''};
    $('voiceTalk').textContent = value.stopping || speechAction === 'stopping' ? 'Stopping…' : taking ? 'Stop' : value.phase === 'loading' ? 'Loading Whisper…' : working ? 'Transcribing…' : 'Talk';
    $('voiceTalk').setAttribute('aria-pressed', String(taking));
    $('voiceTalk').disabled = taking ? !!value.stopping || speechAction === 'stopping' : speechBusy || !!sharedAudio?.locked || working || !choice?.available || selected === 'none';
    const ready = selected === computer?.key && !taking && !working && !value.error;
    $('voiceSpeechStatus').textContent = speechError || (ready ? 'Press Talk, speak, then Stop. The first take downloads Whisper.' : value.message) || (selected === 'none' ? 'Choose a microphone to use Talk. Typed page commands still work.' : 'Talk creates a transcript for review. Enable spoken commands before Talk to run recognized commands automatically.');
    $('voiceSpeechStatus').classList.toggle('bad', !!(speechError || value.error));
    timer = setTimeout(poll, 250);
  }
  function consent() {
    ++generation; input.setGeneration(generation); input.setEnabled($('voiceReceive').checked);
    openButton.classList.toggle('input-enabled', input.enabled);
    openButton.setAttribute('aria-label', input.enabled ? 'Audio & voice, spoken commands enabled' : 'Audio & voice');
    status(input.enabled ? 'Complete recognized spoken commands will run automatically for new takes.' : 'Spoken commands are off. Talk can still produce text for review; Run command requires a click.');
  }
  function stopCapture() {
    const active = captureActive(); ++speechActionEpoch; speechBusy = false; speechAction = '';
    if (active) void Promise.resolve(speech()?.stopSpeech?.()).catch((error) => { speechError = error.message; }).finally(poll);
  }
  function optOut() { $('voiceReceive').checked = false; consent(); }
  function close() { clearTimeout(timer); optOut(); stopCapture(); if (dialog.open) dialog.close(); }
  function selectionChanged() {
    const next = sharedAudio?.selected() || selected;
    if (next !== selected) { selected = next; speechError = ''; optOut(); stopCapture(); }
    poll();
  }
  async function ensureSpeech() {
    if (speechReady) return;
    if (!speechMount) speechMount = (async () => {
      if (!speech()?.mount) throw new Error('Whisper speech is unavailable in this page.');
      await speech().mount($('nrfApp'));
      if (!speech().speechDevices || !speech().speechState || !speech().startSpeech || !speech().stopSpeech || computer && !speech().startComputerSpeech) throw new Error('Refresh the page to load speech support.');
      speechReady = true;
    })();
    await speechMount;
  }
  async function execute(command) {
    if (!api.validCommand(command)) throw new Error('That page command is not supported.');
    const tabs = {view: 'workspaceTab', camera: 'cameraToolsTab', controllers: 'nrfTab', updates: 'updatesTab'};
    if (command.type === 'tab') $(tabs[command.tab]).click();
    else if (command.type === 'devices') { $('workspaceTab').click(); window.P4Workspace?.showDevices?.(command.open); }
    else if (command.type === 'stop-video') window.P4Workspace?.stopWebcam?.();
    else if (command.type === 'exit-fullscreen') { if (document.fullscreenElement) await document.exitFullscreen(); }
    else if (command.type === 'fullscreen') {
      if (!window.P4Workspace?.previewSessions?.().connections().some((connection) => connection.phase === 'live')) throw new Error('Connect a webcam before opening full screen.');
      $('workspaceTab').click(); const target = window.P4Workspace.previewMode() === 'stereo' ? $('previewStage') : $('viewfinder');
      if (!target.requestFullscreen) throw new Error('This browser does not support full screen.');
      try { await target.requestFullscreen(); } catch (_) { throw new Error('Use Full screen in View to allow it.'); }
    }
  }
  window.addEventListener('p4-voice-command', (event) => {
    if (!api.validCommand(event.detail?.command)) return status('That page command is not supported. No action was taken.', true);
    if (dialog.open) close();
    void execute(event.detail.command).then(() => status('Page command completed.')).catch((error) => { if (!dialog.open) dialog.showModal(); status(error.message, true); });
  });
  $('voiceReceive').addEventListener('change', () => { consent(); if (!input.enabled) stopCapture(); poll(); });
  $('voiceControllerDevice').addEventListener('change', () => {
    const value = $('voiceControllerDevice').value;
    if (sharedAudio) { sharedAudio.choose(value); selectionChanged(); }
    else if (!locked() && inventory().some((device) => device.key === value && device.available)) { if (value !== selected) { selected = value; speechError = ''; optOut(); stopCapture(); } poll(); }
  });
  window.addEventListener('p4-audio-selectionchange', selectionChanged);
  window.addEventListener('p4-audio-sourceschange', poll);
  $('voiceTalk').addEventListener('click', async () => {
    if (speechAction === 'stopping') return;
    if (captureActive()) {
      const epoch = ++speechActionEpoch; speechBusy = true; speechAction = 'stopping'; poll();
      try { await speech()?.stopSpeech?.(); } catch (error) { speechError = error.message; }
      finally { if (epoch === speechActionEpoch) { speechBusy = false; speechAction = ''; } poll(); }
      return;
    }
    if (locked() || sharedAudio?.locked || selected === 'none') return;
    const epoch = ++speechActionEpoch, key = selected; speechBusy = true; speechAction = 'starting'; speechError = ''; poll();
    try {
      await ensureSpeech();
      if (epoch !== speechActionEpoch || !dialog.open) return;
      const choice = inventory().find((device) => device.key === key);
      if (!choice?.available || key !== selected) throw new Error('Choose an available microphone first.');
      const started = key === computer?.key ? await speech().startComputerSpeech(computer) : key.startsWith('camera:') ? await window.P4CameraAudioWorkspace.start(key) : await speech().startSpeech(key);
      if (epoch !== speechActionEpoch) return;
      if (!started) throw new Error(speech().speechState()?.message || 'The microphone could not start.');
    } catch (error) { if (epoch === speechActionEpoch) { speechError = error.message; status(error.message, true); } }
    finally { if (epoch === speechActionEpoch) { speechBusy = false; speechAction = ''; } poll(); }
  });
  window.addEventListener('p4-transcript', (event) => {
    const take = api.transcript(event.detail); if (!take) return;
    const result = input.receive(event.detail);
    if (result.kind === 'duplicate') return;
    $('voiceLastTranscript').hidden = false; $('voiceLastTranscript').textContent = (take.partial ? 'Partial audio · ' : '') + take.text;
    $('voiceLastTranscript').classList.toggle('partial', take.partial);
    if (result.kind === 'command') return;
    const currentTake = dialog.open && take.intent?.mode === 'commands' && take.intent.generation === generation;
    if (currentTake && !take.partial && take.text.length <= 200 && !$('voiceCommand').value.trim()) { $('voiceCommand').value = take.text; $('voiceRun').disabled = false; }
    status(result.kind === 'blocked' ? result.message : take.partial ? 'Partial audio: no command was run. Review the transcript and type a command if needed.' : 'Transcript ready for review. Use Run command to act on the text.', result.kind === 'blocked' || take.partial);
  });
  $('voiceCommand').addEventListener('input', () => { $('voiceRun').disabled = !$('voiceCommand').value.trim(); });
  function run() { const command = api.parseCommand($('voiceCommand').value); if (!command) return status('Use one of the listed page commands. No action was taken.', true); send(command, {kind: 'external'}); }
  $('voiceRun').addEventListener('click', run);
  $('voiceCommand').addEventListener('keydown', (event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); run(); } });
  $('voiceControllerSpeech').addEventListener('click', async () => { close(); $('nrfTab').click(); try { if (!speech()?.openSpeech) throw new Error('Open Audio & speech in Controllers to connect a microphone.'); await speech().openSpeech(); } catch (error) { dialog.showModal(); status(error.message, true); } });
  $('voiceClose').addEventListener('click', close);
  function open() {
    if (!dialog.open) dialog.showModal(); poll();
    void Promise.resolve(sharedAudio?.refresh?.() || window.P4CameraAudioWorkspace?.refresh?.()).catch((error) => { if (dialog.open) status(error.message, true); }).finally(poll);
  }
  openButton.addEventListener('click', open);
  dialog.addEventListener('cancel', () => { clearTimeout(timer); optOut(); stopCapture(); });
  dialog.addEventListener('close', () => { if (!dialog.open) { clearTimeout(timer); optOut(); stopCapture(); } });
  window.addEventListener('pagehide', () => { input.setEnabled(false); clearTimeout(timer); stopCapture(); });
  window.P4VoiceWorkspace = {open, audioBusy: () => locked(), transcriptIntent: () => ({mode: 'commands', enabled: input.enabled, generation})};
})();
