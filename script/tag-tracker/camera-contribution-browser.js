// Hold every numeric field steady while the number of contributing cameras changes.
(async () => {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const assert = (ok, message) => { if (!ok) throw Error(message); };
  const until = async (fn, message, timeout = 18000) => { const end = performance.now() + timeout; while (!fn()) { if (performance.now() > end) throw Error(message); await sleep(40); } };
  document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close()); stop(true); setMode('track');
  const realCamera = navigator.mediaDevices.getUserMedia;
  navigator.mediaDevices.getUserMedia = async () => { throw Error('Camera contribution fixture must not open a physical camera'); };
  await listCameras(); await setMarkerTracking('ir'); await until(() => S.ready, 'IR worker becomes ready'); $('irDemo').click();
  await until(() => S.cams.length === 3 && [0, 1, 2].every(id => S.tracks.get(id) && S.hist.latest(id)), 'three rendered IR objects acquire');
  const ready = S.ready; S.ready = false; await sleep(300);
  const originalTable = drawTable;
  drawTable = () => {};
  const samples = [0, 1, 2].map(id => ({ id, track: { ...S.tracks.get(id) }, pose: { ...S.hist.latest(id) } }));
  const box = $('nowRows').closest('.nowt'), card = $('nowCard'), first = samples[0].id;
  const round = value => Math.round(value * 100) / 100;
  const read = name => {
    const rect = card.getBoundingClientRect(), row = $('nowRows').querySelector(`tr[data-key="${first}"]`), table = box.querySelector('table');
    assert(row, 'readout remains populated with all pose fields fixed');
    return { name, cardTop: round(rect.top + scrollY), cardHeight: round(rect.height), documentHeight: document.documentElement.scrollHeight, scrollY, wrapperHeight: round(box.getBoundingClientRect().height), wrapperWidth: round(box.getBoundingClientRect().width), scrollWidth: box.scrollWidth, tableWidth: round(table.getBoundingClientRect().width), cells: [...row.cells].map(cell => ({ x: round(cell.getBoundingClientRect().x), width: round(cell.getBoundingClientRect().width) })) };
  };
  const paint = async (name, cams) => {
    const time = performance.now() / 1000;
    for (const { id, track, pose } of samples) { S.tracks.set(id, { ...track, wall: time, time, cams, views: cams.length }); S.hist.push(id, time, pose); }
    $('irStatus').textContent = TASK_DATA.marker_tracking.stereo.replace('{count}', cams.length);
    lastTable = 0; originalTable(); await sleep(40); return read(name);
  };
  try {
    card.scrollIntoView({ block: 'center' }); await sleep(50);
    const two = await paint('two-contributors', [1, 2]), three = await paint('three-contributors', [1, 2, 3]), restored = await paint('two-contributors-restored', [1, 2]);
    const result = { passed: true, viewport: [innerWidth, innerHeight], cameraSources: S.cams.length, two, three, restored, firstColumnDelta: round(three.cells[0].width - two.cells[0].width), tableWidthDelta: round(three.tableWidth - two.tableWidth), pageHeightDelta: three.documentHeight - two.documentHeight, cardHeightDelta: round(three.cardHeight - two.cardHeight) };
    window.cameraContributionFixture = result;
    assert(S.cams.length === 3, 'the source list remains fixed while contributing views change');
    assert(two.cardTop === three.cardTop && two.cardHeight === three.cardHeight && two.documentHeight === three.documentHeight && two.scrollY === three.scrollY, 'contributing camera count keeps page geometry and scroll stable');
    if (!window.CAMERA_CONTRIBUTION_BASELINE) assert(two.cells.every((cell, index) => Math.abs(cell.x - three.cells[index].x) <= 1 && Math.abs(cell.width - three.cells[index].width) <= 1), 'changing contributing views keeps numeric readout columns stable');
    return result;
  } finally {
    drawTable = originalTable; S.ready = ready; navigator.mediaDevices.getUserMedia = realCamera;
    $('nowCard').scrollIntoView({ block: 'center' });
  }
})()
