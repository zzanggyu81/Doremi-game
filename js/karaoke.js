/* 🎤 Hug me 노래방 — 가사 싱크 · 자막 색 채우기 · 실시간 음정 트랙 · MR(반주)/원곡 전환 · 100점 채점 */
(function (global) {
  'use strict';

  var P = global.DoremiPitch;
  var AU = global.DoremiAudio;

  var BEST_KEY = 'doremi.karaoke.best.v1';
  var MODE_KEY = 'doremi.mode.v1';
  var MR_KEY = 'doremi.karaoke.mr.v1';
  var VIEW = 7.2;          // 가로로 보이는 초
  var CURSOR = 0.33;       // 커서 위치(비율)

  function $(id) { return document.getElementById(id); }
  function show(n) { if (n) n.classList.remove('hidden'); }
  function hide(n) { if (n) n.classList.add('hidden'); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function fmt(t) {
    if (!isFinite(t) || t < 0) t = 0;
    var m = Math.floor(t / 60), s = Math.floor(t % 60);
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  var el = {
    panelDoremi: $('panel-doremi'),
    panelKaraoke: $('panel-karaoke'),
    modeSelect: $('mode-select'),
    kStart: $('k-start'),
    kStartMsg: $('k-start-msg'),
    kBestStart: $('k-best-start'),
    introMR: $('k-intro-mr'),

    screen: $('screen-karaoke'),
    home: $('k-home'),
    pauseBtn: $('k-pause'),
    mrBtn: $('k-mr'),
    prev: $('k-prev'),
    cur: $('k-cur'),
    next: $('k-next'),
    note: $('k-note'),
    tip: $('k-tip'),
    cents: $('k-cents'),
    lane: $('k-lane'),
    wave: $('k-wave'),
    fill: $('k-fill'),
    time: $('k-time'),
    dur: $('k-dur'),
    finish: $('k-finish'),
    count: $('k-count'),
    countNum: $('k-count-num'),

    scoreScreen: $('screen-k-score'),
    grade: $('ks-grade'),
    score: $('ks-score'),
    comment: $('ks-comment'),
    sPitch: $('ks-pitch'),
    sPart: $('ks-part'),
    sRhythm: $('ks-rhythm'),
    sBest: $('ks-best'),
    again: $('ks-again'),
    scoreHome: $('ks-home'),

    pauseScreen: $('screen-k-pause'),
    resume: $('k-resume'),
    quit: $('k-quit'),

    startScreen: $('screen-start')
  };

  var K = {
    phase: 'idle',        // idle | loading | playing | paused | over
    data: null,
    audio: null,          // 원곡(보컬 포함)
    mr: null,             // MR 반주 트랙
    ctx: null,
    N: null,
    mrOn: true,           // 노래방 기본은 MR 반주
    mrFailed: false,
    ready: null,
    mode: 'doremi',
    best: 0,
    lo: 54, hi: 76,
    laneW: 320, laneH: 170, dpr: 1,
    idx: 0,
    ly: 0,
    lastTs: 0,
    trace: [],
    offset: 0,
    offsets: [],
    live: { midi: null, cents: null, acc: 0, voiced: false, note: null },
    st: null,
    waveReady: false,
    lyricIdx: -2,
    chars: null
  };

  /* ---------------- 저장 ---------------- */
  function loadBest() {
    try {
      var v = parseInt(localStorage.getItem(BEST_KEY) || '0', 10);
      return isFinite(v) ? v : 0;
    } catch (e) { return 0; }
  }
  function saveBest(v) {
    try { localStorage.setItem(BEST_KEY, String(v)); } catch (e) {}
  }
  function loadMROn() {
    try {
      var v = localStorage.getItem(MR_KEY);
      return v == null ? true : v === '1';
    } catch (e) { return true; }
  }
  function saveMROn(v) {
    try { localStorage.setItem(MR_KEY, v ? '1' : '0'); } catch (e) {}
  }

  /* ---------------- 음원/데이터 로딩 ---------------- */
  function makeAudio(src, id) {
    var a = document.createElement('audio');
    a.id = id;
    a.preload = 'auto';
    a.setAttribute('playsinline', '');
    a.setAttribute('webkit-playsinline', '');
    a.src = src;
    // 화면 밖에 두지 않고 1px 투명으로 둔다 — 큰 음수 좌표는 모바일에서 가로 스크롤 영역을 만들 수 있다
    a.style.position = 'absolute';
    a.style.left = '0';
    a.style.top = '0';
    a.style.width = '1px';
    a.style.height = '1px';
    a.style.opacity = '0';
    a.style.pointerEvents = 'none';
    a.setAttribute('aria-hidden', 'true');
    document.body.appendChild(a);
    return a;
  }

  function waitReady(a, ms) {
    return new Promise(function (res) {
      if (!a) return res(false);
      if (a.readyState >= 2) return res(true);
      var done = false;
      function finish(v) {
        if (done) return;
        done = true;
        a.removeEventListener('canplay', onOk);
        a.removeEventListener('loadeddata', onOk);
        a.removeEventListener('error', onErr);
        res(v);
      }
      function onOk() { finish(true); }
      function onErr() { finish(false); }
      a.addEventListener('canplay', onOk);
      a.addEventListener('loadeddata', onOk);
      a.addEventListener('error', onErr);
      setTimeout(function () { finish(a.readyState >= 1); }, ms || 10000);
      try { a.load(); } catch (e) {}
    });
  }

  function ensureLoaded() {
    if (K.ready) return K.ready;
    K.ready = fetch('assets/hug-me-melody.json', { cache: 'force-cache' })
      .then(function (r) {
        if (!r.ok) throw new Error('melody ' + r.status);
        return r.json();
      })
      .then(function (d) {
        K.data = d;
        var lo = 127, hi = 0;
        d.notes.forEach(function (n) { if (n[2] < lo) lo = n[2]; if (n[2] > hi) hi = n[2]; });
        K.lo = Math.max(45, lo - 1);
        K.hi = Math.min(88, hi + 2);

        K.audio = makeAudio(d.audio || 'assets/hug-me.mp3', 'karaoke-audio');
        K.mr = makeAudio(d.mr || 'assets/hug-me-mr.mp3', 'karaoke-mr');
        K.audio.addEventListener('error', function () { K.audioError = true; });
        K.mr.addEventListener('error', function () {
          K.mrFailed = true;
          if (K.mrOn) setMR(false, true);
          showKaraokeError('MR 음원을 불러오지 못해 원곡으로 재생해요.');
        });

        el.dur.textContent = fmt(d.duration);
        return waitReady(K.audio, 12000);
      })
      .then(function () {
        drawWave();
      });
    return K.ready;
  }

  /* ---------------- 오디오 그래프 (MR ↔ 원곡 동기화) ---------------- */
  function ramp(g, v, t, sec) {
    try {
      if (g.cancelScheduledValues) g.cancelScheduledValues(t);
      if (g.setTargetAtTime) g.setTargetAtTime(v, t, Math.max(0.008, (sec || 0.05) / 3));
      else g.value = v;
    } catch (e) { g.value = v; }
  }

  function buildGraph() {
    if (K.N) return K.N;
    var ctx = AU.ensure();
    if (!ctx) throw new Error('no-ctx');
    K.ctx = ctx;
    var srcO = ctx.createMediaElementSource(K.audio);
    var srcM = ctx.createMediaElementSource(K.mr);
    var gO = ctx.createGain(); gO.gain.value = K.mrOn ? 0 : 1;
    var gM = ctx.createGain(); gM.gain.value = K.mrOn ? 1 : 0;
    var master = ctx.createGain(); master.gain.value = 0.95;
    srcO.connect(gO); gO.connect(master);
    srcM.connect(gM); gM.connect(master);
    master.connect(ctx.destination);
    K.N = { srcO: srcO, srcM: srcM, gO: gO, gM: gM, master: master };
    return K.N;
  }

  function leadEl() {
    if (K.mrOn && K.mr && !K.mrFailed) return K.mr;
    return K.audio;
  }
  function followEl() {
    var l = leadEl();
    if (!l) return null;
    return l === K.mr ? K.audio : K.mr;
  }

  function syncTracks(force) {
    var l = leadEl(), f = followEl();
    if (!l || !f) return;
    if (!f.readyState) return;
    try {
      if (force || Math.abs(f.currentTime - l.currentTime) > 0.12) {
        f.currentTime = l.currentTime;
      }
    } catch (e) {}
  }

  function playAll() {
    var l = leadEl();
    if (!l) return;
    syncTracks(true);
    [l, followEl()].forEach(function (a) {
      if (!a) return;
      if (a === K.mr && K.mrFailed) return;
      var p = a.play();
      if (p && p.catch) p.catch(function () {});
    });
  }

  function pauseAll() {
    [K.audio, K.mr].forEach(function (a) { if (a) { try { a.pause(); } catch (e) {} } });
  }

  function seekAll(t) {
    [K.audio, K.mr].forEach(function (a) {
      if (!a) return;
      try { a.currentTime = clamp(t, 0, isFinite(a.duration) ? a.duration : t); } catch (e) {}
    });
  }

  function setMR(on, silent) {
    if (on && K.mrFailed) on = false;
    var changed = K.mrOn !== !!on;
    K.mrOn = !!on;
    if (changed) saveMROn(K.mrOn);
    if (K.N && K.ctx) {
      var t = K.ctx.currentTime;
      ramp(K.N.gM.gain, K.mrOn ? 1 : 0, t, 0.05);
      ramp(K.N.gO.gain, K.mrOn ? 0 : 1, t, 0.05);
      if (changed && K.phase === 'playing') {
        syncTracks(true);
        var l = leadEl();
        if (l && l.paused) { var p = l.play(); if (p && p.catch) p.catch(function () {}); }
      }
    }
    [el.mrBtn, el.introMR].forEach(function (b) {
      if (b) b.setAttribute('aria-pressed', K.mrOn ? 'true' : 'false');
    });
    if (el.mrBtn) {
      el.mrBtn.textContent = K.mrOn ? '🎧 MR' : '🎙️ 원곡';
      el.mrBtn.setAttribute('aria-label', K.mrOn ? 'MR 반주 재생 중 · 원곡으로 바꾸기' : '원곡 재생 중 · MR 반주로 바꾸기');
      el.mrBtn.classList.toggle('off', !K.mrOn);
    }
    if (!silent && AU.blip) AU.blip(K.mrOn ? 760 : 520, 0.05, 0.045);
  }

  /* ---------------- 모드 선택 ---------------- */
  function setMode(mode) {
    K.mode = mode;
    try { localStorage.setItem(MODE_KEY, mode); } catch (e) {}
    if (el.modeSelect) {
      Array.prototype.forEach.call(el.modeSelect.children, function (b) {
        b.setAttribute('aria-pressed', b.dataset.mode === mode ? 'true' : 'false');
      });
    }
    if (mode === 'karaoke') {
      hide(el.panelDoremi);
      show(el.panelKaraoke);
      if (AU.bgmStop) AU.bgmStop();
      ensureLoaded().catch(function (e) { showKaraokeError('노래 데이터를 불러오지 못했어요. 새로고침해 주세요.'); });
    } else {
      hide(el.panelKaraoke);
      show(el.panelDoremi);
    }
  }

  function showKaraokeError(msg) {
    if (!el.kStartMsg) return;
    el.kStartMsg.textContent = msg;
    show(el.kStartMsg);
  }

  /* ---------------- 시작 ---------------- */
  function start() {
    if (K.phase === 'playing' || K.phase === 'loading') return;
    hide(el.kStartMsg);
    el.kStart.disabled = true;
    el.kStart.textContent = '준비 중…';
    K.phase = 'loading';

    // 클릭(사용자 제스처) 안에서 오디오 컨텍스트를 깨우고 재생 잠금을 풀어 둔다
    var ctx = AU.ensure();
    if (ctx && ctx.state === 'suspended') { try { ctx.resume(); } catch (e) {} }

    var chain = K.audio ? Promise.resolve() : ensureLoaded();
    chain.then(function () {
      if (!K.audio) throw new Error('audio');
      buildGraph();
      var lead = leadEl();
      return waitReady(lead, 10000).then(function (ok) {
        if (ok) return true;
        if (lead === K.mr) {           // MR이 안 열리면 원곡으로 자동 전환
          K.mrFailed = true;
          setMR(false, true);
          return waitReady(K.audio, 10000);
        }
        return false;
      });
    }).then(function (ok) {
      if (!ok) throw new Error('음원을 불러오지 못했어요. 네트워크를 확인해 주세요.');
      // 잠금 해제용 짧은 재생 → 바로 멈추고 처음부터
      var l = leadEl();
      return l.play().then(function () {
        l.pause();
        l.currentTime = 0;
      }).catch(function () { /* 자동재생 차단은 아래 실제 재생에서 다시 시도 */ });
    }).then(function () {
      return AU.startMic();
    }).then(function (ok) {
      if (!ok) {
        var err = AU.lastError;
        var m = '마이크를 켤 수 없어요. ';
        if (err && /NotAllowed|Permission/i.test(err.name || '')) m += '브라우저에서 마이크 권한을 허용해 주세요.';
        else if (err && /NotFound|Devices/i.test(err.name || '')) m += '이 기기에 마이크가 없어 보여요.';
        else m += '잠시 후 다시 시도해 주세요.';
        throw new Error(m);
      }
      resetRun();
      openScreen();
      seekAll(0);
      playAll();
      K.phase = 'playing';
    }).catch(function (e) {
      if (e && e.message && e.message.length > 6 && !/audio|no-ctx/.test(e.message)) showKaraokeError(e.message);
      else showKaraokeError('노래를 시작하지 못했어요. 잠시 후 다시 시도해 주세요.');
      K.phase = 'idle';
    }).then(function () {
      el.kStart.disabled = false;
      el.kStart.textContent = '마이크 켜고 노래하기';
    });
  }

  function resetRun() {
    K.trace = [];
    K.offset = 0;
    K.offsets = [];
    K.idx = 0;
    K.ly = 0;
    K.lyricIdx = -2;
    K.chars = null;
    judged = 0;
    K.lastTs = 0;
    K.st = {
      pw: 0, pwt: 0, partWeight: 0, partTotal: 0,
      rHit: 0, rTotal: 0, onset: {}, maxCents: 0
    };
    K.live = { midi: null, cents: null, acc: 0, voiced: false, note: null };
    updateLyrics(0);
    updateScoreReadout();
  }

  function openScreen() {
    show(el.screen);
    hide(el.scoreScreen);
    hide(el.pauseScreen);
    hide(el.startScreen);
    resizeLane();
    drawLane(0, { voiced: false });
    updateProgress(0);
    requestAnimationFrame(function () { resizeLane(); drawLane(K.audio ? K.audio.currentTime : 0, { voiced: false }); });
  }

  function closeToHome() {
    K.phase = 'idle';
    pauseAll();
    seekAll(0);
    if (AU.stopMic) AU.stopMic();
    hide(el.screen);
    hide(el.scoreScreen);
    hide(el.pauseScreen);
    show(el.startScreen);
    setMode('karaoke');
    el.kBestStart.textContent = K.best > 0 ? K.best + '점' : '아직 없음';
  }

  /* ---------------- 프레임 처리 ---------------- */
  function accOf(cents) {
    var a = Math.abs(cents);
    if (a <= 60) return 1;
    var v = 1 - Math.pow((a - 60) / 240, 2);
    return v > 0 ? v : 0;
  }

  function findNote(t) {
    var notes = K.data.notes;
    var i = K.idx;
    if (i >= notes.length) i = notes.length - 1;
    while (i > 0 && notes[i][0] > t) i--;
    while (i < notes.length - 1 && notes[i][0] + notes[i][1] < t) i++;
    K.idx = i;
    var n = notes[i];
    if (!n) return null;
    if (t < n[0] || t > n[0] + n[1]) return null;
    return { i: i, start: n[0], dur: n[1], midi: n[2] };
  }

  function foldOctave(m, target) {
    var d = m - target;
    if (d > 8.5 && d < 15.5) return m - 12;
    if (d < -8.5 && d > -15.5) return m + 12;
    return m;
  }

  function scoreFrame(t, dt, tr) {
    var st = K.st;
    var note = findNote(t);
    K.live.note = note;
    if (!note || note.dur < 0.12) {
      K.live.voiced = tr.voiced;
      K.live.midi = tr.voiced ? tr.midi - K.offset : null;
      K.live.cents = null;
      return;
    }
    st.partTotal += dt;
    if (tr.voiced) {
      st.partWeight += dt;
      var um = foldOctave(tr.midi - K.offset, note.midi);
      var cents = (um - note.midi) * 100;
      var acc = accOf(cents);
      st.pw += acc * dt;
      st.pwt += dt;
      K.live.voiced = true;
      K.live.midi = um;
      K.live.cents = cents;
      K.live.acc = acc;

      // 옥타브 차이 보정: 한 옥타브 낮게/높게 부르는 습관은 점수에서 감점하지 않는다
      K.offsets.push(tr.midi - note.midi);
      if (K.offsets.length > 300) K.offsets.shift();
      if (K.offsets.length > 100) {
        var hist = {}, all = 0;
        for (var q = 0; q < K.offsets.length; q++) {
          var dv = K.offsets[q], kk = Math.round(dv / 12);
          if (Math.abs(dv - 12 * kk) < 5) { hist[kk] = (hist[kk] || 0) + 1; all++; }
        }
        var bestK = 0, bestN = 0, key;
        for (key in hist) { if (hist[key] > bestN) { bestN = hist[key]; bestK = parseInt(key, 10); } }
        K.offset = (all > 80 && bestN > all * 0.55) ? 12 * bestK : 0;
      }

      if (!st.onset[note.i] && st.rTotal < 400) {
        st.onset[note.i] = t;
      }
    } else {
      K.live.voiced = false;
      K.live.midi = null;
      K.live.cents = null;
    }
    judgeNotes(t);
    K.trace.push({ t: t, m: tr.voiced ? (note ? foldOctave(tr.midi - K.offset, note.midi) : tr.midi - K.offset) : null, a: K.live.acc || 0 });
    while (K.trace.length && K.trace[0].t < t - VIEW - 2) K.trace.shift();
  }

  var judged = 0;
  function judgeNotes(t) {
    var notes = K.data.notes, st = K.st;
    while (judged < notes.length) {
      var n = notes[judged];
      if (n[0] + n[1] >= t - 0.05) break;
      if (n[1] >= 0.18) {
        st.rTotal++;
        var fv = st.onset[judged];
        if (fv != null && Math.abs(fv - n[0]) <= 0.34) st.rHit++;
      }
      judged++;
    }
  }

  function updateScoreReadout() {
    var st = K.st;
    var pitch = st && st.pwt > 0.2 ? st.pw / st.pwt : 0;
    var part = st && st.partTotal > 0.2 ? st.partWeight / st.partTotal : 0;
    if (el.tip) {
      var tip;
      if (!K.live.note) tip = '간주 — 숨 고르는 중';
      else if (K.offset > 0) tip = '한 옥타브 높게 부르는 중';
      else if (K.offset < 0) tip = '한 옥타브 낮게 부르는 중';
      else tip = K.live.voiced ? '목표 음정 따라 부르기' : '소리를 내 봐요';
      if (el.tip.textContent !== tip) el.tip.textContent = tip;
    }
    if (el.cents) {
      if (K.live.cents == null) { el.cents.textContent = ''; el.cents.className = 'k-now-cents'; }
      else {
        var c = K.live.cents;
        var txt = Math.abs(c) <= 35 ? '딱 맞아요' : (c > 0 ? '조금 높아요' : '조금 낮아요');
        el.cents.textContent = (c > 0 ? '+' : '') + Math.round(c) + '¢ · ' + txt;
        el.cents.className = 'k-now-cents ' + (Math.abs(c) <= 35 ? 'good' : (Math.abs(c) <= 100 ? 'mid' : 'bad'));
      }
    }
    if (el.note) {
      if (K.live.note) {
        var n = K.live.note.midi;
        el.note.textContent = P.noteName(n) + (P.solfege(n) ? ' · ' + P.solfege(n) : '');
      } else {
        el.note.textContent = '—';
      }
    }
    void pitch; void part;
  }

  /* ---------------- 가사 (줄 넘김 + 박자에 맞춘 색 채우기) ---------------- */
  function setIntroLine(text) {
    if (K.lyricIdx === -1 && el.cur.textContent === text) return;
    K.lyricIdx = -1;
    K.chars = null;
    el.cur.className = 'k-line cur intro';
    el.cur.textContent = text || '♪ 간주 중';
  }

  function buildSweepLine(text) {
    K.chars = [];
    el.cur.className = 'k-line cur';
    el.cur.textContent = '';
    var frag = document.createDocumentFragment();
    for (var i = 0; i < text.length; i++) {
      var c = text.charAt(i);
      if (c === ' ') {
        frag.appendChild(document.createTextNode(' '));
        K.chars.push(null);
        continue;
      }
      var s = document.createElement('span');
      s.className = 'ch';
      s.textContent = c;
      s.style.setProperty('--f', '0%');
      s._f = 0;
      frag.appendChild(s);
      K.chars.push(s);
    }
    el.cur.appendChild(frag);
  }

  function applySweep(p) {
    var ch = K.chars;
    if (!ch || !ch.length) return;
    var n = ch.length, q = clamp(p, 0, 1) * n;
    for (var i = 0; i < n; i++) {
      var s = ch[i];
      if (!s) continue;
      var pct = Math.round(clamp(q - i, 0, 1) * 100);
      if (s._f !== pct) {
        s._f = pct;
        s.style.setProperty('--f', pct + '%');
        if (pct >= 100) s.classList.add('lit'); else s.classList.remove('lit');
      }
    }
  }

  function leadingLine(t) {
    var L = K.data.lyrics;
    if (!L || !L.length) return -1;
    var i = -1;
    for (var k = 0; k < L.length; k++) {
      if (L[k].start <= t + 0.15) i = k; else break;
    }
    return i;
  }

  function updateLyrics(t) {
    if (!K.data || !K.data.lyrics || !el.cur) return;
    var L = K.data.lyrics;
    var i = leadingLine(t);
    if (i < 0) {
      setIntroLine(L[0] ? '♪ 간주 중 · 첫 가사: ' + L[0].text : '♪ 간주 중');
      el.prev.textContent = '';
      el.next.textContent = '';
      return;
    }
    var line = L[i];
    if (K.lyricIdx !== i) {
      buildSweepLine(line.text);
      K.lyricIdx = i;
      el.prev.textContent = i > 0 ? L[i - 1].text : '';
      el.next.textContent = i + 1 < L.length ? L[i + 1].text : '';
    }
    var dur = Math.max(0.35, (line.end || line.start + 2) - line.start);
    applySweep(clamp((t - line.start) / dur, 0, 1));
  }

  function updateProgress(t) {
    var d = K.data ? K.data.duration : 232.8;
    var p = clamp(t / d, 0, 1);
    el.fill.style.width = (p * 100).toFixed(2) + '%';
    el.time.textContent = fmt(t);
  }

  /* ---------------- 캔버스 ---------------- */
  function resizeLane() {
    if (!el.lane) return;
    var r = el.lane.getBoundingClientRect();
    var dpr = Math.min(2.5, global.devicePixelRatio || 1);
    K.laneW = Math.max(200, r.width);
    K.laneH = Math.max(90, r.height);
    K.dpr = dpr;
    el.lane.width = Math.round(K.laneW * dpr);
    el.lane.height = Math.round(K.laneH * dpr);
  }

  function yFor(midi) {
    var pad = 14;
    var h = K.laneH - pad * 2;
    return pad + (K.hi - midi) / (K.hi - K.lo) * h;
  }

  function roundRect(g, x, y, w, h, r) {
    r = Math.min(r, h / 2, w / 2);
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  function drawLane(t, tr) {
    if (!el.lane || !K.data) return;
    var g = el.lane.getContext('2d');
    var W = K.laneW, H = K.laneH, dpr = K.dpr;
    var cx = W * CURSOR;
    var pxps = W / VIEW;
    function xFor(time) { return cx + (time - t) * pxps; }

    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);

    // 배경
    var bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, 'rgba(28,17,11,0.92)');
    bg.addColorStop(1, 'rgba(18,10,6,0.96)');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);

    // 반음 격자
    g.font = '700 9px -apple-system, system-ui, sans-serif';
    g.textBaseline = 'middle';
    for (var m = K.lo; m <= K.hi; m++) {
      var y = yFor(m);
      var isC = ((m % 12) + 12) % 12 === 0;
      g.strokeStyle = isC ? 'rgba(255,220,180,0.16)' : 'rgba(255,220,180,0.06)';
      g.lineWidth = 1;
      g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(W, y + 0.5); g.stroke();
      if (isC) {
        g.fillStyle = 'rgba(255,220,180,0.35)';
        g.fillText(P.noteName(m), 4, y - 5);
      }
    }

    // 지나간 시간 음영
    g.fillStyle = 'rgba(255,150,70,0.05)';
    g.fillRect(0, 0, cx, H);

    var notes = K.data.notes;
    var from = t - VIEW * CURSOR - 0.5;
    var to = t + VIEW * (1 - CURSOR) + 0.5;

    // 목표 멜로디 라인
    g.strokeStyle = 'rgba(255,190,120,0.32)';
    g.lineWidth = 2;
    g.beginPath();
    var prevN = null;
    for (var i = 0; i < notes.length; i++) {
      var n = notes[i];
      if (n[0] + n[1] < from || n[0] > to) { prevN = null; continue; }
      var nx0 = xFor(n[0]), nx1 = xFor(n[0] + n[1]), ny = yFor(n[2]);
      if (prevN && n[0] - prevN[0] < 0.4 && Math.abs(prevN[2] - n[2]) <= 7) {
        g.lineTo(nx0, ny);
      } else {
        g.moveTo(nx0, ny);
      }
      g.lineTo(nx1, ny);
      prevN = n;
    }
    g.stroke();

    // 노트 막대
    for (var j = 0; j < notes.length; j++) {
      var nn = notes[j];
      var s0 = nn[0], s1 = nn[0] + nn[1], midi = nn[2];
      if (s1 < from || s0 > to) continue;
      var x0 = Math.max(-12, xFor(s0));
      var x1 = Math.min(W + 12, xFor(s1));
      var w = Math.max(4, x1 - x0);
      var yy = yFor(midi);
      var now = t >= s0 && t <= s1;
      var past = t > s1;
      var hgt = now ? 11 : 8;
      if (now) {
        g.save();
        g.shadowColor = 'rgba(255,170,80,0.9)';
        g.shadowBlur = 12;
        g.fillStyle = '#ffb256';
        roundRect(g, x0, yy - hgt / 2, w, hgt, hgt / 2);
        g.fill();
        g.restore();
      } else {
        g.fillStyle = past ? 'rgba(120,150,165,0.35)' : 'rgba(150,195,215,0.72)';
        roundRect(g, x0, yy - hgt / 2, w, hgt, hgt / 2);
        g.fill();
      }
    }

    // 현재 노트 히트 밴드 (±50센트)
    if (K.live.note) {
      var yc = yFor(K.live.note.midi);
      var band = (H - 28) / (K.hi - K.lo) * 0.5;
      g.fillStyle = 'rgba(255,180,90,0.10)';
      g.fillRect(0, yc - band, W, band * 2);
    }

    // 내 목소리 궤적
    var tr2 = K.trace;
    for (var k = 1; k < tr2.length; k++) {
      var a = tr2[k - 1], b = tr2[k];
      if (a.m == null || b.m == null) continue;
      if (b.t - a.t > 0.5) continue;
      if (Math.abs(b.m - a.m) > 7) continue;
      if (a.m < K.lo - 1.5 || a.m > K.hi + 1.5 || b.m < K.lo - 1.5 || b.m > K.hi + 1.5) continue;
      if (b.t < from - 1) continue;
      var acc = b.a;
      g.strokeStyle = acc > 0.75 ? 'rgba(90,235,160,0.95)' : (acc > 0.3 ? 'rgba(255,205,90,0.9)' : 'rgba(255,110,110,0.85)');
      g.lineWidth = 2.6;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(xFor(a.t), yFor(clamp(a.m, K.lo - 6, K.hi + 6)));
      g.lineTo(xFor(b.t), yFor(clamp(b.m, K.lo - 6, K.hi + 6)));
      g.stroke();
    }

    // 커서
    g.strokeStyle = 'rgba(255,215,170,0.5)';
    g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(cx, 0); g.lineTo(cx, H); g.stroke();
    var lm = K.live.voiced ? K.live.midi : null;
    if (lm != null) {
      var ly = yFor(clamp(lm, K.lo - 6, K.hi + 6));
      var good = K.live.acc > 0.75;
      g.save();
      g.shadowColor = good ? 'rgba(90,235,160,0.95)' : 'rgba(255,190,90,0.9)';
      g.shadowBlur = 14;
      g.fillStyle = good ? '#5aeba0' : '#ffd06a';
      g.beginPath(); g.arc(cx, ly, 7, 0, Math.PI * 2); g.fill();
      g.restore();
      g.fillStyle = 'rgba(20,12,7,0.85)';
      g.beginPath(); g.arc(cx, ly, 3, 0, Math.PI * 2); g.fill();
    } else {
      g.strokeStyle = 'rgba(255,210,160,0.45)';
      g.lineWidth = 1.5;
      g.beginPath(); g.arc(cx, H / 2, 6, 0, Math.PI * 2); g.stroke();
    }
  }

  function drawWave() {
    if (!el.wave || !K.data) return;
    var peaks = K.data.peaks || [];
    var r = el.wave.getBoundingClientRect();
    var dpr = Math.min(2.5, global.devicePixelRatio || 1);
    var w = Math.max(100, r.width), h = Math.max(24, r.height);
    el.wave.width = Math.round(w * dpr);
    el.wave.height = Math.round(h * dpr);
    var g = el.wave.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    var bars = Math.max(40, Math.min(120, Math.floor(w / 3.4)));
    var per = peaks.length / bars;
    var bw = w / bars;
    var sorted = peaks.slice().sort(function (x, y) { return x - y; });
    var p10 = sorted[Math.floor(sorted.length * 0.1)] || 0.2;
    var p95 = sorted[Math.floor(sorted.length * 0.95)] || 0.4;
    var span = Math.max(0.02, p95 - p10);
    for (var i = 0; i < bars; i++) {
      var a = Math.floor(i * per), b = Math.max(a + 1, Math.floor((i + 1) * per));
      var p = 0;
      for (var k = a; k < b && k < peaks.length; k++) if (peaks[k] > p) p = peaks[k];
      var v = clamp((p - p10) / span, 0, 1);
      var bh = Math.max(1.5, (0.12 + 0.86 * v) * h * 0.9);
      g.fillStyle = 'rgba(255,180,115,0.32)';
      roundRect(g, i * bw + 0.6, (h - bh) / 2, Math.max(1, bw - 1.4), bh, Math.min(2, bh / 2));
      g.fill();
    }
    K.waveReady = true;
  }

  /* ---------------- 루프 ---------------- */
  function loop(ts) {
    requestAnimationFrame(loop);
    if (!K.data || K.phase !== 'playing') return;
    // 한 프레임에서 예외가 나도 가사·노래가 멈추지 않도록 감싼다
    try { frame(ts); } catch (e) {
      if (!K._frameErr) { K._frameErr = true; if (global.console) console.warn('karaoke frame error', e); }
    }
  }

  function frame(ts) {
    if (!K.lastTs) K.lastTs = ts;
    var dt = clamp((ts - K.lastTs) / 1000, 0.001, 0.12);
    K.lastTs = ts;

    // MR과 원곡 재생 위치를 계속 맞춰 둔다 (전환해도 어긋나지 않게)
    var lead = leadEl(), fol = followEl();
    if (lead && fol && fol.readyState >= 2) {
      if (!lead.paused && fol.paused) { var pp = fol.play(); if (pp && pp.catch) pp.catch(function () {}); }
      if (!fol.paused && Math.abs(fol.currentTime - lead.currentTime) > 0.12) {
        try { fol.currentTime = lead.currentTime; } catch (e) {}
      }
    }

    var t = lead ? lead.currentTime : 0;
    var tr = AU.poll(dt * 1000) || { voiced: false, midi: 0 };
    scoreFrame(t, dt, tr);
    drawLane(t, tr);
    updateLyrics(t);
    updateProgress(t);
    updateScoreReadout();

    if (t < 3.2) {
      show(el.count);
      el.countNum.textContent = String(Math.max(1, Math.ceil(3.2 - t)));
    } else {
      hide(el.count);
    }

    if (lead && lead.ended) finish('end');
  }

  /* ---------------- 채점 ---------------- */
  function finish() {
    if (K.phase !== 'playing' && K.phase !== 'paused') return;
    K.phase = 'over';
    pauseAll();
    hide(el.count);
    hide(el.pauseScreen);
    showScore();
  }

  function computeScore() {
    var st = K.st || { pw: 0, pwt: 0, partWeight: 0, partTotal: 0, rHit: 0, rTotal: 0 };
    var pitch = st.pwt > 0.4 ? st.pw / st.pwt : 0;
    var part = st.partTotal > 0.4 ? st.partWeight / st.partTotal : 0;
    var rhythm = st.rTotal > 0 ? st.rHit / st.rTotal : 0;
    var score = Math.round(100 * (0.78 * pitch + 0.17 * part + 0.05 * rhythm));
    if (st.partWeight < 3) score = 0;
    else if (part < 0.25) score = Math.min(score, 45);
    return {
      score: clamp(score, 0, 100),
      pitch: Math.round(pitch * 100),
      part: Math.round(part * 100),
      rhythm: Math.round(rhythm * 100)
    };
  }

  function gradeOf(s) {
    if (s >= 95) return { g: 'S+', c: '#ffd166', m: '완벽해요! 이건 진짜 가수네요 🎉' };
    if (s >= 88) return { g: 'S', c: '#ffcf7a', m: '와, 목소리가 곡이랑 딱 붙었어요!' };
    if (s >= 78) return { g: 'A', c: '#9ee7a6', m: '아주 잘 불렀어요. 다음엔 S 노려 봐요!' };
    if (s >= 68) return { g: 'B', c: '#8fd0ff', m: '좋아요! 조금만 더 따라가면 점수 쑥 올라요.' };
    if (s >= 55) return { g: 'C', c: '#ffb26b', m: '분위기 좋았어요. 음정만 조금 잡아 볼까요?' };
    return { g: 'D', c: '#ff9b9b', m: '한 번 더 부르면 훨씬 좋아질 거예요!' };
  }

  function showScore() {
    var r = computeScore();
    var gr = gradeOf(r.score);
    if (r.score > K.best) { K.best = r.score; saveBest(K.best); }
    el.grade.textContent = gr.g;
    el.grade.style.color = gr.c;
    el.score.textContent = String(r.score);
    el.comment.textContent = gr.m;
    el.sPitch.textContent = String(r.pitch);
    el.sPart.textContent = String(r.part);
    el.sRhythm.textContent = String(r.rhythm);
    el.sBest.textContent = K.best + '점';
    el.kBestStart.textContent = K.best > 0 ? K.best + '점' : '아직 없음';
    hide(el.screen);
    show(el.scoreScreen);
    var sc = el.scoreScreen;
    if (sc) { try { sc.scrollTop = 0; sc.scrollLeft = 0; } catch (e) {} }
    if (AU.ding) AU.ding();
  }

  /* ---------------- 일시정지 ---------------- */
  function pause() {
    if (K.phase !== 'playing') return;
    K.phase = 'paused';
    pauseAll();
    hide(el.count);
    show(el.pauseScreen);
  }
  function resume() {
    if (K.phase !== 'paused') return;
    hide(el.pauseScreen);
    K.lastTs = 0;
    K.phase = 'playing';
    playAll();
  }

  /* ---------------- 초기화 ---------------- */
  function init() {
    K.best = loadBest();
    K.mrOn = loadMROn();
    if (el.kBestStart) el.kBestStart.textContent = K.best > 0 ? K.best + '점' : '아직 없음';
    setMR(K.mrOn, true);

    if (el.modeSelect) {
      el.modeSelect.addEventListener('click', function (e) {
        var b = e.target.closest('.mode-card');
        if (!b) return;
        setMode(b.dataset.mode);
      });
    }
    if (el.kStart) el.kStart.addEventListener('click', start);
    if (el.introMR) el.introMR.addEventListener('click', function () { setMR(!K.mrOn); });
    if (el.mrBtn) el.mrBtn.addEventListener('click', function () { setMR(!K.mrOn); });
    if (el.home) el.home.addEventListener('click', closeToHome);
    if (el.pauseBtn) el.pauseBtn.addEventListener('click', pause);
    if (el.resume) el.resume.addEventListener('click', resume);
    if (el.quit) el.quit.addEventListener('click', function () { hide(el.pauseScreen); finish(); });
    if (el.finish) el.finish.addEventListener('click', function () { finish(); });
    if (el.again) el.again.addEventListener('click', function () {
      hide(el.scoreScreen);
      K.phase = 'idle';
      start();
    });
    if (el.scoreHome) el.scoreHome.addEventListener('click', closeToHome);

    global.addEventListener('resize', function () {
      if (K.phase === 'playing' || K.phase === 'paused' || K.phase === 'over') {
        resizeLane();
        drawWave();
        drawLane(K.audio ? K.audio.currentTime : 0, { voiced: false });
      }
    });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden && K.phase === 'playing') pause();
    });

    // 시작 화면의 선택 상태 복원 (도레미가 기본)
    var m = 'doremi';
    try { m = localStorage.getItem(MODE_KEY) || 'doremi'; } catch (e) {}
    setMode(m === 'karaoke' ? 'karaoke' : 'doremi');

    requestAnimationFrame(loop);
  }

  // 테스트/디버그용
  global.__karaoke = {
    get state() { return K; },
    get score() { return computeScore(); },
    start: start,
    finish: finish,
    pause: pause,
    resume: resume,
    setMR: setMR,
    setMode: setMode,
    home: closeToHome,
    debug: function () {
      return {
        phase: K.phase,
        mr: K.mrOn,
        mrFailed: K.mrFailed,
        mrGain: K.N ? K.N.gM.gain.value : null,
        origGain: K.N ? K.N.gO.gain.value : null,
        time: K.audio ? K.audio.currentTime : 0,
        mrTime: K.mr ? K.mr.currentTime : 0,
        mrReady: K.mr ? K.mr.readyState : -1,
        duration: K.data ? K.data.duration : 0,
        note: K.live.note ? K.live.note.midi : null,
        liveMidi: K.live.midi,
        cents: K.live.cents,
        lyric: el.cur.textContent,
        lyricIdx: K.lyricIdx,
        sweep: (function () {
          if (!K.chars || !K.chars.length) return null;
          var s = 0, n = 0;
          for (var i = 0; i < K.chars.length; i++) { if (K.chars[i]) { s += K.chars[i]._f || 0; n++; } }
          return n ? Math.round(s / n) : null;
        })(),
        offset: K.offset,
        stats: K.st ? { pw: K.st.pw, pwt: K.st.pwt, part: K.st.partWeight / (K.st.partTotal || 1) } : null,
        audioError: !!K.audioError
      };
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
