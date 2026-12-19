import { createCycleCounter } from './motion.js';

export const POSITION_HOLD_MS = 3000;

export function resetPoseReadiness(session) {
  if (!session) return;
  session.positionReady = false;
  session.poseReadySince = null;
  session.poseReadyProgress = 0;
}

export function updatePoseReadiness(session, inStartPosition, timestampMs, { rearmOnLoss = false } = {}) {
  if (!session || !Number.isFinite(timestampMs)) return { ready: false, progress: 0 };
  if (session.positionReady) {
    if (!rearmOnLoss || inStartPosition) return { ready: true, progress: 1 };
    resetPoseReadiness(session);
  }
  if (!inStartPosition) {
    session.poseReadySince = null;
    session.poseReadyProgress = 0;
    return { ready: false, progress: 0 };
  }
  if (!Number.isFinite(session.poseReadySince)) session.poseReadySince = timestampMs;
  const elapsed = Math.max(0, timestampMs - session.poseReadySince);
  const progress = Math.min(1, elapsed / POSITION_HOLD_MS);
  session.poseReadyProgress = progress;
  if (elapsed < POSITION_HOLD_MS) return { ready: false, progress };
  session.positionReady = true;
  session.poseReadySince = null;
  session.poseReadyProgress = 1;
  return { ready: true, progress: 1 };
}

export function freezeCameraProgress(session, nowMs = performance.now()) {
  if (!session?.mode?.startsWith('camera-')) return;
  if (session.mode === 'camera-plank' && Number.isFinite(session.plankGoodSince)) {
    session.plankGoodMs += Math.max(0, nowMs - session.plankGoodSince);
    session.plankGoodSince = null;
    session.progress = Math.min(session.target, Math.floor(session.plankGoodMs / 1000));
  }
  if (session.mode === 'camera-reps') session.repCounter = createCycleCounter();
  resetPoseReadiness(session);
}
