# Soft braided cord approximation

The knot task uses a 0.9 m, 60 g, 10 mm diameter cord with 97 material nodes
(96 contact segments, approximately 9.4 mm apart). The YAML parameters are
engineering estimates for a soft braided cord, not measurements of a particular
product. Stretch and bend should be calibrated against a physical specimen before
using this demo as a force reference.

## Mechanics

`rope-material.js` uses lumped endpoint/interior masses, axial energy
`EA (length - rest)² / (2 rest)`, and isotropic turning-angle bending energy
`EI angle² / (2 dual-length)`. The default EA is 500 N and EI is 2e-5 N m².
Accumulated XPBD multipliers use compliance divided by the squared fixed timestep.
The stretch chain and banded bending system are each solved as a block across
the strand, avoiding propagation through dozens of independent local springs.
Grip corrections use the stretch chain's reciprocal Schur response and update
its material multipliers together, so a held patch does not stretch a few local
segments while waiting for tension to propagate along the cord.
Kelvin–Voigt internal damping acts on stretch/turning rates. Rigid translation and
rotation are not ambient drag modes. Gravity is 9.81 m/s²; free flight has no speed
clip.

`rope-contact.js` handles finite-radius table, floor, prop and strand witnesses.
Contact is unilateral. Tangential multipliers obey static/kinetic Coulomb cones,
so friction disappears when support disappears. Swept contact candidates retain
entering-side separation when a moving strand crosses between endpoint poses.
The demo coefficients are table .80/.60 and strand .85/.65 (static/kinetic).
These depend on
actual cord construction, surface finish and moisture and need measurement.

`rope-grasp.js` uses a material coordinate inside the two real opposing pad faces.
Traction is bounded by the current shared jaw pressure and rubber friction
(1.10 static/.85 kinetic in the demo profile). Tangential grip compliance is
2e-4 m/N (5 kN/m),
also an engineering estimate of the combined cord/rubber patch. A weak pinch
feeds through the pads; leaving the pad footprint drops the cord and requires
reopening before recapture. Rubber face
compression stops at its metal backing; the carrier spring then carries the extra
squeeze within the same actuator force budget. Holding does not set any particle's
inverse mass to zero. `rope-body.js` combines all opposite wrenches into one finite-mass rigid response per substep. Grip, unpinned collisions
and table friction solve in the same outer iterations. Haptics reads that same
latest fixed-step wrist force and current slip, without adding grip load twice.

The rendered rope centreline follows the collision polyline. A decorative spline
must not bow through a supporting table, finger or another strand.

## Numerical checks

Run `task check:robo-task`. The Node tests include:

- Total mass/rest-length invariance at 25, 49 and 73 particles.
- Analytic self-weight axial extension and weak-load cantilever bending.
- Catenary sag under gravity, at both 120 and 240 Hz.
- Objective elastic response; passive internal damping preserving free linear
  and angular momentum; large-bend and nearly doubled-back release.
- Coulomb slide deceleration, incline hold/slip and finite support release.
- Swept table and strand crossings; pair/prop opposite momentum exchange.
- Barycentric capture, pad-toe contact, finite strong/weak grip, two-hand budgets
  and release.
- A loose pre-shaped knot cinched by two actual finite grippers, with growing
  current loads, persistent strand contact and no observed strand crossings.
- Actual open-palm collision and controller feedback routing.

`task shot -- /robo-task/ --size 1280x650 --eval-file script/robo-task/rope-browser.js`
exercises the running task's reachable gripper/rope/table collision.
`rope-grip-browser.js` checks reachable end pinches, two-hand lift, feedback and
release on the published table. `rope-pressure-browser.js` pushes the finer cord
against the finite tabletop and checks every physical segment for penetration.
The regular
browser checks also cover input, sound and the existing device protocol paths.

## Limits and bench acceptance

This is an isotropic centreline rod, not a fully framed braided-rod model. There
is no independent axial spin, twist stiffness, braid compression or anisotropy.
For mobile-body friction, opposite reactions share the material centreline
witness; internal strand friction projects out rigid pair motion. This avoids
an unrepresented radius-times-friction torque sink, but cannot reproduce rolling
or twist transmission. Exact already-overlapping collinear hairpins are invalid
initial geometry, and bounded nonlinear/swept iterations are not a topology
certificate for arbitrary high-speed tangles. Severe drops still have finite
contact/strain convergence error; material mesh-invariance checks do not imply
that arbitrary impacts converge at a fixed iteration count. Dynamic props have
linearized material surface velocity and opposite impulses, but their fast-motion
geometric sweep against the cord is not supported. The knot task has no props.

The task goal observes loop, end-threading and cinching motions rather than
classifying arbitrary knots. A complete manual overhand-knot demonstration,
measured cord calibration, IR tracking quality and physical Dynamixel/TacHammer
feel remain real-hardware acceptance checks.

References for the method (the implementation is local JavaScript):
[XPBD, Macklin et al.](https://mmacklin.com/xpbd.pdf) and
[Discrete Elastic Rods, Bergou et al.](https://www.cs.columbia.edu/cg/rods/).
