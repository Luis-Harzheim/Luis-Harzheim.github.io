import test from 'node:test';
import assert from 'node:assert/strict';
import { createCycleCounter } from '../src/motion.js';
import { freezeCameraProgress, resetPoseReadiness, updatePoseReadiness } from '../src/camera-session.js';

test('freezing a plank session records elapsed good form exactly once', () => {
  const session = { mode: 'camera-plank', plankGoodSince: 500, plankGoodMs: 1250, progress: 1, target: 30 };
  freezeCameraProgress(session, 2750);
  assert.equal(session.plankGoodMs, 3500);
  assert.equal(session.plankGoodSince, null);
  assert.equal(session.progress, 3);

  freezeCameraProgress(session, 9000);
  assert.equal(session.plankGoodMs, 3500);
  assert.equal(session.progress, 3);
});

test('freezing a rep session discards a partial cycle but keeps earned reps', () => {
  const partialCounter = createCycleCounter();
  partialCounter.phase = 'excursion';
  partialCounter.count = 4;
  const session = { mode: 'camera-reps', repCounter: partialCounter, progress: 4, target: 12 };
  freezeCameraProgress(session, 2750);
  assert.notEqual(session.repCounter, partialCounter);
  assert.equal(session.repCounter.phase, 'await-home');
  assert.equal(session.progress, 4);
});

test('freezing a manual session does not alter its progress', () => {
  const session = { mode: 'reps', progress: 5, target: 12 };
  freezeCameraProgress(session, 2750);
  assert.deepEqual(session, { mode: 'reps', progress: 5, target: 12 });
});

test('a start position must stay readable and stable for three full seconds', () => {
  const session = { positionReady: false, poseReadySince: null, poseReadyProgress: 0 };
  assert.deepEqual(updatePoseReadiness(session, true, 1000), { ready: false, progress: 0 });
  assert.deepEqual(updatePoseReadiness(session, true, 1999), { ready: false, progress: 999 / 3000 });
  assert.deepEqual(updatePoseReadiness(session, true, 3999), { ready: false, progress: 2999 / 3000 });
  assert.deepEqual(updatePoseReadiness(session, true, 4000), { ready: true, progress: 1 });
  assert.deepEqual(updatePoseReadiness(session, false, 5000), { ready: true, progress: 1 });
});

test('losing a pose before the countdown ends resets the three-second hold', () => {
  const session = { positionReady: false, poseReadySince: null, poseReadyProgress: 0 };
  updatePoseReadiness(session, true, 1000);
  updatePoseReadiness(session, true, 2500);
  assert.deepEqual(updatePoseReadiness(session, false, 2600), { ready: false, progress: 0 });
  assert.deepEqual(updatePoseReadiness(session, true, 5000), { ready: false, progress: 0 });
  assert.deepEqual(updatePoseReadiness(session, true, 8000), { ready: true, progress: 1 });
});

test('plank pose loss re-arms the hold gate, while reps keep their initial lock', () => {
  const plank = { positionReady: false, poseReadySince: null, poseReadyProgress: 0 };
  updatePoseReadiness(plank, true, 0, { rearmOnLoss: true });
  assert.equal(updatePoseReadiness(plank, true, 3000, { rearmOnLoss: true }).ready, true);
  assert.deepEqual(updatePoseReadiness(plank, false, 3200, { rearmOnLoss: true }), { ready: false, progress: 0 });
  assert.equal(plank.positionReady, false);

  const reps = { positionReady: true, poseReadySince: null, poseReadyProgress: 1 };
  assert.deepEqual(updatePoseReadiness(reps, false, 4000), { ready: true, progress: 1 });
});

test('resetting camera readiness clears countdown state after a pause or restart', () => {
  const session = { positionReady: true, poseReadySince: 12, poseReadyProgress: 1 };
  resetPoseReadiness(session);
  assert.deepEqual(session, { positionReady: false, poseReadySince: null, poseReadyProgress: 0 });
});
