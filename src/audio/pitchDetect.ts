/**
 * Detector de altura vocal (pitch em Hz / nota MIDI) por autocorrelação normalizada (YIN simplificado).
 * Usado em dois lugares:
 *   1. Na carga da música: extrai o contorno melódico da faixa "Voz Guia" (10 quadros/s, ~9 KB/música),
 *      mesmo quando a Voz Guia está mutada para o público.
 *   2. No microfone ao vivo: mede a nota cantada pelo usuário para calcular a nota de afinação (0–100).
 */

export interface PitchReading {
  hz: number;
  midi: number;
  rms: number;
  clarity: number;
}

const MIN_VOCAL_HZ = 85; // ~F2 (voz masculina grave)
const MAX_VOCAL_HZ = 850; // ~G#5 (voz feminina aguda)

/** Converte frequência em Hz para número MIDI contínuo (A4 = 440 Hz -> 69.0). */
export function hzToMidi(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440);
}

/**
 * Distância circular em semitons entre duas notas MIDI (invariante à oitava: 0..6 semitons),
 * permitindo que vozes masculinas e femininas cantem a mesma música uma oitava acima/abaixo.
 */
export function pitchClassDistance(midiA: number, midiB: number): number {
  const diff = (((midiA - midiB) % 12) + 12) % 12;
  return diff > 6 ? 12 - diff : diff;
}

/**
 * Diferença com sinal (−6..+6 semitons) para mostrar no afinador visual (baixo ← ● → alto).
 */
export function signedPitchOffset(singerMidi: number, refMidi: number): number {
  const diff = (((singerMidi - refMidi) % 12) + 12) % 12;
  return diff > 6 ? diff - 12 : diff;
}

/**
 * Detecta a frequência fundamental vocal em um quadro PCM usando função de diferença normalizada (YIN).
 * Retorna null se o quadro for silêncio ou ruído não-tonal.
 */
export function detectPitch(
  samples: Float32Array,
  sampleRate: number,
  rmsThreshold = 0.015,
): PitchReading | null {
  const n = samples.length;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const s = samples[i] ?? 0;
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / n);
  if (rms < rmsThreshold) return null;

  const minLag = Math.max(2, Math.floor(sampleRate / MAX_VOCAL_HZ));
  const maxLag = Math.min(Math.floor(n / 2), Math.ceil(sampleRate / MIN_VOCAL_HZ));
  if (maxLag <= minLag) return null;

  const half = Math.floor(n / 2);
  const diff = new Float32Array(maxLag + 1);

  // Função de diferença d(tau)
  for (let tau = minLag; tau <= maxLag; tau++) {
    let acc = 0;
    for (let j = 0; j < half; j++) {
      const delta = (samples[j] ?? 0) - (samples[j + tau] ?? 0);
      acc += delta * delta;
    }
    diff[tau] = acc;
  }

  // Normalização cumulativa média (CMND)
  let runningSum = 0;
  let bestTau = -1;
  let bestVal = 1;

  for (let tau = 1; tau <= maxLag; tau++) {
    runningSum += diff[tau] ?? 0;
    if (tau < minLag) continue;
    const cmnd = runningSum > 0 ? ((diff[tau] ?? 0) * tau) / runningSum : 1;
    if (cmnd < bestVal) {
      bestVal = cmnd;
      bestTau = tau;
    }
    // Primeiro vale profundo abaixo do limiar → evita erro de sub-harmônica (oitava abaixo)
    if (cmnd < 0.22 && bestTau === tau) {
      // Avança até o mínimo local do vale
      while (tau + 1 <= maxLag) {
        const nextSum = runningSum + (diff[tau + 1] ?? 0);
        const nextVal = nextSum > 0 ? ((diff[tau + 1] ?? 0) * (tau + 1)) / nextSum : 1;
        if (nextVal < bestVal) {
          runningSum = nextSum;
          bestVal = nextVal;
          bestTau = tau + 1;
          tau++;
        } else {
          break;
        }
      }
      break;
    }
  }

  // Rejeita sinais pouco periódicos (respiração, bateria, chiado)
  if (bestTau < 0 || bestVal > 0.35) return null;

  const hz = sampleRate / bestTau;
  if (hz < MIN_VOCAL_HZ || hz > MAX_VOCAL_HZ) return null;

  return {
    hz,
    midi: hzToMidi(hz),
    rms,
    clarity: 1 - bestVal,
  };
}

export const CONTOUR_FPS = 10; // 10 medições por segundo

/**
 * Extrai o contorno de referência (nota MIDI a cada 100 ms) da faixa de Voz Guia.
 * Ocupa apenas ~9 KB para uma música de 4 minutos.
 */
export function extractVocalContour(pcm: Float32Array, sampleRate: number): Float32Array {
  const step = Math.max(1, Math.round(sampleRate / CONTOUR_FPS));
  const winSize = Math.min(2048, Math.max(1024, Math.round(sampleRate * 0.046)));
  const frames = Math.floor(pcm.length / step);
  const contour = new Float32Array(frames);
  contour.fill(Number.NaN);

  for (let f = 0; f < frames; f++) {
    const start = f * step;
    if (start + winSize > pcm.length) break;
    const reading = detectPitch(pcm.subarray(start, start + winSize), sampleRate, 0.02);
    if (reading) contour[f] = reading.midi;
  }
  return contour;
}
