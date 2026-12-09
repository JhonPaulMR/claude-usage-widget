// Efeitos sonoros sintéticos (Web Audio API) — leves, sem arquivos externos e sem travar a interface.
// Usado exclusivamente para:
//   1. Armas e acertos/KO no Modo de Caça (whip, gun, knife, hammer, hit, ko)
//   2. Mensagens/falas do mascote e abertura do balão de consumo (speech-alert, speech-convo, balloon-open)
(function initSoundFx() {
  let ctx = null;
  let noiseBuf = null;

  function ensureCtx() {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!ctx) ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function getNoiseBuffer(c) {
    if (noiseBuf && noiseBuf.sampleRate === c.sampleRate) return noiseBuf;
    const len = Math.floor(c.sampleRate * 0.45);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    noiseBuf = buf;
    return buf;
  }

  function tone(c, { type = 'sine', f0, f1, start = 0, dur = 0.12, gain = 0.12 }) {
    const t0 = c.currentTime + start;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t0);
    if (f1 != null && f1 !== f0) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    }
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + Math.min(0.012, dur * 0.25));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(c.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  function noise(c, { filterType = 'bandpass', freq0 = 1200, freq1 = 600, q = 1.5, start = 0, dur = 0.12, gain = 0.15 }) {
    const t0 = c.currentTime + start;
    const src = c.createBufferSource();
    src.buffer = getNoiseBuffer(c);
    const flt = c.createBiquadFilter();
    flt.type = filterType;
    flt.Q.setValueAtTime(q, t0);
    flt.frequency.setValueAtTime(freq0, t0);
    if (freq1 != null && freq1 !== freq0) {
      flt.frequency.exponentialRampToValueAtTime(Math.max(40, freq1), t0 + dur);
    }
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + Math.min(0.008, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(flt);
    flt.connect(g);
    g.connect(c.destination);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  // ---- Armas do Modo de Caça ----
  function playWeapon(weaponId) {
    const c = ensureCtx();
    if (!c) return;
    if (weaponId === 'whip') {
      // Assovio rápido de couro seguido de um estalo agudo (crack!)
      noise(c, { filterType: 'bandpass', freq0: 420, freq1: 2400, q: 2.2, start: 0, dur: 0.085, gain: 0.14 });
      noise(c, { filterType: 'highpass', freq0: 2600, freq1: 1100, q: 1.0, start: 0.065, dur: 0.065, gain: 0.26 });
      tone(c, { type: 'triangle', f0: 1500, f1: 260, start: 0.065, dur: 0.045, gain: 0.14 });
    } else if (weaponId === 'gun') {
      // Disparo seco e firme + clique metálico
      noise(c, { filterType: 'bandpass', freq0: 1400, freq1: 240, q: 0.9, start: 0, dur: 0.11, gain: 0.28 });
      tone(c, { type: 'sawtooth', f0: 220, f1: 52, start: 0, dur: 0.09, gain: 0.22 });
      tone(c, { type: 'square', f0: 2600, f1: 1800, start: 0.05, dur: 0.028, gain: 0.04 });
    } else if (weaponId === 'knife') {
      // Corte ágil e metálico (shing!)
      noise(c, { filterType: 'highpass', freq0: 3200, freq1: 900, q: 1.8, start: 0, dur: 0.09, gain: 0.16 });
      tone(c, { type: 'sine', f0: 1950, f1: 3100, start: 0.01, dur: 0.075, gain: 0.07 });
    } else if (weaponId === 'hammer') {
      // Pancada pesada (BONK!) com grave ressonante
      tone(c, { type: 'triangle', f0: 190, f1: 42, start: 0, dur: 0.19, gain: 0.30 });
      tone(c, { type: 'sine', f0: 380, f1: 120, start: 0, dur: 0.11, gain: 0.16 });
      noise(c, { filterType: 'lowpass', freq0: 780, freq1: 140, q: 1.2, start: 0, dur: 0.14, gain: 0.22 });
    }
  }

  function playHit(weaponId, ko = false) {
    const c = ensureCtx();
    if (!c) return;
    if (weaponId === 'hammer') {
      tone(c, { type: 'sine', f0: 520, f1: 220, start: 0.01, dur: 0.11, gain: 0.16 });
    } else {
      tone(c, { type: 'triangle', f0: 640, f1: 260, start: 0, dur: 0.07, gain: 0.14 });
    }
    if (ko) {
      // Pequena queda cômica de KO
      tone(c, { type: 'triangle', f0: 587, f1: 523, start: 0.04, dur: 0.09, gain: 0.13 });
      tone(c, { type: 'triangle', f0: 440, f1: 330, start: 0.13, dur: 0.16, gain: 0.13 });
    }
  }

  // ---- Mensagens do mascote e abertura do balão de consumo ----
  function playSpeech(kind = 'alert') {
    const c = ensureCtx();
    if (!c) return;
    if (kind === 'convo') {
      // Dois tons suaves de sino/marimba (C6 -> E6): conversa/tarefa concluída
      tone(c, { type: 'sine', f0: 1046.5, f1: 1046.5, start: 0, dur: 0.14, gain: 0.09 });
      tone(c, { type: 'sine', f0: 1318.5, f1: 1318.5, start: 0.09, dur: 0.20, gain: 0.085 });
    } else {
      // Pop simpático de aviso do mascote (A5 -> D6)
      tone(c, { type: 'sine', f0: 880, f1: 1174.7, start: 0, dur: 0.13, gain: 0.085 });
    }
  }

  function playBalloonOpen() {
    const c = ensureCtx();
    if (!c) return;
    // Pop bem sutil ao abrir o painel de consumo do mascote
    tone(c, { type: 'sine', f0: 520, f1: 780, start: 0, dur: 0.075, gain: 0.075 });
  }

  const api = { playWeapon, playHit, playSpeech, playBalloonOpen };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.soundFx = api;
})();
