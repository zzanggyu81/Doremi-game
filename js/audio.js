/* 도레미 음정 게임 — 마이크 입력, 피치 트래킹(스무딩/노이즈 게이트), 가이드 음 신스 */
(function (global) {
  'use strict';
  var P = global.DoremiPitch;

  var A = {
    ctx: null,
    analyser: null,
    stream: null,
    source: null,
    buf: null,
    muted: false,
    lastError: null,
    tracker: {
      hz: 0,
      clarity: 0,
      level: 0,        // 0~1 (게이지용)
      rms: 0,
      midi: null,      // 스무딩된 반음 값(소수)
      voiced: false,   // 지금 소리가 잡히는가
      silenceMs: 0
    },
    _hist: []
  };

  function ensure() {
    if (!A.ctx) {
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return null;
      A.ctx = new AC();
    }
    if (A.ctx.state === 'suspended') { try { A.ctx.resume(); } catch (e) {} }
    return A.ctx;
  }

  A.ensure = ensure;
  A.supported = function () {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && (global.AudioContext || global.webkitAudioContext));
  };
  A.micOn = function () { return !!A.stream; };

  /** 마이크 권한 요청 + 분석기 연결. 실패하면 false (A.lastError 참고) */
  A.startMic = function () {
    ensure();
    if (A.stream) return Promise.resolve(true);
    if (!A.supported()) { A.lastError = new Error('이 브라우저에서는 마이크를 쓸 수 없어요.'); return Promise.resolve(false); }
    return navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1
      },
      video: false
    }).then(function (stream) {
      A.stream = stream;
      A.source = A.ctx.createMediaStreamSource(stream);
      A.analyser = A.ctx.createAnalyser();
      A.analyser.fftSize = 2048;
      A.analyser.smoothingTimeConstant = 0;
      A.source.connect(A.analyser);
      A.buf = new Float32Array(A.analyser.fftSize);
      return true;
    }).catch(function (err) {
      A.lastError = err;
      A.stopMic();
      return false;
    });
  };

  A.stopMic = function () {
    if (A.stream) {
      try { A.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
    }
    try { if (A.source) A.source.disconnect(); } catch (e) {}
    A.stream = null;
    A.source = null;
    A.analyser = null;
    A.buf = null;
    A.tracker.voiced = false;
    A.tracker.midi = null;
    A._hist = [];
  };

  /** 트래커 리셋(게임 시작/재시작) */
  A.resetTracker = function () {
    A.tracker.midi = null;
    A.tracker.hz = 0;
    A.tracker.voiced = false;
    A.tracker.silenceMs = 0;
    A._hist = [];
  };

  /**
   * 마이크를 읽어 피치 트래커 갱신. 매 프레임 호출.
   *  - 노이즈 게이트(rms) + 명료도(clarity) 문턱
   *  - 최근 5개 중앙값 → EMA(0.3)로 흔들림 억제
   *  - 옥타브 튐(±12반음)은 무시
   */
  A.poll = function (dtMs) {
    var t = A.tracker;
    if (!A.analyser) { t.voiced = false; return t; }

    A.analyser.getFloatTimeDomainData(A.buf);
    var r = P.detectPitch(A.buf, A.ctx.sampleRate, { minHz: 60, maxHz: 1300, gate: 0.010 });
    t.hz = r.hz;
    t.clarity = r.clarity;
    t.rms = r.rms;
    t.level += (Math.min(1, r.rms / 0.09) - t.level) * 0.25;

    if (r.hz > 0 && r.clarity > 0.62) {
      var m = P.hzToMidi(r.hz);
      A._hist.push(m);
      if (A._hist.length > 5) A._hist.shift();
      var sorted = A._hist.slice().sort(function (a, b) { return a - b; });
      var med = sorted[(sorted.length - 1) >> 1];
      if (t.midi == null || Math.abs(med - t.midi) > 6) {
        // 처음이거나 크게 튄 값: 옥타브 오류로 보이면 무시, 아니면 빠르게 따라감
        if (t.midi != null && Math.abs(Math.abs(med - t.midi) - 12) < 1.2) {
          // 옥타브 오류 → 버림
        } else {
          t.midi = t.midi == null ? med : t.midi + (med - t.midi) * 0.5;
        }
      } else {
        t.midi += (med - t.midi) * 0.3;
      }
      t.silenceMs = 0;
      t.voiced = true;
    } else {
      t.silenceMs += dtMs;
      if (t.silenceMs > 110) t.voiced = false; // 짧은 끊김은 유지
    }
    return t;
  };

  /* ---------- 소리 ---------- */

  function now() { return A.ctx ? A.ctx.currentTime : 0; }

  /** 부드러운 피아노 느낌의 가이드 음 */
  A.guide = function (midi, dur, vol) {
    if (A.muted) return;
    var ctx = ensure();
    if (!ctx || ctx.state !== 'running') return;
    dur = dur || 0.55;
    vol = vol == null ? 0.12 : vol;
    var f = P.midiToHz(midi);
    var t0 = now() + 0.01;

    var master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, t0);
    master.gain.exponentialRampToValueAtTime(vol, t0 + 0.025);
    master.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    master.connect(ctx.destination);

    var parts = [
      { type: 'sine', mul: 1, gain: 0.75 },
      { type: 'triangle', mul: 2, gain: 0.16 },
      { type: 'sine', mul: 3, gain: 0.06 }
    ];
    parts.forEach(function (p) {
      var osc = ctx.createOscillator();
      var g = ctx.createGain();
      osc.type = p.type;
      osc.frequency.value = f * p.mul;
      g.gain.value = p.gain;
      osc.connect(g); g.connect(master);
      osc.start(t0);
      osc.stop(t0 + dur + 0.05);
    });
  };

  A.blip = function (freq, dur, vol) {
    if (A.muted) return;
    var ctx = ensure();
    if (!ctx || ctx.state !== 'running') return;
    dur = dur || 0.09; vol = vol == null ? 0.08 : vol;
    var t0 = now() + 0.005;
    var osc = ctx.createOscillator();
    var g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(ctx.destination);
    osc.start(t0); osc.stop(t0 + dur + 0.03);
  };

  /** 정확히 통과했을 때의 두 음 짧은 딩 */
  A.ding = function () {
    A.blip(1046.5, 0.10, 0.07);
    setTimeout(function () { A.blip(1568, 0.14, 0.06); }, 90);
  };

  A.setMuted = function (m) { A.muted = !!m; };

  global.DoremiAudio = A;
})(window);
