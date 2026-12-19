const MIN_VISIBILITY = 0.48;
const SIDES = [
  { shoulder: 11, elbow: 13, wrist: 15, hip: 23, knee: 25, ankle: 27 },
  { shoulder: 12, elbow: 14, wrist: 16, hip: 24, knee: 26, ankle: 28 },
];

function visible(point) {
  return Boolean(point && Number.isFinite(point.x) && Number.isFinite(point.y)
    && (point.visibility ?? 1) >= MIN_VISIBILITY
    && (point.presence ?? 1) >= MIN_VISIBILITY);
}

function confidence(points) {
  return Math.min(...points.map(point => Math.min(point?.visibility ?? 0, point?.presence ?? 1)));
}

function angleAtImage(a, vertex, c, aspect = 4 / 3) {
  if (![a, vertex, c].every(visible)) return null;
  const first = { x: (a.x - vertex.x) * aspect, y: a.y - vertex.y };
  const last = { x: (c.x - vertex.x) * aspect, y: c.y - vertex.y };
  const product = Math.hypot(first.x, first.y) * Math.hypot(last.x, last.y);
  if (!product) return null;
  const cosine = Math.max(-1, Math.min(1, (first.x * last.x + first.y * last.y) / product));
  return Math.acos(cosine) * 180 / Math.PI;
}

function angleAtWorld(a, vertex, c) {
  if (![a, vertex, c].every(visible) || ![a, vertex, c].every(point => Number.isFinite(point.z))) return null;
  const first = { x: a.x - vertex.x, y: a.y - vertex.y, z: a.z - vertex.z };
  const last = { x: c.x - vertex.x, y: c.y - vertex.y, z: c.z - vertex.z };
  const product = Math.hypot(first.x, first.y, first.z) * Math.hypot(last.x, last.y, last.z);
  if (!product) return null;
  const cosine = Math.max(-1, Math.min(1, (first.x * last.x + first.y * last.y + first.z * last.z) / product));
  return Math.acos(cosine) * 180 / Math.PI;
}

export function angleAt(a, vertex, c, aspect = 4 / 3) {
  return angleAtImage(a, vertex, c, aspect);
}

function pointAngle(space, useWorld, a, vertex, c, aspect) {
  return useWorld ? angleAtWorld(a, vertex, c) : angleAtImage(a, vertex, c, aspect);
}

function usableWorldPoints(world) {
  return Array.isArray(world) && world.length >= 29
    && [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28].every(index => Number.isFinite(world[index]?.z));
}

function bestSideAngle(space, aspect, first, vertex, last, useWorld) {
  return SIDES.map(side => {
    const points = [side[first], side[vertex], side[last]].map(index => space[index]);
    return { side, value: pointAngle(space, useWorld, points[0], points[1], points[2], aspect), confidence: confidence(points) };
  }).filter(item => item.value !== null)
    .sort((a, b) => b.confidence - a.confidence)[0] ?? null;
}

function tiltFromHorizontal(first, last, aspect, useWorld) {
  if (!visible(first) || !visible(last)) return null;
  const dx = useWorld ? last.x - first.x : (last.x - first.x) * aspect;
  const dz = useWorld ? last.z - first.z : 0;
  const dy = last.y - first.y;
  if (Math.hypot(dx, dy, dz) < 0.05) return null;
  return Math.atan2(Math.abs(dy), Math.hypot(dx, dz)) * 180 / Math.PI;
}

function viewMode(first, last, useWorld) {
  if (!useWorld) return 'side';
  const dx = Math.abs(last.x - first.x);
  const dz = Math.abs(last.z - first.z);
  return dz > dx * 1.25 ? 'front' : 'side';
}

function bodyLine(space, side, aspect, useWorld) {
  const shoulder = space[side.shoulder];
  const hip = space[side.hip];
  const knee = space[side.knee];
  const ankle = space[side.ankle];
  return {
    bodyAngle: pointAngle(space, useWorld, shoulder, hip, ankle, aspect),
    kneeAngle: pointAngle(space, useWorld, hip, knee, ankle, aspect),
    bodyTilt: tiltFromHorizontal(shoulder, ankle, aspect, useWorld),
    viewMode: viewMode(shoulder, ankle, useWorld),
    confidence: confidence([shoulder, hip, knee, ankle]),
  };
}

function averageY(space, indices) {
  const points = indices.map(index => space[index]);
  if (!points.every(visible)) return null;
  return points.reduce((sum, point) => sum + point.y, 0) / points.length;
}

function jumpingJackCue(landmarks) {
  const leftShoulder = landmarks[11];
  const rightShoulder = landmarks[12];
  const leftWrist = landmarks[15];
  const rightWrist = landmarks[16];
  const leftAnkle = landmarks[27];
  const rightAnkle = landmarks[28];
  if (![leftShoulder, rightShoulder, leftWrist, rightWrist, leftAnkle, rightAnkle].every(visible)) return null;
  const shoulderWidth = Math.abs(leftShoulder.x - rightShoulder.x);
  if (shoulderWidth < 0.02) return null;
  const shoulderY = (leftShoulder.y + rightShoulder.y) / 2;
  const wristsAbove = leftWrist.y < shoulderY - 0.025 && rightWrist.y < shoulderY - 0.025;
  const wristsBelow = leftWrist.y > shoulderY + 0.015 && rightWrist.y > shoulderY + 0.015;
  const footSpread = Math.abs(leftAnkle.x - rightAnkle.x) / shoulderWidth;
  return {
    home: wristsBelow && footSpread < 1.3,
    excursion: wristsAbove && footSpread > 1.18,
    postureReady: true,
    readable: true,
  };
}

function pushupFeatures(space, aspect, useWorld) {
  const arm = bestSideAngle(space, aspect, 'shoulder', 'elbow', 'wrist', useWorld);
  if (!arm) return null;
  const line = bodyLine(space, arm.side, aspect, useWorld);
  const horizontal = line.bodyTilt !== null && line.bodyTilt <= 38;
  const straight = line.bodyAngle !== null && line.kneeAngle !== null && line.bodyAngle >= 138 && line.kneeAngle >= 138;
  return { arm, line, horizontal, straight, postureReady: horizontal && straight };
}

function situpCue(space, aspect, useWorld) {
  const side = SIDES.map(item => {
    const shoulder = space[item.shoulder];
    const hip = space[item.hip];
    const knee = space[item.knee];
    const ankle = space[item.ankle];
    const bodyTilt = tiltFromHorizontal(shoulder, hip, aspect, useWorld);
    const torsoTilt = Number.isFinite(bodyTilt) ? 90 - bodyTilt : null;
    const kneeAngle = pointAngle(space, useWorld, hip, knee, ankle, aspect);
    return { side: item, shoulder, hip, knee, ankle, torsoTilt, kneeAngle, confidence: confidence([shoulder, hip, knee, ankle]) };
  }).filter(item => Number.isFinite(item.torsoTilt) && Number.isFinite(item.kneeAngle))
    .sort((a, b) => b.confidence - a.confidence)[0];
  if (!side) return { readable: false, home: false, excursion: false };
  const kneesBent = side.kneeAngle <= 145;
  return {
    readable: side.confidence >= MIN_VISIBILITY,
    postureReady: kneesBent,
    postureIssue: kneesBent ? null : 'bend-knees',
    home: kneesBent && side.torsoTilt <= 38,
    excursion: kneesBent && side.torsoTilt >= 55,
    angle: Math.round(side.torsoTilt),
    viewMode: viewMode(side.shoulder, side.hip, useWorld),
  };
}

function burpeeCue(space, landmarks, aspect, useWorld) {
  const features = pushupFeatures(space, aspect, useWorld);
  if (!features) return { readable: false, home: false, excursion: false };
  const leftShoulder = landmarks[11];
  const rightShoulder = landmarks[12];
  const leftWrist = landmarks[15];
  const rightWrist = landmarks[16];
  const leftKnee = space[25];
  const rightKnee = space[26];
  const bothArmsUp = [leftShoulder, rightShoulder, leftWrist, rightWrist].every(visible)
    && leftWrist.y < leftShoulder.y - 0.02 && rightWrist.y < rightShoulder.y - 0.02;
  const upright = features.line.bodyTilt !== null && features.line.bodyTilt >= 48
    && features.line.kneeAngle >= 150 && bothArmsUp;
  const floorPosition = features.postureReady && features.arm.value <= 112;
  return {
    readable: features.line.confidence >= MIN_VISIBILITY,
    postureReady: Boolean(upright || floorPosition),
    postureIssue: !upright && !floorPosition ? 'show-burpee-range' : null,
    home: Boolean(upright),
    excursion: Boolean(floorPosition),
    angle: features.arm.value,
    bodyTilt: features.line.bodyTilt,
    viewMode: features.line.viewMode,
  };
}

export function readPoseCue(exerciseId, landmarks, aspect = 4 / 3, worldLandmarks = null) {
  if (!Array.isArray(landmarks) || landmarks.length < 29) return { readable: false, home: false, excursion: false };
  if (exerciseId === 'jumping-jacks') return jumpingJackCue(landmarks) ?? { readable: false, home: false, excursion: false };

  const useWorld = usableWorldPoints(worldLandmarks);
  const space = useWorld ? worldLandmarks : landmarks;

  if (exerciseId === 'plank' || exerciseId === 'pushups' || exerciseId === 'burpees') {
    const features = pushupFeatures(space, aspect, useWorld);
    if (!features) return { readable: false, home: false, excursion: false };
    if (exerciseId === 'plank') {
      const good = features.postureReady && features.arm.value >= 145 && features.line.confidence >= MIN_VISIBILITY;
      return {
        readable: features.line.confidence >= MIN_VISIBILITY,
        good,
        postureReady: features.horizontal,
        bodyTilt: features.line.bodyTilt,
        viewMode: features.line.viewMode,
        home: false,
        excursion: false,
      };
    }
    if (exerciseId === 'burpees') return burpeeCue(space, landmarks, aspect, useWorld);
    const postureIssue = !features.horizontal ? 'front-angle' : !features.straight ? 'straighten' : null;
    return {
      readable: features.line.confidence >= MIN_VISIBILITY,
      postureReady: features.postureReady,
      postureIssue,
      home: features.postureReady && features.arm.value >= 142,
      excursion: features.postureReady && features.arm.value <= 112,
      angle: features.arm.value,
      bodyTilt: features.line.bodyTilt,
      viewMode: features.line.viewMode,
    };
  }

  if (exerciseId === 'squats') {
    const leg = bestSideAngle(space, aspect, 'hip', 'knee', 'ankle', useWorld);
    if (!leg) return { readable: false, home: false, excursion: false };
    const upright = tiltFromHorizontal(space[leg.side.shoulder], space[leg.side.ankle], aspect, useWorld) >= 48;
    return {
      readable: true,
      postureReady: upright,
      postureIssue: upright ? null : 'stand-tall',
      home: upright && leg.value >= 150,
      excursion: upright && leg.value <= 112,
      angle: leg.value,
      viewMode: viewMode(space[leg.side.shoulder], space[leg.side.ankle], useWorld),
    };
  }

  if (exerciseId === 'situps') return situpCue(space, aspect, useWorld);
  return { readable: false, home: false, excursion: false };
}

export function createCycleCounter(minCycleMs = 400) {
  return { phase: 'await-home', homeSince: null, excursionSince: null, lastSeenAt: null, minCycleMs, count: 0 };
}

export function updateCycleCounter(counter, cue, timestampMs) {
  if (!counter || !Number.isFinite(timestampMs)) return counter?.count ?? 0;
  if (!cue?.readable) {
    if (counter.lastSeenAt !== null && timestampMs - counter.lastSeenAt > 450) {
      counter.phase = 'await-home';
      counter.homeSince = null;
      counter.excursionSince = null;
    }
    return counter.count;
  }
  if (counter.lastSeenAt !== null && timestampMs - counter.lastSeenAt > 450) {
    counter.phase = 'await-home';
    counter.homeSince = null;
    counter.excursionSince = null;
  }
  counter.lastSeenAt = timestampMs;
  const stableForMs = 120;
  if (cue.home) {
    if (counter.homeSince === null) counter.homeSince = timestampMs;
    if (timestampMs - counter.homeSince >= stableForMs) {
      if (counter.phase === 'excursion' && counter.excursionSince !== null
        && timestampMs - counter.excursionSince >= counter.minCycleMs) counter.count += 1;
      counter.phase = 'home';
      counter.excursionSince = null;
    }
    return counter.count;
  }
  counter.homeSince = null;
  if (cue.excursion) {
    if (counter.phase === 'home') {
      if (counter.excursionSince === null) counter.excursionSince = timestampMs;
      if (timestampMs - counter.excursionSince >= stableForMs) counter.phase = 'excursion';
    }
    return counter.count;
  }
  if (counter.phase !== 'excursion') counter.excursionSince = null;
  counter.homeSince = null;
  return counter.count;
}

export const POSE_CONNECTIONS = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28], [27, 29], [29, 31], [28, 30], [30, 32],
];
