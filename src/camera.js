const VISION_MODULE = '/node_modules/@mediapipe/tasks-vision/vision_bundle.mjs';
const WASM_DIRECTORY = '/node_modules/@mediapipe/tasks-vision/wasm';
const MODEL_PATH = '/public/models/pose_landmarker_lite.task';
const SKELETON_LINKS = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28], [27, 29], [29, 31], [28, 30], [30, 32],
];

function stopTracks(stream) {
  stream?.getTracks?.().forEach(track => { try { track.stop(); } catch { /* continue releasing the remaining tracks */ } });
}

function clearPoseOverlay(canvas) {
  if (!canvas) return;
  canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
}

function drawPoseOverlay(canvas, landmarks, width, height) {
  if (!canvas || !width || !height) return;
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  const context = canvas.getContext('2d');
  if (!context) return;
  context.clearRect(0, 0, width, height);
  if (!Array.isArray(landmarks)) return;
  const point = index => {
    const p = landmarks[index];
    return p && (p.visibility ?? 1) >= 0.45 && Number.isFinite(p.x) && Number.isFinite(p.y)
      ? { x: p.x * width, y: p.y * height } : null;
  };
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.lineWidth = Math.max(3, width * 0.007);
  context.strokeStyle = 'rgba(116, 224, 153, .92)';
  for (const [a, b] of SKELETON_LINKS) {
    const first = point(a), last = point(b);
    if (!first || !last) continue;
    context.beginPath(); context.moveTo(first.x, first.y); context.lineTo(last.x, last.y); context.stroke();
  }
  context.fillStyle = '#f6f1e8';
  for (let index = 11; index <= 32; index += 1) {
    const p = point(index);
    if (!p) continue;
    context.beginPath(); context.arc(p.x, p.y, Math.max(3, width * 0.008), 0, Math.PI * 2); context.fill();
  }
}

export function createPoseCamera({ video, canvas, onPose = () => {}, onStatus = () => {}, loadVision = () => import(VISION_MODULE), now = () => performance.now() }) {
  let stream = null;
  let videoTrack = null;
  let landmarker = null;
  let wakeLock = null;
  let stopped = false;
  let started = false;
  let animationId = 0;
  let videoFrameId = 0;
  let scheduleVideoFrame = false;
  let previousVideoTime = -1;
  let lastInferenceAt = 0;
  let lastTimestamp = 0;

  const onVideoTrackEnded = () => {
    if (stopped) return;
    const error = new Error('The camera stream ended unexpectedly.');
    error.name = 'AbortError';
    onStatus('tracking-error', error);
    void stop();
  };

  const requestWakeLock = async () => {
    if (!('wakeLock' in navigator) || document.hidden || !started || wakeLock) return;
    let lock;
    try { lock = await navigator.wakeLock.request('screen'); }
    catch { return; }
    if (stopped || !started || document.hidden) {
      try { await lock?.release(); } catch { /* the system may already have released it */ }
      return;
    }
    wakeLock = lock;
  };

  const releaseWakeLock = async () => {
    const lock = wakeLock;
    wakeLock = null;
    try { await lock?.release(); } catch { /* the system may already have released it */ }
  };

  const cancelLoop = () => {
    if (animationId) cancelAnimationFrame(animationId);
    if (videoFrameId && video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(videoFrameId);
    animationId = 0;
    videoFrameId = 0;
  };

  const processFrame = () => {
    if (stopped || !landmarker || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
    if (video.currentTime === previousVideoTime) return;
    const nowMs = now();
    if (nowMs - lastInferenceAt < 66) return;
    previousVideoTime = video.currentTime;
    lastInferenceAt = nowMs;
    const timestamp = Math.max(nowMs, lastTimestamp + 1);
    lastTimestamp = timestamp;
    try {
      const result = landmarker.detectForVideo(video, timestamp);
      const landmarks = result.landmarks?.[0] ?? null;
      const worldLandmarks = result.worldLandmarks?.[0] ?? null;
      drawPoseOverlay(canvas, landmarks, video.videoWidth, video.videoHeight);
      onPose(landmarks, worldLandmarks, timestamp, video.videoWidth / video.videoHeight);
    } catch (error) {
      onStatus('tracking-error', error);
      void stop();
    }
  };

  const loop = () => {
    if (stopped) return;
    processFrame();
    if (scheduleVideoFrame && video.requestVideoFrameCallback) {
      videoFrameId = video.requestVideoFrameCallback(loop);
    } else {
      animationId = requestAnimationFrame(loop);
    }
  };

  async function start() {
    if (started) return;
    if (!window.isSecureContext) throw new Error('The camera needs a secure HTTPS connection (or localhost during development).');
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser does not provide camera access. Open WakeBattle in a current Safari or Chrome browser.');

    stopped = false;
    onStatus('requesting-camera');
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { exact: 'user' },
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 20, max: 30 },
        },
      });
      if (stopped) { stopTracks(stream); stream = null; return; }
      videoTrack = stream.getVideoTracks?.()[0] ?? stream.getTracks?.().find(track => track.kind === 'video') ?? null;
      if (!videoTrack) throw new Error('The selected camera did not provide a video track.');
      videoTrack.addEventListener?.('ended', onVideoTrackEnded, { once: true });
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      await video.play();
      if (stopped) { await stop(); return; }
      video.closest('.camera-viewport')?.style.setProperty('aspect-ratio', `${video.videoWidth || 4} / ${video.videoHeight || 3}`);

      onStatus('loading-model');
      const { FilesetResolver, PoseLandmarker } = await loadVision();
      if (stopped) { await stop(); return; }
      const vision = await FilesetResolver.forVisionTasks(WASM_DIRECTORY);
      if (stopped) { await stop(); return; }
      let modelError;
      for (const delegate of ['GPU', 'CPU']) {
        if (stopped) break;
        try {
          landmarker = await PoseLandmarker.createFromOptions(vision, {
            baseOptions: { modelAssetPath: MODEL_PATH, delegate },
            runningMode: 'VIDEO',
            numPoses: 1,
            minPoseDetectionConfidence: 0.55,
            minPosePresenceConfidence: 0.55,
            minTrackingConfidence: 0.55,
            outputSegmentationMasks: false,
          });
          modelError = null;
          break;
        } catch (error) { modelError = error; }
      }
      if (stopped) { await stop(); return; }
      if (!landmarker) throw modelError || new Error('The on-device pose model could not start.');
      started = true;
      scheduleVideoFrame = typeof video.requestVideoFrameCallback === 'function';
      await requestWakeLock();
      if (stopped) { await stop(); return; }
      onStatus('tracking');
      if (scheduleVideoFrame) videoFrameId = video.requestVideoFrameCallback(loop);
      else animationId = requestAnimationFrame(loop);
    } catch (error) {
      const wasStopped = stopped;
      await stop();
      if (wasStopped) return;
      throw error;
    }
  }

  async function stop() {
    stopped = true;
    started = false;
    cancelLoop();
    await releaseWakeLock();
    try { landmarker?.close(); } catch { /* ignore teardown errors */ }
    landmarker = null;
    videoTrack?.removeEventListener?.('ended', onVideoTrackEnded);
    videoTrack = null;
    const activeStream = stream;
    stream = null;
    stopTracks(activeStream);
    if (video) video.srcObject = null;
    if (canvas) {
      const context = canvas.getContext('2d');
      context?.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  return { start, stop, get active() { return started && !stopped; } };
}
