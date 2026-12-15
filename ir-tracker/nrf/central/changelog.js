import {document, window} from './central-context.js';
// What's new (whats-new.js shows it): what changed for someone using this page or the boards,
// newest first. The page is published, so the wording is for its users and nothing private goes in.
//
// `firmware` is the firmware release an entry needs: "next" until it ships (`task release` turns
// every "next" here into the new version, in the release commit), or absent for a page-only change.
// The page compares each board's firmware with the newest release named here. Pure, so
// tests/dashboard/changelog.test.mjs runs it in Node.

export const CHANGELOG = [
  {
    id: "2026-12-13-streams-hold-on",
    date: "2026-12-13",
    firmware: "next",
    title: "One restart fewer, and a crash is told once",
    items: [
      "The plots and recordings wait while the mouse or the actuators need the link. A board that waited more than 10 seconds restarted itself. It now lets the plots through again after a second at a time, and says so in its log if the link is stuck.",
      "After a crash, the board's log says so at the next start only, not at every start until the crash report is cleared. The report itself stays until you clear it.",
    ],
  },
  {
    id: "2026-12-13-trigger-on-its-own",
    date: "2026-12-13",
    firmware: "next",
    title: "The trigger works like a trigger",
    items: [
      "Whenever nothing else uses it, the trigger now springs lightly back to Open by itself, from power-up and without this page. Settings › Actuators › Test… shows how far it's squeezed, 0-100%, and sets how hard it pulls back, or turns it off.",
      "Find travel sets Open and Closed for you: squeeze the trigger all the way and open it all the way, twice. Swap ends turns them round if it springs the wrong way.",
      "If the board restarts while the trigger is pushing, it lets go at once.",
      "Stopping a test or closing the dialog now leaves the trigger on its own instead of limp. Press Limp to turn it freely.",
    ],
  },
  {
    id: "2026-12-13-controls-remembered",
    date: "2026-12-13",
    title: "The spring sliders stay where you left them",
    items: [
      "This browser remembers the spring, wall test and contact controls under Settings › Actuators › Test… between visits. The TacHammer's level still starts low every time, since it hits its end stops hard.",
    ],
  },
  {
    id: "2026-12-13-haptics-in-settings",
    date: "2026-12-13",
    title: "Haptics moved to Settings",
    items: [
      "The Haptics block is now under Settings › Actuators, with the rest of the actuators, instead of at the foot of Recording. Settings stays open beside the page, so you can still play a cue while recording.",
    ],
  },
  {
    id: "2026-12-13-spring-settles",
    date: "2026-12-13",
    firmware: "next",
    title: "The trigger stops jittering, and its angle no longer sticks",
    items: [
      "Spring and Return (Settings › Actuators › Test…) could be strong enough to carry the trigger through where it started and out the other side, over and over. The board now brakes the trigger as it comes back, so it stops there. If it still swings, the board notices within a few swings and eases the pull until the trigger rests.",
      "The trigger's angle stopped changing once its servo had been turned more than eight times round, and Set open and Set closed then both saved the same angle. It now follows however far it has been turned. If your travel says it isn't set, set both ends again.",
    ],
  },
  {
    id: "2026-12-13-spring-zero-return",
    date: "2026-12-13",
    firmware: "next",
    title: "A spring that gets all the way back, and Return",
    items: [
      "Spring (Settings › Actuators › Test…) now pushes with a Force at zero (30 mA to start) just off where it started, so the trigger gets all the way back instead of humming short of it, and lets go within a Deadband (2° to start), where the servo is quiet.",
      "Return is a light, even pull back to where the trigger started, the Force at zero at any angle, with the same deadband. Switch between Return and Spring while either runs, keeping the same zero.",
    ],
  },
  {
    id: "2026-12-12-spring-ramp",
    date: "2026-12-12",
    firmware: "next",
    title: "A spring you can tune",
    items: [
      "Spring (Settings › Actuators › Test…) now pulls the trigger back in proportion to how far you turn it: almost nothing near where it started, rising to the force you set at the angle you set (180° unless you change it). The old Spring held its place with its full strength a few degrees out, which felt like on or off.",
      "Its force, angle and damping change while it runs, and you feel each change at once, from the same zero. The plot under it shows the current the servo draws against the spring's line.",
    ],
  },
  {
    id: "2026-12-12-actuator-tests-keep-running",
    date: "2026-12-12",
    title: "Actuator tests keep running",
    items: [
      "Tests in Settings › Actuators › Test… (Spring, the wall test, contact and long cues) now run for as long as they should. Chrome stopped the page renewing them, so the board ended each one after about a second and a half.",
    ],
  },
  {
    id: "2026-12-12-timing-board-log",
    date: "2026-12-12",
    firmware: "next",
    title: "Timing health and the board log",
    items: [
      "The panel under Boards shows whether the selected board kept time: how evenly contact, the spring and the wall test stepped, whether the Drake's live feel ever ran dry, the servo's link, and how busy the board is. It turns red when something ran late.",
      "Watch board log (same panel) shows the board's own messages, live, until you stop watching, and saves them to a file: no USB cable needed. Pairing codes never leave the board this way.",
      "While the Actuators dialog is open, the board's status keeps reaching the page even while the live streams are busy.",
      "A board that stops answering inside restarts by itself and keeps a crash report of where it stopped.",
      "Connected to a Mac, a board now answers about twice as fast (a test command's reply in ~45 ms rather than ~90) and takes contact from the page within ~45 ms: it was asking the Mac for link speeds in a way the Mac always refused, and advertising fast enough beside the connection to crowd it out.",
    ],
  },
  {
    id: "2026-12-11-crash-reports-storage",
    date: "2026-12-11",
    firmware: "next",
    title: "Crash reports and storage mode",
    items: [
      "A board that hits a fault now restarts by itself and keeps a report of what went wrong. The panel under Boards says when the selected board has one: Download crash report saves it for a developer, and Clear it forgets it.",
      "Storage mode… (same panel) switches a board off completely for storing it: the battery lasts far longer than in sleep. Only plugging in USB power wakes it.",
      "Boards save power on links that aren't busy, and come back to full speed the moment they're used.",
      "The first start after this update moves the board's saved settings and pairings into a new store by itself; there is nothing to do.",
      "The Trigger servo card has a Wall test: the trigger turns freely from where it is to the angle you choose, then meets a wall. Each touch is timed, so you can see how quickly the force picks up and how far past the wall it went.",
      "Spring to zero (same card): the trigger always wants to go back to where it started, pushing in proportion to how far you turned it, either way, up to the force you set at 180°.",
      "Contact, the spring and the wall test now keep their 500 updates a second while the board streams to the page (they could stall for up to a tenth of a second), and the Drake's contact feel no longer cuts out several times a second.",
    ],
  },
  {
    id: "2026-12-11-contact-haptics",
    date: "2026-12-11",
    firmware: "next",
    title: "Feel what the gripper touches",
    items: [
      "A controller now renders a gripper's contact itself: squeeze the trigger to where the fingers meet an object and it pushes back as that object would, with a knock on the Drake that grows with how fast you got there. Objects that slip buzz; knocks the robot feels play too.",
      "Settings › Actuators › Test… has a Contact card that sends a simulated object (foam to metal) to try it, 50 times a second while it runs.",
      "The Trigger servo card now keeps the servo's settings on the board: force limit, stiffness, damping, direction, which hand the controller is, and the trigger's travel (Set open, Set closed).",
      "The XL330-M077 is now the only trigger servo: the older B2122 servo and its Servo card are gone.",
      "Firmware updates check every byte: the board compares what it received with the file's SHA-256 before it will start it, and keeps new firmware only after it has run 20 seconds connected, so a bad update rolls back by itself.",
    ],
  },
  {
    id: "2026-12-10-trigger-servo",
    date: "2026-12-10",
    firmware: "next",
    title: "Trigger servo in the Actuators dialog",
    items: [
      "A controller board looks for an XL330 trigger servo when it starts and sets it up itself, so a servo straight from the box needs no programming first.",
      "Settings › Actuators › Test… has a Trigger servo card. Spring holds the trigger where it is with the strength you choose, so it springs back when you let go. Limp turns its torque off. Both show its angle and current.",
      "Update this page with the boards: this page still works with older firmware, but an older page can't use the actuators of a board running this firmware.",
    ],
  },
  {
    id: "2026-12-06-shared-tabs-and-camera-settings-close",
    date: "2026-12-06",
    title: "Matching tabs and easier camera settings",
    items: [
      "Cameras and Controllers use the same tab size and orange accents. Audio & voice matches the other header buttons.",
      "Camera Settings has a close key. Click outside or press Escape to return to the previous camera tab; dragging from inside keeps Settings open.",
    ],
  },
  {
    id: "2026-12-06-tracking-usb-network-and-dismiss",
    date: "2026-12-06",
    title: "Controller monitoring and matching workspace panels",
    items: [
      "The workspace is labelled Real-time object tracking. Updates follows the same compact typography, borders and controls as Cameras and Controllers, with stacked sections on phones.",
      "Devices has an X to close it. Click away to close workspace popups and controller settings; dragging from inside leaves them open. Closing a capture panel stops its microphone or recording safely.",
      "View shows the camera's controller orientation, gyro and acceleration through its network connection. Choose a known camera's USB network route to carry these readings alongside video on the native four-pin cable; older or disconnected readings are marked as last samples.",
    ],
  },
  {
    id: "2026-12-06-cameras-audio-and-voice",
    date: "2026-12-06",
    title: "Matching type and one Audio & voice panel",
    items: [
      "The workspace follows the earlier Cameras typography, including its compact text and condensed navigation. Cameras and Controllers share matching fonts, weights and spacing. The camera workspace tab is named Cameras. Replay and Settings also share the Controllers icons and button styling.",
      "Audio & voice combines the microphone picker and voice commands in one panel. Choose no microphone, this computer, a P4 or a controller for camera recordings. Talk starts speech capture; spoken page commands have a separate opt-in.",
      "The Notes editor and its copy/export controls have been removed. Previously saved text is left untouched in browser storage.",
      "Cameras contains the same full settings as the device page over WiFi. USB-only controls keep their smaller settings panel; Updates handles firmware installation.",
    ],
  },
  {
    id: "2026-12-06-camera-recording-and-audio",
    date: "2026-12-06",
    title: "Camera recordings, replay and shared microphones",
    items: [
      "Camera has Record and Replay beside Settings. Save up to 30 seconds of video, tracking and selected audio in this browser, or export a take to import later.",
      "Audio in the workspace header selects the same microphone for Camera recordings and Voice & notes: this computer, either connected controller, or a supported P4 camera's own microphone. Camera microphone capture needs updated camera firmware.",
      "Updated camera firmware reports the filter's full covariance and position and rotation uncertainty for each pose. Recordings retain their timestamped history for every reported object; unavailable confidence stays unavailable in replay.",
      "Connect board stays at the right of the Camera and Controllers headers. Camera firmware updates live in Updates.",
      "Popup windows use plain borders and a subtle backdrop, without glowing shadows or background blur.",
    ],
  },
  {
    id: "2026-12-06-workspace-previews-health-and-news",
    date: "2026-12-06",
    title: "Camera views and a clearer workspace",
    items: [
      "Camera has a 90° clockwise rotate button beside Mirror. Choosing a camera in View opens its preview right away, with separate mirror and rotation choices for each camera.",
      "P4 IR camera views use a negative picture in the light theme and the normal picture in dark. Regular webcams keep their natural colors.",
      "Device health shows the complete hardware profile and endurance test without opening extra sections. Controller settings stay together in one scrollable drawer.",
      "What's new is in the workspace header, so the same camera and controller changes are available from every tab.",
    ],
  },
  {
    id: "2026-12-06-controller-settings-scroll",
    date: "2026-12-06",
    title: "All controller settings in one place",
    items: [
      "The IR workspace shows controller settings together in one scrollable drawer. Scroll through every section while the heading and Close button stay in reach.",
    ],
  },
  {
    id: "2026-12-06-imu-cross-axis",
    date: "2026-12-06",
    title: "IMU calibration measures how the sensor's axes cross",
    firmware: "next",
    items: [
      "Each axis of the accelerometer and gyroscope also senses about 1% of the others, which tilted readings between two axes by up to half a degree. Calibrating now measures these cross-axis terms with the offsets and gains, and the board corrects them.",
      "The accelerometer needs a few positions between the axes, on an edge or a corner: the arrow asks for them, and an axis is done only once its cross-axis terms are sure too.",
      "The gyroscope takes six runs: on an edge to measure a gain, propped up between two axes to measure how they cross. A board that can't stand on an edge can be propped up toward each side instead. Two props alone no longer claim all three gains, which they could get wrong by a percent.",
      "Boards on older firmware keep offsets and gains only, measured as well as before or better.",
    ],
  },
  {
    id: "2026-12-06-workspace-update-and-recording-fixes",
    date: "2026-12-06",
    title: "Consistent updates, recording and reconnects",
    items: [
      "The IR workspace keeps an update bound to the selected camera. Controller USB firmware files stay fixed during flashing, and flash readback is reported separately from checking the running version.",
      "Done and Escape stop microphone recording for every input. Each take keeps the Notes or Commands destination selected when it started, including a result that finishes later.",
      "Controller status distinguishes microphone recording from stale IMU data. Disconnected USB cameras can reconnect in place, and live readings preserve keyboard focus and the controls being used.",
    ],
  },
  {
    id: "2026-12-06-workspace-microphone-and-status",
    date: "2026-12-06",
    title: "Computer dictation and controller status in the IR workspace",
    items: [
      "Voice & notes can use the computer's default microphone. Choose it alongside controller microphones; permission is requested only after Talk, and Stop releases the input.",
      "View shows controller battery readings and measured link status. Stereo camera selectors now use matching stacked Left and Right rows.",
      "Page cached confirms saved interface files. Device connections, the Whisper model and firmware downloads have their own requirements.",
    ],
  },
  {
    id: "2026-12-05-imu-calibration-any-way-up",
    date: "2026-12-05",
    title: "IMU calibration without standing the board on every side",
    items: [
      "The accelerometer now takes any position the board is held still in, at any angle: lean it on something or hold it against something. No particular sides are needed, and every position adds to one fit.",
      "Each axis shows how sure its offset and gain are. An arrow suggests the way up that would help most, Another way picks a different one, and a position that moved while held is left out.",
      "If some ways up can't be reached, the accelerometer can still be saved once each axis is sure enough.",
      "The gyroscope's ten turns can be done resting any way on the table: flat, or propped up on something.",
    ],
  },
  {
    id: "2026-12-04-usb-chest-steady-light",
    date: "2026-12-04",
    firmware: "next",
    title: "Steady light for the USB chest tag",
    items: [
      "The USB-only chest tag keeps its IR LEDs steadily on after healthy startup. Radio timing and missed schedule renewals no longer interrupt its light.",
      "Turn off Camera-timed flashes for this profile. Standby, sleep, the power switch and fault protection still turn the LEDs off; Resume restores steady light after normal standby.",
      "This profile uses the confirmed VBUS/220 ohm circuit within its 20 mA-per-LED electrical limits. Battery and scheduled-light images keep their separate power profiles.",
    ],
  },
  {
    id: "2026-12-04-chest-tight-guards",
    date: "2026-12-04",
    firmware: "next",
    title: "Shorter camera-synchronized flashes",
    items: [
      "The chest tag accepts shorter guarded flash windows when its hardware timer is ready. Camera timing margins, current limits and automatic shutoff still apply.",
      "A future schedule renewal promptly reports the existing confirmed flash program, so the camera can keep checking it while the replacement waits.",
      "The hardware flash timer isolates late compare updates and reserves time for clock differences before automatic shutoff.",
    ],
  },
  {
    id: "2026-12-04-chest-timed-flashes",
    date: "2026-12-04",
    firmware: "next",
    title: "Camera-timed chest tag flashes",
    items: [
      "The chest tag can prearm camera-linked IR flashes that end automatically if its software is busy. A queued schedule reports darkness until its flash starts.",
      "Schedule renewals keep the existing illumination through their long lead time, with a short transition before the replacement starts. Current electrical limits and conservative timing guards remain in place while camera alignment is measured.",
    ],
  },
  {
    id: "2026-12-02-chest-multiple-objects",
    date: "2026-12-02",
    firmware: "next",
    title: "Chest tag identification for multiple objects",
    items: [
      "The chest tag declares its exact three-LED layout and a maximum 25 Hz radio telemetry rate, leaving capacity for up to four compatible tracking profiles. The IMU still runs at 208 Hz.",
      "Update compatible cameras first, then scan the tag again. Phone taps still open the same chest guide; charging, power controls and NFC light feedback keep their existing behavior.",
    ],
  },
  {
    id: "2026-12-02-chest-nfc-purple",
    date: "2026-12-02",
    firmware: "next",
    title: "Purple feedback for chest-tag NFC scans",
    items: [
      "An NFC read flashes the chest tag's status light purple five times per second for three seconds, including in dashboard standby. Repeated reads do not extend the flash window.",
      "Purple confirms that NFC data was read; the existing blue and green indications still report authenticated camera radio contact. Errors and warnings take priority, and deep sleep stays dark.",
    ],
  },
  {
    id: "2026-12-02-chest-radio-contact",
    date: "2026-12-02",
    firmware: "next",
    title: "Steadier chest-tag radio feedback",
    items: [
      "The camera keeps authenticated radio contact with the chest tag even in standby or while flash timing is waiting. The dashboard separates radio contact, clock synchronization and LED scheduling.",
      "Regular heartbeats do not restart the 3-second blue confirmation. Brief blue activity flashes are paced consistently when messages arrive close together; they mean reception, not repeated pairing.",
      "Radio heartbeats preserve standby and existing illumination deadlines. They do not turn IR LEDs on or wake a tag from deep sleep.",
    ],
  },
  {
    id: "2026-12-02-chest-power-status",
    date: "2026-12-02",
    firmware: "next",
    title: "Chest tag button controls and status light",
    items: [
      "The chest tag's D0 switch is open for ON and grounded for the OFF override. With it on, hold USER/BOOT for 3 seconds and release to sleep; press to wake. The camera dashboard provides radio-resumable standby and shows the tag's measurements.",
      "After programming, release the programmer's debug-power requests, unplug USB and press the separate RESET button once. Keep the battery connected; USER/BOOT controls sleep and wake.",
      "The dim RGB light shows healthy contact, waiting for the camera, confirmed contact, authenticated camera activity, standby/warnings and errors. NFC scans and telemetry transmission alone do not confirm pairing.",
      "The PKCELL LP552035 profile now selects 174 mA charging at 4.20 V, below the manufacturer's 175 mA maximum; 350 mAh is the cell capacity. Earlier boot checks confirm the charger registers; actual button wake, colors and charging current still need measurement.",
    ],
  },
  {
    id: "2026-12-02-chest-tag",
    date: "2026-12-02",
    firmware: "next",
    title: "A separate three-LED chest tag",
    items: [
      "A dedicated chest-tag image sends IMU orientation over IEEE 802.15.4 for an 80 × 100 mm three-LED plate, with NFC help and camera enrollment.",
      "The chest tag has its own maintained switch and PKCELL 350 mAh charging profile. Its microphone stays off; existing Bluetooth controller firmware keeps its current role.",
    ],
  },
  {
    id: "2026-11-16-pairing-entropy",
    date: "2026-11-16",
    firmware: "next",
    title: "Pairing requires a fresh code",
    items: [
      "A board that cannot generate a fresh pairing code refuses new pairings until restarted, rather than accepting a default or previously used code. Existing bonds can still reconnect.",
    ],
  },
  {
    id: "2026-11-16-recording-recovery",
    date: "2026-11-16",
    title: "Safer recording recovery and Bluetooth requests",
    items: [
      "Recordings stay available for another save attempt when browser storage and exporting both fail. Keep the tab open if the page says some rows are only in memory. Recordings started in separate tabs keep separate storage IDs.",
      "Firmware updates and actuator commands report timeouts even when a Bluetooth write stalls. Failed actuator commands stop renewing playback, and delayed writes cannot restart those renewals.",
      "Very short recordings replay with their original sample spacing.",
    ],
  },
  {
    id: "2026-11-16-flash-log-gaps",
    date: "2026-11-16",
    firmware: "next",
    title: "Reliable timestamps when recording buffers fill",
    items: [
      "Samples dropped by a full recording buffer leave visible gaps without shifting later samples' times. Recordings reserve room for their end marker, including while flash writes are in progress.",
    ],
  },
  {
    id: "2026-11-16-no-erm",
    date: "2026-11-16",
    firmware: "next",
    title: "Controllers without the vibration motor",
    items: [
      "Controller boards no longer drive the pancake vibration motor (ERM) or its DRV2605L: the TacHammer does all the haptics. The Actuators dialog's ERM card is gone.",
    ],
  },
  {
    id: "2026-11-15-haptics",
    date: "2026-11-15",
    firmware: "next",
    title: "Haptics on the main page",
    items: [
      "Recording has a Haptics block: play a TacHammer cue on the selected board, or on every board at once, and stop them all.",
      "Controller boards gain the three Drake LF cues from the recording board (sliding friction, sharp impact and deep rumble), played at up to 70%.",
      "A board's hardware profile now chooses its wiring: the controller pads, or an amp on the header (enable on D1, powered from USB, no joystick).",
    ],
  },
  {
    id: "2026-11-14-controller-reliability",
    date: "2026-11-14",
    firmware: "next",
    title: "Controller health, hardware profiles and dependable stopping",
    items: [
      "Actuator tests stop when their controlling connection leaves or stops renewing its lease. Stop bypasses the playback queue, and the page shows device-reported command outcomes.",
      "Both dashboards show board health and export diagnostics. Hardware profiles save drive ceilings, servo limits and joystick calibration on the board, with wiring identified by the firmware.",
      "Controllers monitor stalled IMU and microphone streams and attempt bounded recovery. An optional endurance test checks streaming and finite haptics, reconnects and selected firmware updates; hardware validation remains to be run.",
    ],
  },
  {
    id: "2026-11-14-teleop-links",
    date: "2026-11-14",
    title: "USB and ESB teleoperation firmware",
    items: ["A separate teleoperation build supports direct USB controllers or a spare XIAO as an ESB receiver. The controllers target 416 Hz motion streaming and finite TacHammer feedback, with expired commands dropped and actuator-start timing reported. It is built and host-tested; radio latency and actuator response still need a hardware run. The regular Bluetooth image is unchanged."],
  },
  {
    id: "2026-11-14-interaction-effects",
    date: "2026-11-14",
    firmware: "next",
    title: "Physical interaction effects sampler",
    items: ["Recording boards now use the Drake for haptics, with ERM playback removed. Preview friction, a stronger single impact, and deep rumble at a 70% setting with waveform headroom. The labelled sampler records each response and saves the waveforms for replay. Haptography can convert a selected span to a Drake WAV and play or stop it on the connected board. Recording firmware also restores the distance sensor after warm updates."],
  },
  {
    id: "2026-11-14-texture-recording",
    date: "2026-11-14",
    firmware: "next",
    title: "Texture recording and haptic replay",
    items: [
      "A separate recording firmware streams motion, microphone audio and distance readings over USB. Recordings can be replayed through the TacHammer and ERM while the sensors measure their response.",
      "A browser recorder organises takes by surface and dataset, with audio replay, spectra, recording scores and session export.",
    ],
  },
  {
    id: "2026-11-14-erm-bringup",
    date: "2026-11-14",
    firmware: "next",
    title: "Gentle actuator tests for recording boards",
    items: ["Recording boards support short ERM-only pulses at 1–100% drive, defaulting to 10%, with a 500 ms duration limit and up to five pulses at one pulse per second. Repeated commands no longer replay an actuator, and identification starts with a separate 30% drive ceiling."],
  },
  {
    id: "2026-11-14-usb-startup",
    date: "2026-11-14",
    firmware: "next",
    title: "More reliable USB startup",
    items: ["Boards prepare USB power before starting the IMU and microphone, preventing repeated restarts during sensor startup."],
  },
  {
    id: "2026-11-11-tracking-leds",
    date: "2026-11-11",
    firmware: "next",
    title: "Tracking LEDs",
    items: [
      "Settings › Tracking LEDs switches a controller's infrared LEDs on and off and sets how bright they are, for a camera to follow. Each board keeps its own, and they stay as bright as the battery runs down.",
      "Sync all boards copies the level; each board keeps its LEDs on or off.",
    ],
  },
  {
    id: "2026-11-10-info-keys",
    date: "2026-11-10",
    title: "Info keys' ring sits round the ⓘ",
    items: ["The ring that marks an ⓘ key selected from the keyboard is now centred on it."],
  },
  {
    id: "2026-11-10-controller-parts",
    date: "2026-11-10",
    firmware: "next",
    title: "Joystick mouse, scroll buttons, push to talk and an Actuators test",
    items: [
      "The mouse follows a joystick wired to the board instead of the board's own tilting. Up and Down buttons scroll the page, and Left and Right are the mouse's buttons. USER still clicks too.",
      "Settings › Mouse › Joystick curve… sets the stick's dead zone and how fast the cursor goes for a small push and a full one, drawn as a curve with the stick's position on it. Each board keeps its own, and Sync all boards copies it.",
      "On a Mac, forget the board in Bluetooth settings and pair it again once after updating, or it won't scroll.",
      "Holding the joystick in is push to talk: Talk starts with that board and stops when you let go.",
      "Settings › Actuators › Test… plays a TacHammer, a vibration motor and a servo by hand, from a library of waveforms for each, and shows the servo's position, the joystick and the buttons as they move. Closing it stops everything.",
      "Recordings note each button's presses and releases.",
      "Boards charge their battery faster: 500 mA, the most any USB port gives.",
    ],
  },
  {
    id: "2026-11-10-talk",
    date: "2026-11-10",
    title: "Talk to a board and see what it heard",
    items: [
      "Microphone has a Talk button: press it, speak to the selected board, and press Stop (or wait 30 s). The board sends what its microphone heard, and the words appear under the button, newest first, with Copy and Clear.",
      "The words are worked out on this computer by Whisper (English), so the audio goes nowhere else. The speech model downloads the first time you use Talk and the browser keeps it.",
      "While you talk, the board's live data pause, as they did for background audio. Talk waits while the page is recording.",
      "Voice commands are gone from the page: Settings › Voice (Listening, Upload model, what a board heard) and the Keyword clips dialog.",
    ],
  },
  {
    id: "2026-11-10-no-voice-commands",
    date: "2026-11-10",
    firmware: "next",
    title: "Boards no longer listen for voice commands",
    items: [
      "Firmware without voice commands: a board no longer listens for “toggle cursor” or any other phrase, and no longer takes voice models. Recordings and the mouse are started and switched from this page only.",
      "Talk works with boards on either firmware.",
      "Recordings made with voice commands still open, their voice events included.",
    ],
  },
  {
    id: "2026-11-03-board-list",
    date: "2026-11-03",
    title: "A board list that starts empty",
    items: [
      "The page opens with no boards: boards from an earlier visit are no longer looked for, so add the ones you want.",
      "Only connected boards are listed. One that drops out or falls asleep stays in the list, dimmed, while the page tries to get it back, for about 2 minutes; its ✕ stops the page trying.",
      "Motion's and Microphone's plots always share their panel's height equally; the grip between them is gone.",
      "Replay is framed in blue, like the dialogs, and the part of the session shown is outlined in blue on the strip at the bottom.",
    ],
  },
  {
    id: "2026-11-02-moved-alert",
    date: "2026-11-02",
    firmware: "next",
    title: "A gateway hears every move",
    items: [
      "A board with a gateway now sends “Moved after … still” each time it goes from at rest (the At rest lamp) to moving, however short the rest was. Before, it waited for 10 minutes still.",
    ],
  },
  {
    id: "2026-11-02-enter-records",
    date: "2026-11-02",
    title: "Enter records clips",
    items: [
      "In Keyword clips, hold Enter to record; Space no longer does. On Play, Redo and the other buttons with their own action, Enter presses them, and P, Backspace and Q still play, redo and close.",
    ],
  },
  {
    id: "2026-11-02-mouse-latency",
    date: "2026-11-02",
    firmware: "next",
    title: "A quicker cursor",
    items: [
      "The board now sends each mouse report just before the computer's next radio slot, with all the motion since the last, and one in every slot instead of every other. The cursor should follow your hand sooner and more smoothly.",
      "Latency's ack times are now when the computer acknowledged the report, as the panel says; before, they stopped when the board's radio took it. Held now counts slots a report had to skip, so expect it near 0%.",
    ],
  },
  {
    id: "2026-11-02-lighter-spectra",
    date: "2026-11-02",
    title: "No gyro spectrum; the mic spectrum only for the board on screen",
    items: [
      "Motion no longer shows the gyro spectrum, and new firmware no longer works it out.",
      "Only the board on screen sends its mic spectrum. Select another board and its spectrum starts within a moment.",
    ],
  },
  {
    id: "2026-11-02-live-lag",
    date: "2026-11-02",
    firmware: "next",
    title: "Live view keeps up again",
    items: [
      "Since the gyro spectrum arrived, a board on a Mac could send more than the link carries: the live plots ran about a second behind and IMU samples were lost. The gyro spectrum is gone, and when the link is short the board now skips mic spectrum updates instead, so motion data stays whole and on time. The mic spectrum also goes out in fewer, fuller packets.",
    ],
  },
  {
    id: "2026-11-02-no-teaching",
    date: "2026-11-02",
    title: "Teaching a phrase is gone",
    items: [
      "Keyword clips is one page: the spelling words, with Record background audio beside them. The Toggle cursor tab is gone. Enter records like Space. Settings › Voice › Teach a phrase is removed, and so is the model format that learned phrases on the board: a voice model now carries its own phrases. The spelling words no longer include “ten” or “delete”.",
    ],
  },
  {
    id: "2026-11-02-gyro-spectrum",
    date: "2026-11-02",
    firmware: "1.5.0",
    title: "Gyro spectrum",
    items: [
      "Motion shows acceleration first, then angular rate with the gyro's spectrum under it: the power at each frequency up to about 104 Hz for X, Y, Z and the rotation's speed |ω|, updated every 0.6 s, with each curve's loudest frequency above it. One color key in Motion's heading now covers all three plots. avg sets how many updates each curve averages.",
      "The board works it out from every sample, so it doesn't miss any while the board is a mouse or the link is busy. It's live only, not recorded.",
    ],
  },
  {
    id: "2026-11-02-imu-calibration",
    date: "2026-11-02",
    firmware: "1.5.0",
    title: "Calibrate a board's IMU",
    items: [
      "Settings › IMU calibration › Calibrate… measures the accelerometer from six still faces and the gyroscope from ten turns about each axis, with the orientation view showing where to put the board next. The board keeps the result and corrects every reading with it.",
      "Orientation follows turns more closely: the board now uses its IMU's measured sample rate, which made every turn about half a percent too large.",
      "Recordings keep the sensor's own readings; a live session's session.json lists each board's calibration.",
    ],
  },
  {
    id: "2026-11-01-enlarge-panels",
    date: "2026-11-01",
    title: "Enlarge a data panel",
    items: ["Click Orientation, Motion or Microphone to fill most of the window with it, still live. The ✕, a click outside it or Escape puts it back."],
  },
  {
    id: "2026-11-01-short-voice-clips",
    date: "2026-11-01",
    firmware: "1.5.0",
    title: "Keep short voice clips free of previous audio",
    items: ["On-board phrase learning now pads short clips with silence instead of including leftover audio from a previous clip."],
  },
  {
    id: "2026-11-01-hold-to-record",
    date: "2026-11-01",
    firmware: "1.5.0",
    title: "Hold Space to record a clip",
    items: [
      "Settings › Voice › Keyword clips records while you hold Space or the record button, and saves just that, up to 1.5 s. Boards need the new firmware.",
      "The waveform highlights what was saved, with a moment either side. Drag the highlight wider or narrower, then Keep section. Undo keep goes back to what you held.",
      "Space works straight after trimming, and a take sends faster over Bluetooth because it's shorter.",
    ],
  },
  {
    id: "2026-11-01-collect-clips",
    date: "2026-11-01",
    title: "Collecting clips is one clear flow",
    items: [
      "The clips dialog fits the window: setup in one strip, the word, one key, and a key for every word showing how far it's got. Click a word to record that one.",
      "It says what's missing before your first take, and each take suggests a way to say the word, so clips differ the way training needs.",
      "A live level meter shows the board can hear you. A take with nothing said isn't saved unless you press Save anyway, and the old quiet warning, which fired on normal speech, is gone.",
      "P plays the last take and Backspace redoes it. Spelling, Toggle cursor and Background audio are separate tabs.",
      "The arrow keys move between the buttons and choose a word, Enter presses the button you're on, and Q closes the window.",
      "Spelling words now include the numbers zero to ten, and “done” is gone.",
    ],
  },
  {
    id: "2026-11-01-third-connection",
    date: "2026-11-01",
    firmware: "1.5.0",
    title: "Find a board that's already on a gateway",
    items: ["A board now takes three Bluetooth connections, not two, so one connected to your computer and a gateway stays visible to Add board."],
  },
  {
    id: "2026-10-31-mouse-interval",
    date: "2026-10-31",
    firmware: "1.5.0",
    title: "Request faster mouse updates",
    items: ["The board requests a 7.5 ms Bluetooth interval with no skipped events. Your computer decides the interval it grants."],
  },
  {
    id: "2026-10-31-clip-editing",
    date: "2026-10-31",
    title: "Follow a clip as it plays, and keep just the part you want",
    items: [
      "Settings › Voice › Keyword clips: a line follows the sound across the waveform as a clip plays.",
      "Drag across the waveform to highlight a section, scroll to zoom in, then Keep section. Play plays just that section first, and Undo keep puts the clip back.",
      "Speak now ends when the 2 s take does, rather than when the clip starts arriving.",
      "The waveform says which word it holds, and the word to say marks itself Next, so spelling doesn't mix up the take you're trimming with the one coming up.",
    ],
  },
  {
    id: "2026-10-31-spelling-clips",
    date: "2026-10-31",
    title: "Record the words for spelling a name",
    items: [
      "Settings › Voice › Keyword clips › Spelling words takes you through the NATO alphabet, one clip of each word, then round again.",
    ],
  },
  {
    id: "2026-10-31-teach-a-phrase",
    date: "2026-10-31",
    firmware: "1.5.0",
    title: "Teach a board your own phrase",
    items: [
      "Settings › Voice › Teach a phrase: say a phrase three to five times and the board learns it, with no training on a computer. Your voice stays on the board.",
    ],
  },
  {
    id: "2026-10-31-gateway-pose",
    date: "2026-10-31",
    firmware: "1.5.0",
    title: "A gateway can see how a board is lying, and hears when it moves",
    items: [
      "Boards now send a gateway their orientation, and an alert when they're moved after 10 minutes or more of sitting still.",
    ],
  },
  {
    id: "2026-10-31-refused-model",
    date: "2026-10-31",
    firmware: "1.5.0",
    title: "Refused voice models no longer restart a board",
    items: [
      "Uploading a voice model the board can't run, more than once, could crash and restart it. Now it just says no.",
    ],
  },
  {
    id: "2026-10-31-thermometer",
    date: "2026-10-31",
    firmware: "1.5.0",
    title: "Calibrate a board's thermometer",
    items: [
      "Settings › Thermometer corrects a board's temperature against a real thermometer. The board remembers it, and the page and gateway readings use it. Recordings keep the sensor's own reading.",
    ],
  },
  {
    id: "2026-10-31-gateway",
    date: "2026-10-31",
    firmware: "1.5.0",
    title: "Readings on your phone through a gateway",
    items: [
      "A board can now pair with an ESP32 gateway on your WiFi, which sends its temperature and battery to your phone as notifications, and tells you when the board goes to sleep or goes quiet.",
      "Boards now remember three paired devices rather than two, so a gateway doesn't push out your computer.",
    ],
  },
  {
    id: "2026-10-30-one-word-one-pointer",
    date: "2026-10-30",
    firmware: "1.4.0",
    title: "One voice command, one pointer",
    items: [
      "Boards now listen for one phrase, “toggle cursor”, which switches the pointer on and off. Train and upload a new model to use it.",
      "The clock source is now the only board that can be the pointer or hear voice commands. Choose it in Settings › Clock sync; a board connected on its own becomes the source by itself, and turning a board's mouse on makes it the source.",
      "Capture and Record background audio now record on every connected board at once, so training data builds up faster.",
      "A board you disconnect in your computer's Bluetooth settings now stays disconnected until you press its USER button. Its LED shows dim amber meanwhile. Press USER within about 2 minutes and the page reconnects it; after that, Chrome has forgotten it, and the page says to use Add board.",
    ],
  },
  {
    id: "2026-10-30-dashboard-tidying",
    date: "2026-10-30",
    title: "Easier pairing, firmware and settings",
    items: [
      "The page reminds you to double-press USER when adding a board.",
      "Update firmware is now one dialog with a Bluetooth / USB cable toggle.",
      "Sync all boards in Settings copies the selected board's settings to every connected board.",
      "A click outside the clips dialog closes it, as it does for Update firmware.",
    ],
  },
  {
    id: "2026-10-29-background-refused",
    date: "2026-10-29",
    title: "Background audio trains the voice model",
    items: [
      "Background audio is now training data as well as a test: most of each recording teaches the model what to ignore, and the rest counts false triggers. An hour of it does more than hundreds of _silence and _unknown clips.",
      "If a board refuses to record background audio, the page no longer leaves an empty WAV in the folder's background/ folder.",
    ],
  },
  {
    id: "2026-10-29-cancel-update",
    date: "2026-10-29",
    title: "Cancel a firmware update",
    items: [
      "Update firmware has a Cancel button while the new firmware uploads: the boards stop and keep the firmware they run. Once a board restarts into the new one, it carries on.",
      "A click outside the Update firmware dialog closes it, and leaves Settings open.",
    ],
  },
  {
    id: "2026-10-29-clips-over-usb",
    date: "2026-10-29",
    title: "Keyword clips over the USB cable",
    firmware: "1.3.2",
    items: [
      "With the board plugged into this computer, Use USB cable… in the keyword clips dialog reads each clip through the cable in under a second, instead of ~5 s over Bluetooth, and the live data keeps flowing meanwhile.",
    ],
  },
  {
    id: "2026-10-29-faster-updates",
    date: "2026-10-29",
    title: "Faster firmware updates",
    firmware: "1.3.2",
    items: [
      "A board pauses its live data while new firmware arrives over Bluetooth, so the whole link goes to the update. The plots stand still until the board restarts.",
    ],
  },
  {
    id: "2026-10-27-solid-board-model",
    date: "2026-10-27",
    title: "A solid board in the orientation view",
    items: [
      "The orientation view draws the board as a solid: its thickness, the pads down each side, the LEDs, and a complete USB-C port with its opening, so you can tell at a glance which way up and round it is.",
    ],
  },
  {
    id: "2026-10-27-secure-pairing",
    date: "2026-10-27",
    title: "Pairing with a code",
    firmware: "1.3.0",
    items: [
      "Boards now pair only with a 6-digit code, so nobody nearby can pair with one without it. Your computer asks for the code: it's shown in the board's USB console, and a phone held to a board's NFC tag opens this page with the code on it. Every pairing gets a new code.",
      "A board takes new pairings only for 2 minutes after a double press of its USER button (the LED flashes cyan), after a phone is held to it, or while it isn't paired with anything. Computers it's already paired with reconnect as before.",
      "After this update, each computer needs to pair with each board again: forget the board in your Bluetooth settings, double-press USER, then Add board.",
    ],
  },
  {
    id: "2026-10-27-wake-and-connect",
    date: "2026-10-27",
    title: "Gentler wake on motion, and a steadier start to each connection",
    firmware: "1.3.0",
    items: [
      "With Wake on motion on, lifting or tilting a sleeping board wakes it; it no longer takes a shake. Going to sleep takes 2 s longer while the motion sensor settles.",
      "A board asks for its fast connection a second after connecting rather than five, so the live data loses less while a board connects or reconnects.",
    ],
  },
  {
    id: "2026-10-27-clock-sync-holds",
    date: "2026-10-27",
    title: "Clock sync stays locked",
    firmware: "1.3.0",
    items: [
      "A board following the clock source no longer loses it every few seconds.",
      "Boards following the clock source now record clock pairs (about one a second). Before, they showed as synced with 0 pairs, so recordings couldn't be lined up by radio.",
    ],
  },
  {
    id: "2026-10-27-board-list",
    date: "2026-10-27",
    title: "Arrange the board list",
    items: [
      "Drag a board by its ID to move it in the Boards list. The order is remembered in this browser, and a board that reconnects goes back to its place.",
      "The lines between boards are even again, and the line under the list no longer says when a board reconnects (its row shows it).",
      "The angular rate and acceleration readouts hold still: every value has a sign, so its decimal point no longer jumps when it turns negative, and a value at zero no longer flickers between -0.0 and 0.0.",
      "The angular rate readout shows the rotation's overall speed (|ω|) beside X, Y and Z, as acceleration shows |a|.",
    ],
  },
  {
    id: "2026-10-27-battery-in-bluetooth-settings",
    date: "2026-10-27",
    title: "A board's battery shows in your Bluetooth settings",
    firmware: "1.3.0",
    items: [
      "Boards report their charge the standard way, so a computer or phone they're paired with can show it next to the board's name with no page open. It updates in steps of 2%.",
    ],
  },
  {
    id: "2026-10-27-notifications-and-sharing",
    date: "2026-10-27",
    title: "Notifications, sharing a recording, and boards that come back by themselves",
    items: [
      "Settings › Notifications › Notify me: while this page isn't the window in front, it tells you when a board's battery reaches 20%, its flash fills or its recording stops on the board, a board drops out and doesn't come back, or a firmware update or upload finishes.",
      "A board that went to sleep by itself (a voice command, a low battery) or dropped out for more than a minute reconnects once it's woken or back in range, without reloading the page.",
      "Share… next to Open in Replay sends the session you just saved (its CSV files and session.json) to mail or another app, where the browser can share files.",
    ],
  },
  {
    id: "2026-10-26-voice-models",
    date: "2026-10-26",
    title: "Choose your own voice commands, and upload them to the boards",
    firmware: "1.3.0",
    items: [
      "Settings › Voice › Upload model… sends a voice model (a .voice file from the training) to every connected board. The board checks it, stops listening for the few seconds it takes, and keeps it through restarts. New words or a better model no longer need new firmware; Remove takes a board's model off again.",
      "Words… in the clips dialog sets the phrases and what each one does: mouse on or off, start or stop recording, sleep, or a mark. They're saved next to the clips for training. Two phrases can do the same thing.",
      "Each board's settings show the phrases its model listens for. The ticks choose which actions the board carries out, so they stay the same when the words change.",
      "Erasing a board's recordings leaves its voice model alone, and now erases only the part of the flash that holds recordings.",
    ],
  },
  {
    id: "2026-10-26-restarted-boards",
    date: "2026-10-26",
    title: "Boards that restart mid-recording keep their data apart",
    items: [
      "A board that is put to sleep and woken, or resets, during a recording on this computer comes back with its clock started again. It now carries on in a folder of its own (…_part2) instead of mixing the two runs' times in one file.",
      "Uploading from the boards never writes over an earlier session folder that holds other recordings: the new one goes in a folder ending _2.",
      "Record says so when more than one board is set as the clock source: each listener follows whichever it hears first, so the boards would split between them.",
    ],
  },
  {
    id: "2026-10-26-board-fixes",
    date: "2026-10-26",
    title: "Steadier recording and clock sync on the boards",
    firmware: "1.3.0",
    items: [
      "Starting and stopping a flash recording in quick succession, from the page and by voice, no longer starts one recording inside another or loses the stop.",
      "A board set as the clock source tries again by itself if its broadcast fails to start or stops.",
      "The mouse keeps its priority on the link when a second computer or phone that was connected disconnects.",
      "IMU samples lost after a long stall are counted again, rather than every later loss going uncounted.",
      "A listener records a clock pair every second even when it misses the packet that second's pair was waiting for.",
    ],
  },
  {
    id: "2026-10-26-nfc-url",
    date: "2026-10-26",
    title: "Hold a phone to a board to open this page",
    firmware: "1.3.0",
    items: [
      "A board with an NFC antenna fitted offers an Android phone held to it this page's address, and its LED flashes white. The page then reads Connect and the board's ID, and the browser prompt lists only that board.",
      "Holding the phone to a sleeping board wakes it. If the board is left unused for a minute after the phone is taken away (nothing connects, USER isn't pressed, it isn't recording), it goes back to sleep.",
      "The XIAO doesn't come with an antenna: it needs a small 13.56 MHz coil soldered to its two NFC pads.",
    ],
  },
  {
    id: "2026-10-25-row-icons",
    date: "2026-10-25",
    title: "Sleep and disconnect buttons on Android",
    items: [
      "Each board's disconnect button shows its ✕ in Chrome on Android, where it was blank, and both it and the sleep button are square on a touchscreen instead of tall and narrow.",
    ],
  },
  {
    id: "2026-10-25-add-board",
    date: "2026-10-25",
    title: "Adding and waking boards without reloading the page",
    items: [
      "A board put to sleep, from the page or by holding USER, reconnects by itself once you wake it, for as long as the page is open.",
      "Add board connects a board the page is still reconnecting (just after the page opens, or after the board dropped out) instead of saying it's already reconnecting.",
      "Add board keeps trying for up to 45 s, enough to accept the pairing prompt, rather than waiting for ever on a connection that hangs; it then says what went wrong.",
    ],
  },
  {
    id: "2026-10-25-voice-service",
    date: "2026-10-25",
    title: "Voice clips from up-to-date boards",
    items: [
      "Settings › Voice no longer says \"This board's firmware can't capture clips\" for a board that can: the page wasn't asking the browser for the board's voice service. A board the browser reconnects by itself keeps its old permission, so add it once more with Add board.",
    ],
  },
  {
    id: "2026-10-25-radio-clock-only",
    date: "2026-10-25",
    title: "Boards are lined up by the radio clock alone",
    firmware: "1.2.0",
    items: [
      "Claps no longer line up the boards' clocks, and the boards no longer detect them: choose a clock source (Settings › Clock sync) before recording several boards. Saving warns about any board that recorded no clock pairs.",
      "Taps and double taps on a board are no longer detected or recorded. To mark a moment, say \"mark this moment\" on a board with voice commands.",
      "Gone with them: the Clap and Tap lamps, the Boards panel's Claps column, the clap lines on the Microphone and Replay plots, and Replay's Claps column. Recordings made before still open, with their claps and taps in events.csv.",
    ],
  },
  {
    id: "2026-10-25-imu-stream",
    date: "2026-10-25",
    title: "The full IMU rate over Bluetooth again",
    firmware: "1.2.0",
    items: [
      "Since v1.1.0 a board sent only a fraction of its IMU samples live (15 to 35 Hz instead of 208), because its Bluetooth packets stayed at their smallest size. They're full size again, and the board list reads ~208 Hz with nothing lost.",
      "A board whose link falls behind for a moment catches up instead of staying slow until restarted.",
      "With a board's mouse on, its mouse reports go first: the cursor answers in a connection interval or two instead of ~300 ms, and the live data loses samples while you're pointing (a flash recording keeps everything).",
      "With a board's mouse on, its mouse reports go out one at a time: the next one carries all the motion since, in the next connection event, rather than queueing behind earlier ones.",
      "Latency: the percentiles now reach 128 ms before they pile up at the maximum.",
    ],
  },
  {
    id: "2026-10-25-pose-drag",
    date: "2026-10-25",
    title: "Orientation drag and a wider board list",
    items: [
      "Dragging the Orientation view sideways turns it the way you drag.",
      "The Boards panel starts wider (double-click the seam beside it to go back to this after resizing).",
      "Motion: each live value sits right after its own axis label, rather than nearer the next one.",
      "Recording: no \"Ready.\" under Record; the button lighting up says it.",
      "The IMU rate in the board list is averaged over five seconds, so it holds steady near 208 Hz instead of jumping about with the link; samples actually lost still show beside it.",
    ],
  },
  {
    id: "2026-10-24-steadier-page",
    date: "2026-10-24",
    title: "A steadier page",
    items: [
      "Settings show your change at once (voice commands, Listening, Wake on motion, the clock source) instead of flicking back while the board confirms; one that the board refuses is put back.",
      "Panel headings stay on one line in narrow windows, and the Tap lamp keeps its size (a double tap rings it).",
      "On a phone, What's new sits beside Add board.",
    ],
  },
  {
    id: "2026-10-24-mouse-off",
    date: "2026-10-24",
    title: "The mouse starts off",
    firmware: "1.2.0",
    items: [
      "A new or freshly flashed board no longer moves the cursor: turn Mouse on in Settings for the board you want to point with. Boards that are only recording stay quiet.",
    ],
  },
  {
    id: "2026-10-24-replay-zoom",
    date: "2026-10-24",
    title: "Replay zoom, USB rescue and clearer status",
    items: [
      "Replay: zoom the values as well as the time (Option-scroll, or scroll over a lane's labels), plot the recorded quaternion, and move around from the whole-session strip at the bottom.",
      "Flash over USB keeps the last firmware that flashed a board here, so a board that needs rescuing can be flashed with no files to hand.",
      "The connection and recording news has its own line under each panel's controls; a double press of USER lights its lamp for each press.",
    ],
  },
  {
    id: "2026-10-24-radio-clock",
    date: "2026-10-24",
    title: "Radio clock, taps, wake on motion and voice settings",
    firmware: "1.1.0",
    items: [
      "Settings › Clock sync: pick one board as the source and the others record its clock about once a second; task align then lines the boards up to about a microsecond, with no clap needed.",
      "Taps: the Tap lamp on Orientation lights for each one, and a double tap marks the moment in the recording (the board's LED flashes cyan).",
      "Settings › Sleep › Wake on motion: picking up a sleeping board wakes it, as a USER press does.",
      "The battery's charge and hours left come from a fuel gauge rather than the voltage alone (approximate until the cell is profiled).",
      "Settings › Voice: whether each board listens and which commands it obeys, and what it heard lately. The clips dialog also records long background audio.",
    ],
  },
  {
    id: "2026-10-24-keyword-clips",
    date: "2026-10-24",
    title: "Recording voice-command clips",
    firmware: "1.1.0",
    items: [
      "Settings › Voice opens a dialog that records clips of the voice-command phrases through a board's own microphone, saved as WAV files for training.",
    ],
  },
  {
    id: "2026-10-23-usb-flash",
    date: "2026-10-23",
    title: "Flash over USB from the browser",
    items: [
      "Settings › Firmware › Flash over USB… flashes a board plugged into this computer, with no tools to install; the last firmware that worked is kept to hand.",
      "Grips on every seam between panels: drag one to resize, double-click to put it back.",
    ],
  },
  {
    id: "2026-10-22-spectrum",
    date: "2026-10-22",
    title: "Mic spectrum, IMU ranges and temperature",
    firmware: "1.1.0",
    items: [
      "The Microphone panel shows the spectrum under the envelope.",
      "Settings › IMU ranges sets each board's gyro and accelerometer full scale, saved on the board.",
      "The IMU's temperature is recorded about once a second.",
    ],
  },
  {
    id: "2026-10-20-replay",
    date: "2026-10-20",
    title: "Replay",
    items: ["Replay in the header opens a recorded session and plots every board on one time axis."],
  },
];

/** [major, minor, patch] of a version like "1.0.1" or "1.0.1+0", or null. */
export function parseVersion(text) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(text ?? "").trim());
  return match ? match.slice(1, 4).map(Number) : null;
}

/** Negative, zero or positive as version a is older than, the same as, or newer than b. */
export function compareVersions(a, b) {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** The newest firmware release the changelog names, or null if none has shipped yet. */
export function latestFirmware(entries = CHANGELOG) {
  const released = entries.map((entry) => entry.firmware).filter((version) => parseVersion(version));
  return released.reduce((newest, version) => (newest && compareVersions(newest, version) >= 0 ? newest : version), null);
}

/** Whether a board reporting `version` runs older firmware than `latest`. Unknown versions aren't flagged. */
export function boardBehind(version, latest = latestFirmware()) {
  return Boolean(latest && parseVersion(version) && compareVersions(version, latest) < 0);
}

/**
 * The entries to mark new: those above the one last seen. Someone who has never opened the list
 * gets only the newest, and so does someone whose last-seen entry has since been dropped.
 */
export function unseen(entries, seenId) {
  const at = entries.findIndex((entry) => entry.id === seenId);
  return at < 0 ? entries.slice(0, 1) : entries.slice(0, at);
}

/** A line on what firmware an entry needs, given the versions of the connected boards; "" if none. */
export function firmwareNote(entry, boardVersions) {
  if (!entry.firmware) return "";
  if (entry.firmware === "next") return "Comes with the next firmware release.";
  const behind = boardVersions.filter((version) => boardBehind(version, entry.firmware)).length;
  if (!behind) return `Firmware v${entry.firmware}${boardVersions.length ? ": your boards have it." : "."}`;
  return `Needs firmware v${entry.firmware}: ${behind} connected board${behind === 1 ? " is" : "s are"} behind (Settings › Firmware).`;
}
