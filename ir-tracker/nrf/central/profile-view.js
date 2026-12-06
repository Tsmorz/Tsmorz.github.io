import {document, window} from './central-context.js';
// The hardware profile editor, shared with the haptography studio, which imports it from
// /data-logger/ (see device-health.js).
import { WIRING_PROFILES, profileValid } from "./device-health.js";

export function bindProfileEditor(container, { save, expanded = false }) {
  const start = expanded ? '<div class="hardware-profile-editor"><h3>Hardware profile</h3>' : '<details><summary>Hardware profile</summary>';
  const end = expanded ? '</div>' : '</details>';
  container.innerHTML = `${start}
    <p data-wiring>No profile received. Update the firmware to configure this board.</p>
    <p>Wiring, limits and calibration are saved on this board. Stop actuators before saving.</p>
    <form><fieldset disabled><label>Wiring <select name="wiring" aria-label="Where the TacHammer amp and joystick are wired"></select></label>
    <label>Maximum haptic drive (%) <input name="ceiling" type="number" min="1" max="100" required></label>
    <label>Servo minimum (µs) <input name="servoMinUs" type="number" min="500" max="1500" required></label>
    <label>Servo maximum (µs) <input name="servoMaxUs" type="number" min="1500" max="2500" required></label>
    <label><input name="calibrated" type="checkbox"> Use measured joystick calibration</label>
    <p>Enter the measured low, centre and high voltages (mV, 0–3300) for each axis. Leave calibration off to use automatic centring.</p>
    ${["X", "Y"].map((axis, a) => `<div>Joystick ${axis} ${["low", "centre", "high"].map((label, i) => `<label>${label} <input name="axis${a}${i}" aria-label="Joystick ${axis} ${label} mV" type="number" min="0" max="3300" required></label>`).join(" ")}</div>`).join("")}
    <button type="submit">Save on board</button></fieldset></form><p role="status" data-result></p>${end}`;
  const form = container.querySelector("form"), fields = form.elements, result = container.querySelector("[data-result]");
  let profile = null, boardKey = null, busy = false, edited = false, available = false;
  form.addEventListener("input", () => { edited = true; });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!profile || busy || !form.reportValidity()) return;
    const next = { ...profile, wiring: Number(fields.wiring.value), calibrated: fields.calibrated.checked,
      ceiling: Number(fields.ceiling.value), servoMinUs: Number(fields.servoMinUs.value), servoMaxUs: Number(fields.servoMaxUs.value),
      joystick: [0, 1].map(a => [0, 1, 2].map(i => Number(fields[`axis${a}${i}`].value))) };
    if (!profileValid(next)) { result.textContent = "Invalid limits: joystick points need at least 100 mV between them, and servo limits must span 1500 µs."; return; }
    const savedKey = boardKey;
    busy = true; form.querySelector("fieldset").disabled = true;
    try { await save(next, savedKey); if (savedKey === boardKey) { edited = false; result.textContent = "Saved and read back from the board."; } }
    catch (error) { result.textContent = error.message; }
    finally { busy = false; form.querySelector("fieldset").disabled = !profile || !available; }
  });
  return {
    /** Shows the board's profile; choices are the wirings its firmware takes (wiringChoices()). */
    sync(next, key, connected = true, choices = next ? [next.wiring] : []) {
      if (key !== boardKey) { edited = false; result.textContent = ""; }
      boardKey = key;
      available = connected;
      profile = next;
      container.querySelector("[data-wiring]").textContent = next ? `${WIRING_PROFILES[next.wiring] ?? "Unknown wiring"} · drive ceiling ${next.ceiling}%` : "No profile received. Update the firmware to configure this board.";
      form.querySelector("fieldset").disabled = !connected || !next || busy;
      if (!next || edited || busy) return;
      const options = choices.includes(next.wiring) ? choices : [next.wiring, ...choices];
      fields.wiring.replaceChildren(...options.map(n => Object.assign(document.createElement("option"), { value: n, textContent: WIRING_PROFILES[n] ?? `Wiring ${n}` })));
      fields.wiring.value = next.wiring;
      fields.wiring.disabled = options.length < 2;
      for (const name of ["ceiling", "servoMinUs", "servoMaxUs"]) fields[name].value = next[name];
      fields.calibrated.checked = next.calibrated;
      next.joystick.forEach((axis, a) => axis.forEach((mv, i) => { fields[`axis${a}${i}`].value = mv; }));
    },
  };
}
