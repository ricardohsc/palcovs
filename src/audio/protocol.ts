/**
 * Protocolo de mensagens entre a thread principal (AudioEngine) e o AudioWorklet.
 * Arquivo sem dependências de DOM: é compartilhado pelos dois lados.
 */

export const PROCESSOR_NAME = 'palcovs-multitrack';

/** Mensagens enviadas da thread principal para o worklet. */
export type ToWorkletMessage =
  | {
      type: 'load';
      /** Canais de cada stem: stems[stem][canal] (1 = mono, 2 = estéreo). */
      stems: Float32Array[][];
      /** Mixdown mono de todos os stems, usado apenas para a busca de similaridade (WSOLA). */
      mix: Float32Array;
      length: number;
    }
  | { type: 'play'; /** Instante do AudioContext em que a reprodução deve começar (count-in). */ when: number }
  | { type: 'pause' }
  | { type: 'seek'; /** Posição em frames (amostras) da fonte. */ frame: number }
  | { type: 'params'; pitchSemitones: number; tempo: number }
  | { type: 'dispose' };

/** Mensagens enviadas do worklet para a thread principal. */
export type FromWorkletMessage =
  | { type: 'loaded'; length: number }
  | {
      type: 'pos';
      /** Posição audível aproximada em frames da fonte. */
      frame: number;
      /** currentTime do AudioContext no momento da medição (para extrapolar na UI). */
      ctxTime: number;
      playing: boolean;
    }
  | { type: 'ended' };
