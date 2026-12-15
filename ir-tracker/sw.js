'use strict';
const BASE = new URL('./', self.location.href);
const CACHE_PREFIX = 'p4ir-usb-' + encodeURIComponent(BASE.pathname) + '-';
const CACHE = CACHE_PREFIX + 'v7';
const ASSETS = ["./", "nrf/", "camera/", "LICENSE.txt", "app.js", "audio-sources.js", "camera-audio-workspace.js", "camera-audio.js", "camera-recorder.css", "camera-recorder.js", "camera-recording.js", "camera/NOTICE.txt", "camera/index.html", "camera/target.html", "computer-audio-worklet.js", "computer-audio.js", "controller-health.css", "controller-health.js", "controller.css", "controller.js", "dismiss.js", "firmware.js", "flasher.js", "fonts/OFL-Archivo.txt", "fonts/OFL-IBMPlexMono.txt", "fonts/archivo.woff2", "fonts/tracker-mono.woff2", "icon.svg", "index.html", "manifest.webmanifest", "nrf-workspace.js", "nrf/NOTICE.txt", "nrf/actuator-view.js", "nrf/actuators.js", "nrf/adpcm.js", "nrf/alerts.js", "nrf/app.js", "nrf/attempts.js", "nrf/board-model.js", "nrf/board-order.js", "nrf/board.js", "nrf/calibrate-view.js", "nrf/canvas.js", "nrf/central-fonts.css", "nrf/central-layout.css", "nrf/central-layout.js", "nrf/central/actuator-view.js", "nrf/central/actuators.js", "nrf/central/adpcm.js", "nrf/central/alerts.js", "nrf/central/app.js", "nrf/central/attempts.js", "nrf/central/board-model.js", "nrf/central/board-order.js", "nrf/central/board.js", "nrf/central/calibrate-view.js", "nrf/central/canvas.js", "nrf/central/central-context.js", "nrf/central/central-layout.js", "nrf/central/changelog.js", "nrf/central/clock-roles.js", "nrf/central/control.js", "nrf/central/controller-health.js", "nrf/central/controller-update-devices.js", "nrf/central/crash.js", "nrf/central/device-health.js", "nrf/central/dfu.js", "nrf/central/endurance.js", "nrf/central/flashlog.js", "nrf/central/haptic-contact.js", "nrf/central/haptics-view.js", "nrf/central/haptics.js", "nrf/central/imu-calibration.js", "nrf/central/ir-leds-view.js", "nrf/central/joystick-view.js", "nrf/central/joystick.js", "nrf/central/latency.js", "nrf/central/layout.js", "nrf/central/pose.js", "nrf/central/probe-stream.js", "nrf/central/profile-view.js", "nrf/central/rate-meter.js", "nrf/central/recording.js", "nrf/central/replay-view.js", "nrf/central/replay.js", "nrf/central/settings-sync.js", "nrf/central/share.js", "nrf/central/signal.js", "nrf/central/smp.js", "nrf/central/speech-view.js", "nrf/central/speech-worker.js", "nrf/central/speech.js", "nrf/central/storage.js", "nrf/central/swd.js", "nrf/central/tapped.js", "nrf/central/template.html", "nrf/central/timing.js", "nrf/central/trigger-travel.js", "nrf/central/usb-controller.js", "nrf/central/usbflash.js", "nrf/central/whats-new.js", "nrf/central/wire.js", "nrf/central/xiao.svg", "nrf/changelog.js", "nrf/chest.html", "nrf/clock-roles.js", "nrf/control.js", "nrf/controller-health.js", "nrf/controller-update-devices.js", "nrf/crash.js", "nrf/device-health.js", "nrf/dfu.js", "nrf/endurance.js", "nrf/flashlog.js", "nrf/haptic-contact.js", "nrf/haptics-view.js", "nrf/haptics.js", "nrf/imu-calibration.js", "nrf/index.html", "nrf/ir-leds-view.js", "nrf/joystick-view.js", "nrf/joystick.js", "nrf/latency.js", "nrf/layout.js", "nrf/pose.js", "nrf/probe-stream.js", "nrf/profile-view.js", "nrf/rate-meter.js", "nrf/recording.js", "nrf/replay-view.js", "nrf/replay.js", "nrf/settings-sync.js", "nrf/share.js", "nrf/signal.js", "nrf/smp.js", "nrf/speech-view.js", "nrf/speech-worker.js", "nrf/speech.js", "nrf/storage.js", "nrf/swd.js", "nrf/tapped.js", "nrf/timing.js", "nrf/trigger-travel.js", "nrf/usb-controller.js", "nrf/usbflash.js", "nrf/whats-new.js", "nrf/wire.js", "nrf/xiao.svg", "page-cache.js", "picture-view.js", "preview.css", "serial.js", "stereo-math.js", "stereo-rig.js", "stereo-session.js", "stereo-target.js", "stereo-workspace.js", "stereo.css", "style.css", "sw.js", "theme.js", "typography.css", "update-devices.js", "update-session.js", "updates.css", "updates.js", "vendor/LICENSE-atob-lite.txt", "vendor/LICENSE-esp-flasher-stub-1.5.0-APACHE.txt", "vendor/LICENSE-esp-flasher-stub-1.5.0-MIT.txt", "vendor/LICENSE-esptool.txt", "vendor/LICENSE-pako.txt", "vendor/esptool-0.7.1.js", "vendor/esptool-provenance.json", "voice-notes.js", "voice-workspace.js", "voice.css", "webcams.js", "workspace-news.css", "workspace-news.js", "workspace-ui.js", "workspace.css", "workspace.js"].map((path) => new URL(path, BASE).href);
self.addEventListener('install', (event) => { event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (event) => { event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim())); });
self.addEventListener('message', (event) => {
  if (event.data?.type !== 'p4ir-page-cache' || event.data.version !== 1 || !event.ports?.[0]) return;
  const port = event.ports[0];
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE);
      const matches = await Promise.all(ASSETS.map((url) => cache.match(url)));
      port.postMessage({type: 'p4ir-page-cache', version: 1, total: ASSETS.length, cached: matches.filter((response) => response?.ok).length});
    } catch (_) { port.postMessage({type: 'p4ir-page-cache', version: 1, error: 'unavailable'}); }
  })());
});
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  const isPage = url.pathname === BASE.pathname || url.pathname === new URL('index.html', BASE).pathname;
  // Keep old appearance links usable offline. Other query data is never cached.
  if (url.search && (!isPage || [...url.searchParams.keys()].some((key) => !['style', 'theme'].includes(key)))) return;
  url.search = ''; url.hash = '';
  const canonical = url.href;
  if (!ASSETS.includes(canonical)) return;
  event.respondWith(fetch(event.request).then((response) => {
    if (response.ok && response.type === 'basic') { const copy = response.clone(); event.waitUntil(caches.open(CACHE).then((cache) => cache.put(canonical, copy))); }
    return response;
  }).catch(async () => {
    const cache = await caches.open(CACHE);
    return await cache.match(canonical) || new Response('This page is not cached yet. Open it once while online.', {status: 503, headers: {'Content-Type': 'text/plain'}});
  }));
});
