// Real rendered IR input, estimator diagnostics, a gated bad measurement and optical dropout.
// task shot -- /tag-tracker/ --eval-file script/tag-tracker/filter-health-browser.js
(async () => {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const assert = (ok, message) => { if (!ok) throw Error(message); };
  const until = async (fn, message, timeout = 20000) => { const end = performance.now() + timeout; while (!fn()) { if (performance.now() > end) throw Error(message); await sleep(40); } };
  document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close()); stop(true); setMode('track');
  const realCamera = navigator.mediaDevices.getUserMedia;
  navigator.mediaDevices.getUserMedia = async () => { throw Error('Filter health fixture must not open a physical camera'); };
  S.settings.pose = 'filtered'; S.settings.irShape = 'rigid'; S.settings.irDiameter = .08; S.settings.irLeds = 14; S.settings.irDemoImu = true;
  await listCameras(); await setMarkerTracking('ir'); await until(() => S.ready, 'detector becomes ready'); $('irDemo').click();
  await until(() => S.demo?.ir && S.cams.length === 3 && S.filters.get(0)?.diagnostics?.(performance.now() / 1000).accepted >= 12, 'real synthetic LED pixels produce estimator diagnostics');
  const panel = $('filterHealth'); panel.open = true; FHUI.key = 0; renderFilterHealth();
  const first = FHUI.snapshot;
  assert(first.covarianceValid && first.positionStdM.every(Number.isFinite) && first.rotationStdRad.every(Number.isFinite), 'filter uncertainty comes from a valid live covariance');
  assert(first.trace.length > 0 && first.trace.some(event => Number.isFinite(event.nisPerDof)), 'actual innovations populate the diagnostic history');
  assert($('filterHealthPosition').textContent.includes('mm') && $('filterHealthRotation').textContent.includes('°'), 'position and rotation uncertainty have explicit units');
  assert($('filterHealthChannels').querySelector('[data-channel="position"]') && $('filterHealthChannels').querySelector('[data-channel="imuRate"]'), 'optical and IMU measurements have separate readouts');
  for (const mode of ['nis', 'position', 'rotation']) { $('filterHealthPlotMode').value = mode; renderFilterHealth(); assert($('filterHealthPlot').width > 0, 'each diagnostic history mode renders'); }
  $('filterHealthPlotMode').value = 'nis';
  const ready = S.ready; S.ready = false; await sleep(200);
  const filter = S.filters.get(0), before = filter.diagnostics(performance.now() / 1000), state = filter.pose(), time = filter.x.time + .001;
  const bad = filter.updatePosition(time, { t: state.t.map(value => value + 10), cov: [[1e-6, 0, 0], [0, 1e-6, 0], [0, 0, 1e-6]] });
  assert(bad?.rejected, 'a ten-metre optical outlier is actually rejected by the estimator');
  renderFilterHealth(); const rejected = FHUI.snapshot;
  assert(rejected.rejected > before.rejected && rejected.trace.some(event => !event.accepted && event.channel === 'position'), 'rejected measurements remain in counters and history');
  const csv = filterHealthCSV(rejected);
  assert(csv.startsWith('time_s,channel,accepted,nis,dof,nis_per_dof') && csv.includes('"position",false'), 'recent metrics CSV retains rejected measurement provenance');
  assert($('filterHealthCounts').textContent === rejected.accepted + ' / ' + rejected.rejected, 'readout counts match the actual filter');
  await sleep(650); renderFilterHealth();
  assert(FHUI.snapshot.opticalAge > .5 && ['stale', 'degraded'].includes(FHUI.snapshot.status), 'optical dropout ages the filter health instead of reporting a settled live track');
  S.settings.pose = 'raw'; renderFilterHealth(); assert(FHUI.snapshot === null && $('filterHealthState').textContent.includes(TASK_DATA.filter_health.bypass), 'Raw mode clearly bypasses the Kalman diagnostics');
  S.settings.pose = 'filtered'; S.ready = ready;
  await until(() => S.filters.get(0)?.diagnostics(performance.now() / 1000).opticalAge < .2, 'optical updates recover after the diagnostic dropout');
  renderFilterHealth();
  assert(document.documentElement.scrollWidth <= innerWidth + 1, 'filter controls fit the viewport');
  panel.scrollIntoView({ block: 'start' }); scrollBy(0, -document.querySelector('.topbar').getBoundingClientRect().height - 12); navigator.mediaDevices.getUserMedia = realCamera;
  return { passed: true, viewport: [innerWidth, innerHeight], accepted: first.accepted, rejectedAfterOutlier: rejected.rejected, covarianceValid: first.covarianceValid, channels: Object.keys(first.channels), history: first.trace.length, csvRows: csv.trim().split('\n').length - 1, state: FHUI.snapshot.status };
})()
