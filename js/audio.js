/* 도레미 음정 게임 — 마이크 입력, 피치 트래킹, 따뜻한 피아노 엔진 + 코드 반주 */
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

    // 오디오 그래프 노드
    master: null,      // 최종 출력(음소거)
    musicBus: null,    // 가이드음·효과음
    bgmBus: null,      // 코드 반주(덕킹 대상)
    reverbIn: null,    // 잔향 보내기
    voiceCount: 0,
    hammerBuf: null,   // 해머 어택용 짧은 노이즈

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

  /* ================= 그래프 ================= */

  function ensure() {
    if (!A.ctx) {
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return null;
      try { A.ctx = new AC(); } catch (e) { A.ctx = null; return null; }
      buildChain(A.ctx);
    }
    if (A.ctx.state === 'suspended') { try { A.ctx.resume(); } catch (e) {} }
    return A.ctx;
  }

  /** 잔향용 임펄스 응답: 앞부분이 밝고 뒤로 갈수록 어두워지는 지수 감쇠 노이즈 */
  function makeIR(ctx, seconds, decay) {
    var rate = ctx.sampleRate;
    var len = Math.max(1, Math.floor(rate * seconds));
    var buf = ctx.createBuffer(2, len, rate);
    var pre = Math.floor(rate * 0.012); // 프리딜레이
    for (var ch = 0; ch < 2; ch++) {
      var d = buf.getChannelData(ch);
      var lp = 0;
      for (var i = 0; i < len; i++) {
        if (i < pre) { d[i] = 0; continue; }
        var t = (i - pre) / (len - pre);
        var env = Math.pow(1 - t, decay);
        var n = Math.random() * 2 - 1;
        // 시간이 갈수록 고음을 깎아 따뜻한 방 느낌
        lp += (n - lp) * (0.42 - 0.34 * t);
        d[i] = lp * env * (0.6 + 0.4 * Math.random());
      }
    }
    return buf;
  }

  function buildChain(ctx) {
    A.master = ctx.createGain();
    A.master.gain.value = A.muted ? 0.0001 : 1;
    A.master.connect(ctx.destination);

    A.musicBus = ctx.createGain();
    A.musicBus.gain.value = 1;
    A.musicBus.connect(A.master);

    // 반주 버스: 페이드 인/아웃 + 덕킹 모두 이 게인 하나로
    A.bgmBus = ctx.createGain();
    A.bgmBus.gain.value = 0.0001;
    A.bgmBus.connect(A.musicBus);

    if (ctx.createConvolver) {
      try {
        var conv = ctx.createConvolver();
        conv.buffer = makeIR(ctx, 1.9, 2.2);
        var wet = ctx.createGain();
        wet.gain.value = 0.55;
        A.reverbIn = ctx.createGain();
        A.reverbIn.gain.value = 1;
        A.reverbIn.connect(conv);
        conv.connect(wet);
        wet.connect(A.master);
        // 반주는 버스에서 잔향으로 보내 페이드/덕킹이 잔향에도 똑같이 걸리게
        var bgmSend = ctx.createGain();
        bgmSend.gain.value = 0.20;
        A.bgmBus.connect(bgmSend);
        bgmSend.connect(A.reverbIn);
      } catch (e) {
        A.reverbIn = null;
      }
    }

    // 해머 소리용 짧은 노이즈 원본 (한 번만 생성)
    try {
      var n = Math.floor(ctx.sampleRate * 0.09);
      A.hammerBuf = ctx.createBuffer(1, Math.max(1, n), ctx.sampleRate);
      var d = A.hammerBuf.getChannelData(0);
      for (var i = 0; i < n; i++) {
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3);
      }
    } catch (e) {
      A.hammerBuf = null;
    }
  }

  A.ensure = ensure;
  A.supported = function () {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && (global.AudioContext || global.webkitAudioContext));
  };
  A.micOn = function () { return !!A.stream; };

  /* ================= 마이크 ================= */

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

  /* ================= 피아노 음색 ================= */

  // [배음 번호, 세기, 감쇠 길이 비율]
  var HARM = [
    [1, 1.00, 1.00],
    [2, 0.42, 0.80],
    [3, 0.22, 0.62],
    [4, 0.12, 0.50],
    [5, 0.078, 0.42],
    [6, 0.050, 0.36],
    [7, 0.032, 0.31],
    [8, 0.020, 0.27],
    [11, 0.011, 0.22]
  ];

  /**
   * 피아노 한 음.
   *  - 배음마다 다른 감쇠(높은 배음이 먼저 사라지고 따뜻한 기음이 남음)
   *  - 해머 어택: 아주 짧은 밴드패스 노이즈
   *  - 다이내믹 로우패스: 처음엔 밝게 열렸다가 부드럽게 닫힘
   *  - 스테레오 살짝 + 잔향 보내기
   * @param {number} freq 주파수
   * @param {number} when 시작 시각(ctx.currentTime 기준)
   * @param {{vol?:number,dur?:number,dest?:AudioNode,maxHarm?:number,bright?:number}} o
   */
  function voice(freq, when, o) {
    var ctx = A.ctx;
    if (!ctx || A.muted) return;
    o = o || {};
    var vol = o.vol == null ? 0.12 : o.vol;
    if (!(vol > 0) || !(freq > 0)) return;
    if (A.voiceCount > 46) return;

    var dur = Math.max(0.22, o.dur == null ? 1.1 : o.dur);
    var t0 = Math.max(when == null ? ctx.currentTime + 0.005 : when, ctx.currentTime + 0.002);
    var bright = o.bright == null ? 1 : o.bright;

    var out = ctx.createGain();
    out.gain.value = vol;

    var lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 0.4;
    var fHi = P.clamp(freq * 8.5 * bright, 2200, 12500);
    var fLo = P.clamp(freq * 2.6 * bright, 780, 4600);
    try {
      lp.frequency.setValueAtTime(fHi, t0);
      lp.frequency.exponentialRampToValueAtTime(fLo, t0 + Math.min(dur * 0.75, 1.7));
    } catch (e) { lp.frequency.value = fLo; }

    var tail = lp;
    if (ctx.createStereoPanner) {
      var pan = ctx.createStereoPanner();
      pan.pan.value = P.clamp((P.hzToMidi(freq) - 62) / 46, -1, 1) * 0.30;
      out.connect(lp);
      lp.connect(pan);
      tail = pan;
    } else {
      out.connect(lp);
    }

    tail.connect(o.dest || A.musicBus);
    if (A.reverbIn && (o.dest || A.musicBus) !== A.bgmBus) {
      var send = ctx.createGain();
      send.gain.value = 0.17;
      tail.connect(send);
      send.connect(A.reverbIn);
    }

    // --- 배음들 ---
    var maxN = o.maxHarm || (freq < 160 ? 9 : freq < 300 ? 8 : freq < 700 ? 6 : 4);
    maxN = Math.min(maxN, HARM.length);
    var inharm = 0.00045; // 피아노 줄의 비조화성
    for (var i = 0; i < maxN; i++) {
      var h = HARM[i];
      var pf = freq * h[0] * Math.sqrt(1 + inharm * h[0] * h[0]);
      if (pf > 11500) break;
      var osc = ctx.createOscillator();
      var g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = pf;
      var peak = h[1] * 0.52;
      var dec = Math.max(0.18, dur * h[2]);
      try {
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(peak, t0 + 0.006);
        g.gain.exponentialRampToValueAtTime(peak * 0.5, t0 + Math.min(dec * 0.34, 0.55));
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dec);
      } catch (e) {
        g.gain.value = peak * 0.5;
      }
      osc.connect(g);
      g.connect(out);
      osc.start(t0);
      osc.stop(t0 + dec + 0.05);
    }

    // --- 해머 어택 ---
    if (A.hammerBuf) {
      try {
        var hn = ctx.createBufferSource();
        hn.buffer = A.hammerBuf;
        var bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = P.clamp(1700 + freq * 2.1, 1500, 6500);
        bp.Q.value = 0.9;
        var hg = ctx.createGain();
        var hv = Math.min(1, vol * 7) * 0.11 * bright;
        hg.gain.setValueAtTime(0.0001, t0);
        hg.gain.exponentialRampToValueAtTime(Math.max(0.0002, hv), t0 + 0.004);
        hg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.048);
        hn.connect(bp);
        bp.connect(hg);
        hg.connect(out);
        hn.start(t0);
        hn.stop(t0 + 0.09);
      } catch (e) {}
    }

    A.voiceCount++;
    var ms = Math.max(0, (t0 + dur - ctx.currentTime) * 1000) + 80;
    setTimeout(function () { A.voiceCount = Math.max(0, A.voiceCount - 1); }, ms);
  }

  /** 반음(midi)으로 피아노 음 재생 */
  A.note = function (midi, when, o) {
    voice(P.midiToHz(midi), when, o);
  };

  /** 가이드음: 목표음을 살짝, 조금 밝게 */
  A.guide = function (midi, dur, vol) {
    if (A.muted) return;
    var ctx = ensure();
    if (!ctx || ctx.state !== 'running') return;
    A.note(midi, ctx.currentTime + 0.015, {
      vol: vol == null ? 0.15 : vol,
      dur: dur || 0.9,
      bright: 1.12,
      maxHarm: 7
    });
  };

  /** 짧은 UI 틱 (건반을 톡 누른 느낌) */
  A.blip = function (freq, dur, vol) {
    if (A.muted) return;
    var ctx = ensure();
    if (!ctx || ctx.state !== 'running') return;
    voice(freq, ctx.currentTime + 0.005, {
      vol: (vol == null ? 0.05 : vol) * 1.05,
      dur: Math.max(0.26, (dur || 0.08) * 3.6),
      bright: 0.95,
      maxHarm: 4
    });
  };

  /** 정확히 통과했을 때의 두 음 짧은 딩 */
  A.ding = function () {
    if (A.muted) return;
    var ctx = ensure();
    if (!ctx || ctx.state !== 'running') return;
    var t = ctx.currentTime + 0.01;
    A.note(84, t, { vol: 0.085, dur: 0.95, bright: 1.12, maxHarm: 5 });
    A.note(91, t + 0.075, { vol: 0.058, dur: 1.05, bright: 1.16, maxHarm: 5 });
  };

  /* ================= 코드 반주 ================= */

  // I–vi–ii–V (Cmaj7 – Am7 – Dm7 – G7), 피아노에 편한 개방 보이싱
  var PROG = [
    { bass: 36, voicing: [48, 55, 59, 64] }, // Cmaj7  C3 G3 B3 E4
    { bass: 45, voicing: [52, 55, 60, 64] }, // Am7    E3 G3 C4 E4
    { bass: 38, voicing: [50, 57, 60, 65] }, // Dm7    D3 A3 C4 F4
    { bass: 43, voicing: [50, 53, 59, 62] }  // G7     D3 F3 B3 D4
  ];

  // 8분음표 8칸 패턴: 왼손 베이스 + 오른손 아르페지오/컴핑
  var PATTERN = [
    { bass: 0, bassVel: 0.115, arp: [{ i: 0, v: 0.040 }] },
    { arp: [{ i: 2, v: 0.030 }] },
    { arp: [{ i: 1, v: 0.038 }, { i: 3, v: 0.020 }] },
    { arp: [{ i: 2, v: 0.028 }] },
    { bass: 0, bassVel: 0.082, arp: [{ i: 3, v: 0.036 }] },
    { arp: [{ i: 1, v: 0.030 }] },
    { bass: 7, bassVel: 0.068, arp: [{ i: 2, v: 0.026 }] },
    { arp: [{ i: 0, v: 0.026 }, { i: 3, v: 0.018 }] }
  ];

  var BGM = {
    running: false,
    timer: null,
    step: 0,
    bar: 0,
    next: 0,
    tempo: 76,
    duck: false,
    level: 0.85
  };

  function bgmGainTo(target, secs) {
    if (!A.bgmBus || !A.ctx) return;
    var g = A.bgmBus.gain;
    var t = A.ctx.currentTime;
    try {
      if (g.cancelScheduledValues) g.cancelScheduledValues(t);
      g.setTargetAtTime(target, t, Math.max(0.02, (secs || 0.6) / 3));
    } catch (e) {
      g.value = target;
    }
  }

  function scheduleStep(t) {
    var ch = PROG[BGM.bar % PROG.length];
    var st = PATTERN[BGM.step];
    var jitter = function () { return (Math.random() - 0.5) * 0.018; };
    var vary = function (v) { return v * (0.86 + Math.random() * 0.28); };

    if (st.bass != null) {
      A.note(ch.bass + st.bass, t + jitter() * 0.4, {
        vol: vary(st.bassVel), dur: 2.7, dest: A.bgmBus, bright: 0.82, maxHarm: 6
      });
    }
    var arp = st.arp || [];
    for (var i = 0; i < arp.length; i++) {
      var a = arp[i];
      var midi = ch.voicing[a.i] != null ? ch.voicing[a.i] : ch.voicing[0];
      A.note(midi, t + jitter() + (i ? 0.012 : 0), {
        vol: vary(a.v), dur: 1.55, dest: A.bgmBus, maxHarm: 5
      });
    }
    // 두 마디에 한 번, 위쪽에 반짝이는 음
    if (BGM.step === 6 && (BGM.bar % 2) === 1) {
      A.note(ch.voicing[3] + 12, t + 0.05, {
        vol: 0.016, dur: 2.2, dest: A.bgmBus, bright: 1.2, maxHarm: 3
      });
    }
  }

  function tick() {
    var ctx = A.ctx;
    if (!ctx || !BGM.running) return;
    if (ctx.state !== 'running') { BGM.next = ctx.currentTime + 0.10; return; }
    var nowT = ctx.currentTime;
    if (BGM.next < nowT - 0.25) BGM.next = nowT + 0.06;
    var stepDur = 60 / BGM.tempo / 2; // 8분음표
    var horizon = nowT + 0.32;
    var guard = 0;
    while (BGM.next < horizon && guard++ < 16) {
      scheduleStep(BGM.next);
      BGM.next += stepDur;
      BGM.step++;
      if (BGM.step >= PATTERN.length) { BGM.step = 0; BGM.bar++; }
    }
  }

  /** 반주 시작 (페이드 인) */
  A.bgmStart = function () {
    var ctx = ensure();
    if (!ctx) return false;
    if (BGM.running) {
      bgmGainTo(BGM.duck ? 0.34 : BGM.level, 0.6);
      return true;
    }
    BGM.running = true;
    BGM.step = 0;
    BGM.bar = 0;
    BGM.next = ctx.currentTime + 0.14;
    bgmGainTo(BGM.duck ? 0.34 : BGM.level, 1.0);
    if (BGM.timer) clearInterval(BGM.timer);
    BGM.timer = setInterval(tick, 28);
    tick();
    return true;
  };

  /** 반주 정지 (부드럽게 사라짐) */
  A.bgmStop = function () {
    if (BGM.timer) { clearInterval(BGM.timer); BGM.timer = null; }
    BGM.running = false;
    BGM.step = 0;
    BGM.bar = 0;
    if (A.bgmBus) bgmGainTo(0.0001, 0.5);
  };

  A.bgmPlaying = function () { return BGM.running; };

  /** 마이크 모드에서 노래가 잡히면 반주를 살짝 눌러줌(가성비 좋은 사이드체인) */
  A.setDuck = function (on) {
    on = !!on;
    if (BGM.duck === on) return;
    BGM.duck = on;
    if (!BGM.running) return;
    bgmGainTo(on ? 0.34 : BGM.level, on ? 0.22 : 0.38);
  };

  /** 설정 화면에서 반주를 켤 때 짧게 들려주는 미리듣기 */
  A.bgmPreview = function () {
    if (A.muted) return;
    var ctx = ensure();
    if (!ctx) return;
    var t = ctx.currentTime + 0.02;
    var ch = PROG[0];
    A.note(ch.bass, t, { vol: 0.10, dur: 2.2, bright: 0.85, maxHarm: 6 });
    for (var i = 0; i < ch.voicing.length; i++) {
      A.note(ch.voicing[i], t + 0.09 + i * 0.085, { vol: 0.05, dur: 1.7, maxHarm: 5 });
    }
  };

  A.setMuted = function (m) {
    A.muted = !!m;
    var ctx = A.ctx;
    if (!ctx || !A.master) return;
    var t = ctx.currentTime;
    try {
      if (A.master.gain.cancelScheduledValues) A.master.gain.cancelScheduledValues(t);
      A.master.gain.setTargetAtTime(A.muted ? 0.0001 : 1, t, 0.025);
    } catch (e) {
      A.master.gain.value = A.muted ? 0.0001 : 1;
    }
  };

  /** 디버그/테스트용 상태 */
  A.debug = function () {
    return {
      ctxState: A.ctx ? A.ctx.state : null,
      muted: A.muted,
      voices: A.voiceCount,
      bgmRunning: BGM.running,
      bgmStep: BGM.step,
      bgmBar: BGM.bar,
      bgmDuck: BGM.duck,
      bgmGain: A.bgmBus ? A.bgmBus.gain.value : null,
      hasReverb: !!A.reverbIn
    };
  };

  global.DoremiAudio = A;
})(window);
