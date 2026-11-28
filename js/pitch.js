/* 도레미 음정 게임 — 음정 유틸 & 피치 감지 (의존성 없음) */
(function (global) {
  'use strict';

  // 고정 도(Do) 기준 계이름. C=Do, D=Re, E=Mi, F=Fa, G=Sol, A=La, B=Ti
  var PC_SOLFEGE = { 0: 'Do', 2: 'Re', 4: 'Mi', 5: 'Fa', 7: 'Sol', 9: 'La', 11: 'Ti' };
  var NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function pc(midi) { var r = Math.round(midi); return ((r % 12) + 12) % 12; }

  function hzToMidi(hz) { return 69 + 12 * Math.log2(hz / 440); }
  function midiToHz(midi) { return 440 * Math.pow(2, (midi - 69) / 12); }
  function noteName(midi) { var r = Math.round(midi); return NOTE_NAMES[pc(r)] + (Math.floor(r / 12) - 1); }
  function solfege(midi) { return PC_SOLFEGE[pc(midi)] || ''; }
  function isDiatonic(midi) { return !!PC_SOLFEGE[pc(midi)]; }

  /** 두 음의 차이(센트). targetMidi 기준으로 hz가 얼마나 벗어났는지. */
  function centsFrom(hz, targetMidi) { return 1200 * Math.log2(hz / midiToHz(targetMidi)); }

  /** lowMidi~highMidi 사이의 흰 건반(계이름이 붙는) 음들 */
  function diatonicNotes(lowMidi, highMidi) {
    var out = [];
    for (var m = Math.ceil(lowMidi); m <= highMidi; m++) {
      if (isDiatonic(m)) out.push(m);
    }
    return out;
  }

  /** 음정(midi) → 세로 위치 0(맨 위, 높은 음) ~ 1(맨 아래, 낮은 음). 위아래 여유 0.7반음 */
  function pitchToNorm(midi, lowMidi, highMidi, pad) {
    pad = pad == null ? 0.7 : pad;
    var lo = lowMidi - pad, hi = highMidi + pad;
    return clamp(1 - (midi - lo) / (hi - lo), 0, 1);
  }

  /**
   * 자기상관(정규화 ACF) 기반 피치 감지.
   * @param {Float32Array} buf 시간영역 샘플
   * @param {number} sampleRate
   * @param {{minHz?:number,maxHz?:number,gate?:number}} opts
   * @returns {{hz:number, clarity:number, rms:number}}
   */
  function detectPitch(buf, sampleRate, opts) {
    opts = opts || {};
    var minHz = opts.minHz || 60;
    var maxHz = opts.maxHz || 1300;
    var gate = opts.gate == null ? 0.010 : opts.gate;
    var n = buf.length, i, lag;

    var rms = 0;
    for (i = 0; i < n; i++) rms += buf[i] * buf[i];
    rms = Math.sqrt(rms / n);
    if (rms < gate) return { hz: 0, clarity: 0, rms: rms };

    var minLag = Math.max(2, Math.floor(sampleRate / maxHz));
    var maxLag = Math.min(n - 3, Math.floor(sampleRate / minHz));
    if (maxLag <= minLag + 2) return { hz: 0, clarity: 0, rms: rms };

    var corr = new Float32Array(maxLag + 2);
    for (lag = minLag; lag <= maxLag; lag++) {
      var sum = 0, e1 = 0, e2 = 0;
      for (i = 0; i < n - lag; i++) {
        var a = buf[i], b = buf[i + lag];
        sum += a * b; e1 += a * a; e2 += b * b;
      }
      corr[lag] = sum / (Math.sqrt(e1 * e2) + 1e-12);
    }

    // 국소 최대 중 가장 강한 지점
    var bestLag = -1, bestVal = -1;
    for (lag = minLag + 1; lag < maxLag; lag++) {
      if (corr[lag] > corr[lag - 1] && corr[lag] >= corr[lag + 1] && corr[lag] > bestVal) {
        bestVal = corr[lag]; bestLag = lag;
      }
    }
    if (bestLag < 0 || bestVal < 0.5) return { hz: 0, clarity: Math.max(0, bestVal), rms: rms };

    // 주기의 정수배(한 옥타브 낮은 음)를 고르는 오류 수정:
    // 가장 짧은 주기부터 훑어, 최대 상관값의 92% 이상인 첫 봉우리를 기본 주기로 사용
    var thresh = bestVal * 0.92;
    for (lag = minLag + 1; lag < maxLag; lag++) {
      if (corr[lag] > corr[lag - 1] && corr[lag] >= corr[lag + 1] && corr[lag] >= thresh) {
        bestLag = lag; bestVal = corr[lag]; break;
      }
    }

    // 포물선 보간으로 정밀화
    var y0 = corr[bestLag - 1], y2 = corr[bestLag + 1];
    var den = (y0 - 2 * corr[bestLag] + y2);
    var shift = Math.abs(den) > 1e-9 ? 0.5 * (y0 - y2) / den : 0;
    shift = clamp(shift, -0.5, 0.5);

    var hz = sampleRate / (bestLag + shift);
    if (hz < minHz * 0.9 || hz > maxHz * 1.1) return { hz: 0, clarity: bestVal, rms: rms };
    return { hz: hz, clarity: bestVal, rms: rms };
  }

  var api = {
    PC_SOLFEGE: PC_SOLFEGE,
    NOTE_NAMES: NOTE_NAMES,
    clamp: clamp,
    hzToMidi: hzToMidi,
    midiToHz: midiToHz,
    noteName: noteName,
    solfege: solfege,
    isDiatonic: isDiatonic,
    centsFrom: centsFrom,
    diatonicNotes: diatonicNotes,
    pitchToNorm: pitchToNorm,
    detectPitch: detectPitch
  };

  global.DoremiPitch = api;
})(window);
