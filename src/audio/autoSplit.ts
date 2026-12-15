/**
 * Separador automático de áudio 100% no cliente (Web Audio API / OfflineAudioContext).
 *
 * Quando o usuário importa um único arquivo MP3/WAV estéreo, este módulo separa o áudio
 * em 4 stems sincronizados usando matriz Mid/Side + filtros de banda:
 *   1. Voz Guia (`voz`)       -> canal central (Mid = (L+R)/2) na faixa vocal (220 Hz – 3,8 kHz)
 *   2. Baixo (`baixo`)        -> sub-graves e baixo (< 200 Hz)
 *   3. Instrumentos (`guitarra`) -> cancelamento de voz central (Side = L - R na faixa vocal)
 *                                   + corpo harmônico estéreo sem a voz principal
 *   4. Percussão/Brilho (`bateria`) -> agudos (> 3,8 kHz: pratos, chimbal, ataque de caixa/pandeiro)
 *
 * Funciona instantaneamente, de graça e 100% offline no navegador (sem GPU nem servidor).
 */
import type { NewStem } from '../storage/db';

const EXPORT_SAMPLE_RATE = 22050;

/** Codifica um canal Float32Array em WAV PCM 16-bit mono. */
function encodeMonoWav(samples: Float32Array, sampleRate: number): Blob {
  const length = samples.length;
  const dataSize = length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

/** Aplica uma cadeia de filtros Biquad sobre um AudioBuffer mono em OfflineAudioContext. */
async function filterMono(
  data: Float32Array,
  sampleRate: number,
  filters: { type: BiquadFilterType; frequency: number; Q?: number }[],
  gain = 1,
): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, data.length, sampleRate);
  const buf = ctx.createBuffer(1, data.length, sampleRate);
  buf.getChannelData(0).set(data);

  const src = ctx.createBufferSource();
  src.buffer = buf;

  let current: AudioNode = src;
  for (const f of filters) {
    const node = ctx.createBiquadFilter();
    node.type = f.type;
    node.frequency.value = f.frequency;
    if (f.Q !== undefined) node.Q.value = f.Q;
    current.connect(node);
    current = node;
  }

  const g = ctx.createGain();
  g.gain.value = gain;
  current.connect(g).connect(ctx.destination);

  src.start(0);
  const rendered = await ctx.startRendering();
  return rendered.getChannelData(0);
}

/** Reamostra um AudioBuffer para EXPORT_SAMPLE_RATE mantendo todos os canais. */
async function resampleBuffer(input: AudioBuffer): Promise<AudioBuffer> {
  const targetLen = Math.max(1, Math.round(input.duration * EXPORT_SAMPLE_RATE));
  const ctx = new OfflineAudioContext(input.numberOfChannels, targetLen, EXPORT_SAMPLE_RATE);
  const src = ctx.createBufferSource();
  src.buffer = input;
  src.connect(ctx.destination);
  src.start(0);
  return ctx.startRendering();
}

export interface AutoSplitResult {
  stems: NewStem[];
  wasStereo: boolean;
}

/**
 * Separa um único arquivo de áudio em 4 stems sincronizados:
 * Voz Guia, Baixo, Instrumentos (sem voz central) e Percussão/Brilho.
 */
export async function autoSplitSingleTrack(
  file: Blob,
  onProgress?: (pct: number, label: string) => void,
): Promise<AutoSplitResult> {
  onProgress?.(10, 'Decodificando áudio…');
  const tempCtx = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await tempCtx.decodeAudioData(await file.arrayBuffer());
  } finally {
    await tempCtx.close().catch(() => undefined);
  }

  onProgress?.(28, 'Preparando matriz estéreo Mid/Side…');
  const resampled = await resampleBuffer(decoded);
  const len = resampled.length;
  const wasStereo = resampled.numberOfChannels >= 2;

  const left = resampled.getChannelData(0);
  const right = wasStereo ? resampled.getChannelData(1) : left;

  // Mid = (L + R) / 2 -> contém a voz principal centralizada, baixo e bumbo.
  // Side = (L - R) / 2 -> cancela tudo que está exatamente no centro (voz principal!),
  // preservando guitarras, violões, teclados, cordas, coros e ambiência em estéreo.
  const mid = new Float32Array(len);
  const side = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const l = left[i] ?? 0;
    const r = right[i] ?? 0;
    mid[i] = 0.5 * (l + r);
    side[i] = 0.5 * (l - r);
  }

  onProgress?.(45, 'Isolando Voz Guia (canal central)…');
  // 1) Voz Guia: Mid filtrado na faixa vocal (220 Hz – 3800 Hz, 24 dB/oit)
  const voiceData = await filterMono(
    mid,
    EXPORT_SAMPLE_RATE,
    [
      { type: 'highpass', frequency: 220, Q: 0.707 },
      { type: 'highpass', frequency: 220, Q: 0.707 },
      { type: 'lowpass', frequency: 3800, Q: 0.707 },
      { type: 'lowpass', frequency: 3800, Q: 0.707 },
    ],
    1.0,
  );

  onProgress?.(62, 'Extraindo Baixo e Graves…');
  // 2) Baixo / Graves: Mid abaixo de 210 Hz (24 dB/oit)
  const bassData = await filterMono(
    mid,
    EXPORT_SAMPLE_RATE,
    [
      { type: 'lowpass', frequency: 210, Q: 0.707 },
      { type: 'lowpass', frequency: 210, Q: 0.707 },
    ],
    1.05,
  );

  onProgress?.(78, 'Gerando Instrumentos sem voz (cancelamento vocal)…');
  // 3) Instrumentos / Base sem voz:
  // Em estéreo: Side na faixa média/vocal (cancela a voz do centro!) com ganho compensado.
  // Em mono: médios-graves fora do núcleo vocal.
  const instrumentsData = wasStereo
    ? await filterMono(
        side,
        EXPORT_SAMPLE_RATE,
        [
          { type: 'highpass', frequency: 180, Q: 0.707 },
          { type: 'lowpass', frequency: 4200, Q: 0.707 },
        ],
        1.55,
      )
    : await filterMono(
        mid,
        EXPORT_SAMPLE_RATE,
        [
          { type: 'highpass', frequency: 190, Q: 0.707 },
          { type: 'lowpass', frequency: 480, Q: 0.707 },
        ],
        1.0,
      );

  onProgress?.(90, 'Extraindo Percussão e Brilho…');
  // 4) Percussão / Agudos: acima de 3800 Hz (pratos, chimbal, pandeiro, brilho)
  const highsSource = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    // Combina Mid + Side nos agudos para preservar pratos/percussão sem perder peso estéreo
    highsSource[i] = (mid[i] ?? 0) * 0.75 + (side[i] ?? 0) * 0.65;
  }
  const drumsHighData = await filterMono(
    highsSource,
    EXPORT_SAMPLE_RATE,
    [
      { type: 'highpass', frequency: 3800, Q: 0.707 },
      { type: 'highpass', frequency: 3800, Q: 0.707 },
    ],
    1.1,
  );

  onProgress?.(98, 'Empacotando faixas WAV…');
  const stems: NewStem[] = [
    { role: 'voz', name: 'Voz Guia (Centro)', blob: encodeMonoWav(voiceData, EXPORT_SAMPLE_RATE) },
    { role: 'baixo', name: 'Baixo / Graves', blob: encodeMonoWav(bassData, EXPORT_SAMPLE_RATE) },
    {
      role: 'guitarra',
      name: wasStereo ? 'Instrumentos (Sem Voz)' : 'Base Harmônica',
      blob: encodeMonoWav(instrumentsData, EXPORT_SAMPLE_RATE),
    },
    { role: 'bateria', name: 'Percussão / Brilho', blob: encodeMonoWav(drumsHighData, EXPORT_SAMPLE_RATE) },
  ];

  onProgress?.(100, 'Pronto!');
  return { stems, wasStereo };
}
