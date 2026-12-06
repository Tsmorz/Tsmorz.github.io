// Actual camera-independent identity manager: no invented LED IDs or pose injection.
module.exports = function ({ check }) {
  const C = require('../../tag-tracker/tracker-core'), Tracking = require('../../tag-tracker/ir-tracking-core');
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1], cam = { ...C.guessIntrinsics(640, 480, 70), guess: false };
  const primary = { key: 'primary', cam, T: { R: I, t: [0, 0, 0] } }, secondary = { key: 'secondary', cam, T: { R: C.rodrigues([0, Math.PI, 0]), t: [0, 0, 2] } };
  const points = [[-.2, 0, 1], [.2, 0, 1]];
  const see = (camera, positions = points) => positions.map((point) => { const t = C.compose(C.inverse(camera.T), { R: I, t: point }).t; return { center: C.project(cam, t), radius: 8, t, sigma: .03, size: .04, points: [] }; });
  const update = (manager, camera, candidates, time, anchor = false) => {
    const assigned = manager.assign(camera, candidates, time, { anchor });
    for (const q of assigned.tracks) manager.correct(q.id, C.compose(camera.T, { R: I, t: q.t }).t, time, [0, 0, 0], q.sigma);
    return assigned;
  };
  {
    const manager = new Tracking.Tracks([0, 1]);
    check(!update(manager, secondary, see(secondary), 1).tracks.length && !manager.acquired, 'IR identities cannot initialize from an arbitrary secondary camera image order');
    const clutter = [...see(primary), { ...see(primary)[0], center: [30, 30], t: [-.5, -.5, 1] }];
    check(!update(manager, primary, clutter, 1.01, true).tracks.length && !manager.acquired, 'IR extra initial bright objects cannot invent extra identities or partially arm acquisition');
    const acquired = update(manager, primary, see(primary).reverse(), 1.02, true);
    check(acquired.tracks.map((track) => track.id).join(',') === '0,1' && acquired.tracks[0].center[0] < acquired.tracks[1].center[0], 'IR initial roles use declared primary-camera image order independently of detector array order');
    const transferred = update(manager, secondary, see(secondary), 1.04);
    check(transferred.tracks.length === 2 && transferred.tracks.find((track) => track.id === 0).center[0] > transferred.tracks.find((track) => track.id === 1).center[0], 'IR a calibrated opposite camera preserves physical controller identity when its image order reverses');
  }
  {
    const manager = new Tracking.Tracks([0, 1]); update(manager, primary, see(primary), 1, true);
    let latest;
    for (let i = 1; i <= 9; i++) latest = update(manager, secondary, see(secondary), 1 + i * .1);
    check(latest.tracks.length === 2 && [...manager.records.values()].every((record) => record.time === 1.9) && latest.ambiguous.length === 0, 'IR observations from another calibrated camera keep identities live through900ms of primary-camera loss');
    check(update(manager, primary, see(primary), 2).tracks.length === 2, 'IR a returning primary camera rejoins the current rig identities without reacquisition');
  }
  {
    const manager = new Tracking.Tracks([0, 1]); update(manager, primary, see(primary), 1, true);
    for (let i = 1; i <= 14; i++) update(manager, primary, see(primary).slice(0, 1), 1 + i * .1);
    check(manager.records.get(0).time > 2.39 && manager.records.get(1).time === 1, 'IR one missing controller does not stop corrections for its visible peer');
    const recovered = update(manager, secondary, see(secondary), 2.5);
    check(recovered.tracks.length === 2 && manager.records.get(1).time === 2.5, 'IR a uniquely predicted controller returns after1.5seconds through a different camera');
    for (let i = 1; i <= 24; i++) update(manager, primary, see(primary).slice(0, 1), 2.5 + i * .1);
    const expired = update(manager, primary, see(primary), 5);
    check(expired.tracks.length === 1 && expired.tracks[0].id === 0 && expired.lost.includes(1) && manager.records.get(1).time === 2.5, 'IR beyond the2second recovery bound only the stale identity expires and returning lights cannot silently become that hand');
    manager.reset([0, 1]);
    check(update(manager, primary, see(primary), 5.1, true).tracks.length === 2, 'IR deliberate reset permits safe reinitialization after an unbounded controller absence');
  }
  {
    const manager = new Tracking.Tracks([0, 2, 1]), positions = [[-.5, 0, 1], [-.03, 0, 1], [.03, 0, 1]];
    update(manager, primary, see(primary, positions), 1, true);
    const merged = see(primary, [positions[0], [.002, 0, 1], [.004, 0, 1]]), ambiguous = update(manager, primary, merged, 1.03);
    check(ambiguous.tracks.length === 1 && ambiguous.tracks[0].id === 0 && ambiguous.ambiguous.includes(2) && ambiguous.ambiguous.includes(1) && manager.records.get(2).time === 1 && manager.records.get(1).time === 1, 'IR an ambiguous crossing holds only affected identities and cannot erase the separate controller observation');
    check(update(manager, secondary, see(secondary, positions), 1.04).tracks.length === 3, 'IR another camera with separated rays can resolve a locally ambiguous controller view');
  }
  {
    const manager = new Tracking.Tracks([0, 1]); update(manager, primary, see(primary), 1, true);
    const unplaced = manager.assign({ ...secondary, T: null }, see(secondary), 1.1);
    check(!unplaced.tracks.length && unplaced.lost.length === 2 && [...manager.records.values()].every((record) => record.time === 1), 'IR an unplaced camera cannot update common-frame controller records');
    const before = JSON.stringify([...manager.records]); manager.correct(0, [100, 100, 100], .5, [0, 0, 0], .01);
    check(JSON.stringify([...manager.records]) === before && !manager.assign(primary, see(primary), .8).tracks.length, 'IR overtaken corrections and observations cannot rewind a controller track');
  }
};
if (require.main === module) {
  let failures = 0;
  module.exports({ check(ok, message) { console.log((ok ? '  ok   ' : '  FAIL ') + message); if (!ok) failures++; } });
  process.exitCode = failures ? 1 : 0;
}
