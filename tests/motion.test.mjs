import test from 'node:test';
import assert from 'node:assert/strict';
import { angleAt, createCycleCounter, readPoseCue, updateCycleCounter } from '../src/motion.js';

const point = (x, y) => ({ x, y, visibility: 0.99, presence: 0.99 });

function sidePose({ elbow = 170, knee = 178, hip = 178, upright = false } = {}) {
  const landmarks = Array.from({ length: 33 }, () => point(0.5, 0.5));
  const setSide = (shoulder, elbowId, wrist, hipId, kneeId, ankle, isBent) => {
    landmarks[shoulder] = upright ? point(0.52, 0.12) : point(0.24, 0.5);
    landmarks[hipId] = upright ? point(0.52, 0.4) : point(0.52, 0.5);
    landmarks[kneeId] = upright
      ? knee < 120 ? point(0.74, 0.64) : point(0.52, 0.66)
      : knee < 120 ? point(0.72, 0.27) : point(0.72, 0.5);
    landmarks[ankle] = upright ? point(0.52, 0.95) : point(0.92, 0.5);
    landmarks[elbowId] = isBent ? point(0.4, 0.5) : point(0.4, 0.48);
    landmarks[wrist] = isBent ? point(0.4, 0.66) : point(0.62, 0.5);
    if (hip < 145) landmarks[hipId] = point(0.52, 0.68);
  };
  setSide(11, 13, 15, 23, 25, 27, elbow < 110);
  setSide(12, 14, 16, 24, 26, 28, elbow < 110);
  return landmarks;
}

function normalizedFrontPose() {
  const landmarks = Array.from({ length: 33 }, () => point(0.5, 0.5));
  for (const [index, x, y] of [[11, .44, .42], [12, .56, .42], [23, .47, .48], [24, .53, .48], [25, .48, .52], [26, .52, .52], [27, .49, .56], [28, .51, .56]]) {
    landmarks[index] = point(x, y);
  }
  landmarks[13] = point(.40, .44); landmarks[15] = point(.39, .48);
  landmarks[14] = point(.60, .44); landmarks[16] = point(.61, .48);
  return landmarks;
}

function worldPose() {
  return Array.from({ length: 33 }, () => ({ ...point(0, 0), z: 0 }));
}

function worldFrontPushup(elbow = 170) {
  const world = worldPose();
  const set = (index, x, y, z) => { world[index] = { ...point(x, y), z }; };
  for (const [shoulder, elbowId, wrist, hip, knee, ankle, sign] of [
    [11, 13, 15, 23, 25, 27, -1], [12, 14, 16, 24, 26, 28, 1],
  ]) {
    set(shoulder, sign * .22, .04, .52);
    set(hip, sign * .12, 0, 0);
    set(knee, sign * .13, 0, -.36);
    set(ankle, sign * .14, 0, -.74);
    set(elbowId, sign * .22, 0, .30);
    if (elbow >= 150) set(wrist, sign * .22, -.04, .08);
    else set(wrist, sign * .47, 0, .30);
  }
  return world;
}

function worldSitup(top) {
  const world = worldPose();
  for (const [shoulder, hip, knee, ankle, sign] of [[11, 23, 25, 27, -1], [12, 24, 26, 28, 1]]) {
    world[shoulder] = { ...point(sign * .15, top ? .55 : 0), z: top ? 0 : .55 };
    world[hip] = { ...point(sign * .15, 0), z: 0 };
    world[knee] = { ...point(sign * .15, -.2), z: -.4 };
    world[ankle] = { ...point(sign * .15, -.55), z: -.55 };
  }
  return world;
}

function jackPose(open) {
  const landmarks = Array.from({ length: 33 }, () => point(0.5, 0.5));
  landmarks[11] = point(0.4, 0.35);
  landmarks[12] = point(0.6, 0.35);
  landmarks[15] = point(0.34, open ? 0.05 : 0.75);
  landmarks[16] = point(0.66, open ? 0.05 : 0.75);
  landmarks[27] = point(open ? 0.25 : 0.45, 0.95);
  landmarks[28] = point(open ? 0.75 : 0.55, 0.95);
  return landmarks;
}

test('angleAt measures a straight, right and unusable joint safely', () => {
  assert.equal(angleAt(point(0, 0.5), point(0.5, 0.5), point(1, 0.5)), 180);
  assert.equal(angleAt(point(0.5, 0.25), point(0.5, 0.5), point(0.75, 0.5)), 90);
  assert.equal(angleAt(point(0, 0), { x: 0, y: 0 }, point(1, 1)), null);
});

test('push-up cue requires a full, straight top and a clear elbow bend', () => {
  assert.equal(readPoseCue('pushups', sidePose()).home, true);
  const bent = readPoseCue('pushups', sidePose({ elbow: 90 }));
  assert.equal(bent.excursion, true);
  assert.equal(readPoseCue('pushups', sidePose({ elbow: 90, hip: 120 })).excursion, false);
});

test('standing squats cannot trigger the push-up counter', () => {
  const standingSquat = readPoseCue('pushups', sidePose({ elbow: 90, knee: 95, upright: true }));
  assert.equal(standingSquat.postureReady, false);
  assert.equal(standingSquat.excursion, false);
});

test('front-facing push-ups use 3D landmarks when the body is foreshortened in the image', () => {
  const top = readPoseCue('pushups', normalizedFrontPose(), 9 / 16, worldFrontPushup(170));
  const bottom = readPoseCue('pushups', normalizedFrontPose(), 9 / 16, worldFrontPushup(90));
  assert.equal(top.viewMode, 'front');
  assert.equal(top.home, true);
  assert.equal(bottom.excursion, true);
});

test('sit-ups require a bent-knee seated top and a controlled reclined bottom', () => {
  assert.equal(readPoseCue('situps', normalizedFrontPose(), 9 / 16, worldSitup(true)).home, true);
  assert.equal(readPoseCue('situps', normalizedFrontPose(), 9 / 16, worldSitup(false)).excursion, true);
});

test('burpees require an overhead standing position and a low push-up position', () => {
  const topWorld = worldPose();
  for (const [shoulder, elbowId, wrist, hip, knee, ankle, sign] of [[11, 13, 15, 23, 25, 27, -1], [12, 14, 16, 24, 26, 28, 1]]) {
    topWorld[shoulder] = { ...point(sign * .2, .5), z: 0 };
    topWorld[elbowId] = { ...point(sign * .2, .75), z: 0 };
    topWorld[wrist] = { ...point(sign * .2, 1), z: 0 };
    topWorld[hip] = { ...point(sign * .1, 0), z: 0 };
    topWorld[knee] = { ...point(sign * .1, -.45), z: 0 };
    topWorld[ankle] = { ...point(sign * .1, -.9), z: 0 };
  }
  const normalized = normalizedFrontPose();
  normalized[11] = point(.44, .42); normalized[12] = point(.56, .42);
  normalized[15] = point(.43, .2); normalized[16] = point(.57, .2);
  assert.equal(readPoseCue('burpees', normalized, 9 / 16, topWorld).home, true);
  assert.equal(readPoseCue('burpees', normalizedFrontPose(), 9 / 16, worldFrontPushup(90)).excursion, true);
});

test('push-up cue explains a sagging body line instead of counting the bend', () => {
  const sagging = readPoseCue('pushups', sidePose({ elbow: 90, hip: 120 }));
  assert.equal(sagging.postureReady, false);
  assert.equal(sagging.postureIssue, 'straighten');
  assert.equal(sagging.excursion, false);
});

test('squat cue recognizes deep knee bend and full extension', () => {
  assert.equal(readPoseCue('squats', sidePose({ upright: true })).home, true);
  assert.equal(readPoseCue('squats', sidePose({ knee: 95, upright: true })).excursion, true);
});

test('jumping-jack cue needs hands overhead and feet visibly apart', () => {
  assert.deepEqual(readPoseCue('jumping-jacks', jackPose(false)).home, true);
  assert.deepEqual(readPoseCue('jumping-jacks', jackPose(true)).excursion, true);
});

test('plank cue holds only a visible, straight body line', () => {
  assert.equal(readPoseCue('plank', sidePose()).good, true);
  assert.equal(readPoseCue('plank', sidePose({ hip: 130 })).good, false);
  assert.equal(readPoseCue('plank', normalizedFrontPose(), 9 / 16, worldFrontPushup(170)).good, true);
});

test('rep state machine requires home, a full excursion and a completed return', () => {
  const counter = createCycleCounter();
  const home = { readable: true, home: true, excursion: false };
  const down = { readable: true, home: false, excursion: true };
  assert.equal(updateCycleCounter(counter, home, 0), 0);
  updateCycleCounter(counter, home, 130);
  updateCycleCounter(counter, down, 200);
  updateCycleCounter(counter, down, 330);
  assert.equal(updateCycleCounter(counter, home, 600), 0);
  assert.equal(updateCycleCounter(counter, home, 730), 1);
});

test('rep state machine tolerates the neutral angle while moving between positions', () => {
  const counter = createCycleCounter();
  const home = { readable: true, home: true, excursion: false };
  const neutral = { readable: true, home: false, excursion: false };
  const down = { readable: true, home: false, excursion: true };
  updateCycleCounter(counter, home, 0);
  updateCycleCounter(counter, home, 130);
  updateCycleCounter(counter, neutral, 180);
  updateCycleCounter(counter, down, 200);
  updateCycleCounter(counter, down, 330);
  updateCycleCounter(counter, neutral, 350);
  updateCycleCounter(counter, home, 600);
  assert.equal(updateCycleCounter(counter, home, 730), 1);
});

test('rep state machine rejects partial, too-fast and unreadable cycles', () => {
  const partial = createCycleCounter();
  const home = { readable: true, home: true, excursion: false };
  const down = { readable: true, home: false, excursion: true };
  const unclear = { readable: false, home: false, excursion: false };
  updateCycleCounter(partial, home, 0);
  updateCycleCounter(partial, home, 130);
  updateCycleCounter(partial, down, 200);
  updateCycleCounter(partial, down, 330);
  assert.equal(updateCycleCounter(partial, unclear, 800), 0);
  updateCycleCounter(partial, home, 930);
  assert.equal(updateCycleCounter(partial, home, 1060), 0);

  const tooFast = createCycleCounter();
  updateCycleCounter(tooFast, home, 0);
  updateCycleCounter(tooFast, home, 130);
  updateCycleCounter(tooFast, down, 200);
  updateCycleCounter(tooFast, down, 330);
  updateCycleCounter(tooFast, home, 350);
  assert.equal(updateCycleCounter(tooFast, home, 480), 0);
});
