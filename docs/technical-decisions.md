# WakeBattle technical decisions

## Decision 1: ship an installable local-first web slice in this workspace

There was no existing app repository and no mobile build toolchain in the workspace. A small JavaScript PWA is runnable and testable here; it gives the project a working product core while keeping the platform limitation visible. The server binds to loopback only.

This is not the final architecture for guaranteed phone alarms. The UI and challenge logic can be reused or ported, but the alarm scheduler must move into native Android and iOS code.

## Decision 2: make the user's own record the primary opponent

Each exercise has an independent history and personal best. Suggested targets rise from the user's previous mark. XP is awarded for a first completion, a new all-time best, or an improvement over today's mark; repeating a lower or equal score on the same day gives no XP. A missed day does not delete history.

## Decision 3: keep challenge data local and avoid false verification

No backend is configured, so profiles and history remain in browser local storage. Camera processing uses the pinned MediaPipe package and bundled pose model on-device, with explicit start, live pose overlay, visible-pose confidence, full-cycle state machines and a manual fallback. The server's same-origin-only `connect-src` policy blocks cross-origin requests, including the SDK's optional metrics POST. Camera tracks stop on page hide, session exit and page close. Plank camera time pauses when the required straight body line cannot be seen. Manual repetitions and timer results remain labeled as manual. Mental-math answers are checked in code.

## Decision 4: native alarm work follows official platform alarm APIs

Android exact alarms have an explicit access path on current platform versions; the app must check for permission and react if it is revoked. `setAlarmClock` is the appropriate user-facing alarm path when a native Android build is available. Google Play restricts `USE_EXACT_ALARM` to qualifying core alarm, timer or calendar functionality; `SCHEDULE_EXACT_ALARM` is the user-granted alternative. iOS AlarmKit is the first-party alarm path on iOS 26 and later, after authorization. Older iOS versions need a notification fallback with narrower behavior.

## Decision 5: use a versioned on-device pose model with an honest scope

MediaPipe Tasks Vision 1.4.0 and the Google Pose Landmarker Lite model are pinned and licensed under Apache-2.0. The official web API documents the video-frame mode used here. Push-ups, squats and jumping jacks count a complete stable movement cycle; plank time advances only while required landmarks describe a straight visible line. The SDK privacy notice discloses an optional Google metrics POST, so WakeBattle's same-origin-only `connect-src` policy blocks external requests. The first camera session fetches the local same-origin runtime and model and then caches them. Physical device calibration remains necessary before calling camera detection reliable for each person.

## Known gaps in this build

- Browser alarms cannot guarantee ringing with the tab in the background, the app closed or the page suspended.
- There is no account, friend system, sync backend, push delivery or cross-device shared alarm.
- There is no full-device lock or native APK/IPA. Camera detection is not a certified form judge, and its thresholds need real iPhone 17 Pro and Samsung S25 checks.
- Camera access on phones needs HTTPS; localhost is secure only on the machine running the development server.
- Browser local storage is not encrypted against other people with access to the same device profile.
- Rep geometry, rep-state transitions, alarm schedule and score logic are covered by unit checks; real camera quality and alarm delivery still need hardware checks.
