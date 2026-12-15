/**
 * Gerador da música de demonstração integrada ("Luz do Palco").
 *
 * Usa OfflineAudioContext para sintetizar 4 stems WAV reais (Bateria, Baixo, Base de Acordes
 * e Melodia Guia) diretamente no navegador, sem depender de arquivos externos nem servidor.
 * Assim qualquer pessoa que abrir o app na Vercel consegue testar mixer, tom, velocidade,
 * letras sincronizadas, cifras transponíveis e Modo Palco na hora.
 */
import { db, saveSong, type NewStem } from '../storage/db';

export const DEMO_SONG_ID = 'palcovs-demo-luz-do-palco';

const BPM = 100;
const BEAT = 60 / BPM; // 0,6 s por tempo
const BAR = BEAT * 4; // 2,4 s por compasso
const TOTAL_BARS = 18; // 43,2 s
const SAMPLE_RATE = 44100;

/** Converte nota MIDI em frequência (Hz). Ex.: 69 -> 440 Hz (A4). */
function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Codifica um AudioBuffer em WAV PCM 16-bit (mono ou estéreo). */
function encodeWav(buffer: AudioBuffer): Blob {
  const numChannels = buffer.numberOfChannels;
  const length = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = length * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  // Cabeçalho RIFF/WAVE padrão
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // tamanho do bloco fmt
  view.setUint16(20, 1, true); // PCM linear
  view.setUint16(22, numChannels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // 16 bits por amostra
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels = Array.from({ length: numChannels }, (_, c) => buffer.getChannelData(c));
  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < numChannels; c++) {
      const sample = Math.max(-1, Math.min(1, channels[c]?.[i] ?? 0));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

interface BarHarmony {
  /** Nota MIDI do baixo. */
  bass: number;
  /** Acorde (notas MIDI para o piano elétrico). */
  chord: number[];
}

// Progressão em G maior (18 compassos):
// Intro (0-1): G | D/F#
// Verso 1 (2-5): G | D/F# | Em7 | Cmaj7
// Refrão 1 (6-9): C | G/B | Am7 | D7
// Verso 2 (10-13): G | D/F# | Em7 | Cmaj7
// Refrão 2 (14-17): C | G/B | Am7 | G (final)
const CHORD_G: BarHarmony = { bass: 43, chord: [55, 59, 62, 67] }; // G
const CHORD_DF: BarHarmony = { bass: 42, chord: [54, 57, 62, 66] }; // D/F#
const CHORD_EM7: BarHarmony = { bass: 40, chord: [52, 55, 59, 62] }; // Em7
const CHORD_CMAJ7: BarHarmony = { bass: 48, chord: [55, 59, 60, 64] }; // Cmaj7
const CHORD_C: BarHarmony = { bass: 48, chord: [55, 60, 64, 67] }; // C
const CHORD_GB: BarHarmony = { bass: 47, chord: [55, 59, 62, 67] }; // G/B
const CHORD_AM7: BarHarmony = { bass: 45, chord: [55, 57, 60, 64] }; // Am7
const CHORD_D7: BarHarmony = { bass: 50, chord: [54, 57, 60, 62] }; // D7

const PROGRESSION: BarHarmony[] = [
  CHORD_G, CHORD_DF,
  CHORD_G, CHORD_DF, CHORD_EM7, CHORD_CMAJ7,
  CHORD_C, CHORD_GB, CHORD_AM7, CHORD_D7,
  CHORD_G, CHORD_DF, CHORD_EM7, CHORD_CMAJ7,
  CHORD_C, CHORD_GB, CHORD_AM7, CHORD_G,
];

/** Cria um buffer de ruído branco (para caixa e chimbal). */
function createNoiseBuffer(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

/** 1. Stem de Bateria (bumbo, caixa e chimbal). */
async function renderDrums(duration: number): Promise<Blob> {
  const ctx = new OfflineAudioContext(1, Math.ceil(duration * SAMPLE_RATE), SAMPLE_RATE);
  const noise = createNoiseBuffer(ctx, 0.25);

  const kick = (t: number) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.frequency.setValueAtTime(140, t);
    osc.frequency.exponentialRampToValueAtTime(46, t + 0.11);
    g.gain.setValueAtTime(0.85, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    osc.connect(g).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.24);
  };

  const snare = (t: number, accent = 1) => {
    // Ruído filtrado (esteira)
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1800;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.42 * accent, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    src.connect(bp).connect(g).connect(ctx.destination);
    src.start(t);
    src.stop(t + 0.18);

    // Corpo tonal da caixa
    const osc = ctx.createOscillator();
    const og = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210, t);
    osc.frequency.exponentialRampToValueAtTime(130, t + 0.08);
    og.gain.setValueAtTime(0.35 * accent, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    osc.connect(og).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.12);
  };

  const hat = (t: number, open = false) => {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7500;
    const g = ctx.createGain();
    g.gain.setValueAtTime(open ? 0.18 : 0.11, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + (open ? 0.18 : 0.045));
    src.connect(hp).connect(g).connect(ctx.destination);
    src.start(t);
    src.stop(t + (open ? 0.2 : 0.055));
  };

  for (let bar = 0; bar < TOTAL_BARS; bar++) {
    const t0 = bar * BAR;
    const isFinal = bar === TOTAL_BARS - 1;
    if (isFinal) {
      kick(t0);
      hat(t0, true);
      continue;
    }
    // Bumbo nos tempos 1 e 3 (+ contratempo no 3 e meio)
    kick(t0);
    kick(t0 + BEAT * 2);
    kick(t0 + BEAT * 2.5);
    // Caixa nos tempos 2 e 4
    snare(t0 + BEAT);
    snare(t0 + BEAT * 3);
    // Virada curta antes dos refrões
    if (bar === 5 || bar === 13) {
      snare(t0 + BEAT * 3.5, 0.75);
      snare(t0 + BEAT * 3.75, 0.9);
    }
    // Chimbal em colcheias
    for (let e = 0; e < 8; e++) {
      hat(t0 + e * (BEAT / 2), e === 7 && (bar === 1 || bar === 9));
    }
  }

  return encodeWav(await ctx.startRendering());
}

/** 2. Stem de Baixo (tônica + oitava/quinta em groove constante). */
async function renderBass(duration: number): Promise<Blob> {
  const ctx = new OfflineAudioContext(1, Math.ceil(duration * SAMPLE_RATE), SAMPLE_RATE);

  const note = (midi: number, t: number, len: number, vel = 0.55) => {
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(midiToFreq(midi), t);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(520, t);
    filter.frequency.exponentialRampToValueAtTime(190, t + Math.min(len, 0.35));
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(vel, t + 0.012);
    g.gain.setValueAtTime(vel * 0.75, t + Math.max(0.02, len - 0.05));
    g.gain.exponentialRampToValueAtTime(0.001, t + len);
    osc.connect(filter).connect(g).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + len + 0.02);
  };

  PROGRESSION.forEach((h, bar) => {
    const t0 = bar * BAR;
    if (bar === TOTAL_BARS - 1) {
      note(h.bass, t0, BAR * 0.9, 0.6);
      return;
    }
    note(h.bass, t0, BEAT * 1.4, 0.6);
    note(h.bass, t0 + BEAT * 1.5, BEAT * 0.45, 0.45);
    note(h.bass + 7, t0 + BEAT * 2, BEAT * 0.9, 0.48); // quinta
    note(h.bass, t0 + BEAT * 3, BEAT * 0.9, 0.55);
  });

  return encodeWav(await ctx.startRendering());
}

/** 3. Stem de Base de Acordes (teclado / piano elétrico suave). */
async function renderChords(duration: number): Promise<Blob> {
  const ctx = new OfflineAudioContext(1, Math.ceil(duration * SAMPLE_RATE), SAMPLE_RATE);

  const playChord = (notes: number[], t: number, len: number, vel = 0.16) => {
    for (const midi of notes) {
      const osc = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc2.type = 'sine';
      osc.frequency.setValueAtTime(midiToFreq(midi), t);
      osc2.frequency.setValueAtTime(midiToFreq(midi) * 2, t); // brilho suave de EP
      filter.type = 'lowpass';
      filter.frequency.value = 1800;

      const g2 = ctx.createGain();
      g2.gain.value = 0.25;
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(vel, t + 0.02);
      g.gain.exponentialRampToValueAtTime(vel * 0.45, t + len * 0.7);
      g.gain.exponentialRampToValueAtTime(0.001, t + len);

      osc.connect(filter);
      osc2.connect(g2).connect(filter);
      filter.connect(g).connect(ctx.destination);
      osc.start(t);
      osc2.start(t);
      osc.stop(t + len + 0.03);
      osc2.stop(t + len + 0.03);
    }
  };

  PROGRESSION.forEach((h, bar) => {
    const t0 = bar * BAR;
    if (bar === TOTAL_BARS - 1) {
      playChord(h.chord, t0, BAR * 0.95, 0.18);
      return;
    }
    // Levada pop: tempo 1 longo + contratempo suave no 2.5
    playChord(h.chord, t0, BEAT * 2.2, 0.17);
    playChord(h.chord, t0 + BEAT * 2.5, BEAT * 1.4, 0.13);
  });

  return encodeWav(await ctx.startRendering());
}

/** 4. Stem de Melodia Guia (Voz Guia — para testar "Mutar Voz Guia" no Modo Palco). */
async function renderGuideMelody(duration: number): Promise<Blob> {
  const ctx = new OfflineAudioContext(1, Math.ceil(duration * SAMPLE_RATE), SAMPLE_RATE);

  const sing = (midi: number, bar: number, beatOffset: number, beats: number) => {
    const t = bar * BAR + beatOffset * BEAT;
    const len = beats * BEAT;
    const osc = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    const g = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(midiToFreq(midi), t);
    // Vibrato sutil de voz
    lfo.frequency.value = 5.2;
    lfoGain.gain.value = 3.5;
    lfo.connect(lfoGain).connect(osc.frequency);

    filter.type = 'bandpass';
    filter.frequency.value = 1100;
    filter.Q.value = 0.8;

    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.42, t + 0.04);
    g.gain.setValueAtTime(0.36, t + Math.max(0.05, len - 0.08));
    g.gain.exponentialRampToValueAtTime(0.001, t + len);

    osc.connect(filter).connect(g).connect(ctx.destination);
    osc.start(t);
    lfo.start(t);
    osc.stop(t + len + 0.03);
    lfo.stop(t + len + 0.03);
  };

  // Frases melódicas em G maior (notas MIDI: G4=67, A4=69, B4=71, C5=72, D5=74, E5=76)
  const verse = (startBar: number) => {
    sing(71, startBar + 0, 0, 1.5); // B4
    sing(74, startBar + 0, 1.5, 1.0); // D5
    sing(71, startBar + 0, 2.5, 1.2); // B4
    sing(69, startBar + 1, 0, 1.5); // A4
    sing(66, startBar + 1, 1.5, 2.0); // F#4
    sing(67, startBar + 2, 0, 1.5); // G4
    sing(71, startBar + 2, 1.5, 1.0); // B4
    sing(74, startBar + 2, 2.5, 1.2); // D5
    sing(72, startBar + 3, 0, 1.5); // C5
    sing(71, startBar + 3, 1.5, 2.0); // B4
  };

  const chorus = (startBar: number, endOnTonic: boolean) => {
    sing(76, startBar + 0, 0, 1.5); // E5
    sing(74, startBar + 0, 1.5, 1.0); // D5
    sing(72, startBar + 0, 2.5, 1.2); // C5
    sing(74, startBar + 1, 0, 1.5); // D5
    sing(71, startBar + 1, 1.5, 2.0); // B4
    sing(72, startBar + 2, 0, 1.5); // C5
    sing(69, startBar + 2, 1.5, 1.5); // A4
    if (endOnTonic) {
      sing(67, startBar + 3, 0, 3.4); // G4 (final)
    } else {
      sing(74, startBar + 3, 0, 1.5); // D5
      sing(69, startBar + 3, 1.5, 1.8); // A4
    }
  };

  verse(2);
  chorus(6, false);
  verse(10);
  chorus(14, true);

  return encodeWav(await ctx.startRendering());
}

/** Letra sincronizada (.lrc) alinhada exatamente aos compassos (2,4 s cada). */
export const DEMO_LRC = `[ti:Luz do Palco (Demo)]
[ar:PalcoVS]
[00:00.00](Introdução instrumental — G · D/F#)
[00:04.80]Quando a luz do palco acende e o som vai começar
[00:07.20]Cada faixa no seu ponto pronta pra tocar
[00:09.60]Sobe o tom ou baixa o pulso sem sair do lugar
[00:12.00]Tudo junto no compasso pra gente cantar
[00:14.40]Canta forte no refrão, solta a voz no ar
[00:16.80]Sem perder a harmonia nem o tempo errar
[00:19.20]Muta a guia quando entrar, deixa o baixo soar
[00:21.60]O palco inteiro aceso pronto pra brilhar
[00:24.00]Bateria marca o passo, o teclado vem atrás
[00:26.40]Cifra muda junto ao tom, não te deixa pra trás
[00:28.80]Tudo salvo no aparelho, sem internet faz
[00:31.20]Seu repertório inteiro sempre pronto e em paz
[00:33.60]Canta forte no refrão, solta a voz no ar
[00:36.00]Sem perder a harmonia nem o tempo errar
[00:38.40]Muta a guia quando entrar, deixa o baixo soar
[00:40.80]PalcoVS no controle — pode começar!`;

/** Cifra ChordPro com inversões (D/F#, G/B) e extensões (Em7, Cmaj7, Am7, D7). */
export const DEMO_CHORDPRO = `{title: Luz do Palco (Demo)}
{artist: PalcoVS}
{key: G}
{tempo: 100}

{c: Introdução}
[G]  [D/F#]

{c: Verso 1}
[G]Quando a luz do palco acende e o som vai começar
[D/F#]Cada faixa no seu ponto pronta pra tocar
[Em7]Sobe o tom ou baixa o pulso sem sair do lugar
[Cmaj7]Tudo junto no compasso pra gente cantar

{soc: Refrão}
[C]Canta forte no refrão, solta a voz no ar
[G/B]Sem perder a harmonia nem o tempo errar
[Am7]Muta a guia quando entrar, deixa o baixo soar
[D7]O palco inteiro aceso pronto pra brilhar
{eoc}

{c: Verso 2}
[G]Bateria marca o passo, o teclado vem atrás
[D/F#]Cifra muda junto ao tom, não te deixa pra trás
[Em7]Tudo salvo no aparelho, sem internet faz
[Cmaj7]Seu repertório inteiro sempre pronto e em paz

{soc: Refrão Final}
[C]Canta forte no refrão, solta a voz no ar
[G/B]Sem perder a harmonia nem o tempo errar
[Am7]Muta a guia quando entrar, deixa o baixo soar
[G]PalcoVS no controle — pode começar!
{eoc}`;

let seeding: Promise<string> | null = null;

/** Gera os 4 stems WAV e grava a música de demonstração no IndexedDB. */
export async function createDemoSong(): Promise<string> {
  const duration = TOTAL_BARS * BAR;
  const [voz, bateria, baixo, teclado] = await Promise.all([
    renderGuideMelody(duration),
    renderDrums(duration),
    renderBass(duration),
    renderChords(duration),
  ]);

  const stems: NewStem[] = [
    { role: 'voz', name: 'Melodia Guia (Voz)', blob: voz },
    { role: 'bateria', name: 'Bateria', blob: bateria },
    { role: 'baixo', name: 'Baixo', blob: baixo },
    { role: 'teclado', name: 'Base de Acordes', blob: teclado },
  ];

  return saveSong(
    {
      id: DEMO_SONG_ID,
      title: 'Luz do Palco (Demo)',
      artist: 'PalcoVS',
      originalKey: 'G',
      bpm: BPM,
      lrc: DEMO_LRC,
      chordPro: DEMO_CHORDPRO,
      isDemo: true,
    },
    stems,
  );
}

/**
 * Garante que o primeiro acesso já tenha a música demo e um setlist de exemplo.
 * Evita recriar se o usuário já tiver suas próprias músicas.
 */
export async function ensureDemoSeeded(): Promise<void> {
  if (seeding) {
    await seeding;
    return;
  }
  const count = await db.songs.count();
  if (count > 0) return;

  seeding = (async () => {
    const id = await createDemoSong();
    const setlistCount = await db.setlists.count();
    if (setlistCount === 0) {
      const now = Date.now();
      await db.setlists.put({
        id: 'palcovs-demo-setlist',
        name: 'Show de Exemplo',
        songIds: [id],
        createdAt: now,
        updatedAt: now,
      });
    }
    return id;
  })();

  try {
    await seeding;
  } finally {
    seeding = null;
  }
}
