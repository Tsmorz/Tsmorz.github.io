// Read-only diagnostics for the estimator that drives each tracked object.
// Measurement counters and histories come from PoseFilter; rendering never updates it.
'use strict';
const FHUI = { key: null, timer: null, snapshot: null };
function filterHealthText(key, values = {}) {
  let text = TASK_DATA.filter_health[key] || key;
  for (const [name, value] of Object.entries(values)) text = text.replaceAll('{' + name + '}', String(value));
  return text;
}
function filterHealthNumber(value, digits = 2) { return Number.isFinite(value) ? value.toFixed(digits) : '—'; }
function filterHealthAge(value) { return Number.isFinite(value) ? value < 1 ? Math.max(0, value * 1000).toFixed(0) + ' ms' : value.toFixed(1) + ' s' : '—'; }
function filterHealthVector(vector, scale, unit) {
  return Array.isArray(vector) && vector.length === 3 && vector.every(Number.isFinite) ? vector.map((value, i) => 'xyz'[i] + ' ' + filterHealthNumber(value * scale, 1)).join(' · ') + ' ' + unit : '—';
}
function filterHealthLatest(diagnostic) {
  return Object.values(diagnostic.channels || {}).map(channel => channel.last).filter(Boolean).sort((a, b) => b.time - a.time);
}
function filterHealthResidual(event, channel) {
  const parts = [];
  if (Number.isFinite(event?.positionInnovationM)) parts.push(filterHealthNumber(event.positionInnovationM * 1000, 1) + ' mm');
  if (Number.isFinite(event?.rotationInnovationRad)) parts.push(filterHealthNumber(event.rotationInnovationRad * 180 / Math.PI, 1) + '°');
  if (parts.length) return parts.join(' · ');
  if (channel === 'position' && Number.isFinite(event?.innovationNorm)) return filterHealthNumber(event.innovationNorm * 1000, 1) + ' mm';
  if (['imuOrientation', 'imuTilt', 'markerOrientation'].includes(channel) && Number.isFinite(event?.innovationNorm)) return filterHealthNumber(event.innovationNorm * 180 / Math.PI, 1) + '°';
  if (channel === 'imuRate' && Number.isFinite(event?.innovationNorm)) return filterHealthNumber(event.innovationNorm * 180 / Math.PI, 1) + '°/s';
  if (channel === 'corners' && Number.isFinite(event?.whitenedFit)) return filterHealthText('corner_fit', { value: filterHealthNumber(event.whitenedFit) });
  return '—';
}
function filterHealthSource(diagnostic, track) {
  const freshFor = typeof S !== 'undefined' && S.settings.marker === 'ir' ? .1 : .5;
  const freshImu = Number.isFinite(diagnostic.imuAge) && diagnostic.imuAge < freshFor;
  const orientationChannels = diagnostic.orientationChannels || [];
  const opticalOrientation = track?.fusion ? track.fusion.opticalOrientationObserved : orientationChannels.some(channel => ['markerOrientation', 'pose', 'corners'].includes(channel));
  const source = freshImu ? opticalOrientation ? 'imu_optical' : 'imu_position' : 'optical_only';
  const details = [filterHealthText(source)];
  if (freshImu) {
    const imuSource = track?.fusion?.imuSource || track?.orientationSource || '';
    details.push(filterHealthText(track?.fusion?.simulated || track?.orientation?.simulated ? 'simulated' : imuSource.startsWith('vqf-imu:') ? 'vqf' : 'measured'));
    if (track?.fusion?.imuRateSource) details.push(filterHealthText(track.fusion.imuRateDerived ? 'derived_rate' : 'direct_gyro'));
  }
  const marker = diagnostic.channels?.markerOrientation?.last;
  if (marker?.accepted) details.push(filterHealthText('optical_orientation_age', { age: filterHealthAge(Math.max(0, performance.now() / 1000 - marker.time)) }));
  else if (!diagnostic.orientationObserved) details.push(filterHealthText('unobserved'));
  return details.join(' · ');
}
function renderFilterHealth(now = performance.now() / 1000) {
  const panel = $('filterHealth');
  if (!panel || S.tab !== 'track') return;
  const selector = $('filterHealthObject'), keys = [...new Set([...trackKeys(), ...S.filters.keys()])];
  const stamp = keys.map(key => String(key) + ':' + nameOf(key)).join('|');
  if (selector.dataset.stamp !== stamp) {
    selector.dataset.stamp = stamp;
    selector.innerHTML = keys.length ? keys.map(key => `<option value="${escapeHtml(String(key))}">${escapeHtml(nameOf(key))}</option>`).join('') : `<option value="">${escapeHtml(filterHealthText('no_object'))}</option>`;
  }
  if (!keys.includes(FHUI.key)) FHUI.key = keys.find(key => S.filters.has(key)) ?? keys[0] ?? null;
  selector.value = FHUI.key === null ? '' : String(FHUI.key);
  const filter = S.filters.get(FHUI.key), diagnostic = S.settings.pose === 'filtered' && filter?.diagnostics ? filter.diagnostics(now) : null;
  FHUI.snapshot = diagnostic;
  const state = diagnostic?.status || 'uninitialized';
  panel.dataset.state = state;
  const stateText = S.settings.pose !== 'filtered' ? filterHealthText('bypass') : diagnostic ? (TASK_DATA.filter_health.statuses[state] || state) : filterHealthText('waiting');
  const heading = (FHUI.key === null ? '' : nameOf(FHUI.key) + ' · ') + stateText;
  if ($('filterHealthState').textContent !== heading) $('filterHealthState').textContent = heading;
  $('filterHealthState').title = heading;
  $('filterHealthExport').disabled = !diagnostic?.trace?.length;
  if (!panel.open) return;
  const set = (id, value) => { $(id).textContent = value; };
  const latest = diagnostic ? filterHealthLatest(diagnostic) : [], lastNis = latest.find(event => Number.isFinite(event.nisPerDof) && event.dof > 0);
  set('filterHealthSource', diagnostic ? filterHealthSource(diagnostic, S.tracks.get(FHUI.key)) : stateText);
  set('filterHealthPosition', filterHealthVector(diagnostic?.positionStdM, 1000, 'mm'));
  set('filterHealthRotation', filterHealthVector(diagnostic?.rotationStdRad, 180 / Math.PI, '°'));
  set('filterHealthInnovation', lastNis ? filterHealthNumber(lastNis.nisPerDof) + ' · ' + filterHealthText('dof', { count: lastNis.dof }) + ' · ' + (TASK_DATA.filter_health.channels[lastNis.channel] || lastNis.channel) : '—');
  const convergence = diagnostic?.convergence;
  set('filterHealthConvergence', convergence ? [filterHealthText('stable_samples', { count: convergence.stableSamples, total: convergence.requiredSamples }), filterHealthText(convergence.positionSettled ? 'position_settled' : 'position_settling'), filterHealthText(!diagnostic.orientationObserved ? 'unobserved' : convergence.orientationSettled ? 'rotation_settled' : 'rotation_settling')].join(' · ') : '—');
  set('filterHealthOpticalAge', filterHealthAge(diagnostic?.opticalAge));
  set('filterHealthImuAge', filterHealthAge(diagnostic?.imuAge));
  set('filterHealthCounts', diagnostic ? diagnostic.accepted + ' / ' + diagnostic.rejected : '—');
  set('filterHealthRestarts', diagnostic ? diagnostic.restarts + (diagnostic.restartReason ? ' · ' + (TASK_DATA.filter_health.restart_reasons[diagnostic.restartReason] || diagnostic.restartReason) : '') : '—');
  set('filterHealthCovariance', diagnostic ? filterHealthText(diagnostic.status === 'uninitialized' ? 'unavailable' : diagnostic.covarianceValid ? 'covariance_valid' : 'covariance_invalid') : '—');
  $('filterHealthChannels').innerHTML = Object.entries(TASK_DATA.filter_health.channels).map(([channel, label]) => {
    const counter = diagnostic?.channels?.[channel], event = counter?.last;
    const hasNis = Number.isFinite(event?.nisPerDof) && event.dof > 0, nis = hasNis ? filterHealthNumber(event.nisPerDof) + ' (' + event.dof + ')' : '—';
    const tip = Number.isFinite(event?.gate) && event.dof > 0 ? filterHealthText('gate', { value: filterHealthNumber(event.gate / event.dof) }) : filterHealthText(hasNis ? 'nis_no_gate' : 'no_nis');
    const correctionTip = Number.isFinite(event?.correctionGate) ? filterHealthText('correction_gate', { value: filterHealthNumber(event.correctionGate) }) : '';
    return `<tr data-channel="${channel}"><td>${escapeHtml(label)}</td><td title="${escapeHtml(tip)}">${nis}</td><td>${escapeHtml(filterHealthResidual(event, channel))}</td><td title="${escapeHtml(correctionTip)}">${filterHealthNumber(event?.correctionEnergy)}</td><td>${counter?.accepted || 0} / ${counter?.rejected || 0}</td></tr>`;
  }).join('');
  drawFilterHealthPlot(diagnostic, now);
}
function drawFilterHealthPlot(diagnostic, now) {
  const canvas = $('filterHealthPlot'), width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width || !height) return;
  const dpr = Math.min(devicePixelRatio || 1, 3), pw = Math.round(width * dpr), ph = Math.round(height * dpr);
  if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
  const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, width, height);
  const styles = getComputedStyle(document.documentElement), color = key => styles.getPropertyValue('--' + key).trim();
  ctx.font = '10px Archivo, sans-serif'; ctx.lineWidth = 1;
  const mode = $('filterHealthPlotMode').value, left = 43, right = width - 12, top = 12, bottom = height - 28;
  const value = event => mode === 'nis' ? event.nisPerDof : mode === 'position' ? Number.isFinite(event.positionStdM) ? event.positionStdM * 1000 : NaN : Number.isFinite(event.rotationStdRad) ? event.rotationStdRad * 180 / Math.PI : NaN;
  const events = (diagnostic?.trace || []).filter(event => Number.isFinite(event.time) && Number.isFinite(value(event)) && value(event) >= 0).sort((a, b) => a.time - b.time);
  $('filterHealthReference').hidden = mode !== 'nis';
  if (!events.length) { ctx.fillStyle = color('muted'); ctx.textAlign = 'center'; ctx.fillText(filterHealthText('plot_empty'), width / 2, height / 2); return; }
  const lastTime = Math.max(now, events.at(-1).time), span = Math.max(2, lastTime - events[0].time), start = lastTime - span;
  const maxValue = Math.max(...events.map(value), mode === 'nis' ? 1 : .1), maxY = mode === 'nis' ? Math.max(1, Math.ceil(Math.log10(maxValue))) : maxValue * 1.15;
  const X = time => left + (time - start) / span * (right - left), Y = number => mode === 'nis' ? bottom - (Math.log10(Math.max(.01, number)) + 2) / (maxY + 2) * (bottom - top) : bottom - number / maxY * (bottom - top);
  const ticks = mode === 'nis' ? Array.from({ length: maxY + 3 }, (_, i) => 10 ** (i - 2)) : [0, maxY / 2, maxY];
  ctx.textAlign = 'right';
  for (const tick of ticks) {
    const y = Y(tick); ctx.strokeStyle = color('rule'); ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke();
    ctx.fillStyle = color('muted'); ctx.fillText(tick >= 10000 ? tick.toExponential(0).replace('+', '') : tick >= 10 ? tick.toFixed(0) : tick >= 1 ? tick.toFixed(1) : tick.toPrecision(1), left - 6, y + 3);
  }
  if (mode === 'nis') { ctx.strokeStyle = color('muted'); ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(left, Y(1)); ctx.lineTo(right, Y(1)); ctx.stroke(); ctx.setLineDash([]); }
  ctx.save(); ctx.beginPath(); ctx.rect(left, top, right - left, bottom - top + 1); ctx.clip();
  if (mode !== 'nis') {
    ctx.strokeStyle = color('accent'); ctx.beginPath();
    events.forEach((event, index) => { if (index && event.time - events[index - 1].time < .5) ctx.lineTo(X(event.time), Y(value(event))); else ctx.moveTo(X(event.time), Y(value(event))); }); ctx.stroke();
  }
  for (const event of events) { ctx.fillStyle = color(event.accepted ? 'accent' : 'warn'); ctx.beginPath(); ctx.arc(X(event.time), Y(value(event)), event.accepted ? 2 : 3, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
  ctx.fillStyle = color('muted'); ctx.textAlign = 'left'; ctx.fillText('−' + span.toFixed(1), left, height - 12);
  ctx.textAlign = 'right'; ctx.fillText('0', right, height - 12);
  ctx.textAlign = 'center'; ctx.fillText(filterHealthText('time_axis'), (left + right) / 2, height - 5);
}
function filterHealthCSV(diagnostic) {
  const columns = ['time_s', 'channel', 'accepted', 'nis', 'dof', 'nis_per_dof', 'gate', 'innovation_norm', 'position_innovation_m', 'rotation_innovation_rad', 'correction_energy', 'position_sigma_m', 'rotation_sigma_rad', 'correction_gate', 'whitened_fit', 'reason', 'time_origin_unix_s'];
  const keys = ['time', 'channel', 'accepted', 'nis', 'dof', 'nisPerDof', 'gate', 'innovationNorm', 'positionInnovationM', 'rotationInnovationRad', 'correctionEnergy', 'positionStdM', 'rotationStdRad', 'correctionGate', 'whitenedFit', 'reason'];
  const cell = value => value === null || value === undefined || typeof value === 'number' && !Number.isFinite(value) ? '' : typeof value === 'string' ? '"' + value.replaceAll('"', '""') + '"' : String(value);
  const timeOrigin = Number.isFinite(performance.timeOrigin) ? performance.timeOrigin / 1000 : null;
  return columns.join(',') + '\n' + (diagnostic?.trace || []).map(event => keys.map(key => cell(event[key])).concat(cell(timeOrigin)).join(',')).join('\n') + '\n';
}
function initFilterHealth() {
  if (!$('filterHealth') || FHUI.timer) return;
  $('filterHealthObject').onchange = () => { FHUI.key = parseKey($('filterHealthObject').value); renderFilterHealth(); };
  $('filterHealth').ontoggle = () => renderFilterHealth();
  $('filterHealthPlotMode').onchange = () => renderFilterHealth();
  $('filterHealthExport').onclick = () => {
    if (!FHUI.snapshot?.trace?.length) return;
    const blob = new Blob([filterHealthCSV(FHUI.snapshot)], { type: 'text/csv;charset=utf-8' }), url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = 'filter-health-' + String(FHUI.key).replace(/[^a-z0-9-]/gi, '-') + '.csv'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  FHUI.timer = setInterval(() => { if (!document.hidden && S.tab === 'track') renderFilterHealth(); }, 250);
}
