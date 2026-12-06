// Mixed VQF/capture setup controls: no devices, browser or hardware are needed.
const fs = require('fs'), path = require('path'), vm = require('vm');
module.exports = function ({ check }) {
  const source = fs.readFileSync(path.join(__dirname, '../../tag-tracker/app-ir.js'), 'utf8'), elements = {}, stopped = [], saved = [], centered = [], choosers = [];
  const capture = { id: 'ABCD', name: 'Raw <capture>', transport: 'capture', hapticSide: '-1', state: 'live', use: false };
  const ble = { id: 'ABCD', name: 'VQF BLE', transport: null, track: 2, use: true, state: 'live' };
  const esb = { id: 'ABCD', name: 'VQF ESB', transport: 'esb', track: 1, use: false, state: 'live' };
  const boards = [capture, ble, esb];
  const container = { html: '', rows: [], querySelectorAll() { return this.rows; } };
  Object.defineProperty(container, 'innerHTML', { get() { return this.html; }, set(html) {
    this.html = html;
    this.rows = [...html.matchAll(/data-ir-board="([^"]+)" data-ir-transport="([^"]+)"/g)].map(match => {
      const select = { value: '' }, zero = {}, use = match[2] === 'capture' ? null : {};
      return { dataset: { irBoard: match[1], irTransport: match[2] }, querySelector(selector) { return selector === '[data-ir-hand]' ? select : selector === '[data-ir-zero]' ? zero : selector === '[data-ir-use]' ? use : null; } };
    });
  } });
  const text = { hand: 'Object', unassigned: 'Not assigned', empty: 'Connect an IMU', use: 'Use IMU', capture_transport: 'Raw USB', vqf_transport_ble: 'VQF BLE', vqf_transport_serial: 'VQF USB', vqf_transport_esb: 'VQF ESB', vqf_neutral_set: 'Neutral set for {object}', vqf_neutral_help: 'Set neutral with fresh data', vqf_status: { unassigned: 'Assign object', disabled: 'Disabled', neutral: 'Set neutral', live: 'Fresh VQF', waiting: 'Waiting', stale: 'Stale', recenter: 'Recenter' } };
  const context = { S: { boards, settings: { irDemoImu: true }, ready: true }, TASK_DATA: { marker_tracking: { capture: text, names: ['Right', 'Left', 'Body'] }, link: { capture_zero: 'Set neutral' } },
    $: id => id === 'irCaptureBoards' ? container : elements[id] || (elements[id] = {}),
    escapeHtml: value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'),
    captureControlState: () => 'Capture ready', irVQFBoardStatus: b => ({ state: b.track === null ? 'unassigned' : !b.use ? 'disabled' : b.neutral ? 'live' : 'neutral' }),
    stopCaptureOrientation: b => stopped.push({ board: b, capture: true }), stopIRVQFOrientation: b => { stopped.push({ board: b, track: b.track }); b.neutral = false; },
    zeroCaptureOrientation: b => { centered.push(b); elements.ctlConnectionStatus.textContent = 'Capture centered'; }, zeroIRVQFOrientation: (b, id) => { centered.push(b); b.neutral = true; return b.use && b.track === id; },
    boardStore: { save: b => saved.push(b) }, renderBoards() {}, paintIRTracking() {}, document: { querySelectorAll: () => [] }, store: { set() {} },
    addBoard: async () => choosers.push('ble'), addSerialBoard: async () => choosers.push('serial'), addCaptureBoard: async () => choosers.push('capture'),
  };
  context.$('ctlConnectionStatus'); vm.createContext(context); vm.runInContext(source.slice(source.indexOf('let irCapturePainted=')), context);
  context.renderIRCapture(true);
  const row = key => container.rows.find(row => row.dataset.irBoard === key);
  check(container.rows.length === 3 && row('capture:ABCD') && row('ble:ABCD') && row('esb:ABCD'), 'IR setup keeps colliding board IDs separate by transport');
  check(container.html.includes('Raw &lt;capture&gt;') && /data-ir-transport="vqf"[\s\S]*?<option value="2">Body<\/option>/.test(container.html) && !/data-ir-transport="capture"[\s\S]*?<option value="2">[\s\S]*?data-ir-state/.test(container.html.split('data-ir-transport="vqf"')[0]), 'VQF offers the body marker while raw capture preserves its wrist-only mapping and escapes device names');
  const bleSelect = row('ble:ABCD').querySelector('[data-ir-hand]'); bleSelect.value = '0'; bleSelect.onchange();
  check(stopped[0].board === ble && stopped[0].track === 2 && ble.track === 0 && ble.use && capture.hapticSide === '-1' && esb.track === 1 && saved.includes(ble), 'reassigning a VQF object clears its old neutral before saving the shared track mapping without changing peers');
  const captureSelect = row('capture:ABCD').querySelector('[data-ir-hand]'); captureSelect.value = '1'; captureSelect.onchange();
  check(capture.hapticSide === '1' && ble.track === 0 && stopped.at(-1).board === capture, 'raw capture assignment retains its existing hand convention without changing a VQF board with the same ID');
  row('ble:ABCD').querySelector('[data-ir-zero]').onclick();
  check(centered.at(-1) === ble && ble.neutral && elements.irCaptureStatus.textContent === 'Neutral set for Right' && container.html.includes('Fresh VQF'), 'Set neutral explicitly centers the selected VQF object and displays fresh-stream status');
  const use = row('ble:ABCD').querySelector('[data-ir-use]'); use.checked = false; use.onchange();
  check(!ble.use && !ble.neutral && row('ble:ABCD').querySelector('[data-ir-zero]').disabled && container.html.includes('Disabled'), 'disabling VQF clears its neutral, holds fusion and disables the neutral button');
  row('capture:ABCD').querySelector('[data-ir-zero]').onclick(); check(centered.at(-1) === capture && elements.irCaptureStatus.textContent === 'Capture centered', 'the separate raw-capture neutral action remains functional');
  vm.runInContext(source.slice(source.indexOf('function initIRTracking()'), source.indexOf('function onIRSpheres(')), context); context.initIRTracking();
  check(['irVQFBleConnect', 'irVQFSerialConnect', 'irCaptureConnect'].every(id => typeof elements[id].onclick === 'function') && choosers.length === 0, 'all three transport buttons bind user-triggered connect actions without opening a device chooser during initialization');
};
if (require.main === module) { let failures = 0; module.exports({ check(ok, message) { console.log((ok ? '  ok   ' : '  FAIL ') + message); if (!ok) failures++; } }); process.exitCode = failures ? 1 : 0; }
