export const EXERCISES = [
  { id: 'pushups', name: 'Push-ups', short: 'Push-ups', icon: '01', unit: 'reps', base: 12, focus: 'UPPER BODY' },
  { id: 'squats', name: 'Squats', short: 'Squats', icon: '02', unit: 'reps', base: 20, focus: 'LOWER BODY' },
  { id: 'burpees', name: 'Burpees', short: 'Burpees', icon: '03', unit: 'reps', base: 8, focus: 'FULL BODY' },
  { id: 'jumping-jacks', name: 'Jumping jacks', short: 'Jumping jacks', icon: '04', unit: 'reps', base: 30, focus: 'CARDIO' },
  { id: 'plank', name: 'Plank', short: 'Plank hold', icon: '05', unit: 'seconds', base: 30, focus: 'CORE' },
  { id: 'situps', name: 'Sit-ups', short: 'Sit-ups', icon: '06', unit: 'reps', base: 15, focus: 'CORE' },
  { id: 'math', name: 'Mind sprint', short: 'Mind sprint', icon: '07', unit: 'solved', base: 3, focus: 'FOCUS' },
];

export const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const STORAGE_KEY = 'wakebattle:v1';

export function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function localDateTimeValue(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const h = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d}T${h}:${min}`;
}

export function parseLocalDateTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const [date, time] = value.split('T');
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const parsed = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== day || parsed.getHours() !== hour || parsed.getMinutes() !== minute) return null;
  return parsed;
}

export function nextAlarmDate(alarm, from = new Date()) {
  if (!alarm || !alarm.enabled || typeof alarm.time !== 'string' || !/^\d{2}:\d{2}$/.test(alarm.time)) return null;
  const [hour, minute] = alarm.time.split(':').map(Number);
  if (hour > 23 || minute > 59) return null;
  const days = Array.isArray(alarm.weekdays) ? [...new Set(alarm.weekdays)].filter(d => Number.isInteger(d) && d >= 0 && d <= 6) : [];
  if (days.length === 0) {
    const oneTime = parseLocalDateTime(alarm.oneTimeAt);
    return oneTime && oneTime > from ? oneTime : null;
  }
  for (let offset = 0; offset <= 7; offset += 1) {
    const candidate = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offset, hour, minute, 0, 0);
    if (days.includes(candidate.getDay()) && candidate > from) return candidate;
  }
  return null;
}

export function getStreak(completions, now = new Date()) {
  const completedDays = new Set((Array.isArray(completions) ? completions : []).map(item => item.date).filter(value => /^\d{4}-\d{2}-\d{2}$/.test(value || '')));
  let cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (!completedDays.has(localDateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (completedDays.has(localDateKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export function personalBest(completions, exerciseId) {
  return (Array.isArray(completions) ? completions : [])
    .filter(item => item.exerciseId === exerciseId)
    .reduce((best, item) => Math.max(best, Number(item.result) || 0), 0);
}

export function previousResult(completions, exerciseId, today = new Date()) {
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const date = localDateKey(yesterday);
  return (Array.isArray(completions) ? completions : [])
    .filter(item => item.exerciseId === exerciseId && item.date === date)
    .reduce((best, item) => Math.max(best, Number(item.result) || 0), 0);
}

export function awardFor({ result, exerciseId, completions = [], today = new Date() }) {
  const previousBest = personalBest(completions, exerciseId);
  const todayBest = (Array.isArray(completions) ? completions : [])
    .filter(item => item.exerciseId === exerciseId && item.date === localDateKey(today))
    .reduce((best, item) => Math.max(best, Number(item.result) || 0), 0);
  const isRecord = result > previousBest;
  if (result <= todayBest) return { xp: 0, isRecord };
  return { xp: previousBest === 0 || isRecord ? 30 : 10, isRecord };
}

export function normalizeState(candidate) {
  const safe = candidate && typeof candidate === 'object' ? candidate : {};
  const profile = safe.profile && typeof safe.profile === 'object' ? safe.profile : {};
  const alarms = Array.isArray(safe.alarms) ? safe.alarms.filter(item => item && typeof item.id === 'string' && typeof item.time === 'string') : [];
  const completions = Array.isArray(safe.completions) ? safe.completions.filter(item => item && typeof item.id === 'string' && typeof item.date === 'string') : [];
  return {
    profile: { name: typeof profile.name === 'string' && profile.name.trim() ? profile.name.trim().slice(0, 28) : 'Athlete' },
    pair: safe.pair && typeof safe.pair.id === 'string' && typeof safe.pair.uid === 'string'
      ? { id: safe.pair.id.slice(0, 24), uid: safe.pair.uid.slice(0, 128) } : null,
    alarms: alarms.map(item => {
      const exerciseId = EXERCISES.some(ex => ex.id === item.exerciseId) ? item.exerciseId : 'pushups';
      const ex = EXERCISES.find(entry => entry.id === exerciseId);
      const maxTarget = ex.unit === 'seconds' ? 600 : ex.unit === 'solved' ? 20 : 500;
      return {
        id: item.id,
        time: /^\d{2}:\d{2}$/.test(item.time) && Number(item.time.slice(0, 2)) <= 23 && Number(item.time.slice(3, 5)) <= 59 ? item.time : '07:00',
        weekdays: Array.isArray(item.weekdays) ? [...new Set(item.weekdays)].filter(d => Number.isInteger(d) && d >= 0 && d <= 6) : [],
        oneTimeAt: typeof item.oneTimeAt === 'string' ? item.oneTimeAt : '',
        exerciseId,
        target: Math.min(maxTarget, Math.max(1, Number(item.target) || ex.base)),
        enabled: item.enabled !== false,
        shareWithPartner: Boolean(item.shareWithPartner),
        completionMode: item.completionMode === 'both' ? 'both' : 'solo',
      };
    }),
    completions: completions.map(item => ({
      id: item.id,
      alarmId: typeof item.alarmId === 'string' ? item.alarmId : '',
      exerciseId: EXERCISES.some(ex => ex.id === item.exerciseId) ? item.exerciseId : 'pushups',
      result: Math.min(3600, Math.max(0, Number(item.result) || 0)),
      date: item.date,
      completedAt: typeof item.completedAt === 'string' ? item.completedAt : '',
      xp: Math.min(1000, Math.max(0, Number(item.xp) || 0)),
      isRecord: Boolean(item.isRecord),
    })),
    settings: { sound: safe.settings?.sound !== false },
  };
}

export function formatDuration(milliseconds) {
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return '00:00:00';
  const total = Math.floor(milliseconds / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return [hours, minutes, seconds].map(value => String(value).padStart(2, '0')).join(':');
}

export function getLevel(xp) {
  const points = Math.max(0, Number(xp) || 0);
  const level = Math.floor(points / 300) + 1;
  return { level, current: points % 300, next: 300, progress: (points % 300) / 3 };
}
