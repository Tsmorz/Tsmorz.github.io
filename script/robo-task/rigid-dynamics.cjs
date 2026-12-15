module.exports=function({check,budget}){
const path=require('path'),C=require('../../robo-task/geometry-core');
  const P = require(path.join(__dirname, '../..', 'robo-task/physics-core.js'));
  const RC = require(path.join(__dirname, '../..', 'robo-task/robot-core.js'));
  const G = RC.gripper(RC.model()), I = [1, 0, 0, 0, 1, 0, 0, 0, 1], D = 180 / Math.PI, Rz180 = [-1, 0, 0, 0, -1, 0, 0, 0, 1];
  const table = { R: I, t: [0, 0, 0], size: [0.5, 0.9], thick: 0.03 };
  const run = (W, n, f) => { for (let i = 0; i < n; i++) { if (f) f(i / n, i); W.step(1 / 60); } };
  const speed = (b) => C.norm(b.v);
  const Ry = (a) => [Math.cos(a), 0, Math.sin(a), 0, 1, 0, -Math.sin(a), 0, Math.cos(a)];
  // a ball dropped on the table comes to rest on it, and sleeps
  let W = P.world({ table, gripper: G });
  const b = W.add('ball', [0.05, 0, 0.15]);
  run(W, 150);
  check(Math.abs(W.poseOf(b).t[2] - P.BALL.r) < 0.0005 && speed(b) < 0.001 && b.asleep, `a ball dropped on the table rests on it (${(W.poseOf(b).t[2] * 1000).toFixed(2)} mm up) and sleeps`);
  // rolling: no slipping once it rolls, slowing by its rolling resistance (crr·g / (1 + 2/5) for a solid ball)
  W = P.world({ table, gripper: G });
  const r = W.add('ball', [-0.2, 0, P.BALL.r]); r.v = [0.5, 0, 0];
  run(W, 30); const v1 = r.v[0]; run(W, 30); const v2 = r.v[0], dec = (v1 - v2) / 0.5, want = (P.BALL.crr * 9.81) / 1.4;
  check(Math.abs(r.w[1] * P.BALL.r - r.v[0]) < 0.005 && Math.abs(dec - want) < 0.15 * want, `a rolling ball rolls without slipping and slows at ${dec.toFixed(3)} m/s² (rolling resistance: ${want.toFixed(3)})`);
  // spin about the contact's normal dies away
  W = P.world({ table, gripper: G });
  const sp = W.add('ball', [0, 0, P.BALL.r]); run(W, 10); sp.w = [0, 0, 20]; run(W, 60);
  check(Math.abs(sp.w[2]) < 0.5, `a ball spun on the table stops spinning within a second (${sp.w[2].toFixed(2)} rad/s left)`);
  // the mug: its exact shape
  const M = P.cupMassProps();
  check(P.cupSdf([0, 0, P.CUP.floor + 0.01]) > 0.009 && P.cupSdf([P.CUP.R + 0.01, -0.0, 0.02]) < 0.0101 && P.cupSdf([(P.CUP.R + P.CUP.Ri) / 2, P.CUP.Ri / 3, 0.04]) < 0 && P.cupSdf([P.CUP.handle.x + P.CUP.handle.a, 0, P.CUP.handle.z]) < 0 && M.com[0] > 0 && M.com[2] > 0.03 && M.com[2] < 0.05,
    `the mug's shape: open inside, its wall and handle solid; its centre of mass off its axis towards the handle (${(M.com[0] * 1000).toFixed(1)} mm) and ${(M.com[2] * 1000).toFixed(0)} mm up`);
  // a mug stands still and sleeps; a ball dropped in lands on its floor; the two sleep together
  W = P.world({ table, gripper: G });
  const c = W.add('cup', [0, 0, 0]);
  let tilt = 0;
  run(W, 120, () => { tilt = Math.max(tilt, P.tilt(c)); });
  const b3 = W.add('ball', [0.004, 0.003, 0.2]);
  run(W, 240);
  const inCup = C.sub(W.poseOf(b3).t, W.poseOf(c).t);
  check(tilt * D < 0.5 && Math.abs(W.poseOf(c).t[2]) < 0.0005 && Math.abs(inCup[2] - (P.CUP.floor + P.BALL.r)) < 0.0005 && Math.hypot(inCup[0], inCup[1]) < P.CUP.Ri - P.BALL.r + 0.001 && b3.asleep && c.asleep,
    `a mug stands on the table (tilts ${(tilt * D).toFixed(3)}°); a ball dropped in lands on its floor (${(inCup[2] * 1000).toFixed(1)} mm up), and both sleep`);
  // a hand moving near wakes them, and pushes the mug along
  const Rh = [0, 0, -1, 0, 1, 0, 1, 0, 0]; // the start pose's hand: fingers along +x, jaws along y
  run(W, 90, (s) => W.setRobot({ hands: [{ side: 1, pose: { R: Rh, t: [-0.25 + 0.2 * s, 0, 0.04] }, opening: 0 }] }));
  check(!c.asleep && c.t[0] > 0.05, `a hand coming near wakes them, and pushes the mug ${(c.t[0] * 100).toFixed(1)} cm`);
  // a push near the rim, following through, tips the mug over; a push at its foot slides it
  W = P.world({ table, gripper: G });
  const c2 = W.add('cup', [0, 0, 0]);
  run(W, 180, (s) => { const x = -0.1 + 0.25 * s, z = 0.07 + 0.08 * s; W.setRobot({ links: [{ id: 1, a: [x, -0.1, z], b: [x, 0.1, z], r: 0.015 }] }); });
  W.setRobot({}); run(W, 120);
  W = P.world({ table, gripper: G });
  const c3 = W.add('cup', [0, 0, 0]);
  run(W, 180, (s) => { const x = -0.1 + 0.2 * s; W.setRobot({ links: [{ id: 1, a: [x, -0.1, 0.012], b: [x, 0.1, 0.012], r: 0.01 }] }); });
  W.setRobot({}); run(W, 60);
  check(P.tilt(c2) * D > 80 && P.tilt(c3) * D < 1 && c3.t[0] > 0.1, `pushed near its rim the mug tips over (${(P.tilt(c2) * D).toFixed(0)}°); pushed at its foot it slides (${(c3.t[0] * 100).toFixed(1)} cm, upright)`);
  // let go leaning away from its handle: short of its tipping point it rights itself, past it it falls; towards the
  // handle it comes to rest on it
  const lean = (deg) => { const Ww = P.world({ table, gripper: G }), cc = Ww.add('cup', [0, 0, 0.03], Ry(deg / D)); run(Ww, 150); return P.tilt(cc) * D; };
  const l35 = lean(-35), l55 = lean(-55), lh = lean(55);
  check(l35 < 1 && l55 > 85 && lh > 30 && lh < 80, `a mug let go at 35° rights itself (${l35.toFixed(1)}°), at 55° falls over (${l55.toFixed(0)}°), and towards its handle rests on it (${lh.toFixed(0)}°)`);
  // the hands: the table stops them
  W = P.world({ table, gripper: G });
  const tipZ = G.finger.c[2] - G.finger.h[2];
  run(W, 90, (s) => W.setRobot({ hands: [{ side: 1, pose: { R: I, t: [0, 0, -tipZ + 0.05 - 0.1 * Math.min(1, 2 * s)] }, opening: 1 }] }));
  const tip = W.handPose(1).t[2] + tipZ;
  check(Math.abs(tip) < 0.003, `a hand sent 5 cm into the table stops on it (fingertips ${(tip * 1000).toFixed(1)} mm from its top)`);
  // ... and follow where they're sent, a little behind
  W = P.world({ table, gripper: G });
  let lag = 0;
  run(W, 120, (s) => { W.setRobot({ hands: [{ side: 1, pose: { R: I, t: [-0.1 + 0.2 * s, 0, 0.3] }, opening: 1 }] }); });
  lag = 0.2 * 0.5 - (W.handPose(1).t[0] - (-0.1 + 0.2 * (119 / 120)));
  const err = Math.abs(W.handPose(1).t[0] - (-0.1 + 0.2 * (119 / 120)));
  check(err < 0.01, `in free air a hand follows the arm moving at 10 cm/s within ${(err * 1000).toFixed(1)} mm`);
  // the gripper: the jaws close on the ball and hold it; lifting carries it; opening drops it
  W = P.world({ table, gripper: G });
  const b4 = W.add('ball', [0, 0, P.BALL.r]);
  run(W, 20);
  let hand = { R: I, t: [0, 0, P.BALL.r - G.finger.c[2]] }; // fingers down, jaws along y
  const drive = (n, f, open, Ww) => run(Ww || W, n, (s) => { if (f) hand = f(s); (Ww || W).setRobot({ hands: [{ side: 1, pose: hand, opening: open }] }); });
  drive(30, null, 1); drive(60, null, 0); // (the fingertips would be under the table: the table holds the hand up)
  const gap = W.hands[1].gap, gripped = !!W.hands[1].grip, h0 = W.handPose(1).t[2];
  drive(60, (s) => ({ R: I, t: [0, 0, P.BALL.r - G.finger.c[2] + 0.1 * s] }), 0); drive(30, null, 0);
  const lifted = W.poseOf(b4).t[2] - P.BALL.r, handUp = W.handPose(1).t[2] - h0;
  drive(90, null, 1);
  check(gripped && !W.hands[1].grip && Math.abs(gap - 2 * P.BALL.r) < 0.004 && lifted > 0.08 && Math.abs(lifted - handUp) < 0.002 && Math.abs(W.poseOf(b4).t[2] - P.BALL.r) < 0.001,
    `the gripper closes on the ball (jaws ${(gap * 1000).toFixed(1)} mm apart), lifts it ${(lifted * 100).toFixed(1)} cm with the hand (${(handUp * 100).toFixed(1)} cm) and drops it back on the table when opened`);
  // a mug held from the side and pressed into the table stays on it; lifted with the ball in it and turned, it pours
  W = P.world({ table, gripper: G });
  const c4 = W.add('cup', [0, 0, 0], Rz180), b5 = W.add('ball', [0, 0, 0.12]);
  run(W, 60);
  // Take the near wall with the tips; the 75 mm housing must stay outside the mug.
  const fz = -(G.finger.c[2]-G.finger.h[2])+P.CUP.R-.02;
  hand = { R: Rh, t: [-fz, 0, 0.04] };
  drive(30, null, 1); drive(40, null, 0);
  const heldMug = W.hands[1].grip && W.hands[1].grip.body === c4;
  drive(60, (s) => ({ R: Rh, t: [-fz, 0, 0.04 - 0.05 * s] }), 0); drive(30, null, 0);
  const pressed = W.poseOf(c4).t[2];
  drive(60, (s) => ({ R: Rh, t: [-fz, 0, -0.01 + 0.15 * s] }), 0);
  const up = W.poseOf(b5).t[2];
  drive(60, (s) => ({ R: C.mul3([1, 0, 0, 0, Math.cos(2.6 * s), -Math.sin(2.6 * s), 0, Math.sin(2.6 * s), Math.cos(2.6 * s)], Rh), t: [-fz, 0, 0.14] }), 0);
  drive(60, null, 0);
  const out = C.sub(W.poseOf(b5).t, W.poseOf(c4).t);
  check(heldMug && Math.abs(pressed) < 0.002 && up > 0.1 && C.norm(out) > 0.1 && W.hands[1].grip,
    `a mug held from the side and pressed into the table stays on it (${(pressed * 1000).toFixed(1)} mm); lifted with the ball in it and turned over, it pours the ball out`);
  // A grip on the mug: close the jaws at `at` (the hand's pose), then squeeze `sq` past where they met it (1: shut),
  // lift 12 cm (and `back` towards -x) over 1 s and hold 2 s. Its fastest turn, how far it tipped and where it ended.
  const gripLift = (rot, at, sq, back) => {
    const Ww = P.world({ table, gripper: G }), cc = Ww.add('cup', [0, 0, 0], rot), capped0 = Ww.capped;
    run(Ww, 30);
    let wmax = 0, open = 1, use = 0, slipped = false;
    const go = (n, f) => run(Ww, n, (s) => {
      Ww.setRobot({ hands: [{ side: 1, pose: f ? f(s) : at, opening: open }] }); wmax = Math.max(wmax, C.norm(cc.w));
      const g = Ww.record && Ww.record.hands[1] && Ww.record.hands[1].grip;
      if (g) { use = Math.max(use, g.use); slipped = slipped || g.slipping; }
    });
    go(30); open = 0; go(60);
    const h = Ww.hands[1], took = !!h.grip, gap = h.gap;
    open = Math.max(0, (gap - sq) / G.gapMax); go(10);
    const lift = (s) => ({ R: at.R, t: C.add(at.t, [-(back || 0) * s, 0, 0.12 * s]) });
    go(60, lift); go(120, () => lift(1));
    return { W: Ww, c: cc, h, took, gap, wmax, use, slipped, capped: Ww.capped - capped0, tilt: P.tilt(cc) * D, z: Ww.poseOf(cc).t[2], held: !!h.grip && h.touch[0] === cc && h.touch[1] === cc };
  };
  // pinched by its handle: a light pinch can't hold the mug's weight off to one side and it swings down about the jaws;
  // a firm one holds it
  // Approach the upper handle so the wider Robotiq housing clears the vessel rim.
  const hx = -(P.CUP.handle.x + P.CUP.handle.a) - 0.002, hz = P.CUP.handle.z+.01, atHandle = { R: I, t: [hx, 0, hz - G.finger.c[2]] };
  const hl = gripLift(Rz180, atHandle, 1/P.GRIP.k), hf = gripLift(Rz180, atHandle, 1);
  check(hl.took && Math.abs(hl.gap - 2 * P.CUP.handle.b) < 0.001 && hl.held && hl.tilt > 30 && hl.z > 0.06 && hf.held && hf.tilt < 5 && hf.z > 0.11,
    `pinched by its handle (jaws ${(hl.gap * 1000).toFixed(1)} mm apart) and lifted, the mug swings ${hl.tilt.toFixed(0)}° about the jaws held lightly and stays held; held firmly, ${hf.tilt.toFixed(1)}°`);
  check(hl.slipped && hl.use > 0.99 && !hf.slipped && hf.use < 0.9, `the record says so: the light pinch uses all the pads can hold and slips; the firm one ${(hf.use * 100).toFixed(0)}% of it, never slipping`);
  // taken from the side by the fingertips, lightly or firmly, either way round, lifted and moved: never spun up (it
  // once spun at hundreds of rad/s and ended above the jaws, still "held"), and either still between the pads or let go
  const Rz = (a) => [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1];
  const tipX = -(G.finger.c[2] - G.finger.h[2]);
  let spin = 0, capped = 0, astray = 0, runs = 0;
  for (const ov of [0.005, 0.01, 0.02, 0.03]) for (const rot of [I, Rz180]) for (const sq of [0.002, 1]) {
    const r = gripLift(rot, { R: Rh, t: [-P.CUP.R + ov - tipX, 0, 0.04] }, sq, 0.05);
    spin = Math.max(spin, r.wmax); capped += r.capped; runs++;
    if (!(r.held || (!r.h.grip && r.z < 0.06))) astray++;
  }
  check(spin < 20 && !capped && !astray, `the mug taken from the side by the fingertips (${runs} ways), lifted and moved, turns at most ${spin.toFixed(1)} rad/s and stays between the pads or is let go`);
  // a light grip lets the mug slide out of the jaws back onto the table; a firm one lifts it; opening a millimetre lets go
  const side = { R: Rh, t: [-P.CUP.R + 0.01 - tipX, 0, 0.04] }, sl = gripLift(I, side, .5/P.GRIP.k), sf = gripLift(I, side, 1);
  sf.W.setRobot({ hands: [{ side: 1, pose: { R: Rh, t: C.add(side.t, [0, 0, 0.12]) }, opening: (sf.gap + 0.001) / G.gapMax }] }); sf.W.step(P.H);
  check(sl.took && !sl.h.grip && sl.z < 0.002 && sf.held && sf.z > 0.11 && sf.tilt < 5 && !sf.h.grip,
    `held lightly (0.5 N) the mug slides out of the jaws onto the table (${(sl.z * 1000).toFixed(1)} mm up); held firmly it lifts ${(sf.z * 100).toFixed(1)} cm; opening 1 mm lets go at once`);
  // a pinch with only the fingertips on its rim lets it tip about the pads; with the whole pad it stays level
  const rimAt = (depth) => ({ R: Rz(Math.PI / 2), t: [(P.CUP.R + P.CUP.Ri) / 2, 0, P.CUP.H - depth - (G.pad.c[2] - G.pad.h[2])] });
  const rt = gripLift(Rz180, rimAt(0.003), 3/P.GRIP.k), rw = gripLift(Rz180, rimAt(0.025), 3/P.GRIP.k);
  check(rt.held && rt.tilt > 30 && rt.slipped && rw.held && rw.tilt < 5 && !rw.slipped, `pinched at3N by the fingertips on its rim the mug tips ${rt.tilt.toFixed(0)}° about the pads; pinched with the whole pad, ${rw.tilt.toFixed(1)}°`);
  // a hand moving fast knocks the ball on rather than passing through it
  W = P.world({ table, gripper: G });
  const b6 = W.add('ball', [0, 0, P.BALL.r]);
  run(W, 20);
  run(W, 20, (s) => W.setRobot({ hands: [{ side: 1, pose: { R: Rh, t: [-0.15 + 0.5 * s - 0.03, 0, 0.02] }, opening: 1 }] }));
  check(b6.t[0] > 0.05 && b6.v[0] > 0.5, `a hand moving at 1.5 m/s knocks the ball on, not through (${b6.v[0].toFixed(2)} m/s)`);
  // a body that falls off the table comes back after 2 s
  W = P.world({ table, gripper: G });
  const b7 = W.add('ball', [0.2, 0, P.BALL.r]); b7.v = [1, 0, 0];
  run(W, 60); const gone = b7.t[2] < -0.1;
  run(W, 200);
  check(gone && Math.abs(W.poseOf(b7).t[0] - 0.2) < 0.01 && Math.abs(W.poseOf(b7).t[2] - P.BALL.r) < 0.002, 'a ball that rolls off the table is put back where it started 2 s after it lands');
  // cheap enough for every frame: two hands, the ball and the mug
  W = P.world({ table, gripper: G }); W.add('cup', [0.1, -0.1, 0]); W.add('ball', [0.1, 0.1, P.BALL.r]);
  const t0 = process.hrtime.bigint();
  run(W, 120, (s) => W.setRobot({ hands: [{ side: 1, pose: { R: Rh, t: [-0.05 + 0.1 * s, 0.1, 0.05] }, opening: 1 }, { side: -1, pose: { R: Rh, t: [-0.05, -0.1, 0.05] }, opening: 1 }] }));
  const ms = Number(process.hrtime.bigint() - t0) / 1e6 / 120;
  budget(ms, 16,`a 60 Hz frame of the table with two hands takes ${ms.toFixed(2)} ms (budget 16.7 ms)`);
  // The grippers are rigid against each other and against the other arm: two hands driven through each other meet and
  // stop (neither passes into the other), each pushing with all its arm can (HAND.force); a hand swept through the
  // other arm's forearm stops against it, and through its own arm's (it hangs on that one) passes
  {
    const Wh = P.world({ gripper: G }), clash = [];
    let worst = 0;
    const gap = () => {
      let m = Infinity;
      const sp = (side) => { const b = Wh.hands[side].body; return b.sp.map((x) => ({ c: C.add(b.t, C.mulv(b.R, x.p)), r: x.r })); };
      for (const a of sp(1)) for (const b of sp(-1)) m = Math.min(m, C.norm(C.sub(a.c, b.c)) - a.r - b.r);
      return m;
    };
    run(Wh, 90, (s) => {
      const y = 0.2 - 0.3 * Math.min(1, 1.5 * s); // each sent 5 cm past the middle, into the other
      Wh.setRobot({ hands: [{ side: 1, pose: { R: I, t: [0, y, 0.3] }, opening: 1 }, { side: -1, pose: { R: I, t: [0, -y, 0.3] }, opening: 1 }] });
      if (Wh.record) { clash.push(...Wh.record.events.filter((e) => e.a.kind === 'hand' && e.b.kind === 'hand')); if (Wh.hands[1]) worst = Math.min(worst, gap()); }
    });
    const rh = Wh.record.hands[1], push = rh.contacts.filter((x) => x.other.kind === 'hand').reduce((v, x) => C.add(v, x.f), [0, 0, 0]);
    const felt = P.haptics(Wh.record, 1).touches.find((x) => x.via === 'hand') || {};
    // The outside metal carriers extend beyond the inward-facing rubber pads.
    check(worst > -0.002 && Wh.hands[1].body.t[1] > Wh.hands[-1].body.t[1] && Math.abs(push[1] - P.HAND.force) < 0.1 * P.HAND.force && clash.length >= 1 && clash[0].a.mat === 'aluminium' && felt.mat === 'aluminium',
      `two grippers driven into each other meet and stop (overlap at most ${(-worst * 1000).toFixed(1)} mm), pushing with ${push[1].toFixed(1)} N (all an arm can: ${P.HAND.force} N); a clank at ${((clash[0] || {}).speed || 0).toFixed(2)} m/s, felt as ${felt.mat || 'nothing'}`);
    // (the link runs along y at x = 10 cm, level with the fingers; overlap is the deepest any of the hand's spheres goes into it)
    const sweep = (link) => {
      const Ws = P.world({ gripper: G }), L = { id: link, a: [0.1, -0.2, 0.3], b: [0.1, 0.2, 0.3], r: 0.032 };
      let over = 0;
      run(Ws, 90, (s) => {
        Ws.setRobot({ links: [L], hands: [{ side: 1, pose: { R: I, t: [-0.1 + 0.3 * Math.min(1, 1.5 * s), 0, 0.3 - G.finger.c[2]] }, opening: 1 }] });
        const b = Ws.hands[1] && Ws.hands[1].body;
        if (b) for (const x of b.sp) over = Math.min(over, P.sphereCapsule(C.add(b.t, C.mulv(b.R, x.p)), x.r, L.a, L.b, L.r).dist);
      });
      return { x: Ws.handPose(1).t[0], over };
    };
    const other = sweep('-1f'), own = sweep('1f');
    check(other.x < 0.1 && other.over > -0.002 && own.x > 0.19, `a gripper swept through the other arm's forearm stops against it (its wrist at ${(other.x * 100).toFixed(1)} cm, overlapping it ${(-other.over * 1000).toFixed(1)} mm at most); through its own arm's, it passes (${(own.x * 100).toFixed(1)} cm)`);
  }
  // A gripper dragged down into the table, as the page drags it: the pointer goes on 10 cm below the top, then comes back
  // up 1 cm. Held back (holdBack, as the page does: the target at most PRESS past where the hand rests, the rest of the
  // pointer's travel taken up by its offset) it presses lightly and comes up at once; sent where the pointer is, it
  // presses with all the arm has and stays down until the pointer is back above the table
  {
    const drag = (hold) => {
      const Wd = P.world({ table, gripper: G }), tz = -(G.finger.c[2] - G.finger.h[2]), grip = (t) => C.add(t, C.mulv(Rh, [0, 0, G.finger.c[2]]));
      let off = [0, 0, 0], target = [0, 0, 0.045 + 0.03], F = 0, x0 = null;
      const step = (ptr) => {
        let want = C.add(ptr, off);
        if (hold && Wd.record) {
          const ph = Wd.handPose(1), sh = P.holdBack(Wd.record.hands[1], grip(ph.t), grip(want));
          want = C.add(want, sh); off = C.add(off, sh);
        }
        target = want;
        Wd.setRobot({ hands: [{ side: 1, pose: { R: Rh, t: target }, opening: 1 }] }); Wd.step(1 / 60);
      };
      for (let i = 0; i < 60; i++) step([0, 0, 0.075 - 0.175 * Math.min(1, i / 40)]); // down to 10 cm under the top
      F = Wd.record.hands[1].force[2]; x0 = Wd.handPose(1).t[0];
      const z0 = Wd.handPose(1).t[2];
      for (let i = 0; i < 20; i++) step([0, 0, -0.1 + 0.01 * Math.min(1, i / 5)]); // the pointer up 1 cm
      return { F, up: Wd.handPose(1).t[2] - z0, slid: Math.abs(Wd.handPose(1).t[0] - x0) };
    };
    const held = drag(true), raw = drag(false);
    check(held.F > 5 && held.F < 20 && held.up > 0.01 - P.PRESS - 0.001 && held.slid < 0.002 && raw.F > 0.9 * P.HAND.force && raw.up < 0.001,
      `a gripper dragged 10 cm into the table presses with ${held.F.toFixed(1)} N and rises ${(held.up * 1000).toFixed(1)} mm when the pointer comes up 10 mm (the first ${P.PRESS * 1000} mm only lets the press off; sliding ${(held.slid * 1000).toFixed(1)} mm); sent where the pointer is, ${raw.F.toFixed(0)} N and ${(raw.up * 1000).toFixed(1)} mm`);
  }
  // A gripper tilted 23° about its fingers, dragged level (in a horizontal plane) 5 cm into the other gripper. Held back
  // in the drag plane it rests against it at its own height and with a lighter preload. Without holdBack the drive
  // spends all its force on the push; round housings and articulated fingers may interlock instead of sliding apart.
  {
    const Rt = C.mul3([1, 0, 0, 0, Math.cos(0.4), -Math.sin(0.4), 0, Math.sin(0.4), Math.cos(0.4)], Rh), z = 0.3;
    const drag = (hold) => {
      const Wd = P.world({ gripper: G }), grip = (t, R) => C.add(t, C.mulv(R, [0, 0, G.finger.c[2]]));
      let off = [0, 0, 0];
      for (let i = 0; i < 150; i++) {
        let want = C.add([0, 0.25 - 0.3 * Math.min(1, i / 80), z], off);
        if (hold && Wd.record) {
          const ph = Wd.handPose(1), sh = P.holdBack(Wd.record.hands[1], grip(ph.t, ph.R), grip(want, Rt), undefined, [0, 0, 1]);
          want = C.add(want, sh); off = C.add(off, sh);
        }
        Wd.setRobot({ hands: [{ side: 1, pose: { R: Rt, t: want }, opening: 1 }, { side: -1, pose: { R: Rh, t: [0, 0, z] }, opening: 1 }] });
        Wd.step(1 / 60);
      }
      return { dz: Wd.handPose(1).t[2] - z, other: Wd.handPose(-1).t[2] - z, push: Wd.record.hands[1].contacts.filter((x) => x.other.kind === 'hand').reduce((v, x) => v + C.norm(x.f), 0) };
    };
    const held = drag(true), raw = drag(false);
    check(Math.abs(held.dz) < 0.002 && Math.abs(held.other) < 0.002 && held.push > 2 && held.push < 20 && raw.push > held.push*2,
      `a tilted gripper dragged level into the other stays at its height (${(held.dz * 1000).toFixed(1)} mm off, the other ${(held.other * 1000).toFixed(1)} mm), pushing ${held.push.toFixed(1)} N; without holdBack it presses ${raw.push.toFixed(1)} N`);
  }
  // The record: impacts, touches and the forces on the hands (for the force arrows, the sounds and haptics).
  check(Object.values(P.MATERIALS).every((v, i, a) => Number.isInteger(v) && v > 0 && a.indexOf(v) === i) && P.MATERIALS.wood === 1 && P.MATERIALS.ceramic === 2 && P.MATERIALS.rubber === 3 && P.MATERIALS.aluminium === 4 && P.MATERIALS.stone === 5,
    'materials keep their ids (they go over the air): wood 1, ceramic 2, rubber 3, aluminium 4, stone 5');
  {
    // a ball dropped 13 cm bounces: impacts, stainless steel on wood, the first at the speed it fell to, each about the
    // restitution times the last; none once it rests
    let Wr = P.world({ table, gripper: G }), ev = [];
    const bd = Wr.add('ball', [0.05, 0, 0.15]);
    run(Wr, 90, () => { if (Wr.record) ev.push(...Wr.record.events); });
    const fall = Math.sqrt(2 * 9.81 * (0.15 - P.BALL.r)), e0 = ev[0] || { a: {}, b: {} }, rest = [];
    run(Wr, 60, () => rest.push(...Wr.record.events));
    const ratios = ev.slice(1).map((e, i) => e.speed / ev[i].speed), high = ev.length > 1 ? (ev[1].t - ev[0].t) ** 2 * 9.81 / 8 : 0;
    check(ev.length >= 4 && Math.abs(e0.speed - fall) < 0.03 * fall && ev.every((e) => e.a.mat === 'stainless' && e.b.kind === 'table' && e.b.mat === 'wood' && Math.abs(e.p[2]) < 0.005) && ratios.every((r) => r > 0.45 && r < 0.7) && Math.abs(high - 0.13 * P.BALL.e ** 2) < 0.006 && !rest.length,
      `a ball dropped 13 cm bounces: impacts at ${ev.map((e) => e.speed.toFixed(2)).join(', ')} m/s (it fell to ${fall.toFixed(2)}), the first bounce ${(high * 100).toFixed(1)} cm high; none once it rests`);
    // thrown low with backspin onto a lacquered table (its grip 0.12): it bounces, skids (slipping less and less) and
    // rolls; the record's slip falls at the rate friction gives: mu·g·(1 + 5/2) for a solid ball, less the rolling
    // resistance that holds back its spinning up (5/2·crr·g)
    const Wl = P.world({ table: { R: I, t: [0, 0, 0], size: [2, 0.6], thick: 0.03, mu: 0.12 }, gripper: G }), bl = Wl.add('ball', [-0.9, 0, 0.15]);
    bl.v = [2.2, 0, -0.4]; bl.w = [0, -170, 0];
    const slips = [], hits = [];
    let rolls = {};
    run(Wl, 90, () => {
      if (!Wl.record) return;
      hits.push(...Wl.record.events);
      const t = Wl.record.touches.find((x) => x.a.id === bl.id);
      slips.push(t && hits.length >= 5 ? t.slip : null);
      if (t && hits.length >= 5 && t.slip < 0.01 && !rolls.roll) rolls = t;
    });
    const sk = slips.map((x, i) => [i, x]).filter(([, x]) => x !== null && x > 0.1), rate = sk.length > 2 ? (sk[0][1] - sk[sk.length - 1][1]) / ((sk[sk.length - 1][0] - sk[0][0]) / 60) : 0, want = 9.81 * (3.5 * 0.12 - 2.5 * P.BALL.crr);
    check(hits.length >= 5 && sk.length >= 10 && Math.abs(rate - want) < 0.1 * want && rolls.slip < 0.01 && rolls.roll > 0.5,
      `thrown with backspin it bounces ${hits.length} times, skids ${(sk.length / 60).toFixed(2)} s, its slip falling at ${rate.toFixed(2)} m/s² (friction: ${want.toFixed(2)}), then rolls at ${(rolls.roll || 0).toFixed(2)} m/s`);
    // a ball rolling: its touch with the table rolls at its speed and hardly slips, with its weight
    Wr = P.world({ table, gripper: G });
    const br = Wr.add('ball', [-0.2, 0, P.BALL.r]); br.v = [0.5, 0, 0];
    run(Wr, 30);
    const tr = Wr.record.touches.find((x) => x.a.id === br.id && x.b.kind === 'table') || {};
    check(Math.abs(tr.roll - br.v[0]) < 0.02 && tr.slip < 0.01 && Math.abs(tr.force - P.BALL.mass * 9.81) < 0.05 * P.BALL.mass * 9.81,
      `a rolling ball: its touch rolls at ${(tr.roll || 0).toFixed(3)} m/s (it moves at ${br.v[0].toFixed(3)}), slips ${((tr.slip || 0) * 1000).toFixed(1)} mm/s, and presses with its weight (${(tr.force || 0).toFixed(3)} N)`);
    // a hand pressed into the table: the table pushes back with all the hand can push (HAND.force), up
    Wr = P.world({ table, gripper: G });
    const tz = G.finger.c[2] - G.finger.h[2];
    run(Wr, 90, (s) => Wr.setRobot({ hands: [{ side: 1, pose: { R: I, t: [0, 0, -tz + 0.05 - 0.1 * Math.min(1, 2 * s)] }, opening: 1 }] }));
    const hp = Wr.record.hands[1], tc = hp.contacts.filter((x) => x.other.kind === 'table');
    check(Math.abs(hp.force[2] - P.HAND.force) < 0.05 * P.HAND.force && Math.hypot(hp.force[0], hp.force[1]) < 1 && tc.length && tc.every((x) => x.f[2] > 0 && Math.abs(x.p[2]) < 0.002),
      `a hand pushed into the table feels it push back with ${hp.force[2].toFixed(1)} N (all it can push: ${P.HAND.force} N), at its fingertips on the top`);
    // dragged along the table it slides on wood at the speed it moves
    run(Wr, 60, (s) => Wr.setRobot({ hands: [{ side: 1, pose: { R: I, t: [0.1 * s, 0, -tz - 0.01] }, opening: 1 }] }));
    const hs = P.haptics(Wr.record, 1).touches.find((x) => x.mat === 'wood') || {};
    check(hs.type === 'slide' && hs.id === 1 && hs.via === 'hand' && Math.abs(hs.speed - 0.1) < 0.02 && hs.force > 1,
      `dragged at 10 cm/s along the table, the hand's operator should feel ${hs.type} on wood at ${((hs.speed || 0) * 100).toFixed(1)} cm/s with ${(hs.force || 0).toFixed(1)} N`);
    // the gripper on the ball: closing on it is an impact on its pads; held up, the grip carries its weight; knocked
    // into a mug, the operator feels ceramic through it; a ball dropped elsewhere isn't felt
    Wr = P.world({ table, gripper: G });
    const bg = Wr.add('ball', [0, 0, P.BALL.r]), mug = Wr.add('cup', [0.15, 0, 0]);
    run(Wr, 20);
    const far = Wr.add('ball', [0.15, 0.3, 0.3]);
    let hnd = { R: I, t: [0, 0, P.BALL.r - G.finger.c[2]] }, felt = [], heard = [];
    const go = (n, f, open) => run(Wr, n, (s) => {
      if (f) hnd = f(s);
      Wr.setRobot({ hands: [{ side: 1, pose: hnd, opening: open }] });
      if (Wr.record) { felt.push(...P.haptics(Wr.record, 1).impacts); heard.push(...Wr.record.events); }
    });
    go(30, null, 1); go(60, null, 0);
    const grasp = felt.filter((x) => x.via === 'hand' && x.mat === 'stainless'), padHits = heard.filter((x) => (x.a.part === 'pad' || x.b.part === 'pad'));
    felt = [];
    go(60, (s) => ({ R: I, t: [0, 0, P.BALL.r - G.finger.c[2] + 0.1 * s] }), 0); go(60, null, 0);
    const g = Wr.record.hands[1].grip || {}, w = P.BALL.mass * 9.81;
    check(grasp.length >= 1 && padHits.length >= 1 && heard.some((x) => x.a.id === far.id && x.b.kind === 'table') && felt.every((x) => x.mat === 'stainless'),
      `closing on the ball is an impact on the pads (felt: ${grasp.map((x) => (x.speed * 100).toFixed(0) + ' cm/s').join(', ')}); a ball dropped elsewhere is heard but not felt`);
    check(g.kind === 'ball' && Math.abs(g.load - w) < 0.1 * w && g.force[2] < 0 && !g.slipping && g.use < 1 && Wr.record.hands[1].hold > g.load,
      `held up, the grip carries the ball's weight (${(g.load || 0).toFixed(3)} N, ${w.toFixed(3)} N), down on the fingers, within what the pads hold (${Wr.record.hands[1].hold.toFixed(1)} N)`);
    // Keep the cylindrical housing above the rim, so this measures the held ball's hit.
    go(30, (s) => ({ R: I, t: [0, 0, P.BALL.r - G.finger.c[2] + 0.1 - 0.05 * s] }), 0);
    felt = [];
    go(24, (s) => ({ R: I, t: [0.12 * s, 0, P.BALL.r - G.finger.c[2] + 0.05] }), 0); go(10, null, 0);
    const knock = felt.find((x) => x.via === 'held') || {};
    check(knock.mat === 'ceramic' && knock.id === 2 && knock.through === 'stainless' && knock.speed > 0.15,
      `knocked into a mug, the operator feels it through the ball: ceramic, through stainless steel, at ${((knock.speed || 0) * 100).toFixed(0)} cm/s`);
  }
  // the sound of it (sound.js): an impact's amplitude in proportion to its speed, brighter when harder; rubber damps a
  // ring, metal and ceramic ring on
  const S = require(path.join(__dirname, '../..', 'robo-task/sound.js'));
  const hit = (a, b, v) => S.hitVoice({ a: { mat: a }, b: { mat: b }, speed: v }, 1);
  const ring = (vv) => Math.max(...vv.modes.map((m) => m.decay)), top = (vv) => vv.modes.filter((m) => m.f > 400).reduce((x, m) => x + m.amp, 0) / vv.modes.reduce((x, m) => x + m.amp, 0);
  const soft = hit('ceramic', 'rubber', 0.5), hard = hit('ceramic', 'aluminium', 0.5);
  const lin = [0.2, 0.5, 1, 2, 3.9].every((v) => Math.abs(hit('rubber', 'wood', v).gain - v / S.IMPACT_FULL) < 1e-12);
  check(lin && hit('rubber', 'stone', 5).gain === 1 && top(hit('rubber', 'wood', 2)) > top(hit('rubber', 'wood', 0.3)) && hit('rubber', 'wood', 2).click.amp > hit('rubber', 'wood', 0.3).click.amp && ring(soft) < 0.6 * ring(hard) && Object.keys(P.MATERIALS).every((m) => S.SOUNDS[m]) && hard.modes.every((m) => m.f > 0 && m.decay > 0 && m.amp > 0),
    `contact sounds: an impact's amplitude is its speed over ${S.IMPACT_FULL} m/s, and a harder one is brighter; the mug rings ${(ring(soft) * 1000).toFixed(0)} ms struck by rubber, ${(ring(hard) * 1000).toFixed(0)} ms by metal; every material has a sound`);
  const lv = (o) => S.loopVoices(Object.assign({ a: { mat: 'rubber' }, b: { mat: 'wood' }, force: 0.3, slip: 0, roll: 0 }, o)), one = (o, ty) => lv(o).find((x) => x.type === ty);
  const skid = lv({ slip: 1, roll: 1.5 });
  check(one({ roll: 0.3 }, 'roll') && !one({ roll: 0.3 }, 'slide') && Math.abs(one({ roll: 0.6 }, 'roll').gain - 2 * one({ roll: 0.3 }, 'roll').gain) < 1e-12 && Math.abs(one({ slip: 0.4 }, 'slide').gain - 2 * one({ slip: 0.2 }, 'slide').gain) < 1e-12 && one({ slip: 0.4 }, 'slide').f > one({ slip: 0.2 }, 'slide').f && skid.length === 2 && !lv({ roll: 0.01 }).length,
    'a touch\'s sounds: rolling rumbles and sliding hisses, each as loud as its speed (twice as fast, twice as loud), a skid does both, and a still touch is silent');
  const steel=lv({a:{mat:'stainless'},roll:.3}),robot=hit('aluminium','aluminium',1);
  check(steel.some(v=>v.type==='grain')&&steel.find(v=>v.type==='roll').f<one({roll:.3},'roll').f&&ring(robot)<.05&&robot.modes.every(m=>m.f<1000)&&P.MATERIALS.stainless===6,
    'a steel marble has a heavy rolling body and upper grain; robot metal makes a short low knock; existing wire material IDs stay fixed');
  const gate=S.impactGate(),event={type:'impact',t:0,impulse:.1,a:{kind:'hand',id:1},b:{kind:'ball',id:2}};
  const first=gate({time:.01,events:[event,{...event,impulse:.2}],touches:[]});
  const chatter=gate({time:.08,events:[{...event,t:.07}],touches:[event]});
  gate({time:.2,events:[],touches:[event]});
  const held=gate({time:.25,events:[{...event,t:.24}],touches:[]}),fresh=gate({time:.5,events:[{...event,t:.49}],touches:[]});
  check(first.length===1&&first[0].impulse===.2&&!chatter.length&&!held.length&&fresh.length===1,'audio coalesces jaw features and contact chatter, then rearms after real separation');
};
