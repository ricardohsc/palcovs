/**
 * Testes do DSP do AudioWorklet rodando em Node: simulamos o AudioWorkletGlobalScope
 * (sampleRate, currentTime, AudioWorkletProcessor, registerProcessor) e alimentamos o processador.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { FromWorkletMessage, ToWorkletMessage } from './protocol';

const SR = 48000;

type ProcessorInstance = {
  port: { onmessage: ((e: { data: ToWorkletMessage }) => void) | null; posted: FromWorkletMessage[] };
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
};
let ProcessorCtor: new () => ProcessorInstance;

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  g.sampleRate = SR;
  g.currentTime = 0;
  g.currentFrame = 0;
  g.AudioWorkletProcessor = class {
    port = {
      onmessage: null as ((e: { data: ToWorkletMessage }) => void) | null,
      posted: [] as FromWorkletMessage[],
      postMessage(msg: FromWorkletMessage) {
        this.posted.push(msg);
      },
    };
  };
  g.registerProcessor = (_name: string, ctor: new () => ProcessorInstance) => {
    ProcessorCtor = ctor;
  };
  await import('./worklet/multitrack-processor');
});

function sine(freq: number, seconds: number, amp = 0.5): Float32Array {
  const n = Math.round(seconds * SR);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
}

/** Cria um processador com os stems dados e devolve funções auxiliares. */
function setup(stems: Float32Array[]) {
  const p = new ProcessorCtor();
  const send = (data: ToWorkletMessage) => p.port.onmessage?.({ data });
  const length = Math.max(...stems.map((s) => s.length));
  const mix = new Float32Array(length);
  stems.forEach((s) => s.forEach((v, i) => (mix[i] = (mix[i] ?? 0) + v)));
  send({ type: 'load', stems: stems.map((s) => [s]), mix, length });
  /** Renderiza `blocks` blocos de 128 amostras e devolve a saída (canal L) de cada stem. */
  const render = (blocks: number) => {
    const result = stems.map(() => new Float32Array(blocks * 128));
    for (let b = 0; b < blocks; b++) {
      const outputs = stems.map(() => [new Float32Array(128), new Float32Array(128)]);
      p.process([], outputs);
      outputs.forEach((o, s) => result[s]!.set(o[0]!, b * 128));
    }
    return result;
  };
  return { p, send, render };
}

/** Estima a frequência dominante por cruzamentos por zero. */
function zeroCrossFreq(x: Float32Array): number {
  let crossings = 0;
  for (let i = 1; i < x.length; i++) if ((x[i - 1]! < 0) !== (x[i]! < 0)) crossings++;
  return (crossings / 2) * (SR / x.length);
}

describe('AudioWorklet multipista (WSOLA)', () => {
  it('com tom 0 e velocidade 1 reproduz o original exatamente (após o fade-in)', () => {
    const src = sine(440, 1);
    const { send, render } = setup([src]);
    send({ type: 'play', when: 0 });
    const [out] = render(200);
    // Após os 4 blocos de fade-in, a saída deve coincidir com a fonte.
    let maxErr = 0;
    for (let i = 1024; i < 20000; i++) maxErr = Math.max(maxErr, Math.abs(out![i]! - src[i]!));
    expect(maxErr).toBeLessThan(1e-5);
  });

  it('+12 semitons dobra a frequência sem mudar a velocidade', () => {
    const { send, render } = setup([sine(220, 2)]);
    send({ type: 'params', pitchSemitones: 12, tempo: 1 });
    send({ type: 'play', when: 0 });
    const [out] = render(375); // 1 s
    const f = zeroCrossFreq(out!.subarray(8000, 40000));
    expect(f).toBeGreaterThan(420);
    expect(f).toBeLessThan(460);
  });

  it('velocidade 0.5 mantém a altura e avança a posição pela metade', () => {
    const { p, send, render } = setup([sine(330, 3)]);
    send({ type: 'params', pitchSemitones: 0, tempo: 0.5 });
    send({ type: 'play', when: 0 });
    const [out] = render(375); // 1 s de saída
    const f = zeroCrossFreq(out!.subarray(8000, 40000));
    expect(f).toBeGreaterThan(315);
    expect(f).toBeLessThan(345);
    const lastPos = [...p.port.posted].reverse().find((m) => m.type === 'pos');
    expect(lastPos && lastPos.type === 'pos' ? lastPos.frame / SR : 0).toBeGreaterThan(0.4);
    expect(lastPos && lastPos.type === 'pos' ? lastPos.frame / SR : 9).toBeLessThan(0.55);
  });

  it('mantém todos os stems sincronizados com tom/velocidade alterados', () => {
    // Dois stems idênticos devem produzir saídas idênticas amostra a amostra.
    const a = sine(250, 2);
    const b = new Float32Array(a);
    const { send, render } = setup([a, b]);
    send({ type: 'params', pitchSemitones: -3, tempo: 1.25 });
    send({ type: 'play', when: 0 });
    const [oa, ob] = render(300);
    let diff = 0;
    for (let i = 0; i < oa!.length; i++) diff = Math.max(diff, Math.abs(oa![i]! - ob![i]!));
    expect(diff).toBe(0);
  });

  it('seek reposiciona e informa a nova posição', () => {
    const { p, send, render } = setup([sine(440, 3)]);
    send({ type: 'seek', frame: SR * 2 });
    render(1);
    const pos = [...p.port.posted].reverse().find((m) => m.type === 'pos');
    expect(pos && pos.type === 'pos' ? pos.frame : 0).toBe(SR * 2);
  });
});
