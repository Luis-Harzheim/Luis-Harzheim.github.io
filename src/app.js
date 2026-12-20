import { EXERCISES, DAY_LABELS, STORAGE_KEY, awardFor, formatDuration, getLevel, getStreak, localDateKey, localDateTimeValue, nextAlarmDate, normalizeState, parseLocalDateTime, personalBest, previousResult } from './core.js';
import { createPoseCamera } from './camera.js';
import { freezeCameraProgress, updatePoseReadiness } from './camera-session.js';
import { createCycleCounter, readPoseCue, updateCycleCounter } from './motion.js';
import { createPair, getDeviceIdentity, joinPair, markPairComplete, publishSharedAlarm, removeSharedAlarm, subscribeToPair } from './pair-sync.js';

const app = document.querySelector('#app');
const modalRoot = document.querySelector('#modalRoot');
const toast = document.querySelector('#toast');
const nav = document.querySelector('#bottomNav');
const WEEKDAYS = [1, 2, 3, 4, 5];
let state = readState();
let activeView = 'home';
let editingAlarmId = '';
let selectedDays = [...WEEKDAYS];
let activeSession = null;
let ringingAlarm = null;
let audioContext = null;
let alarmOscillator = null;
let alarmGain = null;
let soundInterval = 0;
let sessionInterval = 0;
let toastTimeout = 0;
let audioUnlocked = false;
let lastTickTime = 0;
let ringBannerVisible = false;
let cameraController = null;
let deferredInstallPrompt = null;
let serviceWorkerRegistration = null;
let serviceWorkerWasControlling = Boolean('serviceWorker' in navigator && navigator.serviceWorker.controller);
let updateReloadPending = false;
let pairUnsubscribe = null;
let waitingPairDate = '';

const CAMERA_EXERCISES = new Set(['pushups', 'squats', 'burpees', 'jumping-jacks', 'plank', 'situps']);

function readState() {
  try { return normalizeState(JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')); }
  catch { return normalizeState({}); }
}

function safeGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
function safeSet(key, value) { try { localStorage.setItem(key, value); return true; } catch { return false; } }
function safeRemove(key) { try { localStorage.removeItem(key); } catch { /* storage may be disabled */ } }

function saveState() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
  catch { showToast('This browser could not save your progress. Check available storage.'); }
}

function attachPairSync() {
  pairUnsubscribe?.();
  pairUnsubscribe = null;
  if (!state.pair) return;
  const pairId = state.pair.id;
  void getDeviceIdentity().then(() => {
    if (state.pair?.id !== pairId) return;
    pairUnsubscribe = subscribeToPair(pairId, pair => {
      const shared = pair.alarm;
      if (shared && typeof shared.time === 'string') {
        const local = {
          id: `pair:${pairId}`, time: shared.time, weekdays: Array.isArray(shared.weekdays) ? shared.weekdays : [],
          oneTimeAt: shared.oneTimeAt || '', exerciseId: shared.exerciseId, target: shared.target,
          enabled: shared.enabled !== false, shareWithPartner: true, completionMode: shared.completionMode === 'both' ? 'both' : 'solo',
        };
        const index = state.alarms.findIndex(item => item.id === local.id);
        if (index >= 0) state.alarms[index] = local; else state.alarms.push(local);
        saveState();
        if (activeView === 'alarms' || activeView === 'profile') render();
      } else {
        const previousCount = state.alarms.length;
        state.alarms = state.alarms.filter(item => item.id !== `pair:${pairId}`);
        if (state.alarms.length !== previousCount) { saveState(); if (activeView === 'alarms' || activeView === 'profile') render(); }
      }
      if (waitingPairDate && Object.keys(pair.sessions?.[waitingPairDate] || {}).length >= 2) finishWaitingPair();
    }, error => showToast(`Pair connection lost: ${error.message}`));
  }).catch(error => showToast(`Pair sign-in failed: ${error.message}`));
}

function finishWaitingPair() {
  if (!waitingPairDate || !ringingAlarm) return;
  waitingPairDate = '';
  stopRingtone();
  ringingAlarm = null;
  ringBannerVisible = false;
  safeRemove('wakebattle:pending');
  modalRoot.innerHTML = `<div class="modal-backdrop"><section class="modal session-modal" role="dialog" aria-modal="true"><div class="success-mark">✓</div><div class="session-kicker">BOTH SHOWED UP</div><h2>You kept the promise together.</h2><p class="session-target">Your shared challenge is complete.</p><div class="modal-actions" style="justify-content:center"><button class="primary-button" data-action="finish-success">Carry that energy ${svg('arrow')}</button></div></section></div>`;
  render();
}

async function createPairForDevice() {
  try {
    const code = await createPair();
    state.pair = { id: code, uid: await getDeviceIdentity() };
    saveState(); attachPairSync(); render(); showToast('Pair created. Share the invite code with your friend.');
  } catch (error) { showToast(`Could not create pair: ${error.message}`); }
}

async function joinPairForDevice() {
  try {
    const result = await joinPair(document.querySelector('#pairCode')?.value || '');
    state.pair = { id: result.code, uid: result.uid };
    saveState(); attachPairSync(); render(); showToast('You are linked. Shared alarms will appear on both phones.');
  } catch (error) { showToast(`Could not join pair: ${error.message}`); }
}

function id() {
  return globalThis.crypto?.randomUUID?.() || `wb-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function svg(name) {
  if (name === 'arrow') return '';
  const paths = {
    home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    missions: '<path d="M12 3 4 14h6l-1 7 11-12h-7z"/>',
    progress: '<path d="M4 19V5m0 14h17M8 15l4-4 3 2 5-6"/>',
    profile: '<circle cx="12" cy="8" r="4"/><path d="M5 21a7 7 0 0 1 14 0"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
  };
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name] || paths.target}</svg>`;
}

function exercise(idValue) { return EXERCISES.find(item => item.id === idValue) || EXERCISES[0]; }
function initials(name) { return (name.trim().split(/\s+/).slice(0, 2).map(part => part[0] || '').join('') || 'A').toUpperCase(); }
function xpTotal() { return state.completions.reduce((sum, item) => sum + item.xp, 0); }
function formattedDate(date = new Date()) { return date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }); }
function dayShort(date) { return date.toLocaleDateString('en-US', { weekday: 'short' }); }
function targetLabel(exerciseId, target) {
  const ex = exercise(exerciseId);
  if (ex.unit === 'seconds') return `${target} sec plank`;
  if (ex.unit === 'solved') return `${target} quick sums`;
  return `${target} ${ex.name.toLowerCase()}`;
}

function weeklyAlarms() {
  return state.alarms.map(alarm => ({ alarm, next: nextAlarmDate(alarm) })).filter(item => item.next).sort((a, b) => a.next - b.next);
}

function render() {
  nav.querySelectorAll('.nav-item').forEach(button => {
    const active = button.dataset.view === activeView;
    button.classList.toggle('is-active', active);
    if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    button.querySelector('.nav-icon').innerHTML = svg(button.dataset.view);
  });
  if (activeView === 'home') renderHome();
  else if (activeView === 'missions') renderMissions();
  else if (activeView === 'progress') renderProgress();
  else renderProfile();
  updateAvatar();
  renderRingBanner();
}

function updateAvatar() {
  document.querySelector('#profileShortcut').textContent = initials(state.profile.name);
  document.querySelector('#browserNotice').hidden = safeGet('wakebattle:notice-dismissed') === 'yes';
}

function renderHome() {
  const today = new Date();
  const upcoming = weeklyAlarms()[0];
  const active = upcoming?.alarm;
  const lastCompletion = [...state.completions].sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt)))[0];
  const activeExercise = active ? exercise(active.exerciseId) : lastCompletion ? exercise(lastCompletion.exerciseId) : EXERCISES[0];
  const yResult = active ? previousResult(state.completions, active.exerciseId, today) : 0;
  const best = active ? personalBest(state.completions, active.exerciseId) : 0;
  const target = active?.target || Math.max(activeExercise.base, best + (best ? 1 : 0));
  const referenceResult = yResult || best || (!active && lastCompletion ? personalBest(state.completions, activeExercise.id) : 0);
  const referenceTitle = yResult ? 'Yesterday’s mark' : referenceResult ? (active ? 'Your current best' : 'Your personal best') : 'Your first mark is waiting';
  const streak = getStreak(state.completions, today);
  const level = getLevel(xpTotal());
  const days = weekDates(today);
  const dailyGoal = 1;
  const completedToday = state.completions.filter(item => item.date === localDateKey(today)).length;
  const dailyQuotes = [
    'The world will test you. Your habits decide the answer.',
    'No one is coming to do your reps. Good.',
    'Your old record is a receipt, not a limit.',
    'Keep the promise. Let the proof speak.',
  ];
  const dailyQuote = dailyQuotes[today.getDate() % dailyQuotes.length];

  app.innerHTML = `
    <section class="page home-page">
      <div class="hero-row">
        <div><div class="eyebrow">${escapeHtml(formattedDate(today).toUpperCase())} <span style="color:var(--acid)">/</span> YOUR PRIVATE ARENA</div>
          <h1 class="hero-title">YOU VS YOU.<br><span class="acid">Against the noise.</span></h1></div>
        <p class="hero-copy">${escapeHtml(state.profile.name.split(' ')[0])}, the world keeps score all day. Your only real rival is who you were yesterday.</p>
      </div>

      <section class="arena-collage" aria-label="WakeBattle mindset: versus humanity, you versus you">
        <img src="/public/editorial/money-drift.png" alt="" aria-hidden="true">
        <div class="collage-wash" aria-hidden="true"></div>
        <div class="collage-copy">
          <div class="collage-topline"><span>WAKEBATTLE / 001</span><span>THE PRIVATE ARENA</span></div>
          <h2>The world<br><span>won't lift for you.</span></h2>
          <p>“Money buys the iron.<br>Discipline moves it.”</p>
          <div class="collage-bottomline"><span>YOU VS YOU · NO CROWD</span><span>01 / SHOW UP</span></div>
        </div>
        <div class="collage-sticker"><span>VERSUS HUMANITY</span><small>FIRST, BEAT YOURSELF</small></div>
        <span class="collage-serial" aria-hidden="true">WB&nbsp;2045&nbsp;09</span>
      </section>

      <div class="home-grid">
        <article class="card next-card">
          <div class="card-top"><span class="status-pill"><span class="dot"></span>${active ? 'NEXT CHALLENGE' : 'YOUR NEXT MOVE'}</span>
            <button class="quiet-button" data-action="open-alarms">All alarms ${svg('arrow')}</button></div>
          ${active ? `<div class="alarm-content"><div class="alarm-time">${escapeHtml(active.time)}</div><div class="alarm-meta"><span>${escapeHtml(scheduleLabel(active))}</span><span class="separator"></span><span data-next-countdown>--:--:--</span></div></div>
            <div class="card-footer"><div class="mission-label"><span class="exercise-symbol">${escapeHtml(activeExercise.icon)}</span><div><div class="exercise-name">${escapeHtml(targetLabel(active.exerciseId, target))}</div><div class="exercise-detail">A challenge you chose for yourself</div></div></div><button class="text-button" data-action="start-alarm-mission" data-id="${escapeHtml(active.id)}">Start now ${svg('arrow')}</button></div>`
            : `<div class="alarm-content"><div class="alarm-time">${state.alarms.length ? 'No alarm<br>active.' : 'No alarm<br>set yet.'}</div><div class="alarm-meta">Build a morning worth getting up for.</div></div><div class="card-footer"><div class="mission-label"><span class="exercise-symbol">＋</span><div><div class="exercise-name">${state.completions.length ? 'Your next win starts here' : 'Your first win starts here'}</div><div class="exercise-detail">Choose a time. Choose your challenge.</div></div></div><button class="text-button" data-action="open-alarm-form">Create alarm ${svg('arrow')}</button></div>`}
        </article>
        <article class="card record-card">
          <div class="record-heading"><span class="section-kicker">THE LAST YOU LEFT OFF</span><span class="record-badge">PB</span></div>
          <h2 class="record-title">${referenceTitle}</h2>
          <div class="record-caption">${referenceResult ? `${escapeHtml(activeExercise.name)} · ${yResult ? escapeHtml(dayShort(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1))) : 'PERSONAL BEST'}` : 'A baseline is just a starting line.'}</div>
          <div class="record-value-row"><span class="record-value">${referenceResult || '—'}</span><span class="record-unit">${referenceResult ? (activeExercise.unit === 'seconds' ? 'sec' : activeExercise.unit === 'solved' ? 'sums' : activeExercise.unit) : 'your turn'}</span></div>
          <div class="record-foot">${referenceResult ? `NEXT AIM <b>${Math.max(target, referenceResult + 1)}</b><span>one step beyond your best</span>` : 'SHOW UP FIRST. THE NUMBERS WILL FOLLOW.'}</div>
        </article>
      </div>

      <div class="stats-strip">
        <div class="stat"><div class="stat-label">Current streak</div><div class="stat-value">${streak}<em>days</em></div></div>
        <div class="stat"><div class="stat-label">Total wins</div><div class="stat-value">${state.completions.length}<em>missions</em></div></div>
        <div class="stat"><div class="stat-label">Experience</div><div class="stat-value">${xpTotal()}<em>XP</em></div></div>
        <div class="stat"><div class="stat-label">Your level</div><div class="stat-value">${level.level}<em>of your own</em></div></div>
      </div>

      <aside class="quote-ticker"><span class="quote-ticker-label">FROM THE MIRROR / 0${today.getDate() % 4 + 1}</span><p>“${escapeHtml(dailyQuote)}”</p><span class="quote-ticker-mark">— YOU, TOMORROW</span></aside>

      <div class="bottom-grid">
        <article class="card section-card">
          <div class="section-head"><div><h2 class="section-title">This week, on your terms</h2><p class="section-subtitle">Consistency is a personal record too.</p></div><span class="section-kicker">LAST 7 DAYS</span></div>
          <div class="week-view">${days.map(day => { const key = localDateKey(day); const done = state.completions.some(item => item.date === key); const todayClass = key === localDateKey(today) ? 'is-today' : ''; const futureClass = day > today ? 'is-future' : ''; return `<div class="week-day"><span>${dayShort(day).toUpperCase()}</span><span class="day-dot ${done ? 'is-done' : ''} ${todayClass} ${futureClass}">${done ? '✓' : ''}</span></div>`; }).join('')}</div>
          <p class="streak-note" style="margin:17px 0 0">${streak ? `<strong>${streak} day${streak === 1 ? '' : 's'} in a row.</strong> Protect the promise you made to yourself.` : 'One completed mission starts your next streak. The only score that matters is showing up.'}</p>
        </article>
        <article class="card section-card">
          <div class="progress-heading"><div><h2 class="section-title">Today’s commitment</h2><p class="section-subtitle">One honest effort changes the day.</p></div><span class="progress-number">${Math.min(completedToday, dailyGoal)} / ${dailyGoal}</span></div>
          <div class="progress-track"><div class="progress-fill" style="width:${Math.min(100, completedToday * 100)}%"></div></div>
          <div class="goal-foot"><span>Morning wins</span><strong>${completedToday ? 'COMPLETED' : 'OPEN'}</strong></div>
          <div class="self-quote">“The person you’re becoming is built by the promises you keep when no one is watching.”</div>
        </article>
      </div>
    </section>`;
  updateCountdown();
}

function weekDates(today) {
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6 + index);
    return day;
  });
}

function scheduleLabel(alarm) {
  if (!alarm.weekdays.length) {
    const date = parseLocalDateTime(alarm.oneTimeAt);
    return date ? date.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }).toUpperCase() : 'ONE TIME';
  }
  if (alarm.weekdays.length === 7) return 'EVERY DAY';
  return alarm.weekdays.slice().sort((a, b) => a - b).map(day => DAY_LABELS[day].toUpperCase()).join(' · ');
}

function renderAlarms() {
  if (!state.alarms.length) return `<div class="card empty-state"><div class="empty-glyph">◷</div><h2>Your mornings are yours to shape.</h2><p>Set a wake time and attach one challenge. The app will remind you while it’s open.</p><button class="primary-button" data-action="open-alarm-form">${svg('plus')} Create your first alarm</button></div>`;
  return `<div class="alarm-list">${state.alarms.map(alarm => {
    const ex = exercise(alarm.exerciseId);
    const days = alarm.weekdays.length ? DAY_LABELS.map((day, index) => `<span class="day-chip-mini ${alarm.weekdays.includes(index) ? 'is-selected' : ''}">${day[0]}</span>`).join('') : `<span class="day-chip-mini is-selected">${escapeHtml(scheduleLabel(alarm))}</span>`;
      const ownerTag = alarm.shareWithPartner ? ` · ${alarm.completionMode === 'both' ? 'BOTH MUST FINISH' : 'SHARED'}` : ' · LOCAL DEVICE';
      return `<article class="card alarm-row"><div><div class="alarm-row-main"><span class="alarm-row-time">${escapeHtml(alarm.time)}</span><div><div class="alarm-row-name">${escapeHtml(targetLabel(alarm.exerciseId, alarm.target))}</div><div class="alarm-row-desc">${escapeHtml(ex.focus + ownerTag)}</div></div></div><div class="alarm-days">${days}</div></div><div class="row-actions"><button class="icon-button" data-action="edit-alarm" data-id="${escapeHtml(alarm.id)}" aria-label="Edit ${escapeHtml(alarm.time)} alarm">✎</button><button class="icon-button" data-action="delete-alarm" data-id="${escapeHtml(alarm.id)}" aria-label="Delete ${escapeHtml(alarm.time)} alarm">×</button></div><input class="switch" type="checkbox" data-action="toggle-alarm" data-id="${escapeHtml(alarm.id)}" ${alarm.enabled ? 'checked' : ''} aria-label="Toggle ${escapeHtml(alarm.time)} alarm"></article>`;
  }).join('')}</div>`;
}

function renderMissions() {
  app.innerHTML = `<section class="page">
    <div class="page-heading"><div><div class="eyebrow">YOU VS YOU. ALWAYS.</div><h1>Your mission library.</h1></div><p>Every target is yours to beat. Use the camera for live rep counting and plank form checks, or choose the honest manual option.</p></div>
    <div class="mission-motto"><span>VERSUS HUMANITY</span><p>“The world is loud. Your standard is private.”</p><span class="motto-mark">YOU / 01</span></div>
    <div class="mission-grid">${EXERCISES.map(ex => {
      const best = personalBest(state.completions, ex.id);
      const suggested = Math.max(ex.base, best ? best + 1 : ex.base);
      const unit = ex.unit === 'seconds' ? 'seconds' : ex.unit === 'solved' ? 'sums' : 'reps';
      const method = CAMERA_EXERCISES.has(ex.id) ? '<span class="camera-tag">LIVE CAMERA</span>' : '<span class="camera-tag manual-tag">MANUAL</span>';
      return `<article class="card mission-card" data-glyph="${escapeHtml(ex.icon)}"><span class="mission-icon">${escapeHtml(ex.icon)}</span>${method}<h2>${escapeHtml(ex.name)}</h2><p>${escapeHtml(ex.focus)} · Suggested: ${suggested} ${unit}</p><div class="mission-action"><button class="text-button" data-action="start-mission" data-exercise="${escapeHtml(ex.id)}" data-target="${suggested}">Take this on ${svg('arrow')}</button></div></article>`;
    }).join('')}</div>
    <div class="build-note"><span class="note-star">01</span><span>Every live camera mission first locks its white start-position outline for three seconds. Reps and plank time begin only after the green ring completes. Tracking stays on this device.</span></div>
  </section>`;
}

function renderProgress() {
  const level = getLevel(xpTotal());
  const lastSeven = weekDates(new Date());
  const daily = lastSeven.map(date => ({ date, count: state.completions.filter(item => item.date === localDateKey(date)).length }));
  const max = Math.max(1, ...daily.map(item => item.count));
  const records = EXERCISES.map(ex => ({ ex, result: personalBest(state.completions, ex.id) })).filter(item => item.result > 0);
  const recent = [...state.completions].sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt))).slice(0, 8);
  app.innerHTML = `<section class="page">
    <div class="page-heading"><div><div class="eyebrow">YOUR RECEIPTS. YOUR RULES.</div><h1>Look how far you’ve come.</h1></div><p>Progress belongs to you. Every number here is a reminder of what you did when getting up was hard.</p></div>
    <div class="progress-grid">
      <article class="card level-card"><div class="section-kicker">CURRENT LEVEL</div><div class="level-big">${level.level}<span style="color:var(--acid);font-size:23px">/∞</span></div><div class="level-caption">Built from ${xpTotal()} XP earned one morning at a time.</div><div class="level-progress"><div class="progress-track"><div class="progress-fill" style="width:${level.progress}%"></div></div></div><div class="goal-foot"><span>${level.current} XP this level</span><strong>${level.next - level.current} XP TO NEXT</strong></div><div class="self-quote">Level up by doing the work. No shortcuts. No borrowed wins.</div></article>
      <article class="card chart-card"><div class="section-head"><div><h2 class="section-title">Your last seven days</h2><p class="section-subtitle">Completed missions by day.</p></div><span class="section-kicker">WEEKLY VIEW</span></div><div class="bar-chart">${daily.map((item, index) => `<div class="chart-column"><div class="chart-bar-wrap"><div class="chart-bar ${index === 6 ? 'is-today' : ''}" style="height:${item.count ? Math.max(8, item.count / max * 100) : 3}%"></div></div><span class="chart-label">${dayShort(item.date).toUpperCase()}</span></div>`).join('')}</div></article>
      <article class="card section-card"><div class="section-head"><div><h2 class="section-title">Personal records</h2><p class="section-subtitle">The standard you set for yourself.</p></div><span class="section-kicker">${records.length} ${records.length === 1 ? 'RECORD' : 'RECORDS'}</span></div>${records.length ? `<div class="record-list">${records.map(({ ex, result }) => `<div class="record-item"><span class="exercise-symbol">${escapeHtml(ex.icon)}</span><div class="record-item-main"><strong>${escapeHtml(ex.name)}</strong><small>PERSONAL BEST</small></div><span class="record-item-value">${result} ${ex.unit === 'seconds' ? 'SEC' : ex.unit === 'solved' ? 'SUMS' : 'REPS'}</span></div>`).join('')}</div>` : `<p class="privacy-copy">Your first personal best starts with a single honest effort. Pick a mission and set your baseline.</p>`}</article>
      <article class="card section-card"><div class="section-head"><div><h2 class="section-title">Recent wins</h2><p class="section-subtitle">Every rep counts.</p></div><span class="section-kicker">${state.completions.length} TOTAL</span></div>${recent.length ? `<div class="history-list">${recent.map(item => `<div class="history-row"><span>${escapeHtml(exercise(item.exerciseId).name)} · ${escapeHtml(item.result)} ${exercise(item.exerciseId).unit === 'seconds' ? 'sec' : exercise(item.exerciseId).unit === 'solved' ? 'sums' : 'reps'}</span><span>${escapeHtml(new Date(item.completedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))} · +${item.xp} XP</span></div>`).join('')}</div>` : `<p class="privacy-copy">No completed missions yet. That changes with your first one.</p>`}</article>
    </div>
  </section>`;
}

function renderProfile() {
  app.innerHTML = `<section class="page">
    <div class="page-heading"><div><div class="eyebrow">THIS IS YOUR SPACE</div><h1>Keep it personal.</h1></div><p>Your name, personal progress and camera analysis stay on this device. Only shared alarm settings and challenge completion sync with your partner.</p></div>
    <div class="profile-grid">
      <article class="card profile-card pair-card"><div class="section-kicker">WAKEBATTLE / TWO PERSON MODE</div><h2 class="section-title" style="margin:14px 0 8px">${state.pair ? 'Your private arena is linked.' : 'Link your private arenas.'}</h2><p class="privacy-copy">${state.pair ? 'Share this one-time pair code with your friend. Your shared alarm and completion status sync; camera frames and rep-by-rep data stay on each phone.' : 'Create a private pair code on one phone, then enter it on the other. Pairing uses anonymous device accounts; no email address is needed.'}</p>${state.pair ? `<div class="pair-code"><code>${escapeHtml(state.pair.id)}</code><button class="secondary-button" data-action="copy-pair">Copy invite code</button></div><button class="danger-button" data-action="leave-pair">Unlink this device</button>` : `<div class="pair-actions"><button class="primary-button" data-action="create-pair">Create pair code</button><label class="field-label" for="pairCode">Friend’s code</label><div class="profile-form-row"><input class="text-input" id="pairCode" maxlength="24" placeholder="24-character code" autocomplete="off"><button class="secondary-button" data-action="join-pair">Join</button></div></div>`}</article>
      <article class="card profile-card"><div class="profile-head"><div class="profile-avatar">${escapeHtml(initials(state.profile.name))}</div><div><h2>${escapeHtml(state.profile.name)}</h2><p>YOU VS YOU · ACTIVE SINCE TODAY</p></div></div><form id="profileForm"><label class="field-label" for="profileName">Your name</label><div class="profile-form-row"><input class="text-input" id="profileName" name="name" maxlength="28" value="${escapeHtml(state.profile.name)}" autocomplete="name" required><button class="primary-button" type="submit">Save</button></div></form></article>
      <article class="card profile-card install-card"><div class="section-kicker">WAKEBATTLE / ON YOUR PHONE</div><h2 class="section-title" style="margin:14px 0 8px">Keep the arena close.</h2><p class="privacy-copy">Add WakeBattle to your Home Screen. Personal progress stays on this device; shared alarms sync between paired phones. App updates arrive automatically after publication.</p><button class="primary-button install-app-button" data-action="install-app" ${isAppInstalled() ? 'disabled' : ''}>${isAppInstalled() ? 'Already on this device' : 'Install WakeBattle'} ${svg('arrow')}</button><p class="install-hint">${isAppInstalled() ? 'You are using the installed app.' : 'Open the shared secure link on your phone, then add it to your Home Screen.'}</p></article>
      <article class="card profile-card"><div class="section-kicker">APP SETTINGS</div><div class="preference-row"><div><strong>Alarm sound</strong><p>Play a repeating tone while WakeBattle is open at alarm time.</p></div><input class="switch" type="checkbox" data-action="toggle-sound" ${state.settings.sound ? 'checked' : ''} aria-label="Toggle alarm sound"></div><div class="preference-row"><div><strong>Private by default</strong><p>Video frames are analyzed on this device, never recorded or uploaded. Firebase syncs only shared alarm settings and completion status.</p></div><span style="color:var(--acid);font-size:12px">ON DEVICE</span></div></article>
      <article class="card profile-card"><div class="section-kicker">YOUR DATA</div><h2 class="section-title" style="margin:14px 0 8px">A clean slate is one tap away.</h2><p class="privacy-copy">Your name, personal history and local alarms are stored in this browser. Shared alarm settings and completion status sync with your paired device.</p><button class="danger-button" data-action="clear-data">Clear my local data</button></article>
      <article class="card profile-card"><div class="section-kicker">WHAT THIS BUILD DOES</div><h2 class="section-title" style="margin:14px 0 8px">Made for honest mornings.</h2><p class="privacy-copy"><strong>Works now:</strong> on-device pose tracking for push-ups, squats, burpees, jumping jacks, sit-ups and plank time; personal records, streaks, XP and mental-math missions.</p><p class="privacy-copy"><strong>Camera access:</strong> requires a secure HTTPS address and browser permission. The pose model returns image and 3D world landmarks for angle-aware tracking. Physical calibration is still needed on each phone.</p></article>
    </div>
  </section>`;
}

function isAppInstalled() {
  return window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
}

function showInstallInstructions() {
  const userAgent = navigator.userAgent || '';
  const isApplePhone = /iPad|iPhone|iPod/.test(userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(userAgent);
  const instructions = isApplePhone
    ? '<ol class="install-steps"><li>Open this link in <strong>Safari</strong>.</li><li>Tap <strong>Share</strong> at the bottom of the screen.</li><li>Choose <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.</li></ol>'
    : isAndroid
      ? '<ol class="install-steps"><li>Open this link in <strong>Chrome</strong>.</li><li>Tap the browser menu <strong>⋮</strong>.</li><li>Choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li></ol>'
      : '<div class="install-platforms"><div><strong>iPhone</strong><ol class="install-steps"><li>Open the link in Safari.</li><li>Tap Share, then Add to Home Screen.</li></ol></div><div><strong>Android</strong><ol class="install-steps"><li>Open the link in Chrome.</li><li>Tap ⋮, then Install app.</li></ol></div></div>';
  modalRoot.innerHTML = `<div class="modal-backdrop"><section class="modal install-modal" role="dialog" aria-modal="true" aria-labelledby="installTitle"><div class="session-kicker">YOU VS YOU · EVERYWHERE</div><h2 id="installTitle">Install WakeBattle.</h2><p class="session-target">Use the same secure link on your phone. No app-store download is needed.</p>${instructions}<div class="modal-actions"><button class="primary-button" data-action="close-modal">Got it ${svg('arrow')}</button></div></section></div>`;
}

async function installApp() {
  if (isAppInstalled()) { showToast('WakeBattle is already on this device.'); return; }
  if (!deferredInstallPrompt) { showInstallInstructions(); return; }
  const prompt = deferredInstallPrompt;
  deferredInstallPrompt = null;
  try {
    await prompt.prompt();
    const choice = await prompt.userChoice;
    if (choice?.outcome === 'accepted') showToast('WakeBattle is being added to your Home Screen.');
  } catch { showInstallInstructions(); }
}

function canReloadForAppUpdate() {
  return !activeSession && !ringingAlarm && !modalRoot.querySelector('[role="dialog"], [role="alertdialog"]');
}

function reloadWhenAppIsSafe() {
  if (updateReloadPending && canReloadForAppUpdate()) window.location.reload();
}

async function registerAppUpdates() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!serviceWorkerWasControlling) {
      serviceWorkerWasControlling = true;
      return;
    }
    updateReloadPending = true;
    if (canReloadForAppUpdate()) window.location.reload();
    else showToast('Update ready. WakeBattle will refresh after this mission.');
  });
  try {
    serviceWorkerRegistration = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    await serviceWorkerRegistration.update();
    window.setInterval(() => { void serviceWorkerRegistration?.update().catch(() => {}); }, 30 * 60 * 1000);
  } catch { showToast('Offline install is not available in this browser.'); }
}

function updateCountdown() {
  const node = document.querySelector('[data-next-countdown]');
  if (!node) return;
  const next = weeklyAlarms()[0]?.next;
  node.textContent = next ? formatDuration(next.getTime() - Date.now()) : 'NO ALARM SET';
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('is-visible');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => toast.classList.remove('is-visible'), 2900);
}

function getDefaultOneTime() {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setHours(7, 0, 0, 0);
  return localDateTimeValue(date);
}

function openAlarmForm(alarm = null) {
  editingAlarmId = alarm?.id || '';
  selectedDays = alarm ? [...alarm.weekdays] : [...WEEKDAYS];
  const defaultEx = alarm?.exerciseId || 'pushups';
  const ex = exercise(defaultEx);
  const dateValue = alarm?.oneTimeAt || getDefaultOneTime();
  modalRoot.innerHTML = `<div class="modal-backdrop" data-backdrop="alarm"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="alarmFormTitle"><div class="modal-head"><div><div class="eyebrow">MAKE TOMORROW COUNT</div><h2 id="alarmFormTitle">${alarm ? 'Edit your alarm' : 'Set your wake-up'}</h2><p>Pick a time and the first promise you’ll keep.</p></div><button class="modal-close" type="button" data-action="close-modal" aria-label="Close">×</button></div>
    <form id="alarmForm"><div class="form-grid">
      <div class="form-field"><label class="field-label" for="alarmTime">Wake-up time</label><input class="text-input" type="time" id="alarmTime" name="time" value="${escapeHtml(alarm?.time || '07:00')}" required></div>
      <div class="form-field"><label class="field-label" for="alarmExercise">First mission</label><select class="select-input" id="alarmExercise" name="exerciseId">${EXERCISES.map(item => `<option value="${item.id}" ${item.id === defaultEx ? 'selected' : ''}>${escapeHtml(item.name)}</option>`).join('')}</select></div>
      <div class="form-field"><label class="field-label" for="alarmTarget">Target</label><input class="text-input" type="number" id="alarmTarget" name="target" min="1" max="${ex.unit === 'seconds' ? 600 : 500}" value="${escapeHtml(alarm?.target || ex.base)}" required><div class="form-help" id="targetHelp">${ex.unit === 'seconds' ? 'Seconds on the plank.' : ex.unit === 'solved' ? 'Correct sums to solve.' : 'Count each rep honestly.'}</div></div>
      <div class="form-field"><label class="field-label" for="alarmRepeat">Repeat</label><div class="day-picker" role="group" aria-label="Repeat days">${DAY_LABELS.map((day, index) => `<button class="day-toggle ${selectedDays.includes(index) ? 'is-selected' : ''}" type="button" data-action="toggle-day" data-day="${index}" aria-pressed="${selectedDays.includes(index)}">${day[0]}</button>`).join('')}</div><div class="form-help">Choose days or leave all off for a one-time alarm.</div></div>
      <div class="form-field full" id="oneTimeField" ${selectedDays.length ? 'hidden' : ''}><label class="field-label" for="oneTimeAt">One-time date</label><input class="text-input" type="datetime-local" id="oneTimeAt" name="oneTimeAt" value="${escapeHtml(dateValue)}"></div>
      <label class="form-field full pair-alarm-option"><span class="field-label">Shared challenge</span><span class="form-help">${state.pair ? 'Keep the same time and mission on both phones.' : 'Link your friend in Profile first to share this alarm.'}</span><input type="checkbox" name="shareWithPartner" ${alarm?.shareWithPartner && state.pair ? 'checked' : ''} ${state.pair ? '' : 'disabled'}> Share this alarm with my partner</label>
      <div class="form-field full"><label class="field-label" for="completionMode">When does the alarm stop?</label><select class="select-input" id="completionMode" name="completionMode"><option value="solo" ${(alarm?.completionMode || 'solo') === 'solo' ? 'selected' : ''}>After I finish my challenge</option><option value="both" ${alarm?.completionMode === 'both' ? 'selected' : ''}>Only after we both finish</option></select><div class="form-help">The two-person option needs a shared alarm and an active connection on both phones.</div></div>
    </div><div class="form-help" style="margin-top:14px">Browser build reminder: keep this tab active and open at wake-up time. The browser may suspend it in the background.</div><div class="modal-actions"><button class="secondary-button" type="button" data-action="close-modal">Cancel</button><button class="primary-button" type="submit">${alarm ? 'Save changes' : 'Set alarm'} ${svg('arrow')}</button></div></form></section></div>`;
  document.querySelector('#alarmTime').focus();
}

function closeModal() {
  if (ringingAlarm) return;
  modalRoot.innerHTML = '';
  if (activeSession) {
    stopCamera();
    clearInterval(sessionInterval);
    activeSession = null;
  }
  reloadWhenAppIsSafe();
}

function showAlarmRing(alarm) {
  if (ringingAlarm || activeSession) return;
  ringingAlarm = alarm;
  ringBannerVisible = true;
  safeSet('wakebattle:pending', alarm.id);
  startRingtone();
  try { navigator.vibrate?.([500, 300, 500, 300, 800]); } catch { /* vibration is an optional browser capability */ }
  renderRingBanner();
  modalRoot.innerHTML = `<div class="modal-backdrop"><section class="modal alarm-modal" role="alertdialog" aria-modal="true" aria-labelledby="ringTitle"><div class="ringing-glyph">◷</div><div class="eyebrow" style="color:var(--orange)">YOUR MOMENT IS HERE</div><h2 id="ringTitle">Wake up. Show up.</h2><p>Your alarm is ringing. Do the challenge you chose to earn the stop. This page must remain open for the browser build to ring.</p><div class="section-kicker" style="margin-bottom:16px">${escapeHtml(targetLabel(alarm.exerciseId, alarm.target).toUpperCase())}</div><button class="primary-button" data-action="start-alarm-mission" data-id="${escapeHtml(alarm.id)}">Start the challenge ${svg('arrow')}</button></section></div>`;
  document.querySelector('.alarm-modal [data-action]')?.focus();
}

function renderRingBanner() {
  let banner = document.querySelector('.ringing-banner');
  if (!ringingAlarm || !ringBannerVisible) { banner?.remove(); return; }
  if (!banner) {
    banner = document.createElement('button');
    banner.className = 'ringing-banner';
    banner.innerHTML = '<span class="dot"></span><span>ALARM RINGING · OPEN CHALLENGE</span>';
    banner.addEventListener('click', () => document.querySelector('.alarm-modal [data-action="start-alarm-mission"]')?.click());
    document.body.append(banner);
  }
}

function startRingtone() {
  if (!state.settings.sound || !audioUnlocked || !window.AudioContext) return;
  try {
    audioContext ||= new AudioContext();
    audioContext.resume();
    alarmOscillator = audioContext.createOscillator();
    alarmGain = audioContext.createGain();
    alarmOscillator.type = 'triangle';
    alarmOscillator.frequency.value = 880;
    alarmGain.gain.value = 0.035;
    alarmOscillator.connect(alarmGain);
    alarmGain.connect(audioContext.destination);
    alarmOscillator.start();
    let high = true;
    soundInterval = window.setInterval(() => {
      if (!alarmOscillator || !audioContext) return;
      high = !high;
      alarmOscillator.frequency.setTargetAtTime(high ? 880 : 660, audioContext.currentTime, .02);
    }, 420);
  } catch { /* audio is optional; the visual alarm remains */ }
}

function stopRingtone() {
  clearInterval(soundInterval);
  soundInterval = 0;
  try {
    if (alarmGain && audioContext) alarmGain.gain.setTargetAtTime(0, audioContext.currentTime, .04);
    if (alarmOscillator) alarmOscillator.stop(audioContext.currentTime + .12);
  } catch { /* oscillator may already have stopped */ }
  alarmOscillator = null;
  alarmGain = null;
  try { navigator.vibrate?.(0); } catch { /* optional capability */ }
}

function unlockAudio() {
  if (audioUnlocked) return;
  audioUnlocked = true;
  if (window.AudioContext) {
    try { audioContext ||= new AudioContext(); audioContext.resume(); } catch { /* optional capability */ }
  }
  if (ringingAlarm && !soundInterval) startRingtone();
}

function startMission(exerciseId, target, alarmId = '') {
  const ex = exercise(exerciseId);
  const bounded = Math.min(ex.unit === 'seconds' ? 600 : ex.unit === 'solved' ? 20 : 500, Math.max(1, Number(target) || ex.base));
  const mode = ex.unit === 'solved' ? 'math' : CAMERA_EXERCISES.has(ex.id) ? (ex.unit === 'seconds' ? 'camera-plank' : 'camera-reps') : ex.unit === 'seconds' ? 'hold' : 'reps';
  activeSession = {
    exerciseId: ex.id, target: bounded, progress: 0, alarmId, started: false, remaining: bounded,
    question: null, wrong: false, mode, cameraState: 'ready', repCounter: createCycleCounter(),
    plankGoodSince: null, plankGoodMs: 0,
    positionReady: false, poseReadySince: null, poseReadyProgress: 0,
  };
  if (activeSession.mode === 'math') activeSession.question = makeMathQuestion();
  renderSession();
  if (ringingAlarm) renderRingBanner();
}

function makeMathQuestion() {
  const a = 2 + Math.floor(Math.random() * 9);
  const b = 2 + Math.floor(Math.random() * 9);
  const subtract = Math.random() > .5;
  return subtract ? { prompt: `${Math.max(a, b)} − ${Math.min(a, b)}`, answer: Math.abs(a - b) } : { prompt: `${a} + ${b}`, answer: a + b };
}

function positionGuideSvg(exerciseId) {
  const head = '<ellipse cx="80" cy="15" rx="8" ry="10" />';
  const standing = `${head}<path d="M72 28 C65 29 62 34 61 42 L57 59 C56 63 61 65 63 61 L69 46 L69 68 L63 103 C62 109 69 111 72 105 L79 78 L82 78 L89 105 C91 111 98 109 97 103 L91 68 L91 46 L97 61 C99 65 104 63 103 59 L99 42 C98 34 95 29 88 28 Z" />`;
  const feetTogether = `${head}<path d="M72 28 C65 29 62 34 61 42 L57 59 C56 63 61 65 63 61 L69 46 L69 68 L75 103 C76 109 81 110 82 104 L83 73 L84 104 C85 110 91 109 91 103 L91 68 L91 46 L97 61 C99 65 104 63 103 59 L99 42 C98 34 95 29 88 28 Z" />`;
  const figures = {
    pushups: '<ellipse cx="22" cy="48" rx="9" ry="10"/><path d="M31 43 C39 37 47 37 55 41 L105 41 C117 41 125 43 135 48 L153 52 C158 53 158 59 153 60 L134 61 C124 61 115 58 105 56 L57 56 C51 57 46 61 41 67 L32 77 C28 81 22 77 26 72 L37 56 L31 53 C27 50 27 46 31 43 Z"/><path d="M54 55 L50 73 L63 73 L70 56"/>',
    plank: '<ellipse cx="22" cy="48" rx="9" ry="10"/><path d="M31 43 C39 37 47 37 55 41 L105 41 C117 41 125 43 135 48 L153 52 C158 53 158 59 153 60 L134 61 C124 61 115 58 105 56 L57 56 C51 57 46 61 41 67 L32 77 C28 81 22 77 26 72 L37 56 L31 53 C27 50 27 46 31 43 Z"/><path d="M54 55 L50 73 L63 73 L70 56"/>',
    squats: standing,
    'jumping-jacks': feetTogether,
    burpees: `${head}<path d="M72 28 C67 29 64 32 61 37 L47 25 C43 21 38 24 42 29 L58 46 C61 49 65 49 68 45 L69 68 L63 103 C62 109 69 111 72 105 L79 78 L82 78 L89 105 C91 111 98 109 97 103 L91 68 L92 45 C95 49 99 49 102 46 L118 29 C122 24 117 21 113 25 L99 37 C96 32 93 29 88 28 Z"/>`,
    situps: '<ellipse cx="72" cy="25" rx="8" ry="10"/><path d="M66 37 C59 39 55 44 55 51 L56 69 C57 76 63 80 70 80 L93 80 L101 84 L124 84 C130 84 130 90 124 90 L98 90 C91 90 86 87 81 86 L63 87 C52 87 46 81 45 71 L43 53 C42 43 49 36 58 34 Z"/><path d="M59 48 L48 64 L40 68 M68 80 L63 94 L86 94 L94 81"/>'
  };
  return `<svg viewBox="0 0 160 110" focusable="false" aria-hidden="true"><g class="pose-outline">${figures[exerciseId] || standing}</g></svg>`;
}

function renderSession() {
  if (!activeSession) return;
  const ex = exercise(activeSession.exerciseId);
  const s = activeSession;
  let middle;
  if (s.mode === 'camera-reps' || s.mode === 'camera-plank') {
    const isPlank = s.mode === 'camera-plank';
    const isLive = s.cameraState === 'starting' || s.cameraState === 'tracking';
    const instructions = ex.id === 'pushups'
      ? 'Use the front camera. Place the phone low in front of your head, facing up the length of your body. Keep your face toward the lens and fit both arms, hips, knees and feet in frame. A side view also works.'
      : ex.id === 'squats'
        ? 'Face the phone or turn slightly to one side. Set it around hip height and keep your head, hips, knees and feet in frame.'
        : ex.id === 'burpees'
          ? 'Face the phone from far enough away to show your full body. Reach overhead, lower into a push-up, then return and reach up.'
          : ex.id === 'jumping-jacks'
            ? 'Face the phone from far enough away to show your whole body, including both hands and both feet. Leave room to jump.'
            : ex.id === 'situps'
              ? 'Set the phone low at a slight diagonal. Keep shoulders, hips, knees and feet visible while you lie back and sit up.'
              : 'Set the phone low in front of your head or at a slight diagonal. Keep shoulders, hips, knees and ankles visible, with your body held straight.';
    const status = s.cameraState === 'paused' ? 'Camera paused while WakeBattle was in the background.'
      : s.cameraState === 'starting' ? 'Starting camera and loading the on-device pose model…'
        : s.cameraState === 'tracking' ? 'Show your full body to begin.'
          : s.cameraState === 'error' ? (s.cameraError || 'Camera could not start. You can use the manual option below.')
            : 'Camera starts only when you choose Start camera.';
    const shown = isLive;
    const amount = isPlank ? s.progress : s.progress;
    const units = isPlank ? 'sec' : 'reps';
    const positionNames = {
      pushups: 'HIGH PLANK · ARMS STRAIGHT',
      squats: 'STAND TALL · FEET SHOULDER-WIDTH',
      burpees: 'STAND TALL · ARMS OVERHEAD',
      'jumping-jacks': 'FEET TOGETHER · ARMS DOWN',
      plank: 'HIGH PLANK · BODY STRAIGHT',
      situps: 'SIT UPRIGHT · KNEES BENT',
    };
    const setup = `<div class="camera-setup"><div class="camera-instructions"><span class="camera-instruction-icon">⌖</span><div><strong>Set your angle</strong><p>${instructions}</p></div></div><div class="camera-privacy"><span class="camera-live-dot"></span><span>ON-DEVICE VIDEO · NOT RECORDED · NOT UPLOADED</span></div><p class="session-hint">Camera analysis runs only on this phone. WakeBattle blocks off-device connections. It needs HTTPS and camera permission on your iPhone or Samsung.</p></div>`;
    const ringProgress = Math.max(0, Math.min(1, s.positionReady ? 1 : s.poseReadyProgress || 0));
    const ringOffset = (2 * Math.PI * 17 * (1 - ringProgress)).toFixed(2);
    const ringText = s.positionReady ? '✓' : String(Math.max(1, Math.ceil((1 - ringProgress) * 3)));
    const ringLabel = s.positionReady ? 'POSITION LOCKED · GO' : 'GET IN POSITION · HOLD 3 SEC';
    const preview = `<div class="camera-preview-block is-visible"><div class="camera-viewport ${shown ? 'is-camera-live' : 'is-camera-idle'}"><video data-camera-video ${shown ? '' : 'hidden'} autoplay muted playsinline aria-label="Live camera preview for pose tracking"></video><canvas data-camera-canvas aria-hidden="true"></canvas><div class="pose-ready-overlay ${s.positionReady ? 'is-ready' : ''}" role="status" aria-live="polite"><div class="pose-ready-figure">${positionGuideSvg(ex.id)}</div><div class="pose-ready-copy"><span class="pose-ready-eyebrow">START POSITION</span><strong>${positionNames[ex.id] || 'START POSITION'}</strong><span class="pose-ready-state" data-pose-ready-state>${ringLabel}</span></div><svg class="pose-ready-ring" viewBox="0 0 44 44" role="img" aria-label="Three second position hold"><circle class="pose-ring-track" cx="22" cy="22" r="17"></circle><circle class="pose-ring-progress" data-pose-ready-progress cx="22" cy="22" r="17" style="stroke-dashoffset:${ringOffset}"></circle><text data-pose-ready-seconds x="22" y="27">${ringText}</text></svg></div><span class="camera-frame-tag">${shown ? 'LIVE · ON DEVICE' : 'START POSITION'}</span></div></div>`;
    const controls = isLive
      ? `<div class="camera-progress"><div class="camera-count"><span data-camera-count>${amount}</span><small> / ${s.target} ${units}</small></div><div class="session-track"><div class="progress-track"><div class="progress-fill" data-camera-fill style="width:${Math.min(100, amount / s.target * 100)}%"></div></div></div><p class="camera-detail" data-camera-detail>POSE SIGNAL · WAITING</p><p class="camera-status" data-camera-status role="status" aria-live="polite">${escapeHtml(status)}</p><button class="secondary-button" data-action="camera-stop">Stop camera</button></div>`
      : `<div class="camera-progress"><div class="camera-count"><span data-camera-count>${amount}</span><small> / ${s.target} ${units}</small></div><p class="camera-detail" data-camera-detail>POSE SIGNAL · WAITING</p><p class="camera-status" data-camera-status role="status" aria-live="polite">${escapeHtml(status)}</p><button class="primary-button" data-action="camera-start" ${s.cameraState === 'starting' ? 'disabled' : ''}>${s.cameraState === 'starting' ? 'Starting…' : s.cameraState === 'paused' ? 'Resume camera' : s.cameraState === 'error' ? 'Try camera again' : 'Start camera'} ${svg('arrow')}</button></div>`;
    middle = `${setup}${preview}${controls}<button class="manual-fallback" data-action="camera-to-manual">${isPlank ? 'Use the regular timer instead (not camera-verified)' : 'Switch to manual rep counter (not camera-verified)'}</button>`;
  } else if (s.mode === 'math') {
    middle = `<div class="session-big" style="font-size:56px">${escapeHtml(s.question.prompt)} = ?</div><div class="math-box"><form id="mathForm"><input class="text-input" type="number" name="answer" inputmode="numeric" autocomplete="off" placeholder="Your answer" aria-label="Answer" required><button class="primary-button" type="submit">Check answer ${svg('arrow')}</button></form></div><p class="session-hint">${s.progress} of ${s.target} correct · Get it wrong? Take another breath and try again.</p>`;
  } else if (s.mode === 'hold') {
    middle = `<div class="session-big" data-session-time>${s.started ? s.remaining : s.target}<small> sec</small></div><div class="session-track"><div class="progress-track"><div class="progress-fill" style="width:${Math.max(0, Math.min(100, (1 - s.remaining / s.target) * 100))}%"></div></div></div><div class="session-controls"><button class="primary-button" data-action="toggle-hold">${s.started ? 'Pause timer' : 'Start the hold'}</button></div><p class="session-hint">${s.started ? 'Stay steady. The timer pauses if you leave this page.' : 'Start when you are in position. No timer runs before you begin.'}</p>`;
  } else {
    middle = `<div class="session-big"><span data-session-count>${s.progress}</span><small> / ${s.target}</small></div><div class="session-track"><div class="progress-track"><div class="progress-fill" style="width:${Math.min(100, s.progress / s.target * 100)}%"></div></div></div><div class="session-controls"><button class="counter-button" data-action="rep-down" ${s.progress <= 0 ? 'disabled' : ''} aria-label="Undo one rep">−</button><button class="counter-button plus" data-action="rep-up" aria-label="Count one rep">+</button></div><p class="session-hint">Tap once for each completed rep. The counter is manual and cannot verify form.</p>`;
  }
  modalRoot.innerHTML = `<div class="modal-backdrop" data-backdrop="session"><section class="modal session-modal ${s.mode.startsWith('camera-') ? 'camera-session-modal' : ''}" role="dialog" aria-modal="true" aria-labelledby="sessionTitle"><div class="session-kicker">YOU VS YOU</div><h2 id="sessionTitle">${escapeHtml(ex.name)}</h2><p class="session-target">TODAY'S TARGET · ${escapeHtml(targetLabel(ex.id, s.target).toUpperCase())}</p>${middle}<div class="modal-actions" style="justify-content:center"><button class="secondary-button" data-action="close-session">${s.alarmId ? 'Keep alarm ringing' : 'Leave mission'}</button></div></section></div>`;
  if (s.mode === 'math') document.querySelector('#mathForm input')?.focus();
}

function pauseHold() {
  if (!activeSession || activeSession.mode !== 'hold' || !activeSession.started) return;
  activeSession.remaining = Math.max(0, Math.ceil((activeSession.deadline - Date.now()) / 1000));
  activeSession.started = false;
  clearInterval(sessionInterval);
  renderSession();
}

function resumeHold() {
  if (!activeSession || activeSession.mode !== 'hold') return;
  activeSession.started = true;
  activeSession.deadline = Date.now() + activeSession.remaining * 1000;
  clearInterval(sessionInterval);
  sessionInterval = window.setInterval(() => {
    if (!activeSession || !activeSession.started) return;
    activeSession.remaining = Math.max(0, Math.ceil((activeSession.deadline - Date.now()) / 1000));
    const display = document.querySelector('[data-session-time]');
    const fill = document.querySelector('.session-track .progress-fill');
    if (display) display.innerHTML = `${activeSession.remaining}<small> sec</small>`;
    if (fill) fill.style.width = `${Math.max(0, Math.min(100, (1 - activeSession.remaining / activeSession.target) * 100))}%`;
    if (activeSession.remaining <= 0) completeMission(activeSession.target);
  }, 200);
  renderSession();
}

function incrementRep(direction) {
  if (!activeSession || activeSession.mode !== 'reps') return;
  activeSession.progress = Math.max(0, Math.min(activeSession.target, activeSession.progress + direction));
  const count = document.querySelector('[data-session-count]');
  const fill = document.querySelector('.session-track .progress-fill');
  if (count) count.textContent = String(activeSession.progress);
  if (fill) fill.style.width = `${activeSession.progress / activeSession.target * 100}%`;
  document.querySelector('[data-action="rep-down"]')?.toggleAttribute('disabled', activeSession.progress <= 0);
  if (activeSession.progress >= activeSession.target) completeMission(activeSession.progress);
}

function cameraErrorText(error) {
  if (!window.isSecureContext) return 'Camera access needs HTTPS on your phone. The desktop preview works on localhost.';
  if (error?.name === 'NotAllowedError' || error?.name === 'PermissionDeniedError') return 'Camera permission was declined. Allow camera access for WakeBattle in your browser settings, then try again.';
  if (error?.name === 'NotFoundError' || error?.name === 'DevicesNotFoundError') return 'No camera was found on this device.';
  if (error?.name === 'OverconstrainedError' && error.constraint === 'facingMode') return 'A front-facing camera was not found. Use a phone with a front camera or switch to manual mode.';
  if (error?.name === 'NotReadableError' || error?.name === 'TrackStartError') return 'The camera is busy in another app. Close that app and try again.';
  if (error?.name === 'AbortError') return 'The camera connection ended. Restart it or switch to manual mode.';
  if (error?.message?.includes('model') || error?.message?.includes('Wasm') || error?.message?.includes('fetch')) return 'The on-device pose model could not load. Connect once to download the app files, then try again.';
  return 'The camera could not start. Check browser permission and try again, or switch to manual mode.';
}

function updateCameraStatus(session, message) {
  if (activeSession !== session) return;
  const status = document.querySelector('[data-camera-status]');
  if (status) status.textContent = message;
}

function updateCameraDetail(session, message) {
  if (activeSession !== session) return;
  const detail = document.querySelector('[data-camera-detail]');
  if (detail) detail.textContent = message;
}

function updateCameraProgress(session) {
  if (activeSession !== session) return;
  const count = document.querySelector('[data-camera-count]');
  const fill = document.querySelector('[data-camera-fill]');
  if (count) count.textContent = String(session.progress);
  if (fill) fill.style.width = `${Math.min(100, session.progress / session.target * 100)}%`;
}

function updatePoseReadinessUi(session, progress, ready) {
  if (activeSession !== session) return;
  const ring = document.querySelector('[data-pose-ready-progress]');
  const seconds = document.querySelector('[data-pose-ready-seconds]');
  const state = document.querySelector('[data-pose-ready-state]');
  const ratio = ready ? 1 : Math.max(0, Math.min(1, progress || 0));
  if (ring) ring.style.strokeDashoffset = String(2 * Math.PI * 17 * (1 - ratio));
  ring?.closest('.pose-ready-overlay')?.classList.toggle('is-ready', ready);
  if (seconds) seconds.textContent = ready ? '✓' : String(Math.max(1, Math.ceil((1 - ratio) * 3)));
  if (state) state.textContent = ready ? 'POSITION LOCKED · GO' : 'GET IN POSITION · HOLD 3 SEC';
}

function startPositionPrompt(session, cue, progress) {
  if (!cue.readable) {
    return session.exerciseId === 'jumping-jacks'
      ? 'Step back until your head, both hands and both feet are visible.'
      : 'Move back until your full body is visible in the frame.';
  }
  if (cue.postureReady === false) {
    const prompts = {
      pushups: cue.postureIssue === 'straighten' ? 'Straighten your hips into one line with your shoulders and ankles.' : 'Face the phone at floor level and center your full body.',
      squats: 'Stand tall, face the phone and keep your feet and knees visible.',
      burpees: 'Start standing tall with both arms overhead.',
      situps: cue.postureIssue === 'bend-knees' ? 'Bend your knees and keep both feet on the floor.' : 'Sit upright with your knees bent and both feet visible.',
    };
    return prompts[session.exerciseId] || 'Move into the outlined starting position.';
  }
  if (cue.home) return `Hold the outlined start position steady · ${Math.max(1, Math.ceil((1 - (progress || 0)) * 3))} sec.`;
  return 'Move into the outlined starting position and hold steady for 3 seconds.';
}

function processCameraPose(session, landmarks, worldLandmarks, timestampMs, aspect) {
  if (activeSession !== session || !session.mode.startsWith('camera-') || session.cameraState !== 'tracking') return;
  const cue = readPoseCue(session.exerciseId, landmarks, aspect, worldLandmarks);
  if (session.mode === 'camera-plank') {
    updateCameraDetail(session, cue.bodyTilt === null || cue.bodyTilt === undefined ? 'BODY LINE · SEARCHING' : `BODY LINE · ${Math.round(cue.bodyTilt)}° FROM FLOOR`);
    const wasReady = session.positionReady;
    const gate = updatePoseReadiness(session, cue.good, timestampMs, { rearmOnLoss: true });
    updatePoseReadinessUi(session, gate.progress, gate.ready);
    if (!gate.ready) {
      if (session.plankGoodSince !== null) {
        session.plankGoodMs += Math.max(0, timestampMs - session.plankGoodSince);
        session.plankGoodSince = null;
        session.progress = Math.min(session.target, Math.floor(session.plankGoodMs / 1000));
        updateCameraProgress(session);
      }
      updateCameraStatus(session, cue.good
        ? startPositionPrompt(session, { ...cue, home: true }, gate.progress)
        : !cue.readable ? 'Step back until your whole body is visible.'
          : cue.postureReady === false ? 'Keep your shoulders, hips, knees and ankles in one straight line.'
            : 'Straighten your arms and body, then hold the outlined plank position for 3 seconds.');
      return;
    }
    if (!wasReady && session.plankGoodSince === null) session.plankGoodSince = timestampMs;
    session.progress = Math.min(session.target, Math.floor((session.plankGoodMs + timestampMs - session.plankGoodSince) / 1000));
    updateCameraProgress(session);
    updateCameraStatus(session, wasReady ? 'FORM LOCKED · HOLD STEADY' : 'POSITION LOCKED · PLANK TIMER STARTED');
    if (session.progress >= session.target) completeMission(session.target);
    return;
  }

  if (!cue.readable) {
    updateCameraDetail(session, 'POSE SIGNAL · SEARCHING');
    if (!session.positionReady) {
      const gate = updatePoseReadiness(session, false, timestampMs);
      updatePoseReadinessUi(session, gate.progress, gate.ready);
    }
    updateCameraStatus(session, session.exerciseId === 'jumping-jacks'
      ? 'Face the phone and show both hands and both feet.'
      : 'Move back until your head, hands, hips, knees and feet are visible.');
    return;
  }
  const metric = session.exerciseId === 'pushups' || session.exerciseId === 'burpees' ? `${cue.viewMode === 'front' ? 'FRONT 3D' : 'SIDE VIEW'} · ELBOW ${Math.round(cue.angle)}°`
    : session.exerciseId === 'squats' ? `KNEE · ${Math.round(cue.angle)}° · ${cue.viewMode === 'front' ? 'FRONT 3D' : 'SIDE'}`
      : session.exerciseId === 'situps' ? `TORSO · ${Math.round(cue.angle)}° FROM UPRIGHT`
        : cue.postureReady === false ? `BODY POSITION · RESET` : 'FULL BODY · TRACKED';
  updateCameraDetail(session, metric);
  if (cue.postureReady === false) {
    if (!session.positionReady) {
      const gate = updatePoseReadiness(session, false, timestampMs);
      updatePoseReadinessUi(session, gate.progress, gate.ready);
    }
    const guidance = {
      pushups: cue.postureIssue === 'straighten' ? 'Keep your hips in line with your shoulders and ankles.' : 'Face the phone from floor level and center your full body in frame.',
      squats: 'Face the phone, keep your feet and knees visible, then stand tall.',
      burpees: 'Show the full sequence: stand tall, lower into a push-up, return and reach up.',
      situps: cue.postureIssue === 'bend-knees' ? 'Bend your knees and keep both feet on the floor.' : 'Show your upper body from lying flat to sitting upright.',
    };
    updateCameraStatus(session, guidance[session.exerciseId] || 'Show the full movement in the camera frame.');
    return;
  }
  const wasReady = session.positionReady;
  const gate = updatePoseReadiness(session, cue.home, timestampMs);
  updatePoseReadinessUi(session, gate.progress, gate.ready);
  if (!gate.ready) {
    updateCameraStatus(session, startPositionPrompt(session, cue, gate.progress));
    return;
  }
  if (!wasReady) {
    session.repCounter = { ...createCycleCounter(), phase: 'home', homeSince: timestampMs - 120, lastSeenAt: timestampMs };
  }
  const previous = session.progress;
  session.progress = Math.min(session.target, updateCycleCounter(session.repCounter, cue, timestampMs));
  if (session.progress !== previous) updateCameraProgress(session);
  if (session.progress >= session.target) { completeMission(session.progress); return; }
  const positions = {
    pushups: ['top position', 'lower chest'],
    squats: ['stand tall', 'deep squat'],
    burpees: ['stand with arms overhead', 'lower into a push-up'],
    situps: ['sit upright', 'lie back'],
    'jumping-jacks': ['arms down, feet together', 'arms overhead, feet apart'],
  };
  const [homeName, excursionName] = positions[session.exerciseId] || ['start position', 'lower position'];
  if (session.repCounter.phase === 'home') updateCameraStatus(session, `START LOCKED · move to ${excursionName}`);
  else if (session.repCounter.phase === 'excursion') updateCameraStatus(session, `POSITION LOCKED · return to ${homeName}`);
  else updateCameraStatus(session, `Show a clear ${homeName}, then complete the full movement. Partial reps do not count.`);
}

async function startCamera() {
  const session = activeSession;
  if (!session?.mode.startsWith('camera-') || session.cameraState === 'starting' || document.hidden) return;
  stopCamera();
  freezeCameraProgress(session);
  session.cameraState = 'starting';
  session.cameraError = '';
  renderSession();
  const video = document.querySelector('[data-camera-video]');
  const canvas = document.querySelector('[data-camera-canvas]');
  if (!video || !canvas) {
    session.cameraState = 'error';
    session.cameraError = 'The camera preview could not be prepared. Close this challenge and try again.';
    renderSession();
    return;
  }
  const controller = createPoseCamera({
    video,
    canvas,
    onPose: (landmarks, worldLandmarks, timestampMs, aspect) => processCameraPose(session, landmarks, worldLandmarks, timestampMs, aspect),
    onStatus: (status, error) => {
      if (activeSession !== session) return;
      const messages = {
        'requesting-camera': 'Waiting for camera permission…',
        'loading-model': 'Loading the on-device pose model…',
        tracking: 'Show your full body to begin.',
      };
      if (status === 'tracking-error') {
        freezeCameraProgress(session);
        session.cameraState = 'error';
        session.cameraError = cameraErrorText(error);
        stopCamera();
        renderSession();
      } else {
        if (status === 'tracking') session.cameraState = 'tracking';
        updateCameraStatus(session, messages[status] || 'Camera ready.');
      }
    },
  });
  cameraController = controller;
  try {
    await controller.start();
    if (activeSession !== session || cameraController !== controller || session.cameraState !== 'tracking') {
      await controller.stop();
      return;
    }
    updateCameraStatus(session, 'Show your full body to begin.');
  } catch (error) {
    await controller.stop();
    if (activeSession !== session) return;
    if (cameraController === controller) cameraController = null;
    freezeCameraProgress(session);
    session.cameraState = 'error';
    session.cameraError = cameraErrorText(error);
    renderSession();
  }
}

function stopCamera() {
  const controller = cameraController;
  cameraController = null;
  if (controller) void controller.stop();
}

function pauseCameraSession() {
  const session = activeSession;
  if (!session?.mode.startsWith('camera-')) return;
  freezeCameraProgress(session);
  session.cameraState = 'paused';
  stopCamera();
  if (!document.hidden) renderSession();
}

function switchCameraToManual() {
  if (!activeSession?.mode.startsWith('camera-')) return;
  stopCamera();
  const ex = exercise(activeSession.exerciseId);
  activeSession.mode = ex.unit === 'seconds' ? 'hold' : 'reps';
  activeSession.progress = 0;
  activeSession.started = false;
  activeSession.remaining = activeSession.target;
  activeSession.plankGoodSince = null;
  activeSession.plankGoodMs = 0;
  activeSession.repCounter = createCycleCounter();
  renderSession();
}

function checkMathAnswer(form) {
  if (!activeSession || activeSession.mode !== 'math') return;
  const answer = Number(new FormData(form).get('answer'));
  if (Number.isFinite(answer) && answer === activeSession.question.answer) {
    activeSession.progress += 1;
    if (activeSession.progress >= activeSession.target) { completeMission(activeSession.progress); return; }
    activeSession.question = makeMathQuestion();
    activeSession.wrong = false;
    renderSession();
  } else {
    form.reset();
    const input = form.elements.answer;
    input.setAttribute('aria-invalid', 'true');
    input.placeholder = 'Try once more';
    input.focus();
  }
}

function completeMission(result) {
  if (!activeSession) return;
  const session = activeSession;
  stopCamera();
  clearInterval(sessionInterval);
  sessionInterval = 0;
  const award = awardFor({ result, exerciseId: session.exerciseId, completions: state.completions });
  const completion = { id: id(), alarmId: session.alarmId, exerciseId: session.exerciseId, result, date: localDateKey(), completedAt: new Date().toISOString(), xp: award.xp, isRecord: award.isRecord };
  state.completions.push(completion);
  safeRemove('wakebattle:pending');
  if (session.alarmId) {
    const alarm = state.alarms.find(item => item.id === session.alarmId);
    if (alarm && alarm.weekdays.length === 0) alarm.enabled = false;
  }
  saveState();
  activeSession = null;
  if (session.alarmId && ringingAlarm?.completionMode === 'both' && ringingAlarm.shareWithPartner && state.pair) {
    waitingPairDate = localDateKey();
    modalRoot.innerHTML = `<div class="modal-backdrop"><section class="modal session-modal" role="dialog" aria-modal="true"><div class="success-mark">✓</div><div class="session-kicker">YOUR CHALLENGE COMPLETE</div><h2>Now it’s their turn.</h2><p class="session-target">Your alarm stays on until your partner finishes.</p></section></div>`;
    void markPairComplete(state.pair.id, waitingPairDate).then(bothDone => { if (bothDone) finishWaitingPair(); }).catch(error => showToast(`Could not sync completion: ${error.message}`));
    render();
    return;
  }
  stopRingtone();
  ringingAlarm = null;
  ringBannerVisible = false;
  modalRoot.innerHTML = `<div class="modal-backdrop"><section class="modal session-modal" role="dialog" aria-modal="true" aria-labelledby="successTitle"><div class="success-mark">✓</div><div class="session-kicker">PROMISE KEPT</div><h2 id="successTitle">You showed up for yourself.</h2><p class="session-target">${escapeHtml(targetLabel(session.exerciseId, result))} complete · +${award.xp} XP</p>${award.isRecord ? '<div class="success-delta">✦ NEW PERSONAL BEST</div>' : '<div class="success-delta">✦ ANOTHER WIN ON THE BOARD</div>'}<div class="modal-actions" style="justify-content:center"><button class="primary-button" data-action="finish-success">Carry that energy ${svg('arrow')}</button></div></section></div>`;
  render();
}

function markFired(slot) {
  let slots = [];
  try { slots = JSON.parse(safeGet('wakebattle:fired') || '[]'); } catch { slots = []; }
  if (slots.includes(slot)) return false;
  slots.push(slot);
  safeSet('wakebattle:fired', JSON.stringify(slots.slice(-40)));
  return true;
}

function tick() {
  const now = new Date();
  updateCountdown();
  if (now.getSeconds() === 0 && lastTickTime && now - lastTickTime > 8000) showToast('Welcome back. Check your alarm schedule.');
  lastTickTime = now.getTime();
  if (ringingAlarm || activeSession) return;
  for (const alarm of state.alarms) {
    if (!alarm.enabled) continue;
    const grace = 61_000;
    const due = nextAlarmDate(alarm, new Date(now.getTime() - grace));
    if (!due || due > now || now.getTime() - due.getTime() > grace) continue;
    const slot = `${alarm.id}:${localDateKey(due)}:${alarm.time}`;
    if (markFired(slot)) { showAlarmRing(alarm); break; }
  }
}

function saveAlarm(form) {
  const data = new FormData(form);
  const time = String(data.get('time') || '');
  const exerciseId = String(data.get('exerciseId') || 'pushups');
  const ex = exercise(exerciseId);
  const target = Math.min(ex.unit === 'seconds' ? 600 : ex.unit === 'solved' ? 20 : 500, Math.max(1, Number(data.get('target')) || ex.base));
  const oneTimeAt = selectedDays.length ? '' : String(data.get('oneTimeAt') || '');
  if (!selectedDays.length) {
    const parsed = parseLocalDateTime(oneTimeAt);
    if (!parsed || parsed <= new Date()) { showToast('Choose a future date and time for a one-time alarm.'); return; }
    if (parsed.getHours() !== Number(time.split(':')[0]) || parsed.getMinutes() !== Number(time.split(':')[1])) {
      showToast('The one-time date and wake-up time need to match.');
      return;
    }
  }
  const shareWithPartner = data.get('shareWithPartner') === 'on';
  const completionMode = data.get('completionMode') === 'both' ? 'both' : 'solo';
  if (completionMode === 'both' && (!shareWithPartner || !state.pair)) { showToast('Link your friend and share this alarm before choosing both must finish.'); return; }
  const alarm = { id: shareWithPartner && state.pair ? `pair:${state.pair.id}` : editingAlarmId || id(), time, weekdays: [...selectedDays], oneTimeAt, exerciseId, target, enabled: true, shareWithPartner, completionMode };
  const existingIndex = state.alarms.findIndex(item => item.id === editingAlarmId);
  if (existingIndex >= 0) state.alarms[existingIndex] = alarm; else state.alarms.push(alarm);
  saveState();
  if (shareWithPartner && state.pair) {
    void publishSharedAlarm(state.pair.id, alarm).catch(error => showToast(`Could not sync alarm: ${error.message}`));
  }
  modalRoot.innerHTML = '';
  activeView = 'home';
  render();
  showToast(editingAlarmId ? 'Alarm updated.' : 'Alarm set. Keep WakeBattle open at wake-up time.');
  unlockAudio();
  editingAlarmId = '';
}

function createMissionFromCard(button) {
  startMission(button.dataset.exercise, Number(button.dataset.target));
  unlockAudio();
}

function clickAction(target) {
  const actionButton = target.closest('[data-action]');
  if (!actionButton) return;
  const action = actionButton.dataset.action;
  const alarm = state.alarms.find(item => item.id === actionButton.dataset.id);
  if (action === 'open-alarms') { activeView = 'alarms'; renderAlarmsPage(); }
  else if (action === 'open-alarm-form') openAlarmForm();
  else if (action === 'edit-alarm' && alarm) openAlarmForm(alarm);
  else if (action === 'delete-alarm' && alarm) {
    if (window.confirm(`Delete the ${alarm.time} alarm?`)) { state.alarms = state.alarms.filter(item => item.id !== alarm.id); if (alarm.shareWithPartner && state.pair) void removeSharedAlarm(state.pair.id).catch(error => showToast(`Could not sync alarm deletion: ${error.message}`)); if (ringingAlarm?.id === alarm.id) { stopRingtone(); ringingAlarm = null; ringBannerVisible = false; safeRemove('wakebattle:pending'); modalRoot.innerHTML = ''; } saveState(); renderAlarmsPage(); showToast('Alarm deleted.'); }
  } else if (action === 'toggle-alarm' && alarm) {
    alarm.enabled = actionButton.checked; if (alarm.shareWithPartner && state.pair) void publishSharedAlarm(state.pair.id, alarm).catch(error => showToast(`Could not sync alarm: ${error.message}`)); saveState(); renderAlarmsPage(); showToast(alarm.enabled ? 'Alarm is on.' : 'Alarm is off.');
  } else if (action === 'toggle-day') {
    const day = Number(actionButton.dataset.day);
    selectedDays = selectedDays.includes(day) ? selectedDays.filter(item => item !== day) : [...selectedDays, day];
    actionButton.classList.toggle('is-selected', selectedDays.includes(day));
    actionButton.setAttribute('aria-pressed', String(selectedDays.includes(day)));
    const oneTime = document.querySelector('#oneTimeField');
    if (oneTime) oneTime.hidden = selectedDays.length > 0;
    const dateField = document.querySelector('#oneTimeAt');
    if (dateField) dateField.required = selectedDays.length === 0;
  } else if (action === 'start-mission') createMissionFromCard(actionButton);
  else if (action === 'start-alarm-mission') {
    const selectedAlarm = state.alarms.find(item => item.id === actionButton.dataset.id) || ringingAlarm;
    if (selectedAlarm) { startMission(selectedAlarm.exerciseId, selectedAlarm.target, ringingAlarm?.id === selectedAlarm.id ? selectedAlarm.id : ''); unlockAudio(); }
  } else if (action === 'camera-start') startCamera();
  else if (action === 'camera-stop') pauseCameraSession();
  else if (action === 'camera-to-manual') switchCameraToManual();
  else if (action === 'install-app') void installApp();
  else if (action === 'create-pair') void createPairForDevice();
  else if (action === 'join-pair') void joinPairForDevice();
  else if (action === 'copy-pair' && state.pair) void navigator.clipboard?.writeText(state.pair.id).then(() => showToast('Invite code copied.')).catch(() => showToast(`Invite code: ${state.pair.id}`));
  else if (action === 'leave-pair' && state.pair) {
    if (window.confirm('Unlink this device from the shared WakeBattle pair?')) {
      pairUnsubscribe?.(); pairUnsubscribe = null; state.alarms = state.alarms.filter(item => !item.shareWithPartner); state.pair = null; saveState(); render(); showToast('This device is unlinked.');
    }
  }
  else if (action === 'rep-up') incrementRep(1);
  else if (action === 'rep-down') incrementRep(-1);
  else if (action === 'toggle-hold') activeSession?.started ? pauseHold() : resumeHold();
  else if (action === 'close-session') {
    stopCamera();
    if (activeSession?.alarmId) { clearInterval(sessionInterval); activeSession = null; modalRoot.innerHTML = `<div class="modal-backdrop"><section class="modal alarm-modal" role="alertdialog" aria-modal="true"><div class="ringing-glyph">◷</div><h2>Still your move.</h2><p>The alarm keeps ringing until you complete its challenge.</p><button class="primary-button" data-action="start-alarm-mission" data-id="${escapeHtml(ringingAlarm?.id || '')}">Back to challenge ${svg('arrow')}</button></section></div>`; }
    else { clearInterval(sessionInterval); activeSession = null; modalRoot.innerHTML = ''; }
    reloadWhenAppIsSafe();
  } else if (action === 'finish-success') { modalRoot.innerHTML = ''; activeView = 'home'; render(); reloadWhenAppIsSafe(); }
  else if (action === 'close-modal') closeModal();
  else if (action === 'clear-data') {
    if (window.confirm('Clear all WakeBattle alarms, streaks and challenge history from this browser? This cannot be undone.')) {
      safeRemove(STORAGE_KEY); safeRemove('wakebattle:fired'); safeRemove('wakebattle:pending'); state = readState(); activeView = 'home'; render(); showToast('Your local data has been cleared.');
    }
  } else if (action === 'toggle-alarm') return;
}

function renderAlarmsPage() {
  nav.querySelectorAll('.nav-item').forEach(button => { button.classList.toggle('is-active', false); button.removeAttribute('aria-current'); });
  app.innerHTML = `<section class="page"><div class="page-heading"><div><div class="eyebrow">SET THE TIME. KEEP THE PROMISE.</div><h1>Your wake-up calls.</h1></div><button class="primary-button" data-action="open-alarm-form">${svg('plus')} New alarm</button></div>${renderAlarms()}<div class="build-note"><span class="note-star">◷</span><span>All times follow this device’s local time zone. This browser build checks the schedule in an active tab. It cannot guarantee background ringing after the browser is closed or suspended.</span></div></section>`;
}

document.addEventListener('click', event => { unlockAudio(); clickAction(event.target); });
document.addEventListener('submit', event => {
  if (event.target.id === 'alarmForm') { event.preventDefault(); saveAlarm(event.target); }
  else if (event.target.id === 'profileForm') {
    event.preventDefault();
    const name = new FormData(event.target).get('name');
    state.profile.name = String(name || '').trim().slice(0, 28) || 'Athlete';
    saveState(); render(); showToast('Name saved. Keep building your own standard.');
  } else if (event.target.id === 'mathForm') { event.preventDefault(); checkMathAnswer(event.target); }
});

document.addEventListener('change', event => {
  if (event.target.matches('[data-action="toggle-alarm"]')) {
    const alarm = state.alarms.find(item => item.id === event.target.dataset.id);
    if (alarm) { alarm.enabled = event.target.checked; if (alarm.shareWithPartner && state.pair) void publishSharedAlarm(state.pair.id, alarm).catch(error => showToast(`Could not sync alarm: ${error.message}`)); saveState(); renderAlarmsPage(); showToast(alarm.enabled ? 'Alarm is on.' : 'Alarm is off.'); }
  }
  else if (event.target.matches('[data-action="toggle-sound"]')) { state.settings.sound = event.target.checked; saveState(); if (!state.settings.sound) stopRingtone(); showToast(event.target.checked ? 'Alarm sound enabled.' : 'Alarm sound muted.'); }
  else if (event.target.id === 'alarmExercise') {
    const ex = exercise(event.target.value);
    const targetField = document.querySelector('#alarmTarget');
    const help = document.querySelector('#targetHelp');
    if (targetField) { targetField.value = String(ex.base); targetField.max = String(ex.unit === 'seconds' ? 600 : ex.unit === 'solved' ? 20 : 500); }
    if (help) help.textContent = ex.unit === 'seconds' ? 'Seconds on the plank.' : ex.unit === 'solved' ? 'Correct sums to solve.' : 'Count each rep honestly.';
  }
});

document.addEventListener('input', event => {
  if (event.target.id === 'alarmTime' && !selectedDays.length) {
    const dateField = document.querySelector('#oneTimeAt');
    if (dateField?.value && event.target.value) dateField.value = `${dateField.value.slice(0, 11)}${event.target.value}`;
  } else if (event.target.id === 'oneTimeAt' && event.target.value && !selectedDays.length) {
    const timeField = document.querySelector('#alarmTime');
    if (timeField) timeField.value = event.target.value.slice(11, 16);
  }
});

nav.addEventListener('click', event => {
  const button = event.target.closest('[data-view]');
  if (!button) return;
  activeView = button.dataset.view;
  render();
  app.focus({ preventScroll: true });
});

document.querySelector('#profileShortcut').addEventListener('click', () => { activeView = 'profile'; render(); });
document.querySelector('#dismissNotice').addEventListener('click', () => { safeSet('wakebattle:notice-dismissed', 'yes'); document.querySelector('#browserNotice').hidden = true; });
document.addEventListener('click', event => {
  if (event.target.matches('.modal-backdrop[data-backdrop="alarm"]')) closeModal();
  if (event.target.matches('.modal-backdrop[data-backdrop="session"]') && !activeSession?.alarmId) { stopCamera(); clearInterval(sessionInterval); activeSession = null; modalRoot.innerHTML = ''; }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && activeSession?.mode.startsWith('camera-')) pauseCameraSession();
  else if (document.hidden && activeSession?.mode === 'hold' && activeSession.started) pauseHold();
  else if (!document.hidden) {
    if (activeSession?.cameraState === 'paused') renderSession();
    tick();
    reloadWhenAppIsSafe();
    void serviceWorkerRegistration?.update().catch(() => {});
  }
});

window.addEventListener('pagehide', stopCamera);

window.addEventListener('storage', event => {
  if (event.key === STORAGE_KEY) { state = readState(); render(); }
});

render();
if (state.pair) attachPairSync();
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  deferredInstallPrompt = event;
});
window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  showToast('WakeBattle is ready on your Home Screen.');
  if (activeView === 'profile') renderProfile();
});
try {
  const pendingId = safeGet('wakebattle:pending');
  const pendingAlarm = state.alarms.find(item => item.id === pendingId && item.enabled);
  if (pendingAlarm) showAlarmRing(pendingAlarm);
  else safeRemove('wakebattle:pending');
} catch { /* storage may be disabled; alarms still work during this session */ }
setInterval(tick, 500);
void registerAppUpdates();
