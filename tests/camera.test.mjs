import test from 'node:test';
import assert from 'node:assert/strict';
import { createPoseCamera } from '../src/camera.js';

function replaceGlobal(t, name, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  });
}

function mockEnvironment(t, { secure = true, mediaDevices = {} } = {}) {
  replaceGlobal(t, 'window', { isSecureContext: secure, devicePixelRatio: 1 });
  replaceGlobal(t, 'document', { hidden: false });
  replaceGlobal(t, 'navigator', { mediaDevices });
  replaceGlobal(t, 'HTMLMediaElement', { HAVE_CURRENT_DATA: 2 });
}

function fakeTrack() {
  const listeners = new Map();
  return {
    kind: 'video',
    stopped: false,
    addEventListener(name, callback) { listeners.set(name, callback); },
    removeEventListener(name, callback) { if (listeners.get(name) === callback) listeners.delete(name); },
    stop() { this.stopped = true; },
    emit(name) { listeners.get(name)?.(); },
  };
}

function fakeVideo() {
  const video = {
    readyState: 2,
    currentTime: 1,
    videoWidth: 640,
    videoHeight: 480,
    muted: false,
    playsInline: false,
    srcObject: null,
    play: async () => {},
    closest: () => ({ style: { setProperty() {} } }),
    requestVideoFrameCallback(callback) { this.frameCallback = callback; return 7; },
    cancelVideoFrameCallback(id) { this.cancelledFrame = id; },
  };
  return video;
}

function fakeCanvas() {
  const context = { cleared: 0, setTransform() {}, clearRect() { this.cleared += 1; }, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, arc() {}, fill() {} };
  const canvas = {
    width: 0,
    height: 0,
    context,
    getBoundingClientRect: () => ({ width: 320, height: 240 }),
    getContext: () => context,
  };
  return canvas;
}

function fakeVision({ onCreate = () => {}, onDetect = () => ({ landmarks: [[]], worldLandmarks: [[]] }) } = {}) {
  return {
    FilesetResolver: { forVisionTasks: async path => ({ path }) },
    PoseLandmarker: {
      createFromOptions: async (vision, options) => {
        onCreate(vision, options);
        return {
          detectForVideo(video, timestamp) { return onDetect(video, timestamp); },
          close() { this.closed = true; },
        };
      },
    },
  };
}

test('camera requests the front camera without audio and runs pose inference with monotonic video timestamps', async t => {
  const track = fakeTrack();
  let constraints;
  let delegateAttempts = [];
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] };
  mockEnvironment(t, { mediaDevices: { getUserMedia: async value => { constraints = value; return stream; } } });
  const video = fakeVideo();
  const canvas = fakeCanvas();
  const poses = [];
  const timestamps = [];
  let clock = 1000;
  let lockReleased = false;
  navigator.wakeLock = { request: async () => ({ release: async () => { lockReleased = true; } }) };
  const landmarker = { closed: false, detectForVideo: (input, timestamp) => {
    timestamps.push(timestamp);
    return { landmarks: [[]], worldLandmarks: [[{ x: 1, y: 2, z: 3 }]] };
  }, close() { this.closed = true; } };
  const controller = createPoseCamera({
    video,
    canvas,
    now: () => clock,
    onPose: (...pose) => poses.push(pose),
    loadVision: async () => ({
      FilesetResolver: { forVisionTasks: async () => ({}) },
      PoseLandmarker: { createFromOptions: async (_vision, options) => {
        delegateAttempts.push(options.baseOptions.delegate);
        if (options.baseOptions.delegate === 'GPU') throw new Error('GPU unavailable');
        return landmarker;
      } },
    }),
  });

  await controller.start();
  assert.equal(controller.active, true);
  assert.equal(constraints.audio, false);
  assert.deepEqual(constraints.video.facingMode, { exact: 'user' });
  assert.deepEqual(delegateAttempts, ['GPU', 'CPU']);
  assert.equal(video.muted, true);
  assert.equal(video.playsInline, true);

  video.frameCallback(0, { mediaTime: 1 });
  assert.equal(timestamps.length, 1);
  assert.equal(timestamps[0], 1000);
  assert.equal(poses.length, 1);
  assert.deepEqual(poses[0][1], [{ x: 1, y: 2, z: 3 }]);
  assert.equal(poses[0][3], 4 / 3);
  clock = 1066;
  video.currentTime = 1.1;
  video.frameCallback(17, { mediaTime: 1.1 });
  assert.deepEqual(timestamps, [1000, 1066]);
  assert.equal(poses.length, 2);

  await controller.stop();
  assert.equal(controller.active, false);
  assert.equal(track.stopped, true);
  assert.equal(landmarker.closed, true);
  assert.equal(lockReleased, true);
  assert.equal(video.srcObject, null);
  assert.equal(video.cancelledFrame, 7);
  assert.ok(canvas.context.cleared >= 2);
});

test('a camera track ending reports a tracking error and releases camera resources', async t => {
  const track = fakeTrack();
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] };
  mockEnvironment(t, { mediaDevices: { getUserMedia: async () => stream } });
  const statuses = [];
  const video = fakeVideo();
  const landmarker = { closed: false, detectForVideo: () => ({ landmarks: [[]], worldLandmarks: [[]] }), close() { this.closed = true; } };
  const controller = createPoseCamera({
    video,
    canvas: fakeCanvas(),
    onStatus: (status, error) => statuses.push({ status, error }),
    loadVision: async () => ({
      FilesetResolver: { forVisionTasks: async () => ({}) },
      PoseLandmarker: { createFromOptions: async () => landmarker },
    }),
  });
  await controller.start();
  track.emit('ended');
  await controller.stop();
  assert.equal(statuses.at(-1).status, 'tracking-error');
  assert.equal(statuses.at(-1).error.name, 'AbortError');
  assert.equal(track.stopped, true);
  assert.equal(video.srcObject, null);
  assert.equal(landmarker.closed, true);
  assert.equal(controller.active, false);
});

test('stopping while camera permission is pending stops a late stream without loading the pose model', async t => {
  let resolvePermission;
  const permission = new Promise(resolve => { resolvePermission = resolve; });
  const track = fakeTrack();
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] };
  mockEnvironment(t, { mediaDevices: { getUserMedia: () => permission } });
  let modelLoads = 0;
  const video = fakeVideo();
  const controller = createPoseCamera({ video, canvas: fakeCanvas(), loadVision: async () => { modelLoads += 1; return fakeVision(); } });

  const starting = controller.start();
  await controller.stop();
  resolvePermission(stream);
  await starting;

  assert.equal(track.stopped, true);
  assert.equal(video.srcObject, null);
  assert.equal(modelLoads, 0);
  assert.equal(controller.active, false);
});

test('a late screen wake lock is released if the camera stops during startup', async t => {
  const track = fakeTrack();
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] };
  mockEnvironment(t, { mediaDevices: { getUserMedia: async () => stream } });
  let wakeLockRequested;
  const requested = new Promise(resolve => { wakeLockRequested = resolve; });
  let finishWakeLockRequest;
  const pendingLock = new Promise(resolve => { finishWakeLockRequest = resolve; });
  let releaseCount = 0;
  navigator.wakeLock = { request: async () => { wakeLockRequested(); return pendingLock; } };
  const statuses = [];
  const controller = createPoseCamera({
    video: fakeVideo(),
    canvas: fakeCanvas(),
    onStatus: status => statuses.push(status),
    loadVision: async () => fakeVision(),
  });

  const starting = controller.start();
  await requested;
  await controller.stop();
  finishWakeLockRequest({ release: async () => { releaseCount += 1; } });
  await starting;

  assert.equal(releaseCount, 1);
  assert.equal(statuses.includes('tracking'), false);
  assert.equal(track.stopped, true);
  assert.equal(controller.active, false);
});

test('camera refuses insecure origins before requesting permission', async t => {
  let permissionRequests = 0;
  mockEnvironment(t, { secure: false, mediaDevices: { getUserMedia: async () => { permissionRequests += 1; } } });
  const controller = createPoseCamera({ video: fakeVideo(), canvas: fakeCanvas() });
  await assert.rejects(controller.start(), /secure HTTPS connection/);
  assert.equal(permissionRequests, 0);
});

test('a denied permission stops cleanly and preserves the useful browser error', async t => {
  const denial = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
  mockEnvironment(t, { mediaDevices: { getUserMedia: async () => { throw denial; } } });
  const statuses = [];
  const controller = createPoseCamera({ video: fakeVideo(), canvas: fakeCanvas(), onStatus: status => statuses.push(status) });
  await assert.rejects(controller.start(), error => error === denial);
  assert.deepEqual(statuses, ['requesting-camera']);
  assert.equal(controller.active, false);
});

test('inference errors stop the loop and notify the session', async t => {
  const track = fakeTrack();
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] };
  mockEnvironment(t, { mediaDevices: { getUserMedia: async () => stream } });
  const failure = new Error('landmarker failure');
  const statuses = [];
  const video = fakeVideo();
  const controller = createPoseCamera({
    video,
    canvas: fakeCanvas(),
    now: () => 1000,
    onStatus: (status, error) => statuses.push({ status, error }),
    loadVision: async () => fakeVision({ onDetect: () => { throw failure; } }),
  });
  await controller.start();
  video.frameCallback(0, { mediaTime: 1 });
  await controller.stop();
  assert.equal(statuses.at(-1).status, 'tracking-error');
  assert.equal(statuses.at(-1).error, failure);
  assert.equal(track.stopped, true);
  assert.equal(controller.active, false);
});
