const STORAGE_ALARMS = 'pushclock_alarms_v1';
const STORAGE_HISTORY = 'pushclock_history_v1';
const RING_CIRCUMFERENCE = 2 * Math.PI * 68;

const SENSITIVITY_THRESHOLDS = {
  low: 0.012,
  medium: 0.022,
  high: 0.036
};

const PIXEL_MOTION_THRESHOLDS = {
  low: 7.5,
  medium: 12.5,
  high: 19.0
};

const POSE_CONNECTIONS = [
  [11, 12], // shoulders
  [11, 13], [13, 15], // left arm
  [12, 14], [14, 16], // right arm
  [11, 23], [12, 24], // torso sides
  [23, 24], // hips
  [23, 25], [25, 27], // left leg
  [24, 26], [26, 28]  // right leg
];

const SLIDE_JOKES = [
  'Nice try! You have to dance to turn it off.',
  'Slider disabled. Only dance moves stop this alarm!',
  'Almost! Stand up and move in front of the camera.'
];

const state = {
  alarms: [],
  history: [],
  activeAlarm: null,
  isTestRun: false,
  facingMode: 'user',
  deferredInstallPrompt: null,
  wakeLock: null,
  ringingTimeoutId: null,
  challenge: {
    active: false,
    startTimeMs: 0,
    lastFrameMs: 0,
    duration: 10,
    progressSeconds: 0,
    sensitivity: 'medium',
    energy: 0,
    stream: null,
    rafId: null,
    poseLandmarker: null,
    poseLoadAttempted: false,
    poseReady: false,
    prevLandmarks: null,
    prevGrayFrame: null,
    motionCanvas: null,
    motionCtx: null,
    slideAttemptCount: 0
  }
};

// DOM references
const els = {
  viewHome: document.getElementById('view-home'),
  viewRinging: document.getElementById('view-ringing'),
  viewDance: document.getElementById('view-dance'),
  viewDone: document.getElementById('view-done'),

  liveDate: document.getElementById('live-date'),
  liveTime: document.getElementById('live-time'),
  liveSeconds: document.getElementById('live-seconds'),
  nextAlarmBanner: document.getElementById('next-alarm-banner'),
  wakeLockStatus: document.getElementById('wake-lock-status'),
  alarmList: document.getElementById('alarm-list'),
  alarmCount: document.getElementById('alarm-count'),
  historyList: document.getElementById('history-list'),
  btnClearHistory: document.getElementById('btn-clear-history'),

  btnInstall: document.getElementById('btn-install'),
  btnInstallLabel: document.getElementById('btn-install-label'),
  btnTestAlarm: document.getElementById('btn-test-alarm'),
  btnAddAlarm: document.getElementById('btn-add-alarm'),

  ringingLabel: document.getElementById('ringing-label'),
  ringingTime: document.getElementById('ringing-time'),
  btnStartDancing: document.getElementById('btn-start-dancing'),
  slideTrack: document.getElementById('slide-track'),
  slideThumb: document.getElementById('slide-thumb'),
  slideFeedback: document.getElementById('slide-feedback'),

  danceVideo: document.getElementById('dance-video'),
  danceCanvas: document.getElementById('dance-canvas'),
  trackerModeBadge: document.getElementById('tracker-mode-badge'),
  ringContainer: document.querySelector('.ring-container'),
  danceRingProgress: document.getElementById('dance-ring-progress'),
  danceSeconds: document.getElementById('dance-seconds'),
  danceStatusPill: document.getElementById('dance-status-pill'),
  energyFill: document.getElementById('energy-fill'),
  cameraErrorPanel: document.getElementById('camera-error-panel'),
  cameraErrorMsg: document.getElementById('camera-error-msg'),
  btnRetryCamera: document.getElementById('btn-retry-camera'),
  btnSimulateMove: document.getElementById('btn-simulate-move'),
  btnFlipCamera: document.getElementById('btn-flip-camera'),
  btnCancelTest: document.getElementById('btn-cancel-test'),

  doneDanceStat: document.getElementById('done-dance-stat'),
  doneTimeTaken: document.getElementById('done-time-taken'),
  btnContinue: document.getElementById('btn-continue'),

  modalAlarm: document.getElementById('modal-alarm'),
  modalAlarmTitle: document.getElementById('modal-alarm-title'),
  btnCloseAlarmModal: document.getElementById('btn-close-alarm-modal'),
  btnCancelAlarm: document.getElementById('btn-cancel-alarm'),
  alarmForm: document.getElementById('alarm-form'),
  inputAlarmId: document.getElementById('input-alarm-id'),
  inputTime: document.getElementById('input-time'),
  inputLabel: document.getElementById('input-label'),
  inputDuration: document.getElementById('input-duration'),
  inputSensitivity: document.getElementById('input-sensitivity'),
  inputTone: document.getElementById('input-tone'),
  btnPreviewTone: document.getElementById('btn-preview-tone'),

  modalInstallGuide: document.getElementById('modal-install-guide'),
  btnCloseInstallModal: document.getElementById('btn-close-install-modal'),
  btnTriggerNativeInstall: document.getElementById('btn-trigger-native-install'),
  btnOkInstall: document.getElementById('btn-ok-install'),
  installStatusText: document.getElementById('install-status-text')
};

// Web Audio synthesizer for offline-ready alarm sounds
class AlarmAudio {
  constructor() {
    this.ctx = null;
    this.timer = null;
    this.previewTimer = null;
    this.isPlaying = false;
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playBeep(freq, duration, type = 'square', gainValue = 0.22, delay = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(gainValue, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(start);
    osc.stop(start + duration + 0.02);
  }

  playPattern(tone) {
    if (tone === 'siren') {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const now = ctx.currentTime;
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.linearRampToValueAtTime(980, now + 0.42);
      osc.frequency.linearRampToValueAtTime(520, now + 0.84);
      gain.gain.setValueAtTime(0.16, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.88);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.9);
      return;
    }

    if (tone === 'arcade') {
      this.playBeep(523.25, 0.12, 'square', 0.18, 0);
      this.playBeep(659.25, 0.12, 'square', 0.18, 0.14);
      this.playBeep(783.99, 0.12, 'square', 0.18, 0.28);
      this.playBeep(1046.5, 0.24, 'square', 0.2, 0.42);
      return;
    }

    if (tone === 'chaos') {
      this.playBeep(880, 0.1, 'triangle', 0.24, 0);
      this.playBeep(1174.66, 0.1, 'triangle', 0.24, 0.11);
      this.playBeep(987.77, 0.1, 'triangle', 0.24, 0.22);
      this.playBeep(1318.51, 0.16, 'triangle', 0.25, 0.33);
      return;
    }

    // classic
    this.playBeep(880, 0.14, 'square', 0.2, 0);
    this.playBeep(880, 0.14, 'square', 0.2, 0.2);
    this.playBeep(880, 0.14, 'square', 0.2, 0.4);
  }

  start(tone = 'classic') {
    this.stop();
    this.isPlaying = true;
    this.playPattern(tone);
    this.timer = setInterval(() => {
      if (this.isPlaying) {
        this.playPattern(tone);
      }
    }, 1050);
  }

  preview(tone = 'classic') {
    if (this.previewTimer) clearTimeout(this.previewTimer);
    this.playPattern(tone);
    this.previewTimer = setTimeout(() => {
      this.previewTimer = null;
    }, 1200);
  }

  playSuccessChime() {
    this.playBeep(523.25, 0.16, 'sine', 0.22, 0);
    this.playBeep(659.25, 0.16, 'sine', 0.22, 0.13);
    this.playBeep(783.99, 0.32, 'sine', 0.25, 0.26);
  }

  stop() {
    this.isPlaying = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

const alarmAudio = new AlarmAudio();

// Initialization
function init() {
  loadData();
  registerServiceWorker();
  setupInstallPrompt();
  bindEvents();
  setupSlideToStopDecoy();
  renderAlarms();
  renderHistory();
  updateClock();
  setInterval(updateClock, 500);
  updateWakeLock();
}

function loadData() {
  try {
    const savedAlarms = JSON.parse(localStorage.getItem(STORAGE_ALARMS));
    if (Array.isArray(savedAlarms)) {
      state.alarms = savedAlarms;
    } else {
      state.alarms = [
        {
          id: createId(),
          time: '06:52',
          label: 'Morning Wake Up',
          duration: 10,
          sensitivity: 'medium',
          tone: 'classic',
          enabled: false,
          lastTriggeredKey: ''
        }
      ];
      saveAlarms();
    }
  } catch {
    state.alarms = [];
  }

  try {
    const savedHistory = JSON.parse(localStorage.getItem(STORAGE_HISTORY));
    state.history = Array.isArray(savedHistory) ? savedHistory : [];
  } catch {
    state.history = [];
  }
}

function saveAlarms() {
  localStorage.setItem(STORAGE_ALARMS, JSON.stringify(state.alarms));
}

function saveHistory() {
  localStorage.setItem(STORAGE_HISTORY, JSON.stringify(state.history.slice(0, 12)));
}

function createId() {
  return Math.random().toString(36).slice(2, 10);
}

// Service Worker & PWA Install
function registerServiceWorker() {
  if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
}

function setupInstallPrompt() {
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;

  if (isStandalone) {
    els.btnInstallLabel.textContent = 'App Installed';
    els.btnInstall.disabled = true;
  }

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    state.deferredInstallPrompt = event;
    els.btnInstallLabel.textContent = 'Install App';
    els.btnInstall.disabled = false;
    els.btnTriggerNativeInstall.hidden = false;
  });

  window.addEventListener('appinstalled', () => {
    state.deferredInstallPrompt = null;
    els.btnInstallLabel.textContent = 'App Installed';
    els.btnInstall.disabled = true;
    els.btnTriggerNativeInstall.hidden = true;
    closeModal(els.modalInstallGuide);
  });
}

async function triggerInstall() {
  if (state.deferredInstallPrompt) {
    state.deferredInstallPrompt.prompt();
    const choice = await state.deferredInstallPrompt.userChoice;
    if (choice && choice.outcome === 'accepted') {
      state.deferredInstallPrompt = null;
    }
    return;
  }
  openModal(els.modalInstallGuide);
}

// Wake Lock keeps screen awake while an alarm is armed or active
async function updateWakeLock() {
  const shouldHold =
    state.alarms.some((a) => a.enabled) ||
    state.activeAlarm !== null;

  if (!('wakeLock' in navigator)) {
    els.wakeLockStatus.hidden = true;
    return;
  }

  if (shouldHold && !state.wakeLock && document.visibilityState === 'visible') {
    try {
      state.wakeLock = await navigator.wakeLock.request('screen');
      els.wakeLockStatus.hidden = false;
      state.wakeLock.addEventListener('release', () => {
        state.wakeLock = null;
        els.wakeLockStatus.hidden = true;
      });
    } catch {
      els.wakeLockStatus.hidden = true;
    }
  } else if (!shouldHold && state.wakeLock) {
    try {
      await state.wakeLock.release();
    } catch {}
    state.wakeLock = null;
    els.wakeLockStatus.hidden = true;
  }
}

// Clock & Scheduler
function updateClock() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');

  els.liveTime.textContent = `${hh}:${mm}`;
  els.liveSeconds.textContent = `:${ss}`;
  els.liveDate.textContent = now.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric'
  });

  if (state.activeAlarm && !els.viewRinging.hidden) {
    els.ringingTime.textContent = `${hh}:${mm}`;
  }

  updateNextAlarmBanner(now);
  checkScheduledAlarms(now, `${hh}:${mm}`);
}

function updateNextAlarmBanner(now) {
  const enabledAlarms = state.alarms.filter((a) => a.enabled);
  if (enabledAlarms.length === 0) {
    els.nextAlarmBanner.textContent = 'No active alarm scheduled';
    els.nextAlarmBanner.classList.remove('is-armed');
    return;
  }

  let minDiffMinutes = Infinity;
  let nextAlarm = null;

  for (const alarm of enabledAlarms) {
    const [ah, am] = alarm.time.split(':').map(Number);
    const target = new Date(now);
    target.setHours(ah, am, 0, 0);
    if (target <= now) {
      target.setDate(target.getDate() + 1);
    }
    const diffMins = Math.ceil((target - now) / 60000);
    if (diffMins < minDiffMinutes) {
      minDiffMinutes = diffMins;
      nextAlarm = alarm;
    }
  }

  const hrs = Math.floor(minDiffMinutes / 60);
  const mins = minDiffMinutes % 60;
  const countdown = hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
  els.nextAlarmBanner.textContent = `Next: ${nextAlarm.time} (in ${countdown})`;
  els.nextAlarmBanner.classList.add('is-armed');
}

function checkScheduledAlarms(now, currentHHMM) {
  if (state.activeAlarm) return;
  const dateKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()} ${currentHHMM}`;

  for (const alarm of state.alarms) {
    if (alarm.enabled && alarm.time === currentHHMM && alarm.lastTriggeredKey !== dateKey) {
      alarm.lastTriggeredKey = dateKey;
      saveAlarms();
      triggerAlarm(alarm, false);
      break;
    }
  }
}

// Rendering Alarms & History
function renderAlarms() {
  els.alarmCount.textContent = `${state.alarms.length} set`;
  els.alarmList.innerHTML = '';

  if (state.alarms.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'No alarms yet. Tap "+ New Alarm" or "Test Alarm Now" to try the dance challenge.';
    els.alarmList.appendChild(empty);
    return;
  }

  const sorted = [...state.alarms].sort((a, b) => a.time.localeCompare(b.time));
  for (const alarm of sorted) {
    const card = document.createElement('article');
    card.className = `alarm-card${alarm.enabled ? '' : ' is-disabled'}`;

    const info = document.createElement('div');
    info.className = 'alarm-info';

    const timeBtn = document.createElement('button');
    timeBtn.type = 'button';
    timeBtn.className = 'alarm-time-btn';
    timeBtn.textContent = alarm.time;
    timeBtn.setAttribute('aria-label', `Edit ${alarm.time} alarm`);
    timeBtn.addEventListener('click', () => openAlarmModal(alarm));

    const meta = document.createElement('div');
    meta.className = 'alarm-meta';
    meta.textContent = `${alarm.label} • ${alarm.duration}s dance`;

    info.append(timeBtn, meta);

    const controls = document.createElement('div');
    controls.className = 'alarm-controls';

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-icon-subtle';
    delBtn.setAttribute('aria-label', `Delete ${alarm.time} alarm`);
    delBtn.innerHTML = '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M5.5 6.5h9l-.7 9.5a1.2 1.2 0 0 1-1.2 1.1H7.4a1.2 1.2 0 0 1-1.2-1.1L5.5 6.5Zm2.8-2.8h3.4l.6 1.3H7.7l.6-1.3ZM4 5.2h12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>';
    delBtn.addEventListener('click', () => deleteAlarm(alarm.id));

    const switchLabel = document.createElement('label');
    switchLabel.className = 'switch';
    switchLabel.setAttribute('aria-label', `Enable ${alarm.time} alarm`);

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = alarm.enabled;
    checkbox.addEventListener('change', () => {
      alarmAudio.ensureContext();
      alarm.enabled = checkbox.checked;
      saveAlarms();
      renderAlarms();
      updateWakeLock();
      updateClock();
    });

    const track = document.createElement('span');
    track.className = 'switch-track';
    track.setAttribute('aria-hidden', 'true');

    switchLabel.append(checkbox, track);
    controls.append(delBtn, switchLabel);
    card.append(info, controls);
    els.alarmList.appendChild(card);
  }
}

function renderHistory() {
  els.historyList.innerHTML = '';
  els.btnClearHistory.hidden = state.history.length === 0;

  if (state.history.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'Complete a dance challenge to log your wake-up time here.';
    els.historyList.appendChild(empty);
    return;
  }

  for (const item of state.history) {
    const row = document.createElement('div');
    row.className = 'history-row';

    const left = document.createElement('div');
    left.className = 'history-left';

    const title = document.createElement('span');
    title.className = 'history-title';
    title.textContent = item.label || 'Alarm';

    const date = document.createElement('span');
    date.className = 'history-date';
    date.textContent = new Date(item.completedAt).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });

    left.append(title, date);

    const stats = document.createElement('span');
    stats.className = 'history-stats';
    stats.textContent = `${item.danceSeconds}s dance in ${formatDuration(item.timeTakenSeconds)}`;

    row.append(left, stats);
    els.historyList.appendChild(row);
  }
}

function deleteAlarm(id) {
  state.alarms = state.alarms.filter((a) => a.id !== id);
  saveAlarms();
  renderAlarms();
  updateWakeLock();
  updateClock();
}

// Modals
function openAlarmModal(alarm = null) {
  if (alarm) {
    els.modalAlarmTitle.textContent = 'Edit Alarm';
    els.inputAlarmId.value = alarm.id;
    els.inputTime.value = alarm.time;
    els.inputLabel.value = alarm.label;
    els.inputDuration.value = String(alarm.duration);
    els.inputSensitivity.value = alarm.sensitivity;
    els.inputTone.value = alarm.tone;
  } else {
    const now = new Date();
    now.setMinutes(now.getMinutes() + 1);
    const defaultTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    els.modalAlarmTitle.textContent = 'New Alarm';
    els.inputAlarmId.value = '';
    els.inputTime.value = defaultTime;
    els.inputLabel.value = 'Wake Up';
    els.inputDuration.value = '10';
    els.inputSensitivity.value = 'medium';
    els.inputTone.value = 'classic';
  }
  openModal(els.modalAlarm);
  els.inputTime.focus();
}

function openModal(backdrop) {
  backdrop.hidden = false;
}

function closeModal(backdrop) {
  backdrop.hidden = true;
}

// View Transitions
function showView(viewEl) {
  els.viewHome.hidden = viewEl !== els.viewHome;
  els.viewRinging.hidden = viewEl !== els.viewRinging;
  els.viewDance.hidden = viewEl !== els.viewDance;
  els.viewDone.hidden = viewEl !== els.viewDone;
}

function triggerAlarm(alarm, isTest) {
  state.activeAlarm = alarm;
  state.isTestRun = isTest;
  state.challenge.slideAttemptCount = 0;

  const now = new Date();
  els.ringingTime.textContent = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  els.ringingLabel.textContent = isTest ? `${alarm.label} (Test)` : alarm.label;
  els.slideFeedback.textContent = '';

  showView(els.viewRinging);
  alarmAudio.start(alarm.tone || 'classic');
  updateWakeLock();
}

// Decoy "slide to stop" interaction
function setupSlideToStopDecoy() {
  let dragging = false;
  let startX = 0;
  let maxSlide = 0;
  let currentX = 0;

  const onMove = (clientX) => {
    if (!dragging) return;
    currentX = Math.max(0, Math.min(maxSlide, clientX - startX));
    els.slideThumb.style.transform = `translateX(${currentX}px)`;
  };

  const onEnd = () => {
    if (!dragging) return;
    dragging = false;
    els.slideThumb.classList.remove('is-dragging');
    els.slideThumb.style.transform = 'translateX(0px)';

    if (currentX > maxSlide * 0.35) {
      const msg = SLIDE_JOKES[state.challenge.slideAttemptCount % SLIDE_JOKES.length];
      state.challenge.slideAttemptCount += 1;
      els.slideFeedback.textContent = msg;
    }
    currentX = 0;
  };

  els.slideThumb.addEventListener('pointerdown', (e) => {
    alarmAudio.ensureContext();
    dragging = true;
    startX = e.clientX;
    maxSlide = Math.max(40, els.slideTrack.clientWidth - els.slideThumb.clientWidth - 10);
    els.slideThumb.classList.add('is-dragging');
    els.slideThumb.setPointerCapture(e.pointerId);
  });

  els.slideThumb.addEventListener('pointermove', (e) => onMove(e.clientX));
  els.slideThumb.addEventListener('pointerup', onEnd);
  els.slideThumb.addEventListener('pointercancel', onEnd);
  els.slideThumb.addEventListener('click', () => {
    if (currentX === 0) {
      els.slideFeedback.textContent = SLIDE_JOKES[0];
    }
  });
}

// Dance Challenge & Pose Estimation
async function startDanceChallenge() {
  const alarm = state.activeAlarm || { duration: 10, sensitivity: 'medium', label: 'Wake Up' };
  const ch = state.challenge;

  ch.active = true;
  ch.duration = Number(alarm.duration) || 10;
  ch.sensitivity = alarm.sensitivity || 'medium';
  ch.progressSeconds = 0;
  ch.energy = 0;
  ch.startTimeMs = performance.now();
  ch.lastFrameMs = ch.startTimeMs;
  ch.prevLandmarks = null;
  ch.prevGrayFrame = null;

  els.btnCancelTest.hidden = !state.isTestRun;
  els.cameraErrorPanel.hidden = true;
  updateRingUI();
  showView(els.viewDance);

  await startCameraStream();
  loadMediaPipePoseInBackground();

  if (ch.rafId) cancelAnimationFrame(ch.rafId);
  ch.rafId = requestAnimationFrame(danceLoop);
}

async function startCameraStream() {
  stopCameraStream();
  const ch = state.challenge;
  els.trackerModeBadge.textContent = ch.poseReady ? 'Pose Skeleton' : 'Starting camera...';

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showCameraError('Your browser does not support camera access.');
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: state.facingMode,
        width: { ideal: 640 },
        height: { ideal: 480 }
      },
      audio: false
    });
    ch.stream = stream;
    els.danceVideo.srcObject = stream;
    await els.danceVideo.play();
    els.cameraErrorPanel.hidden = true;
    els.trackerModeBadge.textContent = ch.poseReady ? 'Pose Skeleton' : 'Motion Tracker';
  } catch (err) {
    showCameraError(
      err && err.name === 'NotAllowedError'
        ? 'Camera permission was denied. Allow access or use No-Camera tap mode.'
        : 'No camera detected. Retry or use No-Camera tap mode below.'
    );
  }
}

function stopCameraStream() {
  if (state.challenge.stream) {
    for (const track of state.challenge.stream.getTracks()) {
      track.stop();
    }
    state.challenge.stream = null;
  }
  els.danceVideo.srcObject = null;
}

function showCameraError(message) {
  els.cameraErrorMsg.textContent = message;
  els.cameraErrorPanel.hidden = false;
  els.trackerModeBadge.textContent = 'Camera Off';
}

async function loadMediaPipePoseInBackground() {
  const ch = state.challenge;
  if (ch.poseLoadAttempted) return;
  ch.poseLoadAttempted = true;

  try {
    const vision = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs');
    const filesetResolver = await vision.FilesetResolver.forVisionTasks(
      'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm'
    );
    ch.poseLandmarker = await vision.PoseLandmarker.createFromOptions(filesetResolver, {
      baseOptions: {
        modelAssetPath:
          'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
        delegate: 'GPU'
      },
      runningMode: 'VIDEO',
      numPoses: 1
    });
    ch.poseReady = true;
    if (ch.active && ch.stream) {
      els.trackerModeBadge.textContent = 'Pose Skeleton';
    }
  } catch {
    ch.poseReady = false;
    if (ch.active && ch.stream) {
      els.trackerModeBadge.textContent = 'Motion Tracker';
    }
  }
}

function danceLoop(now) {
  const ch = state.challenge;
  if (!ch.active) return;

  const dt = Math.min(0.1, (now - ch.lastFrameMs) / 1000);
  ch.lastFrameMs = now;

  const video = els.danceVideo;
  const canvas = els.danceCanvas;
  const ctx = canvas.getContext('2d');

  if (canvas.width !== canvas.clientWidth || canvas.height !== canvas.clientHeight) {
    canvas.width = canvas.clientWidth || 480;
    canvas.height = canvas.clientHeight || 800;
  }

  let frameEnergy = 0;
  let detectedLandmarks = null;

  if (ch.stream && video.readyState >= 2 && video.videoWidth > 0) {
    drawVideoCover(ctx, video, canvas.width, canvas.height, state.facingMode === 'user');

    if (ch.poseReady && ch.poseLandmarker) {
      try {
        const result = ch.poseLandmarker.detectForVideo(video, now);
        if (result.landmarks && result.landmarks.length > 0) {
          detectedLandmarks = result.landmarks[0];
          frameEnergy = computePoseEnergy(detectedLandmarks, ch.prevLandmarks);
          ch.prevLandmarks = detectedLandmarks.map((pt) => ({ x: pt.x, y: pt.y, visibility: pt.visibility }));
          drawSkeleton(ctx, detectedLandmarks, video, canvas, state.facingMode === 'user');
        } else {
          ch.prevLandmarks = null;
        }
      } catch {
        frameEnergy = computePixelMotion(video);
      }
    } else {
      frameEnergy = computePixelMotion(video);
    }
  } else {
    ctx.fillStyle = '#07080D';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  // Smooth energy so brief pauses between beats feel natural
  ch.energy = Math.max(ch.energy * 0.84, frameEnergy);
  const threshold = ch.poseReady
    ? SENSITIVITY_THRESHOLDS[ch.sensitivity]
    : PIXEL_MOTION_THRESHOLDS[ch.sensitivity];

  const isMoving = ch.energy >= threshold;
  if (isMoving) {
    ch.progressSeconds = Math.min(ch.duration, ch.progressSeconds + dt);
  }

  const energyPct = Math.min(100, Math.round((ch.energy / (threshold * 2.2)) * 100));
  els.energyFill.style.width = `${energyPct}%`;
  updateDancePrompt(isMoving);
  updateRingUI();

  if (ch.progressSeconds >= ch.duration) {
    completeDanceChallenge();
    return;
  }

  ch.rafId = requestAnimationFrame(danceLoop);
}

function drawVideoCover(ctx, video, cw, ch, mirror) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const scale = Math.max(cw / vw, ch / vh);
  const drawW = vw * scale;
  const drawH = vh * scale;
  const offsetX = (cw - drawW) / 2;
  const offsetY = (ch - drawH) / 2;

  ctx.save();
  if (mirror) {
    ctx.translate(cw, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(video, offsetX, offsetY, drawW, drawH);
  ctx.restore();

  // Subtle top/bottom vignette for HUD legibility
  const grad = ctx.createLinearGradient(0, 0, 0, ch);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.45)');
  grad.addColorStop(0.3, 'rgba(0, 0, 0, 0.08)');
  grad.addColorStop(0.75, 'rgba(0, 0, 0, 0.08)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0.5)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, cw, ch);
}

function drawSkeleton(ctx, landmarks, video, canvas, mirror) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const cw = canvas.width;
  const ch = canvas.height;
  const scale = Math.max(cw / vw, ch / vh);
  const drawW = vw * scale;
  const drawH = vh * scale;
  const offsetX = (cw - drawW) / 2;
  const offsetY = (ch - drawH) / 2;

  const toCanvas = (pt) => {
    const rawX = mirror ? 1 - pt.x : pt.x;
    return {
      x: offsetX + rawX * drawW,
      y: offsetY + pt.y * drawH,
      vis: pt.visibility ?? 1
    };
  };

  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const [a, b] of POSE_CONNECTIONS) {
    const p1 = toCanvas(landmarks[a]);
    const p2 = toCanvas(landmarks[b]);
    if (p1.vis > 0.35 && p2.vis > 0.35) {
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
    }
  }

  // Head circle from nose + shoulder distance
  const nose = toCanvas(landmarks[0]);
  const lShoulder = toCanvas(landmarks[11]);
  const rShoulder = toCanvas(landmarks[12]);
  if (nose.vis > 0.4) {
    const shoulderSpan = Math.hypot(lShoulder.x - rShoulder.x, lShoulder.y - rShoulder.y);
    const headRadius = Math.max(14, Math.min(34, shoulderSpan * 0.28));
    ctx.beginPath();
    ctx.arc(nose.x, nose.y, headRadius, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Joint dots
  ctx.fillStyle = '#22C55E';
  const joints = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
  for (const idx of joints) {
    const pt = toCanvas(landmarks[idx]);
    if (pt.vis > 0.35) {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function computePoseEnergy(curr, prev) {
  if (!prev) return 0;
  const trackedIndices = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26];
  let total = 0;
  let count = 0;

  for (const i of trackedIndices) {
    if ((curr[i].visibility ?? 1) > 0.35 && (prev[i].visibility ?? 1) > 0.35) {
      total += Math.hypot(curr[i].x - prev[i].x, curr[i].y - prev[i].y);
      count += 1;
    }
  }
  return count > 0 ? total / count : 0;
}

function computePixelMotion(video) {
  const ch = state.challenge;
  if (!ch.motionCanvas) {
    ch.motionCanvas = document.createElement('canvas');
    ch.motionCanvas.width = 64;
    ch.motionCanvas.height = 48;
    ch.motionCtx = ch.motionCanvas.getContext('2d', { willReadFrequently: true });
  }

  ch.motionCtx.drawImage(video, 0, 0, 64, 48);
  const data = ch.motionCtx.getImageData(0, 0, 64, 48).data;
  const gray = new Uint8Array(64 * 48);
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    gray[p] = (data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11) | 0;
  }

  let diffSum = 0;
  if (ch.prevGrayFrame) {
    for (let p = 0; p < gray.length; p += 1) {
      diffSum += Math.abs(gray[p] - ch.prevGrayFrame[p]);
    }
  }
  ch.prevGrayFrame = gray;
  return diffSum / gray.length;
}

function updateDancePrompt(isMoving) {
  if (isMoving) {
    els.danceStatusPill.textContent = 'Keep dancing!';
    els.danceStatusPill.classList.add('is-moving');
  } else {
    els.danceStatusPill.textContent = 'Move more to fill the ring!';
    els.danceStatusPill.classList.remove('is-moving');
  }
}

function updateRingUI() {
  const ch = state.challenge;
  const pct = Math.min(1, ch.progressSeconds / ch.duration);
  const remaining = Math.max(0, Math.ceil(ch.duration - ch.progressSeconds));

  els.danceRingProgress.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - pct));
  els.danceSeconds.textContent = String(remaining);
  els.ringContainer.setAttribute('aria-valuenow', String(Math.round(pct * 100)));
}

function stopDanceChallenge() {
  const ch = state.challenge;
  ch.active = false;
  if (ch.rafId) {
    cancelAnimationFrame(ch.rafId);
    ch.rafId = null;
  }
  stopCameraStream();
}

function completeDanceChallenge() {
  const ch = state.challenge;
  const elapsedSeconds = Math.max(1, Math.round((performance.now() - ch.startTimeMs) / 1000));
  const danceSeconds = ch.duration;
  const label = state.activeAlarm ? state.activeAlarm.label : 'Alarm';

  stopDanceChallenge();
  alarmAudio.stop();
  alarmAudio.playSuccessChime();

  els.doneDanceStat.textContent = `${danceSeconds}s`;
  els.doneTimeTaken.textContent = formatDuration(elapsedSeconds);

  state.history.unshift({
    id: createId(),
    label,
    danceSeconds,
    timeTakenSeconds: elapsedSeconds,
    completedAt: new Date().toISOString()
  });
  saveHistory();
  renderHistory();

  state.activeAlarm = null;
  showView(els.viewDone);
  updateWakeLock();
}

function formatDuration(totalSeconds) {
  const mins = Math.floor(totalSeconds / 60);
  const secs = String(totalSeconds % 60).padStart(2, '0');
  return `${mins}:${secs}s`;
}

// Event Bindings
function bindEvents() {
  els.btnInstall.addEventListener('click', triggerInstall);
  els.btnTriggerNativeInstall.addEventListener('click', triggerInstall);
  els.btnCloseInstallModal.addEventListener('click', () => closeModal(els.modalInstallGuide));
  els.btnOkInstall.addEventListener('click', () => closeModal(els.modalInstallGuide));

  els.btnTestAlarm.addEventListener('click', () => {
    alarmAudio.ensureContext();
    const first = state.alarms[0];
    const demoAlarm = first
      ? { ...first }
      : { id: 'demo', time: '06:52', label: 'Wake Up', duration: 10, sensitivity: 'medium', tone: 'classic' };
    triggerAlarm(demoAlarm, true);
  });

  els.btnAddAlarm.addEventListener('click', () => openAlarmModal(null));
  els.btnCloseAlarmModal.addEventListener('click', () => closeModal(els.modalAlarm));
  els.btnCancelAlarm.addEventListener('click', () => closeModal(els.modalAlarm));

  els.btnPreviewTone.addEventListener('click', () => {
    alarmAudio.preview(els.inputTone.value);
  });

  els.alarmForm.addEventListener('submit', (e) => {
    e.preventDefault();
    alarmAudio.ensureContext();

    const id = els.inputAlarmId.value;
    const payload = {
      id: id || createId(),
      time: els.inputTime.value,
      label: els.inputLabel.value.trim() || 'Wake Up',
      duration: Number(els.inputDuration.value) || 10,
      sensitivity: els.inputSensitivity.value || 'medium',
      tone: els.inputTone.value || 'classic',
      enabled: true,
      lastTriggeredKey: ''
    };

    const existingIdx = state.alarms.findIndex((a) => a.id === id);
    if (existingIdx >= 0) {
      state.alarms[existingIdx] = payload;
    } else {
      state.alarms.push(payload);
    }

    saveAlarms();
    renderAlarms();
    updateWakeLock();
    updateClock();
    closeModal(els.modalAlarm);
  });

  els.btnClearHistory.addEventListener('click', () => {
    state.history = [];
    saveHistory();
    renderHistory();
  });

  els.btnStartDancing.addEventListener('click', () => {
    alarmAudio.ensureContext();
    startDanceChallenge();
  });

  els.btnFlipCamera.addEventListener('click', async () => {
    state.facingMode = state.facingMode === 'user' ? 'environment' : 'user';
    state.challenge.prevLandmarks = null;
    state.challenge.prevGrayFrame = null;
    await startCameraStream();
  });

  els.btnRetryCamera.addEventListener('click', () => {
    startCameraStream();
  });

  // Fallback for devices without a camera: tap repeatedly to simulate movement energy
  els.btnSimulateMove.addEventListener('click', () => {
    const ch = state.challenge;
    if (!ch.active) return;
    const threshold = ch.poseReady
      ? SENSITIVITY_THRESHOLDS[ch.sensitivity]
      : PIXEL_MOTION_THRESHOLDS[ch.sensitivity];
    ch.energy = threshold * 2.1;
  });

  els.btnCancelTest.addEventListener('click', () => {
    stopDanceChallenge();
    alarmAudio.stop();
    state.activeAlarm = null;
    showView(els.viewHome);
    updateWakeLock();
  });

  els.btnContinue.addEventListener('click', () => {
    showView(els.viewHome);
  });

  // Close open modals with Escape or backdrop click
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!els.modalAlarm.hidden) closeModal(els.modalAlarm);
      if (!els.modalInstallGuide.hidden) closeModal(els.modalInstallGuide);
    }
  });

  [els.modalAlarm, els.modalInstallGuide].forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal(backdrop);
    });
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      updateWakeLock();
    }
  });
}

init();
