import test from 'node:test';
import assert from 'node:assert/strict';
import { awardFor, formatDuration, getLevel, getStreak, localDateKey, nextAlarmDate, normalizeState, parseLocalDateTime, personalBest, previousResult } from '../src/core.js';

test('one-time alarm returns its scheduled local date only while it is upcoming', () => {
  const now = new Date(2026, 11, 18, 20, 0);
  const alarm = { enabled: true, time: '21:15', weekdays: [], oneTimeAt: '2026-12-18T21:15' };
  assert.equal(nextAlarmDate(alarm, now).getHours(), 21);
  assert.equal(nextAlarmDate(alarm, new Date(2026, 11, 18, 22, 0)), null);
});

test('repeating alarms find the next selected weekday across a week boundary', () => {
  const now = new Date(2026, 11, 18, 23, 0); // Friday
  const date = nextAlarmDate({ enabled: true, time: '06:30', weekdays: [1, 3, 5] }, now);
  assert.equal(date.getDay(), 1);
  assert.equal(date.getHours(), 6);
});

test('an alarm scheduled for today is skipped when its time has passed', () => {
  const now = new Date(2026, 11, 18, 7, 0);
  const date = nextAlarmDate({ enabled: true, time: '06:30', weekdays: [5] }, now);
  assert.equal(date.getDay(), 5);
  assert.equal(date.getDate(), 25);
});

test('streak counts consecutive local calendar days and tolerates a missed today', () => {
  const now = new Date(2026, 11, 18, 10, 0);
  const completions = [17, 16, 15].map(day => ({ date: `2026-12-${day}` }));
  assert.equal(getStreak(completions, now), 3);
  assert.equal(getStreak([{ date: '2026-12-14' }], now), 0);
});

test('personal records and yesterday comparison are scoped to one exercise', () => {
  const completions = [
    { exerciseId: 'pushups', result: 20, date: '2026-12-17' },
    { exerciseId: 'squats', result: 35, date: '2026-12-17' },
    { exerciseId: 'pushups', result: 16, date: '2026-12-16' },
  ];
  assert.equal(personalBest(completions, 'pushups'), 20);
  assert.equal(previousResult(completions, 'pushups', new Date(2026, 11, 18)), 20);
  assert.deepEqual(awardFor({ result: 21, exerciseId: 'pushups', completions, today: new Date(2026, 11, 18) }), { xp: 30, isRecord: true });
  assert.deepEqual(awardFor({ result: 18, exerciseId: 'pushups', completions: [...completions, { exerciseId: 'pushups', result: 18, date: '2026-12-18' }], today: new Date(2026, 11, 18) }), { xp: 0, isRecord: false });
});

test('local datetime parser rejects impossible dates', () => {
  assert.equal(parseLocalDateTime('2026-02-31T07:00'), null);
  assert.equal(parseLocalDateTime('2026-12-18T07:00').getHours(), 7);
});

test('stored state is bounded and malformed fields get safe defaults', () => {
  const state = normalizeState({ profile: { name: '  Luisa  ' }, alarms: [{ id: 'a', time: '99:99', weekdays: [0, 0, 8], target: 900 }], completions: [{ id: 'x', date: '2026-12-18', result: -2 }] });
  assert.equal(state.profile.name, 'Luisa');
  assert.equal(state.alarms[0].time, '07:00');
  assert.deepEqual(state.alarms[0].weekdays, [0]);
  assert.equal(state.alarms[0].target, 500);
  assert.equal(state.completions[0].result, 0);
});

test('stored targets respect the selected challenge type', () => {
  const state = normalizeState({ alarms: [
    { id: 'plank', time: '07:00', exerciseId: 'plank', target: 900 },
    { id: 'math', time: '07:00', exerciseId: 'math', target: 80 },
  ] });
  assert.equal(state.alarms[0].target, 600);
  assert.equal(state.alarms[1].target, 20);
});

test('time and level formatting handles boundaries', () => {
  assert.equal(formatDuration(3_661_000), '01:01:01');
  assert.equal(formatDuration(-1), '00:00:00');
  assert.deepEqual(getLevel(300), { level: 2, current: 0, next: 300, progress: 0 });
});

test('date keys use local calendar components rather than UTC', () => {
  assert.equal(localDateKey(new Date(2026, 11, 18, 0, 5)), '2026-12-18');
});
