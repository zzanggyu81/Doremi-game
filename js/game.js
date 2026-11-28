/* 도레미 음정 게임 — 메인 로직 & 렌더링 (HTML5 Canvas, 의존성 없음) */
(function () {
  'use strict';

  var P = window.DoremiPitch;
  var AU = window.DoremiAudio;
  var TAU = Math.PI * 2;

  /* ---------------- 설정값 ---------------- */
  var RANGES = {
    low: { key: 'low', name: '저음', low: 48, high: 60, hint: 'C3~C4' },
    mid: { key: 'mid', name: '중음', low: 55, high: 67, hint: 'G3~G4' },
    high: { key: 'high', name: '고음', low: 60, high: 72, hint: 'C4~C5' }
  };
  var DIFFS = {
    easy: { key: 'easy', name: '여유', speed: 172, gap: 214, spacing: 366 },
    normal: { key: 'normal', name: '보통', speed: 210, gap: 170, spacing: 332 },
    hard: { key: 'hard', name: '도전', speed: 256, gap: 138, spacing: 306 }
  };

  var DEFAULT_SETTINGS = { mode: 'mic', rangeKey: 'low', diffKey: 'normal', guide: true, bgm: true };
  var STORE_KEY = 'doremi.settings.v1';
  var BEST_KEY = 'doremi.best.v1';

  /* ---------------- DOM ---------------- */
  var app = document.getElementById('app');
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var el = {
    hud: document.getElementById('hud'),
    score: document.getElementById('score'),
    combo: document.getElementById('combo'),
    comboLine: document.getElementById('combo-line'),
    nowNote: document.getElementById('now-note'),
    nowNoteName: document.getElementById('now-note-name'),
    hint: document.getElementById('hint'),
    startScreen: document.getElementById('screen-start'),
    overScreen: document.getElementById('screen-over'),
    pauseScreen: document.getElementById('screen-pause'),
    modeChips: document.getElementById('mode-chips'),
    rangeChips: document.getElementById('range-chips'),
    diffChips: document.getElementById('diff-chips'),
    guideToggle: document.getElementById('guide-toggle'),
    bgmToggle: document.getElementById('bgm-toggle'),
    bestStart: document.getElementById('best-start'),
    btnStart: document.getElementById('btn-start'),
    startMsg: document.getElementById('start-msg'),
    finalScore: document.getElementById('final-score'),
    finalBest: document.getElementById('over-sub'),
    stPass: document.getElementById('st-pass'),
    stPerfect: document.getElementById('st-perfect'),
    stCombo: document.getElementById('st-combo'),
    finalTip: document.getElementById('final-tip'),
    overEmoji: document.getElementById('over-emoji'),
    btnAgain: document.getElementById('btn-again'),
    btnHome: document.getElementById('btn-home'),
    btnPause: document.getElementById('btn-pause'),
    btnMute: document.getElementById('btn-mute'),
    btnBgm: document.getElementById('btn-bgm'),
    btnResume: document.getElementById('btn-resume'),
    btnQuit: document.getElementById('btn-quit'),
    pauseSub: document.getElementById('pause-sub')
  };

  /* ---------------- 상태 ---------------- */
  var W = 0, H = 0, S = 1, PF = { top: 0, bottom: 0, h: 0 };
  var settings = loadSettings();
  var best = loadBest();

  var state = {
    phase: 'start', // start | countdown | playing | paused | over
    mode: settings.mode,
    rangeKey: settings.rangeKey,
    diffKey: settings.diffKey,
    guide: settings.guide,
    bgm: settings.bgm,
    score: 0,
    combo: 0,
    maxCombo: 0,
    passes: 0,
    perfects: 0,
    obstacles: [],
    particles: [],
    floats: [],
    dust: [],
    ballX: 0,
    ball: { y: 0, targetY: 0, r: 16, face: 'idle', faceT: 0 },
    pointer: { active: false, y: 0 },
    countdown: 0,
    spawnAcc: 0,
    roundTime: 0,
    scaleIdx: 4,
    shake: 0,
    flash: 0,
    time: 0,
    prev: 0,
    hintT: 0,
    hintMsg: '',
    silenceT: 0,
    lastPerfectT: -9,
    startedAt: 0
  };

  /* ---------------- 저장 ---------------- */
  function loadSettings() {
    var s = Object.assign({}, DEFAULT_SETTINGS);
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        var o = JSON.parse(raw);
        if (o && typeof o === 'object') {
          if (o.mode === 'mic' || o.mode === 'touch') s.mode = o.mode;
          if (RANGES[o.rangeKey]) s.rangeKey = o.rangeKey;
          if (DIFFS[o.diffKey]) s.diffKey = o.diffKey;
          if (typeof o.guide === 'boolean') s.guide = o.guide;
          if (typeof o.bgm === 'boolean') s.bgm = o.bgm;
        }
      }
    } catch (e) {}
    return s;
  }
  function saveSettings() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        mode: state.mode, rangeKey: state.rangeKey, diffKey: state.diffKey, guide: state.guide, bgm: state.bgm
      }));
    } catch (e) {}
  }
  function loadBest() {
    var v = 0;
    try { v = parseInt(localStorage.getItem(BEST_KEY) || '0', 10) || 0; } catch (e) {}
    return v;
  }
  function saveBest(v) {
    best = Math.max(best, v);
    try { localStorage.setItem(BEST_KEY, String(best)); } catch (e) {}
  }

  /* ---------------- 레이아웃 ---------------- */
  function layout() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    W = Math.max(1, app.clientWidth);
    H = Math.max(1, app.clientHeight);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    S = P.clamp(H / 844, 0.7, 1.6);
    PF.top = Math.max(64, 78 * S);
    PF.bottom = H - Math.max(30, 44 * S);
    PF.h = Math.max(120, PF.bottom - PF.top);
    state.ballX = P.clamp(W * 0.23, 58, 108);
    state.ball.r = 17 * S;
    if (!state.startedAt) {
      state.ball.y = PF.top + PF.h * 0.55;
      state.ball.targetY = state.ball.y;
    } else {
      state.ball.y = P.clamp(state.ball.y, PF.top + state.ball.r, PF.bottom - state.ball.r);
    }
    buildDust();
  }

  function buildDust() {
    state.dust = [];
    var n = Math.round(W * H / 26000);
    for (var i = 0; i < n; i++) {
      state.dust.push({
        x: Math.random() * W,
        y: PF.top + Math.random() * PF.h,
        r: (0.7 + Math.random() * 1.8) * S,
        sp: 8 + Math.random() * 22,
        ph: Math.random() * TAU,
        a: 0.06 + Math.random() * 0.16
      });
    }
  }

  function scaleNotes() {
    var r = RANGES[state.rangeKey];
    return P.diatonicNotes(r.low, r.high);
  }

  function normFromPitch(midi) {
    var r = RANGES[state.rangeKey];
    return P.pitchToNorm(midi, r.low, r.high);
  }

  /** 구멍이 화면 밖으로 나가지 않도록 한 높이 범위(구멍 높이만큼 안쪽) */
  function insetRange() {
    var d = DIFFS[state.diffKey];
    var gapH = Math.min(d.gap * S, PF.h * 0.46);
    return {
      gapH: gapH,
      min: PF.top + gapH / 2 + 3 * S,
      max: PF.bottom - gapH / 2 - 3 * S
    };
  }

  /** 0(높은 음)~1(낮은 음) 정규화 값 → 공/구멍의 세로 위치 */
  function yForNorm(n) {
    var r = insetRange();
    return r.min + P.clamp(n, 0, 1) * (r.max - r.min);
  }

  /* ---------------- 화면 전환 ---------------- */
  function show(node) { node.classList.remove('hidden'); }
  function hide(node) { node.classList.add('hidden'); }

  function setScreen(name) {
    var map = { start: el.startScreen, over: el.overScreen, pause: el.pauseScreen };
    Object.keys(map).forEach(function (k) {
      if (k === name) show(map[k]); else hide(map[k]);
    });
  }

  function toast(msg, ms) {
    state.hintMsg = msg;
    state.hintT = (ms || 2400) / 1000;
    el.hint.textContent = msg;
    el.hint.classList.add('on');
  }
  function clearToast() {
    state.hintT = 0;
    el.hint.classList.remove('on');
  }

  /* ---------------- 설정 UI ---------------- */
  function paintChips(container, value) {
    Array.prototype.forEach.call(container.children, function (btn) {
      btn.setAttribute('aria-pressed', btn.dataset.v === value ? 'true' : 'false');
    });
  }

  function syncUI() {
    paintChips(el.modeChips, state.mode);
    paintChips(el.rangeChips, state.rangeKey);
    paintChips(el.diffChips, state.diffKey);
    el.guideToggle.setAttribute('aria-pressed', state.guide ? 'true' : 'false');
    el.bgmToggle.setAttribute('aria-pressed', state.bgm ? 'true' : 'false');
    el.btnBgm.setAttribute('aria-pressed', state.bgm ? 'true' : 'false');
    el.btnBgm.setAttribute('aria-label', state.bgm ? '피아노 반주 끄기' : '피아노 반주 켜기');
    el.bestStart.textContent = best > 0 ? best + '점' : '아직 없음';
    el.btnStart.textContent = state.mode === 'mic' ? '마이크 켜고 시작' : '터치로 시작';
    el.nowNote.classList.toggle('hidden', state.mode !== 'mic');
  }

  function bindChips(container, kind) {
    container.addEventListener('click', function (e) {
      var btn = e.target.closest('.chip');
      if (!btn) return;
      var v = btn.dataset.v;
      if (kind === 'mode') state.mode = v;
      else if (kind === 'range') state.rangeKey = v;
      else if (kind === 'diff') state.diffKey = v;
      saveSettings();
      syncUI();
      el.btnStart.disabled = false;
      hide(el.startMsg);
      AU.blip(660, 0.06, 0.05);
      if (kind === 'range') {
        // 선택한 음역대의 대표음을 살짝 들려주기
        var notes = P.diatonicNotes(RANGES[state.rangeKey].low, RANGES[state.rangeKey].high);
        AU.guide(notes[Math.min(4, notes.length - 1)], 0.5, 0.1);
      }
    });
  }

  el.guideToggle.addEventListener('click', function () {
    state.guide = !state.guide;
    saveSettings();
    syncUI();
    AU.blip(state.guide ? 880 : 440, 0.07, 0.05);
    if (state.guide) {
      var notes = P.diatonicNotes(RANGES[state.rangeKey].low, RANGES[state.rangeKey].high);
      AU.guide(notes[Math.min(2, notes.length - 1)], 0.45, 0.1);
    }
  });

  el.btnMute.addEventListener('click', function () {
    AU.setMuted(!AU.muted);
    el.btnMute.textContent = AU.muted ? '🔇' : '🔊';
  });

  /** 피아노 반주 켜기/끄기 (시작 화면·HUD 공통) */
  function setBgm(on) {
    state.bgm = !!on;
    saveSettings();
    syncUI();
    if (state.bgm) {
      if (state.phase === 'playing' || state.phase === 'countdown' || state.phase === 'paused') {
        AU.bgmStart();
      } else {
        AU.bgmPreview();
      }
    } else {
      AU.bgmStop();
    }
  }

  el.bgmToggle.addEventListener('click', function () { setBgm(!state.bgm); });
  el.btnBgm.addEventListener('click', function () { setBgm(!state.bgm); });

  /* ---------------- 게임 시작 ---------------- */
  function startGame() {
    AU.ensure();
    var ready;
    if (state.mode === 'mic') {
      el.btnStart.disabled = true;
      el.btnStart.textContent = '마이크 준비 중…';
      ready = AU.startMic().then(function (ok) {
        el.btnStart.disabled = false;
        if (!ok) {
          var msg = '마이크를 켤 수 없어요. ';
          var err = AU.lastError;
          if (err && /NotAllowed|Permission/i.test(err.name || '')) msg += '브라우저에서 마이크 권한을 허용해 주세요.';
          else if (err && /NotFound|Devices/i.test(err.name || '')) msg += '이 기기에 마이크가 없어 보여요.';
          else msg += '잠시 후 다시 시도하거나 터치 모드를 써 주세요.';
          el.startMsg.textContent = msg;
          show(el.startMsg);
          el.btnStart.textContent = '마이크 켜고 시작';
          syncUI();
          return false;
        }
        return true;
      });
    } else {
      ready = Promise.resolve(true);
    }
    ready.then(function (ok) {
      if (!ok) return;
      hide(el.startMsg);
      beginRound();
    });
  }

  function beginRound() {
    AU.ensure();
    AU.resetTracker();
    AU.setDuck(false);
    if (state.bgm) AU.bgmStart(); else AU.bgmStop();
    state.roundTime = 0;
    state.score = 0;
    state.combo = 0;
    state.maxCombo = 0;
    state.passes = 0;
    state.perfects = 0;
    state.obstacles = [];
    state.particles = [];
    state.floats = [];
    state.spawnAcc = 0;
    state.scaleIdx = Math.min(4, scaleNotes().length - 1);
    state.startedAt = performance.now();
    state.ball.y = PF.top + PF.h * 0.6;
    state.ball.targetY = state.ball.y;
    state.ball.face = 'idle';
    state.ball.faceT = 0;
    state.pointer.active = false;
    state.countdown = 2.1;
    state.phase = 'countdown';
    state.prev = 0;
    state.shake = 0;
    state.flash = 0;
    state.lastPerfectT = -9;
    state.silenceT = 0;

    setScreen(null);
    hide(el.startScreen); hide(el.overScreen); hide(el.pauseScreen);
    show(el.hud);
    updateHUD(true);
    el.comboLine.classList.remove('on');
    clearToast();

    if (state.mode === 'touch') toast('화면을 끌어서 공을 움직여요', 2200);
    else toast('편한 높이로 "아~" 하고 소리 내보세요', 2400);

    // 첫 장애물을 미리 만들어 목표음을 알려주기
    spawnObstacle();
    var first = state.obstacles.length ? state.obstacles[0].midi : null;
    if (state.guide && first != null) AU.guide(first, 0.7, 0.13);
    state.prev = 0;
  }

  function peekNextNote() {
    if (state.obstacles.length) {
      var o = state.obstacles[state.obstacles.length - 1];
      if (o) return o.midi;
    }
    var notes = scaleNotes();
    return notes[state.scaleIdx] != null ? notes[state.scaleIdx] : null;
  }

  /* ---------------- 장애물 ---------------- */
  function nextGapCenter(prevY, gapH) {
    var notes = scaleNotes();
    if (!notes.length) return PF.top + PF.h / 2;
    var step;
    var r = Math.random();
    if (r < 0.18) step = 0;
    else if (r < 0.48) step = Math.random() < 0.5 ? -1 : 1;
    else if (r < 0.82) step = Math.random() < 0.5 ? -2 : 2;
    else step = Math.random() < 0.5 ? -3 : 3;
    state.scaleIdx = P.clamp(state.scaleIdx + step, 0, notes.length - 1);
    var midi = notes[state.scaleIdx];
    var box = insetRange();
    var y = yForNorm(normFromPitch(midi)) + (Math.random() - 0.5) * 9 * S;
    y = P.clamp(y, box.min, box.max);
    if (prevY != null) {
      var maxJump = PF.h * 0.42;
      y = P.clamp(y, prevY - maxJump, prevY + maxJump);
      y = P.clamp(y, box.min, box.max);
    }
    return { y: y, midi: midi };
  }

  function spawnObstacle() {
    var d = DIFFS[state.diffKey];
    var gapH = Math.min(d.gap * S, PF.h * 0.46);
    var prev = state.obstacles.length ? state.obstacles[state.obstacles.length - 1].gapY : null;
    var g = nextGapCenter(prev, gapH);
    state.obstacles.push({
      x: W + 24 * S,
      w: 46 * S,
      gapY: g.y,
      gapH: gapH,
      midi: g.midi,
      passed: false,
      guided: false,
      seed: Math.random() * 1000
    });
  }

  /* ---------------- 게임 오버 ---------------- */
  function endGame(reason) {
    if (state.phase === 'over') return;
    state.phase = 'over';
    state.shake = 1;
    AU.setDuck(false);
    state.flash = 0.75;
    state.ball.face = 'dead';
    state.ball.faceT = 0;
    burst(state.ballX, state.ball.y, 16, '#ff8a3d');
    AU.blip(180, 0.3, 0.09);
    setTimeout(function () { AU.blip(120, 0.4, 0.08); }, 130);

    var newBest = state.score > best;
    saveBest(state.score);

    el.finalScore.textContent = state.score;
    el.finalBest.textContent = newBest ? '🏆 신기록! 최고 점수 ' + best : '최고 점수 ' + best;
    el.stPass.textContent = state.passes;
    el.stPerfect.textContent = state.perfects;
    el.stCombo.textContent = state.maxCombo;
    el.overEmoji.textContent = newBest ? '🥳' : (state.passes >= 8 ? '😎' : '😵');
    el.finalTip.textContent = pickTip(newBest);

    setTimeout(function () {
      show(el.overScreen);
      el.comboLine.classList.remove('on');
      clearToast();
    }, 420);
  }

  function pickTip(newBest) {
    var rate = state.passes ? state.perfects / state.passes : 0;
    if (state.passes < 3) return '구멍에 적힌 음을 천천히 따라 불러보세요. 처음엔 ‘여유’ 난이도가 좋아요.';
    if (rate < 0.3) return '목표음보다 조금 어긋났어요. 가이드음이 울릴 때 같은 높이로 ’아~’ 해보세요.';
    if (rate > 0.65) return '음정 감각 좋아요! 한 단계 위 난이도나 ‘중음’ 음역에 도전해 볼까요?';
    if (newBest) return '기록 갱신! 다음 판엔 정확 보너스를 노려보세요.';
    return '음이 흔들릴 땐 숨을 짧게 쉬고 한 음만 길게 내보세요.';
  }

  /* ---------------- 입력 ---------------- */
  function pointerY(e) {
    var rect = canvas.getBoundingClientRect();
    return e.clientY - rect.top;
  }

  canvas.addEventListener('pointerdown', function (e) {
    if (state.mode !== 'touch') return;
    if (state.phase !== 'playing' && state.phase !== 'countdown') return;
    state.pointer.active = true;
    state.pointer.y = pointerY(e);
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    e.preventDefault();
  }, { passive: false });

  canvas.addEventListener('pointermove', function (e) {
    if (state.mode !== 'touch' || !state.pointer.active) return;
    state.pointer.y = pointerY(e);
    e.preventDefault();
  }, { passive: false });

  function releasePointer(e) {
    if (state.mode !== 'touch') return;
    state.pointer.active = false;
    try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
  }
  canvas.addEventListener('pointerup', releasePointer);
  canvas.addEventListener('pointercancel', releasePointer);
  window.addEventListener('blur', function () { state.pointer.active = false; });

  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (state.phase === 'playing') pauseGame();
      return;
    }
    if (state.phase !== 'playing' && state.phase !== 'countdown') return;
    if (state.mode !== 'touch') return;
    var d = 0.06 * PF.h;
    if (e.key === 'ArrowUp' || e.key === 'w') { state.ball.targetY -= d; e.preventDefault(); }
    if (e.key === 'ArrowDown' || e.key === 's') { state.ball.targetY += d; e.preventDefault(); }
  });

  /* ---------------- 일시정지 ---------------- */
  function pauseGame() {
    if (state.phase !== 'playing') return;
    state.phase = 'paused';
    state.pointer.active = false;
    AU.setDuck(false);
    el.pauseSub.textContent = '지금 ' + state.score + '점 · 이어서 해요';
    show(el.pauseScreen);
  }
  function resumeGame() {
    if (state.phase !== 'paused') return;
    hide(el.pauseScreen);
    state.phase = 'playing';
    state.prev = 0;
  }
  function quitGame() {
    hide(el.pauseScreen);
    state.phase = 'start';
    state.startedAt = 0;
    state.obstacles = [];
    state.particles = [];
    state.floats = [];
    AU.stopMic();          // 설정 화면으로 나가면 마이크를 끔
    AU.resetTracker();
    AU.bgmStop();
    hide(el.hud);
    clearToast();
    syncUI();
    setScreen('start');
  }

  el.btnPause.addEventListener('click', pauseGame);
  el.btnResume.addEventListener('click', resumeGame);
  el.btnQuit.addEventListener('click', quitGame);
  el.btnAgain.addEventListener('click', function () { hide(el.overScreen); beginRound(); });
  el.btnHome.addEventListener('click', function () {
    hide(el.overScreen);
    state.phase = 'start';
    state.startedAt = 0;
    AU.stopMic();
    AU.resetTracker();
    AU.bgmStop();
    hide(el.hud);
    syncUI();
    setScreen('start');
  });
  el.btnStart.addEventListener('click', startGame);

  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state.phase === 'playing') pauseGame();
  });
  window.addEventListener('pagehide', function () { AU.stopMic(); });

  /* ---------------- 업데이트 ---------------- */
  function update(dt) {
    state.time += dt;

    // 힌트 타이머
    if (state.hintT > 0) {
      state.hintT -= dt;
      if (state.hintT <= 0) el.hint.classList.remove('on');
    }

    // 파티클/플로팅 텍스트는 항상
    updateParticles(dt);
    state.shake = Math.max(0, state.shake - dt * 3.2);
    state.flash = Math.max(0, state.flash - dt * 2.2);
    if (state.ball.faceT > 0) {
      state.ball.faceT -= dt;
      if (state.ball.faceT <= 0 && state.phase !== 'over') state.ball.face = 'idle';
    }

    if (state.phase === 'paused') return;

    // 목표 높이 갱신
    if (state.phase === 'playing' || state.phase === 'countdown' || state.phase === 'over') {
      var target = null;
      if (state.mode === 'touch') {
        if (state.pointer.active) target = normFromY(state.pointer.y);
      } else {
        AU.poll(dt * 1000);
        var t = AU.tracker;
        if (t.midi != null) target = normFromPitch(t.midi);
        // 내가 소리 내는 동안엔 반주를 걸어둔 채로 살짝 눌러줌
        AU.setDuck(state.phase === 'playing' && t.voiced && t.level > 0.10);
        // 소리가 끊겨도 마지막 위치 유지 (뚝 떨어지지 않게)
      }
      if (target != null && state.phase !== 'over') {
        state.ball.targetY = yForNorm(target);
      }
    }

    if (state.phase === 'playing' || state.phase === 'countdown') {
      var tau = state.mode === 'mic' ? 0.085 : 0.055;
      var k = 1 - Math.exp(-dt / tau);
      state.ball.y += (state.ball.targetY - state.ball.y) * k;
      var bx0 = insetRange();
      state.ball.y = P.clamp(state.ball.y, bx0.min, bx0.max);
    }

    if (state.phase === 'countdown') {
      var before = Math.ceil(state.countdown / 0.7);
      state.countdown -= dt;
      var after = Math.ceil(state.countdown / 0.7);
      if (after !== before && after >= 0) AU.blip(after > 0 ? 660 : 990, 0.08, 0.05);
      if (state.countdown <= 0) {
        state.phase = 'playing';
        if (!state.obstacles.length) spawnObstacle();
        state.spawnAcc = 0;
      }
      return;
    }

    if (state.phase !== 'playing') return;

    state.roundTime += dt;
    var d = DIFFS[state.diffKey];
    var speed = d.speed * S * (1 + Math.min(0.35, state.roundTime / 240)); // 아주 천천히 빨라짐
    var dx = speed * dt;

    // 장애물 이동
    var i, o;
    for (i = state.obstacles.length - 1; i >= 0; i--) {
      o = state.obstacles[i];
      o.x -= dx;
      if (o.x + o.w < -40) state.obstacles.splice(i, 1);
    }

    // 스폰
    state.spawnAcc += dx;
    if (state.spawnAcc >= d.spacing * S) {
      state.spawnAcc = 0;
      spawnObstacle();
    }

    // 가이드음: 다가오는 목표음
    for (i = 0; i < state.obstacles.length; i++) {
      o = state.obstacles[i];
      if (!o.guided && o.x < state.ballX + W * 0.62) {
        o.guided = true;
        if (state.guide) AU.guide(o.midi, 0.6, 0.12);
      }
    }

    // 충돌 / 통과
    var r = state.ball.r;
    var bx = state.ballX;
    var by = state.ball.y;
    for (i = 0; i < state.obstacles.length; i++) {
      o = state.obstacles[i];
      var overlapX = (bx + r * 0.86) > o.x && (bx - r * 0.86) < o.x + o.w;
      if (overlapX) {
        var gt = o.gapY - o.gapH / 2;
        var gb = o.gapY + o.gapH / 2;
        if (by - r * 0.86 < gt || by + r * 0.86 > gb) {
          hitObstacle(o);
          return;
        }
      }
      if (!o.passed && o.x + o.w < bx - r * 0.2) {
        o.passed = true;
        onPass(o);
      }
    }

    // 침묵 안내
    if (state.mode === 'mic') {
      var tr = AU.tracker;
      if (state.phase === 'playing' && !tr.voiced) {
        state.silenceT += dt;
        if (state.silenceT > 1.6 && state.hintT <= 0) {
          toast('🎤 소리가 잘 안 들려요 · 조금 크게 "아~"', 2200);
          state.silenceT = 0.6;
        }
      } else {
        state.silenceT = 0;
      }
      updateNowNote();
    }

    updateHUD(false);
  }

  function normFromY(y) {
    var box = insetRange();
    return P.clamp((y - box.min) / (box.max - box.min), 0, 1);
  }

  function hitObstacle(o) {
    if (state.phase !== 'playing') return;
    state.ball.face = 'dead';
    state.ball.faceT = 9;
    burst(state.ballX, state.ball.y, 18, '#ffb15c');
    burst(state.ballX, state.ball.y, 8, '#fff0d0');
    endGame('hit');
  }

  function onPass(o) {
    state.passes++;
    state.combo++;
    if (state.combo > state.maxCombo) state.maxCombo = state.combo;

    var accurate;
    if (state.mode === 'mic' && AU.tracker.midi != null) {
      accurate = Math.abs(AU.tracker.midi - o.midi) <= 0.62;
    } else {
      accurate = Math.abs(state.ball.y - o.gapY) <= o.gapH * 0.22;
    }

    var gain = 10 + (accurate ? 10 : 0) + Math.min(20, Math.max(0, state.combo - 1) * 2);
    state.score += gain;

    var cx = o.x + o.w / 2;
    var cy = o.gapY;
    if (accurate) {
      state.perfects++;
      state.lastPerfectT = state.time;
      state.ball.face = 'happy';
      state.ball.faceT = 0.45;
      addFloat(cx, cy - o.gapH * 0.42, (state.combo >= 3 ? 'PERFECT ×' + state.combo : 'PERFECT') + '  +' + gain, '#ffe1a6', 15);
      burst(cx, cy, 10, '#ffd48a');
      AU.ding();
    } else {
      addFloat(cx, cy - o.gapH * 0.42, '+' + gain, '#ffd9b0', 13);
      burst(cx, cy, 4, '#ffb677');
      AU.blip(720, 0.07, 0.045);
    }
    updateHUD(true);
  }

  /* ---------------- 파티클 ---------------- */
  function burst(x, y, n, color) {
    for (var i = 0; i < n; i++) {
      var a = Math.random() * TAU;
      var sp = (40 + Math.random() * 190) * S;
      state.particles.push({
        x: x, y: y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 40 * S,
        life: 0.5 + Math.random() * 0.5,
        max: 0.9,
        size: (1.6 + Math.random() * 3.2) * S,
        color: color,
        star: Math.random() < 0.35
      });
    }
  }

  function addFloat(x, y, text, color, size) {
    state.floats.push({ x: P.clamp(x, 112 * S, W - 64 * S), y: y, text: text, color: color, size: size || 14, life: 1.0, max: 1.0 });
  }

  function updateParticles(dt) {
    var i, p;
    for (i = state.particles.length - 1; i >= 0; i--) {
      p = state.particles[i];
      p.life -= dt;
      if (p.life <= 0) { state.particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 420 * S * dt;
      p.vx *= 1 - 1.6 * dt;
    }
    for (i = state.floats.length - 1; i >= 0; i--) {
      p = state.floats[i];
      p.life -= dt;
      if (p.life <= 0) { state.floats.splice(i, 1); continue; }
      p.y -= 34 * S * dt;
    }
  }

  /* ---------------- HUD ---------------- */
  function updateHUD(force) {
    if (force || el.score.textContent !== String(state.score)) {
      el.score.textContent = state.score;
    }
    if (state.combo >= 2) {
      el.combo.textContent = state.combo;
      el.comboLine.classList.add('on');
    } else {
      el.comboLine.classList.remove('on');
    }
  }

  function updateNowNote() {
    var t = AU.tracker;
    if (state.mode !== 'mic' || t.midi == null || !t.voiced) {
      el.nowNote.style.opacity = t.midi == null ? '0.35' : '0.55';
    } else {
      el.nowNote.style.opacity = '1';
    }
    if (t.midi == null) { el.nowNoteName.textContent = '—'; return; }
    var nearest = Math.round(t.midi);
    var cents = Math.round((t.midi - nearest) * 100);
    var sign = cents > 0 ? '+' : '';
    el.nowNoteName.textContent = P.solfege(nearest) + ' ' + sign + cents + '¢';
  }

  /* ---------------- 그리기 ---------------- */
  function roundRectPath(x, y, w, h, r) {
    r = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(x, y, w, h, r);
      return;
    }
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function draw() {
    ctx.save();
    if (state.shake > 0.01) {
      var m = state.shake * state.shake * 16 * S;
      ctx.translate((Math.random() - 0.5) * m, (Math.random() - 0.5) * m);
    }
    drawBackground();
    drawGauge();
    if (state.phase !== 'start') {
      for (var i = 0; i < state.obstacles.length; i++) drawObstacle(state.obstacles[i]);
    }
    drawBall();
    drawParticles();
    drawFloats();
    if (state.phase === 'countdown') drawCountdown();
    ctx.restore();
    drawOverlayFX();
  }

  function drawBackground() {
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#2c1a11');
    g.addColorStop(0.42, '#4b2f1d');
    g.addColorStop(0.78, '#3a2416');
    g.addColorStop(1, '#1d110a');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    var rg = ctx.createRadialGradient(W * 0.52, PF.top + PF.h * 0.1, 8, W * 0.52, PF.top + PF.h * 0.25, H * 0.95);
    rg.addColorStop(0, 'rgba(255,190,120,0.20)');
    rg.addColorStop(0.55, 'rgba(255,150,70,0.06)');
    rg.addColorStop(1, 'rgba(255,150,60,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, W, H);

    // 위아래 비네트
    var vg = ctx.createLinearGradient(0, 0, 0, H);
    vg.addColorStop(0, 'rgba(0,0,0,0.38)');
    vg.addColorStop(0.16, 'rgba(0,0,0,0)');
    vg.addColorStop(0.86, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.42)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);

    // 떠다니는 먼지
    for (var i = 0; i < state.dust.length; i++) {
      var d = state.dust[i];
      var yy = PF.top + ((d.y - PF.top - d.sp * state.time * 0.35) % PF.h + PF.h) % PF.h;
      var xx = d.x + Math.sin(state.time * 0.35 + d.ph) * 12 * S;
      ctx.globalAlpha = d.a * (0.7 + 0.3 * Math.sin(state.time * 1.5 + d.ph));
      ctx.fillStyle = '#ffd9a0';
      ctx.beginPath();
      ctx.arc(xx, yy, d.r, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawGauge() {
    var gw = 11 * S;
    var x = 9 * S;
    var box = insetRange();
    var top = box.min;
    var bot = box.max;
    var notes = scaleNotes();
    var range = RANGES[state.rangeKey];

    ctx.save();
    // 트랙 (음역대 띠)
    var tb = ctx.createLinearGradient(0, top, 0, bot);
    tb.addColorStop(0, 'rgba(255,236,210,0.16)');
    tb.addColorStop(0.5, 'rgba(255,225,195,0.10)');
    tb.addColorStop(1, 'rgba(255,236,210,0.16)');
    ctx.fillStyle = tb;
    roundRectPath(x, top, gw, bot - top, gw / 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,226,190,0.28)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // 현재 값 채우기
    var midiVal = null;
    if (state.mode === 'mic') {
      var t = AU.tracker;
      if (t.midi != null) midiVal = t.midi;
    } else {
      midiVal = range.low + (1 - normFromY(state.ball.y)) * (range.high - range.low);
    }

    // 음 눈금 + 이름
    ctx.font = '700 ' + (9 * S) + 'px -apple-system, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (var i = 0; i < notes.length; i++) {
      var y = yForNorm(normFromPitch(notes[i]));
      var active = midiVal != null && Math.round(midiVal) === notes[i];
      ctx.strokeStyle = active ? 'rgba(255,214,150,0.95)' : 'rgba(255,228,196,0.34)';
      ctx.lineWidth = active ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(x + gw + 2 * S, y);
      ctx.lineTo(x + gw + (active ? 8 : 5) * S, y);
      ctx.stroke();
      ctx.fillStyle = active ? 'rgba(255,238,214,0.98)' : 'rgba(255,232,205,0.42)';
      ctx.fillText(P.solfege(notes[i]), x + gw + 11 * S, y);
    }

    if (midiVal != null) {
      var ny;
      if (state.mode === 'mic' && AU.tracker.midi != null) ny = yForNorm(normFromPitch(AU.tracker.midi));
      else ny = state.ball.y;
      ny = P.clamp(ny, top, bot);

      var gg = ctx.createLinearGradient(0, top, 0, bot);
      gg.addColorStop(0, 'rgba(255,214,150,0.95)');
      gg.addColorStop(0.5, 'rgba(255,158,78,0.9)');
      gg.addColorStop(1, 'rgba(255,120,50,0.75)');
      ctx.fillStyle = gg;
      roundRectPath(x, ny, gw, bot - ny, gw / 2);
      ctx.fill();

      // 마커 (공과 같은 높이)
      ctx.shadowColor = 'rgba(255,180,90,0.95)';
      ctx.shadowBlur = 12 * S;
      ctx.fillStyle = '#fff3dc';
      roundRectPath(x - 2 * S, ny - 4 * S, gw + 4 * S, 8 * S, 4 * S);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
    ctx.restore();
  }

  function drawWood(x, y, w, h, rTop, rBottom) {
    var g = ctx.createLinearGradient(x, 0, x + w, 0);
    g.addColorStop(0, '#6f431f');
    g.addColorStop(0.14, '#a9713c');
    g.addColorStop(0.42, '#c9915a');
    g.addColorStop(0.62, '#d7a468');
    g.addColorStop(0.86, '#a86f3a');
    g.addColorStop(1, '#63391a');
    ctx.fillStyle = g;
    ctx.beginPath();
    var r0 = rTop, r1 = rBottom;
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, [r0, r0, r1, r1]);
    else ctx.rect(x, y, w, h);
    ctx.fill();

    // 나뭇결
    ctx.save();
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, [r0, r0, r1, r1]);
    else ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.strokeStyle = 'rgba(90,50,20,0.20)';
    ctx.lineWidth = 1.2 * S;
    for (var i = 1; i <= 4; i++) {
      var gx = x + (w * i) / 5;
      ctx.beginPath();
      ctx.moveTo(gx, y);
      for (var yy = y; yy < y + h; yy += 14 * S) {
        ctx.lineTo(gx + Math.sin(yy * 0.05 + i) * 1.6 * S, yy);
      }
      ctx.stroke();
    }
    // 좌우 하이라이트
    ctx.fillStyle = 'rgba(255,225,180,0.16)';
    ctx.fillRect(x + w * 0.2, y, w * 0.06, h);
    ctx.fillStyle = 'rgba(60,30,10,0.16)';
    ctx.fillRect(x + w * 0.86, y, w * 0.1, h);
    ctx.restore();
  }

  function drawObstacle(o) {
    var gt = o.gapY - o.gapH / 2;
    var gb = o.gapY + o.gapH / 2;
    var rad = 11 * S;

    // 위 기둥
    if (gt > -20) drawWood(o.x, -24, o.w, gt + 24, 0, rad);
    // 아래 기둥
    drawWood(o.x, gb, o.w, H - gb + 24, rad, 0);

    // 구멍 가장자리 하이라이트
    ctx.save();
    var edge = ctx.createLinearGradient(o.x, 0, o.x + o.w, 0);
    edge.addColorStop(0, 'rgba(120,70,30,0.0)');
    edge.addColorStop(0.5, 'rgba(255,214,150,0.95)');
    edge.addColorStop(1, 'rgba(120,70,30,0.0)');
    ctx.strokeStyle = edge;
    ctx.lineWidth = 2.5 * S;
    ctx.beginPath();
    ctx.moveTo(o.x + 1, gt);
    ctx.lineTo(o.x + o.w - 1, gt);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(o.x + 1, gb);
    ctx.lineTo(o.x + o.w - 1, gb);
    ctx.stroke();
    ctx.restore();

    // 구멍 안쪽 그림자 (구멍이 ‘뚫린’ 느낌)
    var sh = ctx.createLinearGradient(0, gt, 0, gt + 20 * S);
    sh.addColorStop(0, 'rgba(35,17,6,0.62)');
    sh.addColorStop(1, 'rgba(35,17,6,0)');
    ctx.fillStyle = sh;
    ctx.fillRect(o.x, gt, o.w, 20 * S);
    var sh2 = ctx.createLinearGradient(0, gb, 0, gb - 20 * S);
    sh2.addColorStop(0, 'rgba(35,17,6,0.62)');
    sh2.addColorStop(1, 'rgba(35,17,6,0)');
    ctx.fillStyle = sh2;
    ctx.fillRect(o.x, gb - 20 * S, o.w, 20 * S);

    // 구멍으로 새어 나오는 빛 (뚫린 느낌)
    var glow = ctx.createRadialGradient(o.x + o.w / 2, o.gapY, 2, o.x + o.w / 2, o.gapY, Math.max(o.w, o.gapH) * 0.78);
    glow.addColorStop(0, 'rgba(255,208,145,0.20)');
    glow.addColorStop(0.5, 'rgba(255,185,115,0.07)');
    glow.addColorStop(1, 'rgba(255,180,110,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(o.x - o.w * 0.5, o.gapY - o.gapH, o.w * 2, o.gapH * 2);

    drawNoteChip(o.x + o.w / 2, o.gapY, P.solfege(o.midi), o.midi, o);
  }

  function drawNoteChip(cx, cy, text, midi, o) {
    var w = 52 * S, h = 25 * S, r = h / 2;
    var isNext = state.phase === 'playing' && state.obstacles.length && state.obstacles[0] === o;

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 10 * S;
    ctx.shadowOffsetY = 2 * S;
    ctx.fillStyle = 'rgba(255,248,234,0.94)';
    roundRectPath(cx - w / 2, cy - h / 2, w, h, r);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = isNext ? 'rgba(255,138,61,0.9)' : 'rgba(150,95,45,0.35)';
    ctx.lineWidth = isNext ? 2 * S : 1.2 * S;
    roundRectPath(cx - w / 2, cy - h / 2, w, h, r);
    ctx.stroke();

    // 가이드 재생 표시
    if (isNext && state.guide) {
      var pulse = 0.5 + 0.5 * Math.sin(state.time * 6);
      ctx.globalAlpha = 0.25 + 0.35 * pulse;
      ctx.strokeStyle = '#ffd18b';
      ctx.lineWidth = 1.5 * S;
      roundRectPath(cx - w / 2 - (2 + pulse * 3) * S, cy - h / 2 - (2 + pulse * 3) * S, w + (4 + pulse * 6) * S, h + (4 + pulse * 6) * S, r + (2 + pulse * 3) * S);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    ctx.fillStyle = '#5b3418';
    ctx.font = '900 ' + (13 * S) + 'px -apple-system, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, cy + 0.5 * S);
  }

  function drawBall() {
    var b = state.ball;
    var r = b.r;
    var bx = state.ballX;
    var by = b.y;

    // 그림자
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.ellipse(bx + 3 * S, by + r * 1.05, r * 0.85, r * 0.24, 0, 0, TAU);
    ctx.fill();
    ctx.globalAlpha = 1;

    // 몸통
    var g = ctx.createRadialGradient(bx - r * 0.35, by - r * 0.42, r * 0.1, bx, by + r * 0.2, r * 1.2);
    g.addColorStop(0, '#ffdda6');
    g.addColorStop(0.4, '#ffa653');
    g.addColorStop(1, '#e26410');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, TAU);
    ctx.fill();
    ctx.lineWidth = Math.max(1, r * 0.1);
    ctx.strokeStyle = 'rgba(150,62,8,0.35)';
    ctx.stroke();

    // 하이라이트
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = '#fff3d8';
    ctx.beginPath();
    ctx.ellipse(bx - r * 0.36, by - r * 0.46, r * 0.22, r * 0.14, -0.6, 0, TAU);
    ctx.fill();
    ctx.globalAlpha = 1;

    var dead = b.face === 'dead';
    var happy = b.face === 'happy';
    var look = P.clamp((b.targetY - by) / (r * 3.2), -1, 1);

    // 볼
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = '#ff7d5e';
    ctx.beginPath();
    ctx.ellipse(bx - r * 0.52, by + r * 0.28, r * 0.18, r * 0.12, 0, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(bx + r * 0.52, by + r * 0.28, r * 0.18, r * 0.12, 0, 0, TAU);
    ctx.fill();
    ctx.globalAlpha = 1;

    var eyeDX = r * 0.33;
    var eyeY = by - r * 0.1 + look * r * 0.1;

    if (dead) {
      ctx.strokeStyle = '#5a2a08';
      ctx.lineWidth = Math.max(1.6, r * 0.13);
      ctx.lineCap = 'round';
      [-1, 1].forEach(function (s) {
        var ex = bx + s * eyeDX;
        ctx.beginPath();
        ctx.moveTo(ex - r * 0.13, eyeY - r * 0.13);
        ctx.lineTo(ex + r * 0.13, eyeY + r * 0.13);
        ctx.moveTo(ex + r * 0.13, eyeY - r * 0.13);
        ctx.lineTo(ex - r * 0.13, eyeY + r * 0.13);
        ctx.stroke();
      });
      ctx.beginPath();
      ctx.arc(bx, by + r * 0.42, r * 0.13, 0, TAU);
      ctx.fillStyle = '#5a2a08';
      ctx.fill();
    } else {
      // 흰자
      [-1, 1].forEach(function (s) {
        var ex = bx + s * eyeDX;
        ctx.fillStyle = '#fffdf6';
        ctx.beginPath();
        ctx.ellipse(ex, eyeY, r * 0.26, r * 0.29, 0, 0, TAU);
        ctx.fill();
        // 눈동자
        ctx.fillStyle = '#3a1d08';
        ctx.beginPath();
        ctx.ellipse(ex + look * r * 0.05, eyeY + look * r * 0.09, r * 0.13, r * 0.15, 0, 0, TAU);
        ctx.fill();
        // 반짝
        ctx.fillStyle = 'rgba(255,255,255,0.95)';
        ctx.beginPath();
        ctx.arc(ex + r * 0.06 - look * r * 0.02, eyeY - r * 0.08 + look * r * 0.05, r * 0.055, 0, TAU);
        ctx.fill();
      });

      // 입
      ctx.strokeStyle = '#5a2a08';
      ctx.lineWidth = Math.max(1.4, r * 0.1);
      ctx.lineCap = 'round';
      ctx.beginPath();
      if (happy) {
        ctx.arc(bx, by + r * 0.3, r * 0.26, 0.15 * Math.PI, 0.85 * Math.PI);
      } else {
        ctx.arc(bx, by + r * 0.24, r * 0.19, 0.2 * Math.PI, 0.8 * Math.PI);
      }
      ctx.stroke();
    }
  }

  function drawParticles() {
    for (var i = 0; i < state.particles.length; i++) {
      var p = state.particles[i];
      var a = Math.max(0, p.life / p.max);
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      if (p.star) {
        drawStar(p.x, p.y, p.size * 1.5, p.size * 0.55, 4, a);
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, TAU);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawStar(x, y, R, r, points, alpha) {
    ctx.beginPath();
    for (var i = 0; i < points * 2; i++) {
      var rad = i % 2 === 0 ? R : r;
      var ang = (i * Math.PI) / points - Math.PI / 2;
      var px = x + Math.cos(ang) * rad;
      var py = y + Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  }

  function drawFloats() {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (var i = 0; i < state.floats.length; i++) {
      var f = state.floats[i];
      var a = Math.min(1, f.life / f.max * 1.6);
      ctx.globalAlpha = a;
      ctx.font = '900 ' + (f.size * S) + 'px -apple-system, system-ui, sans-serif';
      ctx.lineWidth = 3 * S;
      ctx.strokeStyle = 'rgba(60,25,5,0.55)';
      ctx.strokeText(f.text, f.x, f.y);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1;
  }

  function drawCountdown() {
    var n = Math.ceil(state.countdown / 0.7);
    var frac = (state.countdown / 0.7) % 1;
    var scale = 1 + (1 - frac) * 0.25;
    var txt = n > 0 ? String(n) : '시작!';
    var cy = PF.top + PF.h * 0.36;

    ctx.save();
    ctx.globalAlpha = 0.25 + 0.55 * frac;
    ctx.font = '900 ' + (86 * S * scale) + 'px -apple-system, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 8 * S;
    ctx.strokeStyle = 'rgba(40,18,4,0.5)';
    ctx.strokeText(txt, W / 2, cy);
    ctx.fillStyle = '#ffe2b4';
    ctx.fillText(txt, W / 2, cy);

    // 다음 목표 안내
    ctx.globalAlpha = 0.85;
    ctx.font = '800 ' + (13 * S) + 'px -apple-system, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,228,190,0.85)';
    var next = state.obstacles.length ? state.obstacles[0].midi : peekNextNote();
    if (next != null) ctx.fillText('첫 구멍은 ' + P.solfege(next), W / 2, cy + 66 * S);
    ctx.restore();
  }

  function drawOverlayFX() {
    if (state.flash > 0.01) {
      ctx.fillStyle = 'rgba(255,90,40,' + (state.flash * 0.32) + ')';
      ctx.fillRect(0, 0, W, H);
    }
  }

  /* ---------------- 루프 ---------------- */
  function loop(ts) {
    requestAnimationFrame(loop);
    if (!state.prev) state.prev = ts;
    var dt = Math.min(0.05, Math.max(0.001, (ts - state.prev) / 1000));
    state.prev = ts;
    update(dt);
    draw();
  }

  /* ---------------- 초기화 ---------------- */
  window.addEventListener('resize', layout);
  window.addEventListener('orientationchange', function () { setTimeout(layout, 120); });

  bindChips(el.modeChips, 'mode');
  bindChips(el.rangeChips, 'range');
  bindChips(el.diffChips, 'diff');

  layout();
  syncUI();
  setScreen('start');
  requestAnimationFrame(loop);

  // 테스트/디버그용 (게임 로직에 영향 없음)
  window.__doremi = {
    get state() { return state; },
    get settings() { return settings; },
    get layout() { return { W: W, H: H, S: S, PF: PF }; },
    get best() { return best; },
    start: startGame,
    beginRound: beginRound,
    pause: pauseGame,
    resume: resumeGame,
    endGame: endGame,
    setMode: function (m) { state.mode = m; syncUI(); },
    setBgm: setBgm,
    yForNorm: yForNorm,
    inset: insetRange,
    forceNextGap: function (y) { if (state.obstacles[0]) state.obstacles[0].gapY = y; },
    pushObstacle: spawnObstacle
  };
})();
