# Camera movement recognition

## Runtime and model

- JavaScript SDK: `@mediapipe/tasks-vision` **1.4.0**, pinned in `package.json` and `package-lock.json`; Apache-2.0. Its package license and upstream notices are retained in `node_modules/@mediapipe/tasks-vision/` after `npm ci`.
- Pose model: Google MediaPipe Pose Landmarker **Lite**, downloaded from the versioned Google Cloud Storage URL `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task`; Apache-2.0 model card. The license text is included as [public/models/LICENSE.txt](../public/models/LICENSE.txt).
- SHA-256: `59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a`.
- Model asset: [public/models/pose_landmarker_lite.task](../public/models/pose_landmarker_lite.task).

The model is pinned to version path `/1/`, and the checksum above is checked against the bundled asset. The SDK and model are served from the WakeBattle origin; there are no CDN imports or remote model URLs.

## Privacy behavior

The browser requests camera permission only from the Start Camera button. It requests video with audio disabled. It never uses `MediaRecorder`, creates a video file, or stores frames. On stop, page hide, session exit or page close, the app cancels inference, releases the screen wake lock if available, closes the pose detector and stops every camera track.

The SDK's published privacy notice says image/video inputs are processed on-device and are not sent to Google, while API performance/utilization metrics may be sent. The installed 1.4.0 SDK contains a metrics POST to `https://odml.pa.googleapis.com/v1/log`. WakeBattle's response policy sets `connect-src 'self'`, which prevents that external request; app assets, model files and WebAssembly all load from the same origin. Keep this policy in place when deploying.

## Counting rules

- Push-up: elbow angles and shoulder-to-hip-to-ankle/knee lines use 3D world landmarks when available, so the body may extend in depth toward the camera. The model accepts a front/head-to-camera view or a side view, requires a straight body line, a clear elbow bend and a complete return. Upright squats fail the horizontal-body check.
- Squat: the best visible knee angle must reach the extended top, bend past the lower threshold, then return to full extension. Front and side views are supported.
- Burpee: a stable overhead standing pose, a low push-up pose, then a return to the overhead pose are required. The camera view must include the full body.
- Sit-up: a bent-knee upright torso position must move to a reclined position and return. Both torso tilt and knee angle are checked.
- Jumping jack: both wrists must rise overhead with feet apart, then both arms must return down while feet come together.
- Plank: visible shoulder/hip/ankle and knee lines, a straight arm and near-horizontal body are required. The 3D world landmarks allow the body axis to point toward the camera. The timer only adds time while that posture is detected. Loss of form pauses time; leaving the page also pauses it.

All detections require visible landmarks. The state machine applies stability windows to reduce single-frame false positives and tolerates short tracking gaps before resetting an unfinished rep. Manual options remain clearly labeled as unverified. These angle thresholds are starting points for the current model and require real-world calibration; camera angle, lighting, clothing, mobility and body proportions can change recognition. This feature does not certify exercise form or replace qualified coaching.

## Mobile requirements and checks

Camera access requires a secure context: HTTPS on a deployed site, or `localhost` during development. For iPhone, use current Safari and Add to Home Screen; for Samsung, use current Chrome and install the PWA. The camera opens only while a foreground exercise session is active. The shell can work offline after its first load; the SDK/WebAssembly and model are cached by the service worker after their first camera load. It has not yet been calibrated on an iPhone 17 Pro or Samsung S25.

Run the local logic checks with `npm test` and verify the included model with `npm run verify:model`. Camera permission, frame rate, pose quality, heat/battery use and alarm behavior still need hands-on checks on both target phones after publishing to HTTPS.
