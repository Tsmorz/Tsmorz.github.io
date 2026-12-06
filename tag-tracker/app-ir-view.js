// IR views retain camera pixels in their true coordinates; display transforms are applied only while drawing.
'use strict';
function irUnitDirections(R) {
  return [0, 1, 2].map((axis) => {
    const v = [R[axis], R[axis + 3], R[axis + 6]], n = C.norm(v);
    return v.map((x) => x / n);
  });
}
function irAxisFrame(track) {
  const orientation = track?.orientation;
  const measured = !!orientation && Array.isArray(orientation.R || track.pose?.R);
  const R = measured ? (orientation.R || track.pose.R) : [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const text = TASK_DATA.marker_tracking;
  return { R, measured, source: measured ? orientation.source : null, label: measured ? text.axes_measured : text.axes_reference };
}
function irAxesLabel(tracks, compact = false) {
  const frames = Array.from(tracks, irAxisFrame), measured = frames.some((frame) => frame.measured), reference = frames.some((frame) => !frame.measured);
  const key = measured && reference ? 'axes_mixed' : measured ? 'axes_measured' : 'axes_reference';
  return TASK_DATA.marker_tracking[key + (compact ? '_short' : '')] || TASK_DATA.marker_tracking[key];
}
function irDrawTriad(ctx, project, center, R, length, options = {}) {
  const p = project(center), dpr = options.dpr || 1;
  if (!p) return;
  ctx.save(); ctx.lineWidth = 1.8 * dpr; ctx.setLineDash(options.reference ? [4 * dpr, 3 * dpr] : []);
  ctx.font = `600 ${12 * dpr}px Archivo, sans-serif`; ctx.textBaseline = 'middle';
  irUnitDirections(R).forEach((direction, axis) => {
    const q = project(C.add(center, direction.map((x) => x * length)));
    if (!q) return;
    const color = [K.x, K.y, K.z][axis], dx = q[0] - p[0], dy = q[1] - p[1], distance = Math.hypot(dx, dy);
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
    if (distance > 4 * dpr) {
      const ux = dx / distance, uy = dy / distance, head = 4 * dpr;
      ctx.setLineDash([]); ctx.beginPath(); ctx.moveTo(q[0] - head * (ux + uy * .6), q[1] - head * (uy - ux * .6));
      ctx.lineTo(q[0], q[1]); ctx.lineTo(q[0] - head * (ux - uy * .6), q[1] - head * (uy + ux * .6)); ctx.stroke();
      ctx.setLineDash(options.reference ? [4 * dpr, 3 * dpr] : []);
    }
    ctx.fillText(['x', 'y', 'z'][axis], q[0] + 3 * dpr, q[1] - 3 * dpr);
  });
  ctx.restore();
}
function resetIRView() {
  for (const camera of S.cams) delete camera.irTrace;
  S.irLedTrace = new Map(); S.irFocusAnchor = null;
  if ($('irLedLegend')) delete $('irLedLegend').dataset.key;
}
function irLEDColor(id) { return window.IRLedCore ? window.IRLedCore.color(id) : K.muted; }
function irObjectVisible(id) { return S.irFocus === null || S.irFocus === undefined || String(S.irFocus) === String(id); }
function irLEDStatus(led, now) {
  if (led.status === 'dormant' || now - (led.lastSeen ?? led.time) > .25) return 'dormant';
  return led.observed ? 'observed' : 'predicted';
}
function irLEDWorldPoint(point) { return C.mulv(C.CAM_TO_VIEW, point); }
function irVisibleRigidLinks(leds, links) {
  const ids = new Set(leds.map((led) => led.id)), selected = new Set();
  const valid = links.filter((link) => ids.has(link.a) && ids.has(link.b));
  // Short edges from the supplied model form a readable wireframe instead of a complete clique.
  for (const led of leds) for (const link of valid.filter((link) => link.a === led.id || link.b === led.id).sort((a, b) => a.length - b.length || a.a - b.a || a.b - b.b).slice(0, 3)) selected.add(link);
  return [...selected];
}
function noteIRLedWorld() {
  const histories = S.irLedTrace || (S.irLedTrace = new Map()), now = performance.now() / 1000, cutoff = now - Math.min(10, S.settings.span);
  for (const [objectId, track] of S.tracks) for (const led of track.leds || []) {
    if (!Array.isArray(led.p) || !led.p.every(Number.isFinite)) continue;
    let samples = histories.get(led.id);
    if (!samples) histories.set(led.id, (samples = []));
    const last = samples[samples.length - 1];
    if (!last || track.time > last.time) samples.push({ time: track.time, p: led.p.slice(), objectId, observed: irLEDStatus(led, now) === 'observed' && led.triangulated !== false && !led.positionEstimated });
  }
  for (const [id, samples] of histories) {
    const recent = samples.filter((sample) => sample.time >= cutoff).slice(-300);
    if (recent.length) histories.set(id, recent); else histories.delete(id);
  }
  return histories;
}
function irCameraObjects(c) {
  const time = c.irFrame?.time ?? performance.now() / 1000, groups = new Map((c.irFrame?.tracks || []).map((q) => [q.id, q]));
  if (c.T) for (const [id, track] of S.tracks) if ((track.leds || []).length && Math.abs(time - track.time) < .25 && !groups.has(id)) {
    const local = C.mulv(C.tr3(c.T.R), C.sub(track.pose.t, c.T.t)), center = C.project(c.cam, local);
    if (center) groups.set(id, { id, center, radius: c.cam.fx * S.settings.irDiameter / (2 * local[2]), t: local, points: [], leds: [], predicted: true });
  }
  return [...groups.values()].map((q) => {
    const track = S.tracks.get(q.id), matches = new Map((q.leds || []).filter((led) => Array.isArray(led.point)).map((led) => [led.id, led]));
    const leds = new Map();
    for (const led of track?.leds || []) {
      const match = matches.get(led.id);
      const pixel = match?.point || (c.T && Array.isArray(led.p) ? C.project(c.cam, C.mulv(C.tr3(c.T.R), C.sub(led.p, c.T.t))) : null);
      if (!pixel) continue;
      leds.set(led.id, { ...led, point: pixel.slice(), observed: !!match?.observed, lastSeen: match?.observed ? time : led.lastSeen, objectId: led.objectId ?? q.id });
    }
    for (const [id, match] of matches) if (!leds.has(id)) leds.set(id, { ...match, objectId: q.id, lastSeen: time, time });
    return { q, track, leds: [...leds.values()], links: track?.links || track?.ledLinks || [] };
  });
}
function renderIRLedLegend() {
  const box = $('irLedLegend'); if (!box) return;
  box.hidden = S.settings.marker !== 'ir'; if (box.hidden) return;
  const painted = performance.now();
  if (box.dataset.key !== undefined && painted - (S.irLedLegendPainted || 0) < 120) return;
  S.irLedLegendPainted = painted;
  const text = TASK_DATA.marker_tracking.led_visual, now = performance.now() / 1000, rows = [];
  if (!text) return;
  for (const [objectId, track] of S.tracks) {
    const leds = track.leds || []; if (!leds.length) continue;
    const links = track.links || track.ledLinks || [], counts = { observed: 0, predicted: 0, dormant: 0 };
    for (const led of leds) counts[irLEDStatus(led, now)]++;
    rows.push({ objectId, leds, counts, links: links.length, verified: links.filter((link) => link.verified).length });
  }
  const key = rows.map((row) => [row.objectId, row.leds.map((led) => led.id).join(','), ...Object.values(row.counts), row.links, row.verified].join(':')).join('|');
  if (box.dataset.key === key) return; box.dataset.key = key;
  if (!rows.length) { box.textContent = text.none; return; }
  box.innerHTML = `<table><thead><tr><th>${escapeHtml(text.object)}</th><th>${escapeHtml(text.traces || text.title)}</th><th>${escapeHtml(text.status)}</th><th>${escapeHtml(text.links)}</th></tr></thead><tbody>` + rows.map((row) => `<tr data-object-id="${escapeHtml(String(row.objectId))}"><td>${escapeHtml(nameOf(row.objectId))}</td><td>` + row.leds.map((led) => `<span data-trace-id="${led.id}" style="display:inline-block;width:16px;height:5px;margin:2px;border-top:2px solid ${irLEDColor(led.id)}"></span>`).join('') + `</td><td>${Object.entries(row.counts).filter(([, count]) => count).map(([state, count]) => `${count} ${escapeHtml(text[state])}`).join(' · ')}</td><td title="${escapeHtml(text.verified)}">${row.verified} / ${row.links}</td></tr>`).join('') + '</tbody></table>';
}
function irLEDLink(ctx, a, b, link, dpr) {
  const solid = link.verified && a.observed && b.observed;
  ctx.save(); ctx.globalAlpha = solid ? .55 : link.verified ? .28 : .16;
  ctx.setLineDash(solid ? [] : [4 * dpr, 3 * dpr]); ctx.lineWidth = (solid ? 1 : .8) * dpr;
  ctx.strokeStyle = K.text2;
  ctx.beginPath(); ctx.moveTo(...a.screen); ctx.lineTo(...b.screen); ctx.stroke(); ctx.restore();
}
function irLEDNode(ctx, led, dpr) {
  ctx.save(); ctx.globalAlpha = led.state === 'dormant' ? .3 : led.observed ? 1 : .55;
  ctx.strokeStyle = K.text2; ctx.fillStyle = K.text2; ctx.lineWidth = dpr;
  ctx.setLineDash(led.observed ? [] : [2 * dpr, 2 * dpr]);
  ctx.beginPath(); ctx.arc(led.screen[0], led.screen[1], (led.observed ? 2.6 : 3.2) * dpr, 0, Math.PI * 2);
  if (led.observed) ctx.fill(); else ctx.stroke();
  ctx.setLineDash([]); ctx.strokeStyle = alpha(K.surface, .9); ctx.lineWidth = dpr; ctx.stroke(); ctx.restore();
}
function drawIRCameraLEDs(c, ctx, M, objects, reserved) {
  const now = performance.now() / 1000, nodes = [];
  for (const group of objects) {
    const projected = group.leds.filter((led) => String(led.objectId) === String(group.q.id)).map((led) => ({ ...led, screen: M.P(...led.point), state: irLEDStatus(led, now) }));
    const byId = new Map(projected.map((led) => [led.id, led]));
    for (const link of irVisibleRigidLinks(projected, group.links)) {
      const a = byId.get(link.a), b = byId.get(link.b);
      if (a && b && a.objectId === b.objectId) irLEDLink(ctx, a, b, link, M.dpr);
    }
    nodes.push(...projected.filter((led) => led.screen[0] >= 0 && led.screen[0] <= M.W && led.screen[1] >= 0 && led.screen[1] <= M.H));
  }
  for (const led of nodes) irLEDNode(ctx, led, M.dpr);
}
function drawIRLEDGraph(ctx, orbit, now, width, height, reserved = []) {
  if (S.settings.marker !== 'ir') return;
  const histories = noteIRLedWorld(), span = Math.min(10, S.settings.span), nodes = [];
  for (const [id, samples] of histories) for (let k = 1; k < samples.length; k++) {
    const a = samples[k - 1], b = samples[k];
    if (!irObjectVisible(b.objectId) || b.time - a.time > .15 || a.objectId !== b.objectId) continue;
    const A = orbit.project(irLEDWorldPoint(a.p)), B = orbit.project(irLEDWorldPoint(b.p)); if (!A || !B) continue;
    const observed = a.observed && b.observed;
    ctx.save(); ctx.globalAlpha = (observed ? .8 : .25) * Math.max(0, 1 - (now - b.time) / span); ctx.strokeStyle = irLEDColor(id); ctx.lineWidth = observed ? 1.3 : 1;
    ctx.setLineDash(observed ? [] : [4, 3]); ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.stroke(); ctx.restore();
  }
  for (const [objectId, track] of S.tracks) {
    if (!irObjectVisible(objectId)) continue;
    const projected = (track.leds || []).filter((led) => String(led.objectId ?? objectId) === String(objectId) && Array.isArray(led.p) && now - track.time < Math.max(.3, span)).map((led) => {
      const state = irLEDStatus(led, now), screen = orbit.project(irLEDWorldPoint(led.p));
      return { ...led, objectId, state, observed: state === 'observed' && led.triangulated !== false && !led.positionEstimated, screen };
    }).filter((led) => led.screen);
    const byId = new Map(projected.map((led) => [led.id, led]));
    for (const link of irVisibleRigidLinks(projected, track.links || track.ledLinks || [])) { const a = byId.get(link.a), b = byId.get(link.b); if (a && b && a.objectId === b.objectId) irLEDLink(ctx, a, b, link, 1); }
    nodes.push(...projected);
  }
  for (const led of nodes) irLEDNode(ctx, led, 1);
  renderIRLedLegend();
}
function irViewCenter(c, q, time) {
  const track = S.tracks.get(q.id);
  if (c.T && track?.pose && Math.abs(track.time - time) < .3) {
    const local = C.mulv(C.tr3(c.T.R), C.sub(track.pose.t, c.T.t)), center = C.project(c.cam, local), radius = S.settings.irDiameter / 2;
    if (center && local[2] > radius) return { center, radius: S.settings.irShape === 'rigid' ? Math.max(2, ...(q.points || []).map((p) => Math.hypot(p[0] - center[0], p[1] - center[1]))) : Math.sqrt(c.cam.fx * c.cam.fy) * radius / Math.sqrt(local[2] ** 2 - radius ** 2), inRig: true };
  }
  return { center: q.center, radius: q.radius, inRig: false };
}
// Coverage is measured in unmodified camera pixels. Display mirroring changes
// this drawing only, exactly as it changes the tracked-pixel overlay.
function drawIRCalibrationCoverage(c) {
  const coverage = c.irCoverage;
  if (!coverage || !c.overlay) return;
  const ctx = c.overlay.getContext('2d'), M = overlayMap(c), cols = coverage.cols || 8, rows = coverage.rows || 6;
  const counts = coverage.counts || [], cam = c.cam || { w: c.video.videoWidth, h: c.video.videoHeight };
  ctx.clearRect(0, 0, M.W, M.H); ctx.save(); ctx.lineWidth = M.dpr;
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
    const a = M.P(col * cam.w / cols, row * cam.h / rows), b = M.P((col + 1) * cam.w / cols, (row + 1) * cam.h / rows);
    const left = Math.min(a[0], b[0]), top = Math.min(a[1], b[1]), width = Math.abs(b[0] - a[0]), height = Math.abs(b[1] - a[1]), count = counts[row * cols + col] || 0;
    ctx.fillStyle = alpha(count ? K.accent : K.muted, count ? Math.min(.18, .055 + Math.log2(count + 1) * .025) : .025);
    ctx.fillRect(left, top, width, height); ctx.strokeStyle = alpha(K.muted, .18); ctx.setLineDash([]); ctx.strokeRect(left, top, width, height);
    if (coverage.target?.col !== col || coverage.target?.row !== row) continue;
    ctx.fillStyle = alpha(K.accent, .1); ctx.fillRect(left, top, width, height);
    ctx.strokeStyle = K.accent; ctx.lineWidth = 1.5 * M.dpr; ctx.setLineDash([5 * M.dpr, 4 * M.dpr]); ctx.strokeRect(left + 3 * M.dpr, top + 3 * M.dpr, width - 6 * M.dpr, height - 6 * M.dpr);
    const x = left + width / 2, y = top + height / 2, arm = Math.min(width, height) * .15;
    ctx.setLineDash([]); ctx.beginPath(); ctx.moveTo(x - arm, y); ctx.lineTo(x + arm, y); ctx.moveTo(x, y - arm); ctx.lineTo(x, y + arm); ctx.stroke(); ctx.lineWidth = M.dpr;
  }
  // Current detections remain neutral; the painted cells record accepted
  // calibration evidence rather than arbitrary bright pixels or predictions.
  ctx.setLineDash([]); ctx.strokeStyle=K.text2;ctx.lineWidth=M.dpr;
  for(const point of coverage.points||[]) { const p=M.P(...point);ctx.beginPath();ctx.arc(p[0],p[1],2.5*M.dpr,0,Math.PI*2);ctx.stroke(); }
  const copy = coverage.label || TASK_DATA.marker_tracking.coverage_painted;
  if (copy) {
    const label = copy.replace('{count}', counts.filter((count) => count > 0).length).replace('{total}', cols * rows);
    ctx.font = `500 ${12 * M.dpr}px Archivo, sans-serif`; ctx.textBaseline = 'middle';
    const pad = 5 * M.dpr, height = 23 * M.dpr, width = ctx.measureText(label).width + pad * 2;
    ctx.fillStyle = alpha(K.surface, .93); ctx.fillRect(pad, M.H - height - pad, width, height); ctx.fillStyle = K.text2; ctx.fillText(label, pad * 2, M.H - pad - height / 2);
  }
  ctx.restore();
}
function noteIRView(c, objects = irCameraObjects(c)) {
  const frame = c.irFrame;
  if (!frame) return null;
  const state = c.irTrace || (c.irTrace = { seq: null, tracks: new Map() });
  if (state.seq === frame.seq) return state;
  state.seq = frame.seq;
  const span = Math.min(10, S.settings.span), cutoff = frame.time - span;
  for (const group of objects) {
    const q = group.q;
    let track = state.tracks.get(q.id);
    if (!track) state.tracks.set(q.id, (track = { centers: [], leds: new Map() }));
    for (const led of group.leds) {
      if (!track.leds.has(led.id)) track.leds.set(led.id, []);
      track.leds.get(led.id).push({ time: frame.time, p: led.point.slice(), observed: led.observed, objectId: q.id });
    }
    track.centers.push({ time: frame.time, p: irViewCenter(c, q, frame.time).center.slice(), observed: !q.predicted });
  }
  for (const [id, track] of state.tracks) {
    track.centers = track.centers.filter((p) => p.time >= cutoff).slice(-300);
    for (const [led, samples] of track.leds) {
      const recent = samples.filter((p) => p.time >= cutoff).slice(-300);
      if (recent.length) track.leds.set(led, recent); else track.leds.delete(led);
    }
    if (!track.centers.length) state.tracks.delete(id);
  }
  return state;
}
function drawIRView(c) {
  if (!c.irFrame) { clearOverlay(c); return; }
  const ctx = c.overlay.getContext('2d'), M = overlayMap(c), frame = c.irFrame, objects = irCameraObjects(c), state = noteIRView(c, objects);
  ctx.clearRect(0, 0, M.W, M.H);
  if (c.irRaw && Math.abs(c.irRaw.time - frame.time) < .1) {
    ctx.fillStyle = alpha(K.muted, .35);
    for (const raw of c.irRaw.blobs || []) {
      const pixel = Array.isArray(raw) ? raw : raw.p || raw.point; if (!pixel) continue;
      const point = M.P(...pixel); ctx.beginPath(); ctx.arc(point[0], point[1], 1.5 * M.dpr, 0, Math.PI * 2); ctx.fill();
    }
  }
  const span = Math.min(10, S.settings.span), plates = [];
  ctx.font = `500 ${12 * M.dpr}px Archivo, sans-serif`;
  const lines = [''], words = irAxesLabel(frame.tracks.map((q) => S.tracks.get(q.id)), true).split(' '), pad = 5 * M.dpr, lineHeight = 15 * M.dpr;
  for (const word of words) {
    const last = lines.length - 1, next = lines[last] ? lines[last] + ' ' + word : word;
    if (lines[last] && ctx.measureText(next).width > M.W - 4 * pad) lines.push(word); else lines[last] = next;
  }
  const caption = { x: pad, top: 27 * M.dpr, width: Math.min(M.W - 2 * pad, Math.max(...lines.map((line) => ctx.measureText(line).width)) + 2 * pad), height: lines.length * lineHeight + pad };
  plates.push({ x: caption.x, y: caption.top + caption.height, width: caption.width, height: caption.height });
  const trail = (samples, color, width, opacity) => {
    for (let k = 1; k < samples.length; k++) {
      const a = samples[k - 1], b = samples[k];
      if (b.time - a.time > .15) continue;
      const A = M.P(...a.p), B = M.P(...b.p), age = Math.max(0, Math.min(1, (frame.time - b.time) / span));
      const observed = a.observed !== false && b.observed !== false;
      ctx.globalAlpha = opacity * (1 - age) * (observed ? 1 : .35); ctx.strokeStyle = color; ctx.lineWidth = width * M.dpr;
      ctx.setLineDash(observed ? [] : [3 * M.dpr, 3 * M.dpr]);
      ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.stroke();
    }
    ctx.globalAlpha = 1; ctx.setLineDash([]);
  };
  for (const [id, track] of state.tracks) {
    const color = colorOf(id);
    for (const [ledId, samples] of track.leds) trail(samples, irLEDColor(ledId), 1.2, .85);
    trail(track.centers, K.muted, 1, .2);
  }
  for (const group of objects) {
    const q = group.q;
    const view = irViewCenter(c, q, frame.time), p = M.P(...view.center), color = colorOf(q.id), track = S.tracks.get(q.id);
    ctx.save(); ctx.globalAlpha = group.leds.length ? .25 : .8;
    ctx.setLineDash(q.predicted ? [4 * M.dpr, 3 * M.dpr] : []);
    ctx.strokeStyle = ctx.fillStyle = K.muted; ctx.lineWidth = M.dpr;
    if (S.settings.irShape !== 'rigid') { ctx.beginPath(); ctx.arc(p[0], p[1], view.radius * M.s, 0, Math.PI * 2); ctx.stroke(); }
    if (!group.leds.length) for (const point of q.points) { const v = M.P(...point); ctx.fillStyle = K.muted; ctx.fillRect(v[0] - M.dpr, v[1] - M.dpr, 2 * M.dpr, 2 * M.dpr); }
    const axes = irAxisFrame(track), length = Math.max(S.settings.irDiameter, Math.min(.15, S.settings.axisLen));
    const inRig = view.inRig;
    const project = (point) => {
      const local = inRig ? C.mulv(C.tr3(c.T.R), C.sub(point, c.T.t)) : point, pixel = C.project(c.cam, local);
      return pixel ? M.P(...pixel) : null;
    };
    irDrawTriad(ctx, project, inRig ? track.pose.t : q.t, inRig ? axes.R : [1, 0, 0, 0, 1, 0, 0, 0, 1], length, { dpr: M.dpr, reference: !axes.measured || !inRig });
    ctx.restore();
    ctx.font = `600 ${13 * M.dpr}px Archivo, sans-serif`; ctx.textBaseline = 'alphabetic';
    const text = nameOf(q.id), width = ctx.measureText(text).width, height = 17 * M.dpr, pad = 4 * M.dpr;
    let x = q.id === 0 ? p[0] - view.radius * M.s - width - pad : q.id === 2 ? p[0] - width / 2 : p[0] + view.radius * M.s + pad;
    x = Math.max(pad, Math.min(M.W - width - pad, x));
    let y = Math.max(height, p[1] - (q.id === 2 ? view.radius * M.s + pad : pad));
    for (let k = 0; k < 5 && plates.some((r) => x < r.x + r.width && r.x < x + width && y - height < r.y && r.y - r.height < y); k++) y = Math.min(M.H - pad, y + height);
    const anchor = [Math.max(x, Math.min(x + width, p[0])), Math.max(y - height, Math.min(y, p[1]))];
    if (Math.hypot(anchor[0] - p[0], anchor[1] - p[1]) > 12 * M.dpr) {
      ctx.strokeStyle = alpha(color, .65); ctx.lineWidth = M.dpr;
      ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(...anchor); ctx.stroke();
    }
    plates.push({ x, y, width, height }); ctx.fillStyle = color; ctx.fillText(text, x, y);
  }
  ctx.font = `500 ${12 * M.dpr}px Archivo, sans-serif`;
  ctx.fillStyle = alpha(K.surface, .92); ctx.fillRect(caption.x, caption.top, caption.width, caption.height);
  ctx.fillStyle = K.text2; ctx.textBaseline = 'middle';
  lines.forEach((line, i) => ctx.fillText(line, caption.x + pad, caption.top + pad / 2 + lineHeight * (i + .5)));
  drawIRCameraLEDs(c, ctx, M, objects, plates.map((plate) => ({ x: plate.x, y: plate.y - plate.height, width: plate.width, height: plate.height })));
  renderIRLedLegend();
}
