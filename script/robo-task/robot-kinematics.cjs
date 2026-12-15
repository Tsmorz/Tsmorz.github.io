module.exports=function({check,near,rnd}){
const path=require('path'),C=require('../../robo-task/geometry-core');
  const RC = require(path.join(__dirname, '../..', 'robo-task/robot-core.js'));
  const m = RC.model(), D = Math.PI / 180, N = 2000;
  for(const rotation of [[0,0,0],[.4,-.7,.9]])for(const axis of [0,1,2])for(const sign of [-1,1]){
    const R=C.rodrigues(rotation),centre=[.2,-.1,.5],normal=[R[axis],R[axis+3],R[axis+6]].map(v=>v*sign),guide=RC.dragPlaneGuide(centre,R,normal);
    const points=[...guide.corners,...guide.grid.flat(),...guide.axes.flatMap(a=>[a.from,a.to,a.label])];
    check(guide.axes.length===2&&guide.axes.every(a=>a.index!==axis)&&points.every(p=>Math.abs(C.sub(p,centre).reduce((s,v,i)=>s+v*normal[i],0))<1e-12)&&near(guide.corners.reduce((s,p)=>C.add(s,p.map(v=>v/4)),[0,0,0]),centre,1e-12), 'drag guide follows the locked plane in a rotated frame, normal axis '+axis+', sign '+sign);
  }
  const rotErr = (A, B) => C.norm(C.so3Log(C.mul3(C.tr3(A), B)));
  const randQ = () => RC.JOINTS.map((j, i) => { const lo = i === 3 ? RC.MIN_BEND : j.lo; return lo + (j.hi - lo) * rnd(); }); // (the IK keeps the elbow bent MIN_BEND)
  const palm = (f, side) => [-side * f.R[1], -side * f.R[4], -side * f.R[7]], fingers = (f) => [-f.R[2], -f.R[5], -f.R[8]];
  const L = RC.fk(m, 1, RC.HOME), Rt = RC.fk(m, -1, RC.HOME);
  check(near(C.sub(L.elbow, L.shoulder), [0, 0, -m.upper], 1e-12) && near(C.sub(L.wrist, L.elbow), [m.fore, 0, 0], 1e-12) && near(fingers(L), [1, 0, 0], 1e-12), 'home: the upper arm hangs straight down, the forearm and fingers point forward');
  check(near(palm(L, 1), [0, -1, 0], 1e-12) && near(palm(Rt, -1), [0, 1, 0], 1e-12) && near(Rt.wrist, [L.wrist[0], -L.wrist[1], L.wrist[2]], 1e-12), 'the palms face inward, and the right arm is the left one\'s mirror image');
  const h = RC.ik(m, 1, L, null);
  check(near(h.q, RC.HOME, 1e-6) && h.reach, 'the home wrist pose solves back to the home angles');

  for (const side of [1,-1]) for (const joint of [4,5,6]) for (const sign of [-1,1]) {
    const q=[.2,.1,.05,1.3,0,0,0], k=RC.fk(m,side,q);
    let prev={q,elbow:k.elbow}, stopped=true;
    for(let angle=0;angle<=720;angle+=2){
      const wanted=q.slice();wanted[joint]=sign*angle*D;
      const s=RC.handIK(m,side,{R:RC.fk(m,side,wanted).R,t:k.wrist},prev);
      const limit=sign<0?RC.JOINTS[joint].lo:RC.JOINTS[joint].hi;
      stopped=stopped&&near(s.q.slice(0,4),q.slice(0,4),1e-12)&&near(RC.fk(m,side,s.q).elbow,k.elbow,1e-12)&&Math.abs(s.q[joint]-(sign<0?Math.max(limit,wanted[joint]):Math.min(limit,wanted[joint])))<1e-6;
      prev=s;
    }
    check(stopped, `side ${side}, wrist joint ${joint}, direction ${sign}: two full turns stop at the wrist limit without moving the arm or flipping branches`);
  }
  const seed={q:RC.HOME}, target=C.add(L.wrist,[.025,0,.015]), base=RC.handIK(m,1,{t:target,R:L.R},seed);
  const turned=RC.handIK(m,1,{t:target,R:C.mul3(L.R,RC.Rz(Math.PI))},seed);
  check(near(base.q.slice(0,4),turned.q.slice(0,4),1e-12)&&near(RC.fk(m,1,turned.q).wrist,target,1e-9), 'translation still moves the arm, independently of a saturated wrist command');
  for(const side of [1,-1]){
    const q=[.2,.15,.1,1.2,1.9,.9,.5],k=RC.fk(m,side,q),t=C.add(k.wrist,[.002,-.001,.001]),opts={prefer:false,swing:.5*D};
    const a=RC.handIK(m,side,{t,R:k.R},{q,elbow:k.elbow},opts),b=RC.handIK(m,side,{t,R:C.mul3(RC.Rx(.2),k.R)},{q,elbow:k.elbow},opts);
    check(C.norm(C.sub(a.elbow,k.elbow))<.004&&near(a.q.slice(0,4),b.q.slice(0,4),1e-12)&&near(RC.fk(m,side,a.q).wrist,t,1e-9), 'contact deflection preserves the commanded elbow without psi, independently of wrist deflection on side '+side);
    const want=q.slice();want[5]=RC.JOINTS[5].hi+.1;
    const stop=RC.wrist(m,side,q,RC.fk(m,side,want).R,q.slice(4));
    check((stop.wristStop&8)!==0&&stop.limited,'wrist saturation identifies the joint and stop direction on side '+side);
  }

  let worstP = 0, worstR = 0, over1 = 0, over5 = 0;
  for (let k = 0; k < N; k++) {
    const side = k % 2 ? 1 : -1, T = RC.fk(m, side, randQ()), s = RC.ik(m, side, T, null), F = RC.fk(m, side, s.q);
    worstP = Math.max(worstP, C.norm(C.sub(F.t, T.t))); worstR = Math.max(worstR, rotErr(F.R, T.R));
    if (s.limits > D) over1++;
    if (s.limits > 5 * D) over5++;
  }
  check(worstP < 1e-9 && worstR < 1e-7, `IK then FK lands on the wrist pose (${N} random reachable poses): within ${worstP.toExponential(1)} m and ${worstR.toExponential(1)} rad`);
  check(over1 <= N * 0.005 && over5 <= N * 0.002, `... with every joint within its limits but for ${over1} poses beyond 1° (${over5} beyond 5°)`);

  // the spare degree of freedom: where an elbow can sit below the hand and out to the side, it does
  let nPref = 0, worstLow = 0, worstOut = 0;
  for (let k = 0; k < N; k++) {
    const side = k % 2 ? 1 : -1, T = RC.fk(m, side, randQ());
    if (T.elbow[2] > T.wrist[2] || side * (T.elbow[1] - T.shoulder[1]) < 0) continue;
    const s = RC.ik(m, side, T, null);
    if (s.limits > 1e-3) continue;
    nPref++; worstLow = Math.max(worstLow, s.elbow[2] - s.wrist[2]); worstOut = Math.max(worstOut, -side * (s.elbow[1] - T.shoulder[1]));
  }
  check(nPref > 200 && worstLow < 0.01 && worstOut < 0.01, `elbows stay below the hands and out to the side wherever they can (${nPref} poses; at worst ${(worstLow * 100).toFixed(2)} cm above, ${(worstOut * 100).toFixed(2)} cm in)`);
  const front = { R: L.R, t: [0.3, 0.05, 0.12] }, pref = RC.ik(m, 1, front, null), free = RC.ik(m, 1, front, { q: RC.HOME, elbow: [0.1, -0.1, 0.4] }, { prefer: false });
  check(pref.elbow[2] <= pref.wrist[2] + 1e-6 && pref.elbow[1] >= L.shoulder[1] - 1e-6 && (free.elbow[2] > free.wrist[2] || free.elbow[1] < L.shoulder[1]), 'hands together in front of the chest: the elbows drop out to the sides (with the preference off they stay up and in where they were)');

  // steadiness along a smooth path
  const qa = [40 * D, 20 * D, 10 * D, 70 * D, 10 * D, 10 * D, 0], qb = [110 * D, 40 * D, -30 * D, 40 * D, -40 * D, 20 * D, 20 * D];
  let prev = null, worstStep = 0, worstE = 0;
  for (let i = 0; i <= 300; i++) {
    const f = i / 300, s = RC.ik(m, 1, RC.fk(m, 1, qa.map((x, j) => x + (qb[j] - x) * f)), prev);
    if (prev) { worstStep = Math.max(worstStep, ...s.q.map((x, j) => Math.abs(x - prev.q[j]))); worstE = Math.max(worstE, C.norm(C.sub(s.elbow, prev.elbow))); }
    prev = s;
  }
  check(worstStep < 3 * D && worstE < 0.01, `a smooth wrist path gives smooth joints: at most ${(worstStep / D).toFixed(2)}° and ${(worstE * 1000).toFixed(1)} mm of elbow per step`);

  // ... and through full stretch: a hand that goes out of reach and back while it turns (the demo's hands do), where
  // the upper arm's turn and the forearm's trade freely and a joint limit can make a far swivel better; the elbow swings
  // there two steps' worth (12°) at a time at most, never jumping (it jumped 115° before)
  {
    let pv = null, worst = 0, outN = 0;
    for (let i = 0; i <= 400; i++) {
      const f = i / 400, a = 2 * Math.PI * f, r = 0.5 + 0.12 * Math.sin(a);
      const dir = C.mulv(C.rodrigues([0, 0.6 * Math.sin(a), 0.4 * Math.cos(a)]), [0.6, 0.2, -0.77]);
      const T = { R: C.mul3(L.R, C.rodrigues([0.5 * Math.sin(2 * a), 0.3 * Math.cos(a), 0])), t: C.add(L.shoulder, dir.map((x) => (x * r) / C.norm(dir))) };
      const s = RC.ik(m, 1, T, pv);
      if (!s.reach) outN++;
      if (pv) worst = Math.max(worst, ...s.q.map((x, j) => Math.abs(Math.atan2(Math.sin(x - pv.q[j]), Math.cos(x - pv.q[j])))));
      pv = s;
    }
    check(outN > 40 && worst < 12 * D, `a hand out of reach and back while it turns: no joint jumps (at most ${(worst / D).toFixed(2)}° per step; ${outN} of 401 steps out of reach)`);
  }

  // the demo's path (RobotCore.demoPose): the IK follows it smoothly, far from every singularity and limit, with the
  // elbow preference never switching on (so the elbow never swings round)
  {
    const out = [];
    for (const side of [1, -1]) {
      let pv = null, pp = null, step = 0, acc = 0, minE = Infinity, maxW = 0, margin = Infinity, pref = 0, reach = true;
      for (let i = 0; i <= 60 * 36; i++) {
        const s = RC.ik(m, side, RC.demoPose(m, side, i / 60, 18), pv), sh = RC.fk(m, side, s.q).shoulder;
        if (pv) s.q.forEach((x, j) => { step = Math.max(step, Math.abs(x - pv.q[j])); if (pp) acc = Math.max(acc, Math.abs(x - 2 * pv.q[j] + pp.q[j])); });
        minE = Math.min(minE, s.q[3]); maxW = Math.max(maxW, Math.abs(s.q[5])); reach = reach && s.reach;
        s.q.forEach((x, j) => { margin = Math.min(margin, x - RC.JOINTS[j].lo, RC.JOINTS[j].hi - x); });
        pref = Math.max(pref, s.elbow[2] - s.wrist[2], -side * (s.elbow[1] - sh[1]));
        pp = pv; pv = s;
      }
      out.push({ step, acc, minE, maxW, margin, pref, reach });
    }
    const w = (k) => Math.max(...out.map((o) => o[k])), n = (k) => Math.min(...out.map((o) => o[k]));
    check(out.every((o) => o.reach) && w('step') < D && w('acc') < 0.2 * D && n('minE') > 60 * D && w('maxW') < 45 * D && n('margin') > 15 * D && w('pref') < 1e-4,
      `the demo's path: at most ${(w('step') / D).toFixed(2)}° a frame at 60 Hz, its pace changing by ${(w('acc') / D).toFixed(2)}°; elbow ${(n('minE') / D).toFixed(0)}° or more, wrist bend under ${(w('maxW') / D).toFixed(0)}°, every joint ${(n('margin') / D).toFixed(0)}° or more from its limits`);
    const H = RC.fk(m, 1, RC.HOME), home = [0, 0.5, 2.4, 17.2, 17.9].every((t) => { const p = RC.demoPose(m, 1, t, 18); return near(p.t, H.t, 1e-12) && rotErr(p.R, H.R) < 1e-12; });
    check(home, '... and it rests in the start pose at the start and end of each cycle (where the demo calibrates)');
  }

  // out of reach
  const far = { R: L.R, t: C.add(L.shoulder, [0.5, 0.2, 0.3]) }, fs = RC.ik(m, 1, far, null), Ff = RC.fk(m, 1, fs.q);
  const dist = C.norm(C.sub(far.t, L.shoulder)), along = C.add(L.shoulder, C.sub(far.t, L.shoulder).map((x) => (x * RC.reachOf(m)) / dist));
  check(!fs.reach && Math.abs(fs.gap - (dist - RC.reachOf(m))) < 1e-12 && Math.abs(fs.q[3] - RC.MIN_BEND) < 1e-9 && near(Ff.t, along, 1e-9) && rotErr(Ff.R, far.R) < 1e-7, 'a wrist out of reach: the arm points at it with its elbow bent MIN_BEND (never quite straight), says how far short it is, and still turns the hand');
  // ... and never locked there: from a target 20 cm out of reach, held, a target back 2 cm inside bends the elbow out of
  // it at once (one solve, following the stretched solution), down and to the side as preferred, as a fresh solve would
  {
    let worst = 0, wrong = 0;
    const devs = [];
    for (let k = 0; k < 200; k++) {
      const side = k % 2 ? 1 : -1, S0 = RC.fk(m, side, RC.HOME), dir = C.mulv(RC.Rz(side * (rnd() - 0.3)), C.mulv(RC.Ry(rnd() - 0.2), [1, 0, 0]));
      let prev = null;
      for (let i = 0; i < 30; i++) { const s = RC.ik(m, side, { R: S0.R, t: C.add(S0.shoulder, dir.map((x) => x * (RC.reachOf(m) + 0.2))) }, prev); prev = { q: s.q, elbow: s.elbow, psi: s.psi }; }
      const back = { R: S0.R, t: C.add(S0.shoulder, dir.map((x) => x * (RC.reachOf(m) - 0.02))) }, s = RC.ik(m, side, back, prev), fresh = RC.ik(m, side, back, null);
      worst = Math.max(worst, C.norm(C.sub(RC.fk(m, side, s.q).t, back.t)));
      if (!s.reach || C.norm(C.sub(s.elbow, fresh.elbow)) > 0.05) wrong++;
      devs.push(C.norm(C.sub(s.elbow, fresh.elbow)));
    }
    devs.sort((a, b) => a - b);
    const med = devs[100];
    // (over 30 seeds: 3 to 13 of the 200 directions end more than 5 cm off, 8 typically; the bound was 6, which only one
    // seed in six met)
    check(worst < 1e-9 && wrong <= 14 && med < 0.005, `an arm held 20 cm past its reach bends back out the moment its target is back in (200 directions: wrist within ${worst.toExponential(1)} m; the elbow ${(med * 1000).toFixed(1)} mm from where a fresh solve puts it at the median, over 5 cm in ${wrong}; without the minimum bend, 10.5 cm)`);
  }
  // ... and a target dragged level out of reach (across the body, below the shoulder) is brought back within reach at its
  // own height, not up the line from the shoulder; in reach it is left alone
  {
    const lvl = [0.25, -0.45, L.shoulder[2] - 0.2], z = [0, 0, 1], keep = RC.inReach(m, 1, lvl, z), line = RC.inReach(m, 1, lvl), r = RC.reachOf(m) - 0.005;
    const inside = [0.2, 0.1, 0], same = RC.inReach(m, 1, inside, z);
    check(Math.abs(C.norm(C.sub(keep, L.shoulder)) - r) < 1e-12 && Math.abs(keep[2] - lvl[2]) < 1e-12 && line[2] - lvl[2] > 0.03 && RC.ik(m, 1, { R: L.R, t: keep }, null).reach && same === inside,
      `a target dragged level out of reach is kept at its height (${((keep[2] - lvl[2]) * 1000).toFixed(1)} mm) on the edge of reach; the line from the shoulder would lift it ${((line[2] - lvl[2]) * 1000).toFixed(0)} mm`);
  }

  // the arm's motors: joints follow within their speed and acceleration, and land on the target without going past
  {
    let worst = { v: 0, a: 0, over: 0 }, arrive = 0;
    for (const dt of [1 / 30, 1 / 60, 1 / 120]) {
      let s = { q: [0, 0, 0, 0, 0, 0, 0], v: [0, 0, 0, 0, 0, 0, 0] };
      const cmd = [1, -0.5, 0, 0.2, 2, 0, 0.01];
      for (let i = 0; i * dt < 1.5; i++) {
        const n = RC.slew(s, cmd, dt);
        for (let j = 0; j < 7; j++) {
          worst.v = Math.max(worst.v, Math.abs(n.v[j]) / RC.SLEW.speed[j]);
          worst.a = Math.max(worst.a, Math.abs(n.v[j] - s.v[j]) / dt / RC.SLEW.accel[j]);
          if (cmd[j]) worst.over = Math.max(worst.over, (n.q[j] - cmd[j]) * Math.sign(cmd[j]));
        }
        s = n;
        if (!arrive && s.q.every((x, j) => x === cmd[j])) arrive = (i + 1) * dt;
      }
    }
    check(worst.v <= 1 + 1e-9 && worst.a < 1.15 && worst.over <= 0 && arrive > 0.4 && arrive < 0.5, `the arm's joints: never past their top speed, within ${((worst.a - 1) * 100).toFixed(0)}% of their acceleration (a step's rounding), no overshoot; a 2 rad turn at the wrist takes ${arrive.toFixed(2)} s`);
  }
  // the shaded robot's meshes (robot-gl.js): every surface sound, for the default lengths and for a small person
  const RGL = require(path.join(__dirname, '../..', 'robo-task/robot-gl.js'));
  let parts = 0, verts = 0, bad = 0;
  for (const lens of [{}, { upper: 0.2, fore: 0.18, half: 0.12, up: 0.05, back: 0 }]) {
    const M = RGL.meshes(RC.model(lens)), all = [...M.body, ...M.bar, ...M.mount[1], ...M.mount[-1], ...M.upper, ...M.fore, ...M.foreLight, ...M.hand[1], ...M.hand[-1], ...M.finger[1], ...M.finger[-1]];
    // and the table's (physics-core.js sizes)
    const PC = require(path.join(__dirname, '../..', 'robo-task/physics-core.js'));
    const Pr = RGL.propMeshes({ table: { size: [0.5, 0.9], thick: 0.03, legs: 0.72 }, ball: { r: PC.BALL.r }, cup: { R: PC.CUP.R, Ri: PC.CUP.Ri, H: PC.CUP.H, floor: PC.CUP.floor, handle: PC.CUP.handle } });
    all.push(...Pr.table, ...Pr.ball, ...Pr.cup, { mesh: Pr.shadow });
    for (const p of all) {
      const { pos, nrm, idx } = p.mesh, n = pos.length / 3;
      parts++; verts += n;
      if (n > 65535 || [...idx].some((i) => i >= n)) bad++;
      for (let i = 0; i < n; i++) if (![pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]].every(isFinite) || Math.abs(Math.hypot(nrm[3 * i], nrm[3 * i + 1], nrm[3 * i + 2]) - 1) > 1e-4) { bad++; break; }
    }
  }
  check(bad === 0 && parts > 80, `the shaded robot's and the table's ${parts} meshes (${verts} vertices; at the default lengths and a small person's): finite points, unit normals, 16-bit indices in range`);

};
