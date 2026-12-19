# WakeBattle

**YOU VS YOU. BEAT YESTERDAY.**

WakeBattle is a personal morning challenge app. Your own recent effort and personal best set the target. A friend can be an accountability partner in a future connected version; the current build keeps the focus on your own progress.

## Run it

Requires Node.js 20 or newer and npm.

```powershell
npm ci
npm start
```

Open <http://localhost:4174>. Run the logic checks and verify the bundled model checksum with:

```powershell
npm test
npm run verify:model
```

Open <http://localhost:4174>. The app is an installable, offline-capable web app when served from localhost or HTTPS. Alarm times use the device's current local time zone. To use the camera on a phone, publish WakeBattle at an HTTPS address first; a desktop localhost address is only local to that computer. Add it to the Home Screen in Safari on iPhone or install it in Chrome on Android.

## Install on iPhone and Android

WakeBattle is a cross-platform installable web app (PWA), so both phones use the same HTTPS link and the same release. It is not an App Store or Play Store download. On iPhone, open the link in Safari, tap **Share**, then **Add to Home Screen**. On a Samsung or other Android phone, open the link in Chrome, tap **⋮**, then **Install app** (or **Add to Home screen**). The Profile screen also shows the device-specific steps and uses Chrome's direct install prompt when available.

The production URL is intended to be `https://luis-harzheim.github.io/`. The `build:pages` script packages the app, its icon sizes, the pose model, and the locally hosted MediaPipe runtime into `dist/`. The GitHub Actions workflow rebuilds and republishes that app on every push to `main`. The service worker checks for new releases on app launch, when the phone returns to WakeBattle, and every 30 minutes while open. It refreshes automatically when no mission or dialog is active, so it will not interrupt camera tracking.

For edits made in this workspace, `scripts/publish-watch.mjs` waits until files have been unchanged for 12 seconds, commits only WakeBattle source, app assets, workflow and documentation paths, then pushes to `main`. `scripts/install-autopublish.ps1` starts that watcher now and again at each Windows sign-in; use `scripts/uninstall-autopublish.ps1` to turn it off. This requires the GitHub repository remote and a working GitHub sign-in. On GitHub Free, Pages requires a public repository, so the app source and bundled images will be visible there too.

## What works in this build

- Create, edit, enable, disable and remove local alarms with weekday repeats.
- Attach a rep count, plank duration or mental-math challenge to an alarm.
- Count complete push-ups, squats, burpees, jumping jacks and sit-ups from a live camera preview with on-device pose analysis.
- Count plank time only while the camera sees a straight, stable body line; use the clearly labeled manual timer as a fallback.
- Complete manual rep counters or automatically checked sums.
- Earn XP for a new personal best or for improving today's best. Repeating the same result does not award more points.
- Track daily completion streaks, recent wins, levels and exercise-specific personal records.
- Keep profile, alarm and progress data in this browser's local storage.
- Cache the app shell, camera runtime and pose model in this browser for later offline use after they have each loaded once.

## Camera setup and privacy

Camera missions ask for access only after you press **Start camera**. Aim the phone so your full body is visible and follow the exercise's side/front view instructions. The preview and pose analysis stay in the browser; WakeBattle does not record, save or upload camera frames. The camera stops when you stop the mission, leave the page or switch away from WakeBattle. A personal best remains your own target: the movement must be visible and complete to count.

The app loads the pinned MediaPipe JavaScript package, WebAssembly and pose model from the same WakeBattle origin. It has no CDN or remote model dependencies. The server's content security policy restricts app connections to that same origin, which blocks MediaPipe's optional Google usage-metrics request. The first camera setup transfers the local model/runtime files to the device; the service worker caches them for later offline sessions.

The counter checks pose visibility and joint angles; it cannot judge every detail of form or guarantee that every rep is recognized. Camera angle, loose clothing, lighting, occlusion and exercise variations can affect results. Use the manual counter if tracking is unreliable. Camera mode is not a medical or injury-prevention assessment.

## Current platform boundary

This is a browser build, not a native Android or iOS application. Its alarm check runs in the open page. The browser can suspend or close the page, so an alarm is **not guaranteed** to ring when the tab is in the background, WakeBattle is closed, the device is asleep, or the browser is force-quit. Keep the tab active for the best browser-build behavior. The visible notice in the app says this explicitly.

The current build does not provide sign-in, cloud synchronization, friend linking, cross-device alarm delivery or a full-device focus lock. It does not claim those features are working. The camera is available in supported mobile and desktop browsers but has not been validated on the user's actual iPhone 17 Pro and Samsung S25 in this workspace.

## Native alarm direction

The native alarm implementation should use platform APIs rather than a JavaScript timer:

- Android: schedule a user-created exact alarm with `AlarmManager` / `setAlarmClock`, handle exact-alarm access and reboot rescheduling, and keep the challenge state local so a server outage cannot prevent a planned alarm. `USE_EXACT_ALARM` is restricted to qualifying core alarm/timer/calendar use cases on Google Play; `SCHEDULE_EXACT_ALARM` provides a user-granted access path.
- iOS 26+: use Apple's AlarmKit, including its authorization flow. On older iOS releases, use local notifications as a clearly labeled fallback with the operating system's notification limits.
- The challenge must not depend on network availability. Synchronization should update each participant's own device schedule independently.

The current Windows workspace has Node.js but no Flutter, Dart, Android SDK, Java toolchain or Xcode. The PWA is therefore the working deliverable here; native alarm integration needs platform build tools and device validation before it can be called reliable.

## Movement recognition

The current camera feature uses MediaPipe Pose Landmarker Lite with a locally bundled, version-pinned model. It uses both image landmarks and the model's 3D world landmarks to measure joint angles and body orientation, including foreshortened head-to-camera push-ups. A movement state machine requires a stable start pose, a stable lower pose and a complete return. Squats and jumping jacks use front-facing landmarks; burpees require an overhead standing pose and a low push-up pose; sit-ups require a bent-knee upright and reclined sequence. The plank timer advances only while the body line and arms stay visible and straight. If tracking is unclear, the counter pauses rather than guessing. Leaving the page stops the camera, discards an unfinished rep and pauses the plank timer. This is a personal challenge counter, not a certified form judge.

The supported exercise profiles and camera guidance are listed in the mission screen. Mind sprint stays answer-checked rather than camera-based. The locally hosted runtime and model details, checksum and licenses are documented in [motion-recognition notes](docs/motion-recognition.md).

## Product rules

1. The dashboard compares the user with their own previous effort first.
2. Friends support consistency; they do not define the user's worth or success.
3. Missing one morning never erases previous progress.
4. Do not label manual input or a timer as camera-verified exercise.
5. Show operating-system limits in the interface instead of implying a device lock or guaranteed background alarm.
6. Ask for camera permission only from a clear user action, stop camera tracks on exit/backgrounding, and keep camera processing on-device.

## Research references

- [Android: Schedule alarms](https://developer.android.com/develop/background-work/services/alarms)
- [Android: AlarmManager API](https://developer.android.com/reference/android/app/AlarmManager)
- [Apple: Schedule alarms with AlarmKit](https://developer.apple.com/documentation/AlarmKit/scheduling-an-alarm-with-AlarmKit)
- [Apple: AlarmKit API](https://developer.apple.com/documentation/AlarmKit)
- [MediaPipe: Pose Landmarker for web](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker/web_js)
- [MediaPipe Tasks Vision on npm](https://www.npmjs.com/package/@mediapipe/tasks-vision)
- [MediaPipe Pose Landmarker Lite model card and checksum](https://huggingface.co/litert-community/MediaPipe-PoseLandmarker-Lite)
- [MediaPipe Tasks privacy notice](https://developers.google.com/edge/mediapipe/solutions/tasks#mediapipe_tasks_privacy_notice)
- [MediaPipe repository and license](https://github.com/google-ai-edge/mediapipe)
