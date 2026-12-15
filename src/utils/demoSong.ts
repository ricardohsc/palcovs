/**
 * Gerador do repertório demonstrativo integrado (3 músicas originais de 6 stems cada).
 *
 * Cada música é sintetizada localmente no navegador via OfflineAudioContext em 6 arquivos WAV
 * reais (Voz Guia, Bateria, Baixo, Guitarra/Violão, Teclado e Outros/Cordas/Metais),
 * acompanhada de letra sincronizada (.lrc) e cifra ChordPro com inversões e extensões:
 *   1. "Samba na Varanda" — Pagode Romântico anos 90 (Tom F · 94 BPM)
 *   2. "Noite de Luz"     — Balada Romântica Clássica (Tom D · 76 BPM)
 *   3. "Estrada Aberta"   — Pop Rock Nacional (Tom G · 112 BPM)
 */
import { db, saveSong, type NewStem } from '../storage/db';

export const DEMO_SONG_IDS = [
  'palcovs-demo-samba-na-varanda',
  'palcovs-demo-noite-de-luz',
  'palcovs-demo-estrada-aberta',
] as const;

export const DEMO_SETLIST_ID = 'palcovs-demo-setlist';

// 22.05 kHz mono 16-bit WAV: som limpo, síntese muito rápida (<300 ms por música)
// e baixo consumo de espaço no IndexedDB/RAM em celulares.
const SAMPLE_RATE = 22050;

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Codifica um AudioBuffer em WAV PCM 16-bit. */
function encodeWav(buffer: AudioBuffer): Blob {
  const numChannels = buffer.numberOfChannels;
  const length = buffer.length;
  const blockAlign = numChannels * 2;
  const dataSize = length * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const ch0 = buffer.getChannelData(0);
  let offset = 44;
  for (let i = 0; i < length; i++) {
    const sample = Math.max(-1, Math.min(1, ch0[i] ?? 0));
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    offset += 2;
  }
  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

function createNoiseBuffer(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

// ------------------------------------------------------------------ Blocos de síntese compartilhados

interface BarChord {
  bass: number;
  fifth: number;
  notes: number[];
}

interface MelodyNote {
  bar: number;
  beat: number;
  len: number;
  midi: number;
}

type StyleKind = 'pagode' | 'balada' | 'poprock';

interface DemoSongSpec {
  id: string;
  title: string;
  artist: string;
  originalKey: string;
  bpm: number;
  style: StyleKind;
  bars: BarChord[];
  melody: MelodyNote[];
  lrc: string;
  chordPro: string;
}

/** 1. Voz Guia (sintetizador vocal expressivo com formante suave e vibrato). */
async function renderVoiceStem(spec: DemoSongSpec, duration: number): Promise<Blob> {
  const ctx = new OfflineAudioContext(1, Math.ceil(duration * SAMPLE_RATE), SAMPLE_RATE);
  const beat = 60 / spec.bpm;
  const bar = beat * 4;

  for (const n of spec.melody) {
    const t = n.bar * bar + n.beat * beat;
    const len = Math.max(0.08, n.len * beat);
    const freq = midiToFreq(n.midi);

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = 'triangle';
    osc2.type = 'sawtooth';
    osc1.frequency.setValueAtTime(freq, t);
    osc2.frequency.setValueAtTime(freq * 1.002, t);

    // Vibrato sutil entra depois do ataque inicial da nota
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.value = spec.style === 'balada' ? 5.0 : 5.6;
    lfoGain.gain.setValueAtTime(0.4, t);
    lfoGain.gain.linearRampToValueAtTime(3.6, t + Math.min(0.25, len * 0.5));
    lfo.connect(lfoGain);
    lfoGain.connect(osc1.frequency);
    lfoGain.connect(osc2.frequency);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = spec.style === 'balada' ? 980 : 1180;
    filter.Q.value = 0.9;

    const g1 = ctx.createGain();
    const g2 = ctx.createGain();
    g1.gain.value = 0.72;
    g2.gain.value = 0.22;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, t);
    env.gain.linearRampToValueAtTime(0.48, t + 0.035);
    env.gain.setValueAtTime(0.4, t + Math.max(0.05, len - 0.07));
    env.gain.exponentialRampToValueAtTime(0.001, t + len);

    osc1.connect(g1).connect(filter);
    osc2.connect(g2).connect(filter);
    filter.connect(env).connect(ctx.destination);

    osc1.start(t);
    osc2.start(t);
    lfo.start(t);
    osc1.stop(t + len + 0.03);
    osc2.stop(t + len + 0.03);
    lfo.stop(t + len + 0.03);
  }

  return encodeWav(await ctx.startRendering());
}

/** 2. Bateria / Percussão adaptada ao estilo (Pagode, Balada ou Pop Rock). */
async function renderDrumsStem(spec: DemoSongSpec, duration: number): Promise<Blob> {
  const ctx = new OfflineAudioContext(1, Math.ceil(duration * SAMPLE_RATE), SAMPLE_RATE);
  const noise = createNoiseBuffer(ctx, 0.35);
  const beat = 60 / spec.bpm;
  const bar = beat * 4;
  const totalBars = spec.bars.length;

  const kick = (t: number, pitchStart = 135, pitchEnd = 45, amp = 0.85, decay = 0.22) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.frequency.setValueAtTime(pitchStart, t);
    osc.frequency.exponentialRampToValueAtTime(pitchEnd, t + 0.11);
    g.gain.setValueAtTime(amp, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + decay);
    osc.connect(g).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + decay + 0.02);
  };

  const snare = (t: number, amp = 0.42, rim = false) => {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = rim ? 2600 : 1750;
    const g = ctx.createGain();
    g.gain.setValueAtTime(amp, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + (rim ? 0.06 : 0.17));
    src.connect(bp).connect(g).connect(ctx.destination);
    src.start(t);
    src.stop(t + 0.2);

    const osc = ctx.createOscillator();
    const og = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(rim ? 420 : 205, t);
    osc.frequency.exponentialRampToValueAtTime(rim ? 290 : 125, t + 0.07);
    og.gain.setValueAtTime(amp * 0.75, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    osc.connect(og).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.11);
  };

  const hat = (t: number, open = false, amp = 0.12) => {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = open ? 6200 : 7600;
    const g = ctx.createGain();
    const d = open ? 0.24 : 0.045;
    g.gain.setValueAtTime(amp, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + d);
    src.connect(hp).connect(g).connect(ctx.destination);
    src.start(t);
    src.stop(t + d + 0.02);
  };

  for (let b = 0; b < totalBars; b++) {
    const t0 = b * bar;
    const isFinal = b === totalBars - 1;
    if (isFinal) {
      kick(t0);
      hat(t0, true, 0.22);
      continue;
    }

    if (spec.style === 'pagode') {
      // Surdo: tempo 1 abafado + tempo 2 aberto grave; tempo 3 abafado + tempo 4 aberto
      kick(t0, 92, 58, 0.45, 0.12);
      kick(t0 + beat, 108, 46, 0.9, 0.28);
      kick(t0 + beat * 2, 92, 58, 0.45, 0.12);
      kick(t0 + beat * 3, 108, 46, 0.9, 0.28);
      // Tantan / aro de caixa em célula de partido-alto
      snare(t0 + beat * 0.75, 0.26, true);
      snare(t0 + beat * 1.5, 0.34, true);
      snare(t0 + beat * 2.75, 0.26, true);
      snare(t0 + beat * 3.5, 0.38, true);
      // Pandeiro em semicolcheias acentuadas
      for (let s = 0; s < 16; s++) {
        const accent = s % 4 === 2 ? 0.15 : s % 2 === 0 ? 0.09 : 0.06;
        hat(t0 + s * (beat / 4), false, accent);
      }
      if (b === 5 || b === 13) {
        snare(t0 + beat * 3.25, 0.32, false);
        snare(t0 + beat * 3.5, 0.38, false);
        snare(t0 + beat * 3.75, 0.44, false);
      }
    } else if (spec.style === 'balada') {
      // Balada romântica lenta: bumbo espaçado, caixa cheia nos tempos 2 e 4, ride suave
      kick(t0, 120, 44, 0.85, 0.26);
      kick(t0 + beat * 2.5, 115, 44, 0.65, 0.22);
      snare(t0 + beat, 0.4, false);
      snare(t0 + beat * 3, 0.44, false);
      for (let e = 0; e < 8; e++) {
        hat(t0 + e * (beat / 2), e === 0 && (b === 6 || b === 14), e % 2 === 0 ? 0.12 : 0.07);
      }
      if (b === 5 || b === 13) {
        snare(t0 + beat * 3.5, 0.34, false);
        snare(t0 + beat * 3.75, 0.42, false);
      }
    } else {
      // Pop Rock: bumbo pulsante, caixa firme no 2 e 4, chimbal em colcheias
      kick(t0, 145, 46, 0.9, 0.22);
      kick(t0 + beat * 1.5, 130, 46, 0.55, 0.18);
      kick(t0 + beat * 2, 145, 46, 0.85, 0.22);
      kick(t0 + beat * 2.5, 135, 46, 0.6, 0.18);
      snare(t0 + beat, 0.48, false);
      snare(t0 + beat * 3, 0.52, false);
      for (let e = 0; e < 8; e++) {
        hat(t0 + e * (beat / 2), e === 7 && b % 4 === 3, e % 2 === 0 ? 0.13 : 0.08);
      }
      if (b === 5 || b === 13) {
        snare(t0 + beat * 3.5, 0.4, false);
        snare(t0 + beat * 3.75, 0.48, false);
      }
    }
  }

  return encodeWav(await ctx.startRendering());
}

/** 3. Baixo elétrico com groove por estilo. */
async function renderBassStem(spec: DemoSongSpec, duration: number): Promise<Blob> {
  const ctx = new OfflineAudioContext(1, Math.ceil(duration * SAMPLE_RATE), SAMPLE_RATE);
  const beat = 60 / spec.bpm;
  const bar = beat * 4;

  const pluck = (midi: number, t: number, len: number, vel = 0.58) => {
    const osc = ctx.createOscillator();
    const sub = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    sub.type = 'sine';
    const f = midiToFreq(midi);
    osc.frequency.setValueAtTime(f, t);
    sub.frequency.setValueAtTime(f, t);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(spec.style === 'balada' ? 420 : 580, t);
    filter.frequency.exponentialRampToValueAtTime(170, t + Math.min(len, 0.35));

    const subG = ctx.createGain();
    subG.gain.value = 0.55;

    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(vel, t + 0.012);
    g.gain.setValueAtTime(vel * 0.72, t + Math.max(0.02, len - 0.05));
    g.gain.exponentialRampToValueAtTime(0.001, t + len);

    osc.connect(filter);
    sub.connect(subG).connect(filter);
    filter.connect(g).connect(ctx.destination);
    osc.start(t);
    sub.start(t);
    osc.stop(t + len + 0.02);
    sub.stop(t + len + 0.02);
  };

  spec.bars.forEach((h, b) => {
    const t0 = b * bar;
    if (b === spec.bars.length - 1) {
      pluck(h.bass, t0, bar * 0.92, 0.62);
      return;
    }
    if (spec.style === 'pagode') {
      pluck(h.bass, t0, beat * 0.85, 0.58);
      pluck(h.fifth, t0 + beat * 0.75, beat * 0.65, 0.48);
      pluck(h.bass, t0 + beat * 1.5, beat * 0.9, 0.55);
      pluck(h.bass + 12, t0 + beat * 2.5, beat * 0.45, 0.44);
      pluck(h.fifth, t0 + beat * 3.0, beat * 0.85, 0.54);
    } else if (spec.style === 'balada') {
      pluck(h.bass, t0, beat * 2.3, 0.6);
      pluck(h.fifth, t0 + beat * 2.5, beat * 0.85, 0.48);
      pluck(h.bass, t0 + beat * 3.5, beat * 0.45, 0.5);
    } else {
      for (let e = 0; e < 8; e++) {
        const midi = e === 4 || e === 5 ? h.fifth : h.bass;
        pluck(midi, t0 + e * (beat / 2), beat * 0.44, e % 2 === 0 ? 0.56 : 0.42);
      }
    }
  });

  return encodeWav(await ctx.startRendering());
}

/** 4. Guitarra / Violão / Cavaco (dedilhado ou levada rítmica). */
async function renderGuitarStem(spec: DemoSongSpec, duration: number): Promise<Blob> {
  const ctx = new OfflineAudioContext(1, Math.ceil(duration * SAMPLE_RATE), SAMPLE_RATE);
  const beat = 60 / spec.bpm;
  const bar = beat * 4;

  const strumNote = (midi: number, t: number, len: number, vel: number, bright = 2400) => {
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(midiToFreq(midi), t);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(bright, t);
    filter.frequency.exponentialRampToValueAtTime(650, t + Math.min(len, 0.45));
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(vel, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, t + len);
    osc.connect(filter).connect(g).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + len + 0.02);
  };

  const strumChord = (notes: number[], t: number, len: number, vel: number, bright = 2500) => {
    notes.forEach((m, i) => strumNote(m, t + i * 0.011, len, vel, bright));
  };

  spec.bars.forEach((h, b) => {
    const t0 = b * bar;
    const high = h.notes.map((n) => n + 12);
    if (b === spec.bars.length - 1) {
      strumChord(h.notes, t0, bar * 0.9, 0.14);
      return;
    }

    if (spec.style === 'pagode') {
      // Cavaco / violão sincopado em levada de pagode
      const hits: [number, number, number][] = [
        [0, 0.35, 0.13],
        [0.75, 0.35, 0.12],
        [1.5, 0.45, 0.14],
        [2.25, 0.3, 0.11],
        [2.75, 0.35, 0.12],
        [3.5, 0.4, 0.14],
      ];
      for (const [off, dur, vel] of hits) {
        strumChord(high, t0 + off * beat, dur * beat, vel, 3200);
      }
    } else if (spec.style === 'balada') {
      // Guitarra limpa arpejada em colcheias
      const pattern = [0, 1, 2, 3, 2, 1, 3, 2];
      pattern.forEach((idx, e) => {
        const midi = h.notes[idx % h.notes.length] ?? 60;
        strumNote(midi, t0 + e * (beat / 2), beat * 1.1, 0.17, 2100);
      });
    } else {
      // Pop Rock: levada de violão/guitarra base
      const hits: [number, number, number][] = [
        [0, 0.9, 0.14],
        [1.0, 0.45, 0.11],
        [1.5, 0.8, 0.13],
        [2.5, 0.45, 0.12],
        [3.0, 0.8, 0.14],
      ];
      for (const [off, dur, vel] of hits) {
        strumChord(h.notes, t0 + off * beat, dur * beat, vel, 2600);
      }
    }
  });

  return encodeWav(await ctx.startRendering());
}

/** 5. Teclado / Piano Elétrico (Rhodes/EP quente com voicings completos). */
async function renderKeysStem(spec: DemoSongSpec, duration: number): Promise<Blob> {
  const ctx = new OfflineAudioContext(1, Math.ceil(duration * SAMPLE_RATE), SAMPLE_RATE);
  const beat = 60 / spec.bpm;
  const bar = beat * 4;

  const playChord = (notes: number[], t: number, len: number, vel = 0.14) => {
    for (const midi of notes) {
      const osc = ctx.createOscillator();
      const bell = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const g = ctx.createGain();
      const bg = ctx.createGain();
      osc.type = 'triangle';
      bell.type = 'sine';
      const f = midiToFreq(midi);
      osc.frequency.setValueAtTime(f, t);
      bell.frequency.setValueAtTime(f * 2, t);
      bg.gain.setValueAtTime(0.28, t);
      bg.gain.exponentialRampToValueAtTime(0.02, t + Math.min(len, 0.5));

      filter.type = 'lowpass';
      filter.frequency.value = 1900;

      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(vel, t + 0.018);
      g.gain.exponentialRampToValueAtTime(vel * 0.45, t + len * 0.7);
      g.gain.exponentialRampToValueAtTime(0.001, t + len);

      osc.connect(filter);
      bell.connect(bg).connect(filter);
      filter.connect(g).connect(ctx.destination);
      osc.start(t);
      bell.start(t);
      osc.stop(t + len + 0.03);
      bell.stop(t + len + 0.03);
    }
  };

  spec.bars.forEach((h, b) => {
    const t0 = b * bar;
    if (b === spec.bars.length - 1) {
      playChord(h.notes, t0, bar * 0.95, 0.16);
      return;
    }
    if (spec.style === 'balada') {
      playChord(h.notes, t0, beat * 3.8, 0.16);
    } else {
      playChord(h.notes, t0, beat * 2.1, 0.15);
      playChord(h.notes, t0 + beat * 2.5, beat * 1.4, 0.12);
    }
  });

  return encodeWav(await ctx.startRendering());
}

/** 6. Outros (Cordas / Metais / Synth Pad que crescem nos refrões). */
async function renderOthersStem(spec: DemoSongSpec, duration: number): Promise<Blob> {
  const ctx = new OfflineAudioContext(1, Math.ceil(duration * SAMPLE_RATE), SAMPLE_RATE);
  const beat = 60 / spec.bpm;
  const bar = beat * 4;

  const padChord = (notes: number[], t: number, len: number, vel: number) => {
    for (const midi of notes) {
      const f = midiToFreq(midi + 12);
      const oscA = ctx.createOscillator();
      const oscB = ctx.createOscillator();
      oscA.type = 'sawtooth';
      oscB.type = 'sawtooth';
      oscA.frequency.setValueAtTime(f * 0.996, t);
      oscB.frequency.setValueAtTime(f * 1.004, t);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = spec.style === 'pagode' ? 1650 : 1250;

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(vel, t + Math.min(0.35, len * 0.35));
      g.gain.setValueAtTime(vel * 0.85, t + Math.max(0.1, len - 0.3));
      g.gain.exponentialRampToValueAtTime(0.001, t + len);

      oscA.connect(lp);
      oscB.connect(lp);
      lp.connect(g).connect(ctx.destination);
      oscA.start(t);
      oscB.start(t);
      oscA.stop(t + len + 0.04);
      oscB.stop(t + len + 0.04);
    }
  };

  spec.bars.forEach((h, b) => {
    const t0 = b * bar;
    const isChorus = (b >= 6 && b <= 9) || (b >= 14 && b <= 17);
    const isIntro = b < 2;
    if (isChorus || isIntro) {
      padChord(h.notes.slice(0, 3), t0, bar * 0.96, isChorus ? 0.085 : 0.055);
    }
  });

  return encodeWav(await ctx.startRendering());
}

// ------------------------------------------------------------------ Definições das 3 músicas originais

function makeDemoSpecs(): DemoSongSpec[] {
  // 1) PAGODE ROMÂNTICO ANOS 90 — Tom F · 94 BPM (18 compassos ≈ 46s)
  const Fmaj7: BarChord = { bass: 41, fifth: 48, notes: [53, 57, 60, 64] };
  const FA: BarChord = { bass: 45, fifth: 48, notes: [53, 57, 60, 65] }; // F/A
  const Bbmaj7: BarChord = { bass: 46, fifth: 53, notes: [53, 58, 62, 65] };
  const Gm7: BarChord = { bass: 43, fifth: 50, notes: [55, 58, 62, 65] };
  const C7: BarChord = { bass: 48, fifth: 55, notes: [52, 55, 58, 60] };
  const Am7: BarChord = { bass: 45, fifth: 52, notes: [52, 55, 57, 60] };
  const Dm7: BarChord = { bass: 50, fifth: 45, notes: [53, 57, 60, 62] };
  const CE: BarChord = { bass: 40, fifth: 48, notes: [52, 55, 60, 64] }; // C/E

  const pagodeBars: BarChord[] = [
    Fmaj7, C7,
    Fmaj7, Am7, Gm7, C7,
    Bbmaj7, FA, Gm7, C7,
    Dm7, Am7, Bbmaj7, CE,
    Bbmaj7, FA, Gm7, Fmaj7,
  ];
  const pagodeVerse = (s: number): MelodyNote[] => [
    { bar: s, beat: 0, len: 1.25, midi: 69 },
    { bar: s, beat: 1.5, len: 1.0, midi: 72 },
    { bar: s, beat: 2.5, len: 1.25, midi: 69 },
    { bar: s + 1, beat: 0, len: 1.25, midi: 67 },
    { bar: s + 1, beat: 1.5, len: 2.0, midi: 64 },
    { bar: s + 2, beat: 0, len: 1.25, midi: 65 },
    { bar: s + 2, beat: 1.5, len: 1.0, midi: 69 },
    { bar: s + 2, beat: 2.5, len: 1.25, midi: 70 },
    { bar: s + 3, beat: 0, len: 1.5, midi: 67 },
    { bar: s + 3, beat: 1.75, len: 1.8, midi: 64 },
  ];
  const pagodeChorus = (s: number, endTonic: boolean): MelodyNote[] => [
    { bar: s, beat: 0, len: 1.25, midi: 74 },
    { bar: s, beat: 1.5, len: 1.0, midi: 72 },
    { bar: s, beat: 2.5, len: 1.25, midi: 70 },
    { bar: s + 1, beat: 0, len: 1.25, midi: 72 },
    { bar: s + 1, beat: 1.5, len: 2.0, midi: 69 },
    { bar: s + 2, beat: 0, len: 1.25, midi: 70 },
    { bar: s + 2, beat: 1.5, len: 1.5, midi: 67 },
    ...(endTonic
      ? [{ bar: s + 3, beat: 0, len: 3.4, midi: 65 }]
      : [
          { bar: s + 3, beat: 0, len: 1.5, midi: 72 },
          { bar: s + 3, beat: 1.75, len: 1.8, midi: 67 },
        ]),
  ];

  // Compasso pagode (94 BPM) = 2.553s
  const pagodeSpec: DemoSongSpec = {
    id: DEMO_SONG_IDS[0],
    title: 'Samba na Varanda',
    artist: 'PalcoVS · Pagode Romântico',
    originalKey: 'F',
    bpm: 94,
    style: 'pagode',
    bars: pagodeBars,
    melody: [
      ...pagodeVerse(2),
      ...pagodeChorus(6, false),
      ...pagodeVerse(10),
      ...pagodeChorus(14, true),
    ],
    lrc: `[ti:Samba na Varanda]
[ar:PalcoVS · Pagode Romântico]
[00:00.00](Introdução — Cavaco, Surdo e Pandeiro)
[00:05.11]Quando a tarde cai dourada e o pandeiro vai chamar
[00:07.66]O cavaco entra macio pra saudade descansar
[00:10.21]Cada nota nessa roda faz o peito suspirar
[00:12.77]Vem dançar bem coladinho que a noite vai começar
[00:15.32]Samba na varanda, coração a mil no ar
[00:17.87]Deixa o surdo marcar forte pro sorriso iluminar
[00:20.43]Quem já amou sabe o segredo de cantar pra não chorar
[00:22.98]Nessa roda de alegria o amor voltou pra ficar
[00:25.53]Tem cheiro de café quente e conversa boa no quintal
[00:28.09]O violão responde leve num acorde natural
[00:30.64]Sobe o tom se precisar que a banda inteira vai igual
[00:33.19]Nossa história em cada verso fica linda no final
[00:35.74]Samba na varanda, coração a mil no ar
[00:38.30]Deixa o surdo marcar forte pro sorriso iluminar
[00:40.85]Quem já amou sabe o segredo de cantar pra não chorar
[00:43.40]Nessa roda de alegria o amor ficou pra ficar`,
    chordPro: `{title: Samba na Varanda}
{artist: PalcoVS · Pagode Romântico}
{key: F}
{tempo: 94}

{c: Introdução}
[Fmaj7]  [C7]

{c: Verso 1}
[Fmaj7]Quando a tarde cai dourada e o pandeiro vai chamar
[Am7]O cavaco entra macio pra saudade descansar
[Gm7]Cada nota nessa roda faz o peito suspirar
[C7]Vem dançar bem coladinho que a noite vai começar

{soc: Refrão}
[Bbmaj7]Samba na varanda, coração a mil no ar
[F/A]Deixa o surdo marcar forte pro sorriso iluminar
[Gm7]Quem já amou sabe o segredo de cantar pra não chorar
[C7]Nessa roda de alegria o amor voltou pra ficar
{eoc}

{c: Verso 2}
[Dm7]Tem cheiro de café quente e conversa boa no quintal
[Am7]O violão responde leve num acorde natural
[Bbmaj7]Sobe o tom se precisar que a banda inteira vai igual
[C/E]Nossa história em cada verso fica linda no final

{soc: Refrão Final}
[Bbmaj7]Samba na varanda, coração a mil no ar
[F/A]Deixa o surdo marcar forte pro sorriso iluminar
[Gm7]Quem já amou sabe o segredo de cantar pra não chorar
[Fmaj7]Nessa roda de alegria o amor ficou pra ficar
{eoc}`,
  };

  // 2) BALADA ROMÂNTICA CLÁSSICA — Tom D · 76 BPM (18 compassos ≈ 56.8s)
  const Dmaj: BarChord = { bass: 38, fifth: 45, notes: [50, 54, 57, 62] };
  const ACs: BarChord = { bass: 37, fifth: 45, notes: [52, 57, 61, 64] }; // A/C#
  const Bm7: BarChord = { bass: 47, fifth: 42, notes: [50, 54, 57, 59] };
  const Gmaj: BarChord = { bass: 43, fifth: 50, notes: [50, 55, 59, 62] };
  const DF: BarChord = { bass: 42, fifth: 45, notes: [50, 54, 57, 62] }; // D/F#
  const Em7: BarChord = { bass: 40, fifth: 47, notes: [52, 55, 59, 62] };
  const A7: BarChord = { bass: 45, fifth: 52, notes: [52, 55, 57, 61] };

  const baladaBars: BarChord[] = [
    Dmaj, ACs,
    Dmaj, ACs, Bm7, Gmaj,
    Gmaj, DF, Em7, A7,
    Dmaj, ACs, Bm7, Gmaj,
    Gmaj, DF, Em7, Dmaj,
  ];
  const baladaVerse = (s: number): MelodyNote[] => [
    { bar: s, beat: 0, len: 1.5, midi: 66 },
    { bar: s, beat: 1.5, len: 1.0, midi: 69 },
    { bar: s, beat: 2.5, len: 1.3, midi: 66 },
    { bar: s + 1, beat: 0, len: 1.5, midi: 64 },
    { bar: s + 1, beat: 1.5, len: 2.2, midi: 61 },
    { bar: s + 2, beat: 0, len: 1.5, midi: 62 },
    { bar: s + 2, beat: 1.5, len: 1.0, midi: 66 },
    { bar: s + 2, beat: 2.5, len: 1.3, midi: 69 },
    { bar: s + 3, beat: 0, len: 1.5, midi: 67 },
    { bar: s + 3, beat: 1.5, len: 2.2, midi: 66 },
  ];
  const baladaChorus = (s: number, endTonic: boolean): MelodyNote[] => [
    { bar: s, beat: 0, len: 1.5, midi: 71 },
    { bar: s, beat: 1.5, len: 1.0, midi: 69 },
    { bar: s, beat: 2.5, len: 1.3, midi: 67 },
    { bar: s + 1, beat: 0, len: 1.5, midi: 69 },
    { bar: s + 1, beat: 1.5, len: 2.2, midi: 66 },
    { bar: s + 2, beat: 0, len: 1.5, midi: 67 },
    { bar: s + 2, beat: 1.5, len: 1.8, midi: 64 },
    ...(endTonic
      ? [{ bar: s + 3, beat: 0, len: 3.5, midi: 62 }]
      : [
          { bar: s + 3, beat: 0, len: 1.5, midi: 69 },
          { bar: s + 3, beat: 1.5, len: 2.0, midi: 64 },
        ]),
  ];

  // Compasso balada (76 BPM) = 3.1579s
  const baladaSpec: DemoSongSpec = {
    id: DEMO_SONG_IDS[1],
    title: 'Noite de Luz',
    artist: 'PalcoVS · Balada Romântica',
    originalKey: 'D',
    bpm: 76,
    style: 'balada',
    bars: baladaBars,
    melody: [
      ...baladaVerse(2),
      ...baladaChorus(6, false),
      ...baladaVerse(10),
      ...baladaChorus(14, true),
    ],
    lrc: `[ti:Noite de Luz]
[ar:PalcoVS · Balada Romântica]
[00:00.00](Introdução — Piano, Guitarra Limpa e Cordas)
[00:06.32]Olho pela janela e a cidade inteira acalma
[00:09.47]Cada estrela acesa traz de volta o teu olhar
[00:12.63]No silêncio dessa noite o piano fala à alma
[00:15.79]E as cordas sobem lentas só pra me fazer lembrar
[00:18.95]É noite de luz, é tempo de amar sem medo
[00:22.11]O teu nome ecoa doce feito um lindo segredo
[00:25.26]Mesmo longe o coração conhece o caminho inteiro
[00:28.42]De voltar pro teu abraço verdadeiro
[00:31.58]O mar reflete o brilho da lua sobre a areia
[00:34.74]E a guitarra dedilha o que eu não sei dizer
[00:37.89]Toda vez que eu canto essa melodia cheia
[00:41.05]Sinto o mundo inteiro renascer
[00:44.21]É noite de luz, é tempo de amar sem medo
[00:47.37]O teu nome ecoa doce feito um lindo segredo
[00:50.53]Mesmo longe o coração conhece o caminho inteiro
[00:53.68]Pra ficar no teu abraço verdadeiro`,
    chordPro: `{title: Noite de Luz}
{artist: PalcoVS · Balada Romântica}
{key: D}
{tempo: 76}

{c: Introdução}
[D]  [A/C#]

{c: Verso 1}
[D]Olho pela janela e a cidade inteira acalma
[A/C#]Cada estrela acesa traz de volta o teu olhar
[Bm7]No silêncio dessa noite o piano fala à alma
[G]E as cordas sobem lentas só pra me fazer lembrar

{soc: Refrão}
[G]É noite de luz, é tempo de amar sem medo
[D/F#]O teu nome ecoa doce feito um lindo segredo
[Em7]Mesmo longe o coração conhece o caminho inteiro
[A7]De voltar pro teu abraço verdadeiro
{eoc}

{c: Verso 2}
[D]O mar reflete o brilho da lua sobre a areia
[A/C#]E a guitarra dedilha o que eu não sei dizer
[Bm7]Toda vez que eu canto essa melodia cheia
[G]Sinto o mundo inteiro renascer

{soc: Refrão Final}
[G]É noite de luz, é tempo de amar sem medo
[D/F#]O teu nome ecoa doce feito um lindo segredo
[Em7]Mesmo longe o coração conhece o caminho inteiro
[D]Pra ficar no teu abraço verdadeiro
{eoc}`,
  };

  // 3) POP ROCK NACIONAL — Tom G · 112 BPM (18 compassos ≈ 38.6s)
  const Gpop: BarChord = { bass: 43, fifth: 50, notes: [55, 59, 62, 67] };
  const DFpop: BarChord = { bass: 42, fifth: 50, notes: [54, 57, 62, 66] }; // D/F#
  const Em7pop: BarChord = { bass: 40, fifth: 47, notes: [52, 55, 59, 62] };
  const Cadd9: BarChord = { bass: 48, fifth: 55, notes: [55, 60, 62, 64] };
  const GBpop: BarChord = { bass: 47, fifth: 50, notes: [55, 59, 62, 67] }; // G/B
  const Am7pop: BarChord = { bass: 45, fifth: 52, notes: [55, 57, 60, 64] };
  const D7pop: BarChord = { bass: 50, fifth: 45, notes: [54, 57, 60, 62] };

  const popBars: BarChord[] = [
    Gpop, DFpop,
    Gpop, DFpop, Em7pop, Cadd9,
    Cadd9, GBpop, Am7pop, D7pop,
    Gpop, DFpop, Em7pop, Cadd9,
    Cadd9, GBpop, Am7pop, Gpop,
  ];
  const popVerse = (s: number): MelodyNote[] => [
    { bar: s, beat: 0, len: 1.5, midi: 71 },
    { bar: s, beat: 1.5, len: 1.0, midi: 74 },
    { bar: s, beat: 2.5, len: 1.2, midi: 71 },
    { bar: s + 1, beat: 0, len: 1.5, midi: 69 },
    { bar: s + 1, beat: 1.5, len: 2.0, midi: 66 },
    { bar: s + 2, beat: 0, len: 1.5, midi: 67 },
    { bar: s + 2, beat: 1.5, len: 1.0, midi: 71 },
    { bar: s + 2, beat: 2.5, len: 1.2, midi: 74 },
    { bar: s + 3, beat: 0, len: 1.5, midi: 72 },
    { bar: s + 3, beat: 1.5, len: 2.0, midi: 71 },
  ];
  const popChorus = (s: number, endTonic: boolean): MelodyNote[] => [
    { bar: s, beat: 0, len: 1.5, midi: 76 },
    { bar: s, beat: 1.5, len: 1.0, midi: 74 },
    { bar: s, beat: 2.5, len: 1.2, midi: 72 },
    { bar: s + 1, beat: 0, len: 1.5, midi: 74 },
    { bar: s + 1, beat: 1.5, len: 2.0, midi: 71 },
    { bar: s + 2, beat: 0, len: 1.5, midi: 72 },
    { bar: s + 2, beat: 1.5, len: 1.5, midi: 69 },
    ...(endTonic
      ? [{ bar: s + 3, beat: 0, len: 3.4, midi: 67 }]
      : [
          { bar: s + 3, beat: 0, len: 1.5, midi: 74 },
          { bar: s + 3, beat: 1.5, len: 1.8, midi: 69 },
        ]),
  ];

  // Compasso pop rock (112 BPM) = 2.1429s
  const popSpec: DemoSongSpec = {
    id: DEMO_SONG_IDS[2],
    title: 'Estrada Aberta',
    artist: 'PalcoVS · Pop Rock',
    originalKey: 'G',
    bpm: 112,
    style: 'poprock',
    bars: popBars,
    melody: [
      ...popVerse(2),
      ...popChorus(6, false),
      ...popVerse(10),
      ...popChorus(14, true),
    ],
    lrc: `[ti:Estrada Aberta]
[ar:PalcoVS · Pop Rock]
[00:00.00](Introdução — Bateria, Baixo e Guitarra)
[00:04.29]Quando a luz do palco acende e o som vai começar
[00:06.43]Cada faixa no seu ponto pronta pra tocar
[00:08.57]Sobe o tom ou baixa o pulso sem sair do lugar
[00:10.71]Tudo junto no compasso pra gente cantar
[00:12.86]Estrada aberta, sol no rosto, aumenta o som no ar
[00:15.00]Sem perder a harmonia nem o tempo errar
[00:17.14]Muta a guia quando entrar, deixa o baixo soar
[00:19.29]O palco inteiro aceso pronto pra brilhar
[00:21.43]Bateria marca o passo, o teclado vem atrás
[00:23.57]Cifra muda junto ao tom, não te deixa pra trás
[00:25.71]Tudo salvo no aparelho, sem internet faz
[00:27.86]Seu repertório inteiro sempre pronto e em paz
[00:30.00]Estrada aberta, sol no rosto, aumenta o som no ar
[00:32.14]Sem perder a harmonia nem o tempo errar
[00:34.29]Muta a guia quando entrar, deixa o baixo soar
[00:36.43]PalcoVS no controle — pode começar!`,
    chordPro: `{title: Estrada Aberta}
{artist: PalcoVS · Pop Rock}
{key: G}
{tempo: 112}

{c: Introdução}
[G]  [D/F#]

{c: Verso 1}
[G]Quando a luz do palco acende e o som vai começar
[D/F#]Cada faixa no seu ponto pronta pra tocar
[Em7]Sobe o tom ou baixa o pulso sem sair do lugar
[Cadd9]Tudo junto no compasso pra gente cantar

{soc: Refrão}
[Cadd9]Estrada aberta, sol no rosto, aumenta o som no ar
[G/B]Sem perder a harmonia nem o tempo errar
[Am7]Muta a guia quando entrar, deixa o baixo soar
[D7]O palco inteiro aceso pronto pra brilhar
{eoc}

{c: Verso 2}
[G]Bateria marca o passo, o teclado vem atrás
[D/F#]Cifra muda junto ao tom, não te deixa pra trás
[Em7]Tudo salvo no aparelho, sem internet faz
[Cadd9]Seu repertório inteiro sempre pronto e em paz

{soc: Refrão Final}
[Cadd9]Estrada aberta, sol no rosto, aumenta o som no ar
[G/B]Sem perder a harmonia nem o tempo errar
[Am7]Muta a guia quando entrar, deixa o baixo soar
[G]PalcoVS no controle — pode começar!
{eoc}`,
  };

  return [pagodeSpec, baladaSpec, popSpec];
}

async function renderAndSaveDemo(spec: DemoSongSpec): Promise<string> {
  const duration = spec.bars.length * (60 / spec.bpm) * 4;
  const [voz, bateria, baixo, guitarra, teclado, outros] = await Promise.all([
    renderVoiceStem(spec, duration),
    renderDrumsStem(spec, duration),
    renderBassStem(spec, duration),
    renderGuitarStem(spec, duration),
    renderKeysStem(spec, duration),
    renderOthersStem(spec, duration),
  ]);

  const guitarLabel =
    spec.style === 'pagode'
      ? 'Cavaco / Violão'
      : spec.style === 'balada'
        ? 'Guitarra Limpa'
        : 'Guitarra Base';
  const drumsLabel = spec.style === 'pagode' ? 'Surdo / Pandeiro' : 'Bateria';
  const keysLabel = spec.style === 'balada' ? 'Piano' : 'Teclado / EP';
  const othersLabel = spec.style === 'pagode' ? 'Metais / Pad' : 'Cordas / Strings';

  const stems: NewStem[] = [
    { role: 'voz', name: 'Voz Guia', blob: voz },
    { role: 'bateria', name: drumsLabel, blob: bateria },
    { role: 'baixo', name: 'Baixo', blob: baixo },
    { role: 'guitarra', name: guitarLabel, blob: guitarra },
    { role: 'teclado', name: keysLabel, blob: teclado },
    { role: 'outros', name: othersLabel, blob: outros },
  ];

  return saveSong(
    {
      id: spec.id,
      title: spec.title,
      artist: spec.artist,
      originalKey: spec.originalKey,
      bpm: spec.bpm,
      lrc: spec.lrc,
      chordPro: spec.chordPro,
      isDemo: true,
    },
    stems,
  );
}

let seeding: Promise<void> | null = null;

/** Recria todas as 3 músicas demonstrativas de 6 stems e atualiza o setlist de exemplo. */
export async function createDemoRepertoire(): Promise<void> {
  const specs = makeDemoSpecs();
  const ids: string[] = [];
  for (const spec of specs) {
    ids.push(await renderAndSaveDemo(spec));
  }
  const now = Date.now();
  await db.setlists.put({
    id: DEMO_SETLIST_ID,
    name: 'Show de Exemplo (3 músicas)',
    songIds: ids,
    createdAt: now,
    updatedAt: now,
  });
}

/**
 * Garante que o repertório demo de 3 músicas (6 stems cada) esteja disponível no primeiro acesso
 * — e também atualiza automaticamente quem já tinha a versão antiga de 1 demo.
 */
export async function ensureDemoSeeded(): Promise<void> {
  if (seeding) {
    await seeding;
    return;
  }

  const existing = await db.songs.bulkGet([...DEMO_SONG_IDS]);
  const missing = makeDemoSpecs().filter((_, i) => !existing[i]);
  if (missing.length === 0) return;

  // Só faz auto-seed se o usuário ainda não apagou manualmente os demos ou se está no primeiro acesso/upgrade.
  const allSongs = await db.songs.toArray();
  const hasUserSongs = allSongs.some((s) => !s.isDemo);
  if (hasUserSongs && existing.some(Boolean)) return;

  seeding = (async () => {
    for (const spec of missing) {
      await renderAndSaveDemo(spec);
    }
    // Remove a demo antiga de 4 stems se existir (substituída pela versão completa de 6 stems).
    const oldDemo = await db.songs.get('palcovs-demo-luz-do-palco');
    if (oldDemo) {
      await db.stemBlobs.where('songId').equals(oldDemo.id).delete();
      await db.songs.delete(oldDemo.id);
    }
    const now = Date.now();
    await db.setlists.put({
      id: DEMO_SETLIST_ID,
      name: 'Show de Exemplo (3 músicas)',
      songIds: [...DEMO_SONG_IDS],
      createdAt: now,
      updatedAt: now,
    });
  })();

  try {
    await seeding;
  } finally {
    seeding = null;
  }
}
