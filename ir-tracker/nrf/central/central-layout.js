import {document, window} from './central-context.js';
// A viewport-sized workbench for the central site. The standalone logger keeps
// its existing layout; panels and controls are moved, never cloned or recreated.
export const CENTRAL_VIEWS = [
  ["boards", "Boards", [".boards-section"]],
  ["recording", "Record & haptics", [".recording-section"]],
  ["live", "Live sensors", [".orientation-section", ".motion-section"]],
  ["audio", "Audio & speech", [".mic-section"]],
  ["health", "Device health", [".central-health-section"]],
];

export function selectCentralView(panels, views, name) {
  const found = views.find(([id]) => id === name) || views[0];
  const visible = new Set(found[2]);
  for (const [selector, element] of panels) element.hidden = !visible.has(selector);
  return found[0];
}

export function initCentralLayout(document, window) {
  if (!window?.P4_CENTRAL_WORKSPACE) return null;
  const root = document.documentElement, body = document.body;
  const main = document.querySelector("main:not(.replay)"), header = document.querySelector("header");
  const drawer = document.getElementById("settings-drawer"), record = document.getElementById("record");
  const health = document.querySelector(".device-health-panel"), top = document.querySelector(".top-row");
  if (!main || !header || !drawer || !record || !health || !top) return null;
  root.setAttribute("data-central-workspace", "");
  const recordSlot = document.createComment("central recording control"), healthSlot = document.createComment("central device health");
  record.before(recordSlot); health.before(healthSlot);
  const healthSection = document.createElement("section"); healthSection.className = "central-health-section";
  const healthHeading = document.createElement("h2"); healthHeading.textContent = "Device health & hardware";
  healthSection.append(healthHeading); main.append(healthSection);
  const panels = new Map(CENTRAL_VIEWS.flatMap(([, , selectors]) => selectors.map((selector) => [selector, main.querySelector(selector)])));
  const navigation = document.createElement("nav"); navigation.id = "centralNrfTabs"; navigation.className = "central-nrf-tabs";
  navigation.setAttribute("role", "tablist"); navigation.setAttribute("aria-label", "Controller tools");
  for (const [name, title] of CENTRAL_VIEWS) {
    const button = document.createElement("button"); button.type = "button"; button.dataset.centralView = name;
    button.id = `centralNrfView-${name}`;
    button.setAttribute("role", "tab"); button.textContent = title;
    button.setAttribute("aria-controls", CENTRAL_VIEWS.find(([id]) => id === name)[2].map((selector) => {
      const panel = panels.get(selector); panel.id ||= `centralNrfPanel-${selector.slice(1)}`;
      panel.setAttribute("role", "region"); panel.setAttribute("aria-labelledby", button.id); return panel.id;
    }).join(" "));
    button.addEventListener("click", () => show(name));
    button.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault(); const index = CENTRAL_VIEWS.findIndex(([id]) => id === name);
      const next = event.key === "Home" ? 0 : event.key === "End" ? CENTRAL_VIEWS.length - 1 : (index + (event.key === "ArrowLeft" ? -1 : 1) + CENTRAL_VIEWS.length) % CENTRAL_VIEWS.length;
      show(CENTRAL_VIEWS[next][0]); navigation.children[next].focus();
    });
    navigation.append(button);
  }
  main.before(navigation);
  const firmwareSettings = document.getElementById("fw-open")?.closest("section");
  if (firmwareSettings) firmwareSettings.hidden = true;
  const settings = [...drawer.querySelectorAll(":scope > section")].filter((section) => section !== firmwareSettings);
  const settingsChoice = document.createElement("label"); settingsChoice.className = "central-settings-choice";
  settingsChoice.textContent = "Settings section";
  const select = document.createElement("select"); select.id = "centralNrfSettingsSection";
  select.setAttribute("aria-label", "Settings section");
  settings.forEach((section, index) => {
    const title = section.querySelector("h2")?.firstChild?.textContent?.trim() || `Section ${index + 1}`;
    const option = document.createElement("option"); option.value = String(index); option.textContent = title; select.append(option);
  });
  settingsChoice.append(select); drawer.querySelector(".drawer-head").after(settingsChoice);
  let active = false, selected = "boards";
  const query = window.matchMedia("(min-width: 1000px) and (min-height: 420px)");
  function chooseSettings() { settings.forEach((section, index) => { section.hidden = active && index !== Number(select.value || 0); }); }
  function show(name) {
    selected = CENTRAL_VIEWS.some(([id]) => id === name) ? name : "boards";
    if (!active) return;
    selected = selectCentralView(panels, CENTRAL_VIEWS, selected); root.dataset.centralNrfView = selected;
    for (const button of navigation.children) {
      const current = button.dataset.centralView === selected; button.setAttribute("aria-selected", String(current)); button.tabIndex = current ? 0 : -1;
    }
    window.dispatchEvent(new Event("resize"));
  }
  function apply() {
    active = query.matches; root.toggleAttribute("data-central-nrf", active);
    body.classList.toggle("central-nrf", active);
    navigation.hidden = !active; settingsChoice.hidden = !active; healthSection.hidden = !active;
    if (active) {
      healthSection.append(health); header.prepend(navigation); header.insertBefore(record, document.getElementById("connect"));
      show(selected);
    } else {
      healthSlot.after(health); recordSlot.after(record); main.before(navigation);
      for (const [selector, panel] of panels) panel.hidden = selector === ".central-health-section";
      delete root.dataset.centralNrfView;
    }
    chooseSettings();
  }
  select.addEventListener("change", chooseSettings);
  const replay = document.getElementById("replay");
  const observer = new window.MutationObserver(() => { navigation.hidden = !active || !replay.hidden; });
  observer.observe(replay, {attributes: true, attributeFilter: ["hidden"]});
  query.addEventListener("change", apply); apply();
  return {show, apply, chooseSettings};
}
