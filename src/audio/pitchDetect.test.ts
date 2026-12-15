import { describe, expect, it } from 'vitest';
import { detectPitch, hzToMidi, pitchClassDistance, signedPitchOffset } from './pitchDetect';

function makeSine(freq: number, sr = 44100, n = 2048): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = 0.5 * Math.sin((2 * Math.PI * freq * i) / sr);
  return out;
}

describe('pitchDetect', () => {
  it('detecta corretamente frequências vocais (A3 = 220 Hz, A4 = 440 Hz)', () => {
    const a4 = detectPitch(makeSine(440), 44100);
    expect(a4).not.toBeNull();
    expect(a4!.hz).toBeGreaterThan(430);
    expect(a4!.hz).toBeLessThan(450);
    expect(a4!.midi).toBeCloseTo(69, 0);

    const a3 = detectPitch(makeSine(220), 44100);
    expect(a3).not.toBeNull();
    expect(a3!.midi).toBeCloseTo(57, 0);
  });

  it('retorna null para silêncio', () => {
    expect(detectPitch(new Float32Array(2048), 44100)).toBeNull();
  });

  it('calcula distância circular invariante à oitava', () => {
    expect(pitchClassDistance(69, 57)).toBeCloseTo(0, 5); // A4 vs A3 = mesma nota
    expect(pitchClassDistance(70, 69)).toBeCloseTo(1, 5);
    expect(pitchClassDistance(60, 71)).toBeCloseTo(1, 5); // C4 vs B4 = 1 semitom
    expect(signedPitchOffset(71, 69)).toBeCloseTo(2, 5);
    expect(signedPitchOffset(67, 69)).toBeCloseTo(-2, 5);
    expect(hzToMidi(440)).toBeCloseTo(69, 5);
  });
});
