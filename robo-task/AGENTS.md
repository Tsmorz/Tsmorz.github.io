# robo-task

This page demonstrates two robot grippers with nRF controllers and the P4 IR camera.
It starts in the physics task scene and has no webcam, AprilTag, calibration-board,
voice, recording or streaming workflow. The old `/tag-tracker/` address redirects here.

## Editing and checking

- Product copy and task instructions live in `_data/robo_tasks.yml`, `_data/robo_demo.yml`
  and `_data/robo_connection.yml`. Do not put product prose in application logic.
- Plain scripts, CSS and HTML; no bundler. Keep no-DOM logic in the cores.
- `geometry-core.js` / `RoboMath` supplies metre translations and row-major rotations.
  Camera API values use millimetres and a different frame; only `ir-core.js` converts them.
- Run `task versions` after script changes, `task check:robo-task` while iterating and
  `task ci` before completion. `task shot -- /robo-task/` checks the real page; inspect
  desktop and phone output. Source checks never replace browser checks.
- `script/robo-task/` retains physical regression fixtures. Wall-clock bounds warn in
  CI; deterministic physical checks always fail on a violation. Existing pending cloth
  pickup/friction checks stay visible until the mechanism supports them.
- The bridge and guides are excluded from Jekyll output. Run Python tests with `-B`
  so generated caches do not enter the published application folder.

## Look and input

Use cool greys, ink, violet and Archivo; amber means a warning. Panels use 1 px
outlines and 4 px corners. Keep the silver robot, black joints, Robotiq 2F-85 grippers,
one tubular mast and AMR chassis. No human avatars, rewards or story rooms.
Canvases get their layout size from CSS; JS changes only the pixel buffer.

Only actual grippers are pickable. Picking and drawing share the current camera.
Preserve the elbow on pointer takeover and keep drag corrections in the selected
plane. Wrist rotation limits must never recruit the shoulder to force an angle.
Keep `MIN_BEND`, finite joint limits and bounded slewing.

## Device boundaries

- `device-core.js` mirrors nRF actuator status and the HC/1 contact codec. Check both
  against current controller firmware before changing layouts or accepted lengths.
- `device-link.js` uses the real contact-feedback GATT service. Hand binding and trigger
  calibration come from the controller. Never silently rewrite servo settings or
  hand identity. One controller belongs to one hand.
- A plugged-in controller this page may use goes over USB, which `usb-controller.js` shapes like
  its Bluetooth device, so every rule here holds for both. That file, `probe-stream.js` and
  `swd.js` are copies: change them in `esp32-p4-ir-tracker/nrf-controller/tools/dashboard/`, then
  `task publish-usb-link` there. They are ES modules, imported only once a browser shows a
  permitted board or the visitor presses Use USB.
- Send only bounded, fresh contact frames; drop busy writes rather than queuing.
  Reset/disable/blur/hidden/disconnect stop live feedback. The board owns the servo's
  high-rate force loop and finite command expiry; never close force over the browser.
- `ir-core.js` rejects ambiguous identities, assumed metric scale, predicted/lost poses,
  stale optical observations and replayed sequences. Neutral is explicit and in memory.
  Camera restart or epoch regression invalidates it.
- Camera frame is X right, Y down, Z forward. The facing-operator transform is robot
  X=-camera Z, Y=camera X, Z=-camera Y; it is a proper rotation, never a reflection.
- Public HTTPS cannot directly fetch the LAN camera. `camera-bridge.py` serves the
  built page on loopback and proxies only `/poses` and `/identity` from an explicitly
  selected local camera. Never broaden camera CORS or expose credentials to the page.
- Firmware work belongs in `esp32-p4-ir-tracker/nrf-controller/`. This site's bridge
  reads public pose endpoints and does not enroll tags, change camera settings or flash.

## Physics and tasks

Keep fixed 240 Hz substeps, contact friction, warm starting, sleeping and bounded
reactions together. Rendering follows physical state without moving objects.
`W.contactState` is the latest fixed-step load; old render averages never renew feedback.
Rigid grip loads include joint and pad forces; internal cancellation is not external load.
Match collision, rendering and inertia; never renumber `MATERIALS` wire IDs.

Every task uses the shared `ready.joints` pose in YAML. Restart atomically clears
pointer capture, contact history, sounds, live feedback and input neutral, then reseeds
robot/objects. `W.initialize` settles supports while clocks and mechanisms are paused.
All tasks are freely selectable. Guidance reads actual constraints and never moves
props or awards success. Keep empty-gripper retreat and actual grasp/release checks.

Laptop layouts use the viewport for the workbench, leaving instructions and setup
in dialogs. `layout-browser.js` verifies every task at small laptop sizes with
no page overflow. `view-core.js` rotates the robot-eye camera in place; picking and
drawing must use that same final camera. View changes never rotate hand targets.
Keep the joined Outside/Robot eyes toggle and the visible Sound control.

Stack goals need loaded support evidence along table → A → B → C and current face
geometry. Preserve valid sleeping support groups without accepting coordinates
alone. Unpinned rope contacts use actual hand/arm geometry and finite opposite
impulses; an open jaw gap must never become an invisible solid or adhesive grip.
Preserve the cord's SI `axial_stiffness` (EA, N), `bending_stiffness` (EI, N m²),
rest-length-weighted masses and internal retardation times across mesh changes.
Do not replace contact friction with velocity multipliers, cap free-flight speed,
or make grasped nodes immovable. Table contact must preserve the entering side
even when a correction ends inside the slab. Solve final support constraints
after strand contacts; keep finite edges and underside contacts physical.
Every rope constraint shares one `RopeBodies`
arena per substep; add incremental multipliers during the solve and commit once.
`inHandState` reactions are already in the current wrist wrench and must not be
added to feedback again. Free rope rendering follows its collision polyline.
Rope impact history is bounded to 100 ms so hits survive a render frame's substeps.
`sound-link.js` consumes each physics record once; pause, hide and reset end ringing
voices as well as continuous contact noise. Resume never replays old impacts.

The `squeeze` task tests the trigger's feel: foam on a large hard block in front of each gripper.
A prop's `feel` (per mille, the controller dashboard's own presets) is sent as the object's
uncompressed width, from `between()` the pads before they touch, so a fast squeeze meets a wall
that is already there. Never send a soft prop's current gap: the wall would retreat with the
finger. `soft` (one box only) narrows the collision shape with the jaws; the page draws the same
`scale`. Other props keep the load-based feedback.

The tray's rim-contact failure latches until restart. Completion needs a clean elevated
two-hand hold and released set-down. Rope goals require actual loop/thread/cinch evidence;
crossed endpoint positions alone cannot prove a knot. The rope model is an approximation,
so full manual knot tying and physical haptic feel remain bench acceptance.

Cotton uses areal density kg/m², membrane moduli N/m and bending rigidity N·m. Preserve
these across solver/mesh changes. Do not script fabric-fold playthroughs; deterministic
nonfold drape/drop/stretch/bend/grip tests are allowed. Keep finite barycentric grips,
real opposing pad pressure, cloth slip/reopen behavior and equal/opposite reactions.
Live cloth solver misses apply the best finite iterate; tests may enable strict throws.
Keep bounded candidate/Newton budgets and operator contact storage.

Pouring conserves fluid and momentum. Entry needs a mouth crossing; receiver collection
occurs at its free surface/floor. Exterior walls and handles spill. Apply source emission
before rigid gravity and parcel transport afterward. `W.setFluid` preserves world P/L,
shape origin and grip anchors; restore dry properties before refilling on restart.
