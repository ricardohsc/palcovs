import { useEffect, useState, useSyncExternalStore } from 'react';
import { engine, type EngineState } from '../audio/engine';
import { karaokeScorer, type KaraokeState } from '../audio/karaokeScorer';
import { wakeLock } from '../utils/platform';

/** Inscreve o componente no estado do AudioEngine (React 19 external store). */
export function useAudioEngine(): EngineState {
  return useSyncExternalStore(engine.subscribe, engine.getState, engine.getState);
}

/** Inscreve o componente no avaliador de canto (Modo Karaokê com Nota). */
export function useKaraokeScorer(): KaraokeState {
  return useSyncExternalStore(karaokeScorer.subscribe, karaokeScorer.getState, karaokeScorer.getState);
}

/**
 * Tempo atual de reprodução (em segundos) atualizado em ~30 fps enquanto toca,
 * sem causar re-renders desnecessários quando pausado.
 */
export function usePlaybackTime(playing: boolean, songId: string | null): number {
  const [time, setTime] = useState(() => engine.getCurrentTime());

  useEffect(() => {
    setTime(engine.getCurrentTime());
    let raf = 0;
    let last = 0;

    const tick = (now: number) => {
      if (now - last >= 33) {
        last = now;
        const t = engine.getCurrentTime();
        setTime((prev) => (Math.abs(prev - t) > 0.01 ? t : prev));
      }
      if (playing) raf = requestAnimationFrame(tick);
    };

    if (playing) {
      raf = requestAnimationFrame(tick);
    } else {
      // Mesmo pausado, acompanha seeks manuais via intervalo leve.
      const id = window.setInterval(() => {
        const t = engine.getCurrentTime();
        setTime((prev) => (Math.abs(prev - t) > 0.01 ? t : prev));
      }, 120);
      return () => clearInterval(id);
    }
    return () => cancelAnimationFrame(raf);
  }, [playing, songId]);

  return time;
}

/** Mantém a tela acesa via Screen Wake Lock API enquanto `enabled` for verdadeiro. */
export function useWakeLock(enabled: boolean): boolean {
  const [active, setActive] = useState(wakeLock.active);

  useEffect(() => {
    const unsub = wakeLock.onChange(setActive);
    if (enabled) {
      void wakeLock.request();
    } else {
      void wakeLock.release();
    }
    return () => {
      unsub();
      if (enabled) void wakeLock.release();
    };
  }, [enabled]);

  return active;
}
