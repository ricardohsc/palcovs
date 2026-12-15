import { useEffect } from 'react';
import { engine, PITCH_MAX, PITCH_MIN, type EngineState } from '../audio/engine';
import { transposeKey } from '../parsers/chords';
import type { Song } from '../storage/db';
import { formatSemitones, formatTime } from '../utils/format';
import { supportsFullscreen, supportsWakeLock } from '../utils/platform';
import {
  MicIcon,
  MicOffIcon,
  MinimizeIcon,
  PauseIcon,
  PlayIcon,
  SkipBackIcon,
  SkipForwardIcon,
  SunIcon,
} from './Icons';
import { karaokeScorer, type KaraokeState } from '../audio/karaokeScorer';
import { Teleprompter } from './Teleprompter';
import { useWakeLock } from './useAudioEngine';

interface StageModeProps {
  song: Song;
  state: EngineState;
  karaoke: KaraokeState;
  currentTime: number;
  countInEnabled: boolean;
  onToggleCountIn: () => void;
  setlistName: string | null;
  queueIndex: number;
  queueTotal: number;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onExit: () => void;
  onSaveLyrics: (newLrc: string) => Promise<void>;
}

/**
 * Modo Palco (tela cheia dedicada para show):
 * - Ativa Screen Wake Lock API com indicador visual "Tela Ativa"
 * - Botões grandes de alto contraste para toque rápido no pedestal
 * - Count-in visual 1-2-3-4 sincronizado com clique sonoro
 * - Botão rápido "Mutar Voz Guia", Tom -/+ com tom resultante e navegação de setlist
 */
export function StageMode({
  song,
  state,
  karaoke,
  currentTime,
  countInEnabled,
  onToggleCountIn,
  setlistName,
  queueIndex,
  queueTotal,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onExit,
  onSaveLyrics,
}: StageModeProps) {
  const wakeActive = useWakeLock(true);
  const ready = state.status === 'ready';
  const currentKey = transposeKey(song.originalKey, state.pitch);

  const voiceChannels = state.channels.filter((c) => c.role === 'voz');
  const voiceMuted = voiceChannels.length > 0 && voiceChannels.every((c) => c.muted);

  // Tenta entrar em tela cheia nativa quando suportado (Desktop / Android Chrome).
  useEffect(() => {
    if (supportsFullscreen() && !document.fullscreenElement) {
      void document.documentElement.requestFullscreen().catch(() => undefined);
    }
    return () => {
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => undefined);
      }
    };
  }, []);

  // Atalhos de teclado/pedal Bluetooth (Espaço = Play/Pause, setas = anterior/próxima, Esc = sair).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        if (ready) void engine.toggle(countInEnabled ? { bpm: song.bpm, beats: 4 } : undefined);
      } else if (e.code === 'ArrowRight' && hasNext) {
        onNext();
      } else if (e.code === 'ArrowLeft' && hasPrev) {
        onPrev();
      } else if (e.code === 'Escape') {
        onExit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ready, countInEnabled, song.bpm, hasNext, hasPrev, onNext, onPrev, onExit]);

  const handlePlayToggle = () => {
    if (!ready) return;
    void engine.toggle(countInEnabled ? { bpm: song.bpm, beats: 4 } : undefined);
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-zinc-950 text-zinc-100">
      {/* Barra superior compacta de alto contraste */}
      <header className="safe-top flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-950 px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-lg font-extrabold text-white">{song.title}</span>
            {queueTotal > 1 && (
              <span className="tabular-nums shrink-0 rounded-md bg-zinc-800 px-2 py-0.5 text-xs font-bold text-zinc-300">
                {queueIndex + 1}/{queueTotal}
              </span>
            )}
          </div>
          <p className="truncate text-xs text-zinc-400">
            {setlistName ? `Setlist: ${setlistName}` : song.artist || 'Modo Palco'} · {song.bpm} BPM
          </p>
        </div>

        <div className="flex items-center gap-2">
          {/* Indicador Screen Wake Lock */}
          <div
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ring-1 ${
              wakeActive
                ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/50'
                : 'bg-zinc-900 text-zinc-400 ring-zinc-700'
            }`}
            title={
              supportsWakeLock()
                ? wakeActive
                  ? 'Screen Wake Lock ativo: a tela não vai apagar'
                  : 'Toque na tela para reativar o bloqueio de suspensão'
                : 'Navegador sem suporte a Screen Wake Lock'
            }
          >
            <SunIcon size={14} />
            <span>{wakeActive ? 'Tela Ativa' : 'Wake Lock off'}</span>
          </div>

          {/* Botão Nota (Mic) no Modo Palco */}
          <button
            type="button"
            onClick={() => (karaoke.active ? karaokeScorer.stop() : void karaokeScorer.start())}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold ring-1 transition ${
              karaoke.active
                ? 'bg-emerald-500/20 text-emerald-300 ring-emerald-500/50'
                : 'bg-zinc-900 text-zinc-400 ring-zinc-700'
            }`}
          >
            <MicIcon size={14} />
            <span>
              {karaoke.active
                ? karaoke.comparedFrames > 0
                  ? `Nota ${karaoke.liveScore}`
                  : 'Mic ON'
                : 'Nota'}
            </span>
          </button>

          {/* Count-in toggle */}
          <button
            type="button"
            onClick={onToggleCountIn}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-bold ring-1 transition ${
              countInEnabled
                ? 'bg-amber-500/20 text-amber-300 ring-amber-400/60'
                : 'bg-zinc-900 text-zinc-400 ring-zinc-700'
            }`}
          >
            4T {countInEnabled ? 'ON' : 'OFF'}
          </button>

          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-zinc-700"
          >
            <MinimizeIcon size={15} />
            Sair
          </button>
        </div>
      </header>

      {/* Teleprompter em tela cheia */}
      <main className="relative min-h-0 flex-1">
        <Teleprompter
          lrc={song.lrc}
          chordPro={song.chordPro}
          originalKey={song.originalKey}
          pitch={state.pitch}
          currentTime={currentTime}
          onSeek={(t) => engine.seek(t)}
          stageMode
          songTitle={song.title}
          songArtist={song.artist}
          duration={state.duration}
          onSaveLyrics={onSaveLyrics}
        />

        {/* Overlay visual de contagem (Count-in 1 - 2 - 3 - 4) */}
        {state.countInBeat > 0 && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-zinc-950/85 backdrop-blur-xs">
            <p className="text-sm font-bold uppercase tracking-widest text-amber-400">
              Contagem ({song.bpm} BPM)
            </p>
            <div className="mt-4 flex items-center gap-4">
              {Array.from({ length: state.countInTotal }, (_, i) => {
                const beat = i + 1;
                const active = beat === state.countInBeat;
                const passed = beat < state.countInBeat;
                return (
                  <div
                    key={beat}
                    className={`flex h-20 w-20 items-center justify-center rounded-2xl text-4xl font-black transition-transform sm:h-24 sm:w-24 sm:text-5xl ${
                      active
                        ? 'scale-110 bg-amber-500 text-zinc-950 shadow-lg shadow-amber-500/40'
                        : passed
                          ? 'bg-zinc-800 text-zinc-400'
                          : 'bg-zinc-900 text-zinc-600 ring-1 ring-zinc-800'
                    }`}
                  >
                    {beat}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </main>

      {/* Deck inferior de controle para palco (alvos grandes >= 56px) */}
      <footer className="safe-bottom border-t border-zinc-800 bg-zinc-950 px-3 pt-2.5">
        {/* Barra de progresso compacta */}
        <div className="mb-2.5 flex items-center gap-2.5">
          <span className="tabular-nums w-10 text-xs font-semibold text-zinc-400">
            {formatTime(currentTime)}
          </span>
          <input
            type="range"
            min={0}
            max={state.duration || 1}
            step={0.05}
            value={currentTime}
            disabled={!ready}
            onChange={(e) => engine.seek(Number(e.target.value))}
            aria-label="Posição da música"
            className="palco-range flex-1"
          />
          <span className="tabular-nums w-10 text-right text-xs font-semibold text-zinc-400">
            {formatTime(state.duration)}
          </span>
        </div>

        {/* Linha 1: Controle de Tom + Mutar Voz Guia */}
        <div className="mb-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {/* Tom -/+ com exibição Original -> Atual */}
          <div className="flex items-center justify-between gap-2 rounded-xl bg-zinc-900 p-1.5 ring-1 ring-zinc-800">
            <button
              type="button"
              onClick={() => engine.setPitch(state.pitch - 1)}
              disabled={!ready || state.pitch <= PITCH_MIN}
              aria-label="Baixar meio tom"
              className="flex h-12 w-14 items-center justify-center rounded-lg bg-zinc-800 text-2xl font-black text-white active:scale-95 disabled:opacity-30"
            >
              −
            </button>
            <div className="min-w-0 text-center">
              <div className="text-sm font-extrabold text-white sm:text-base">
                Original: <span className="text-zinc-300">{song.originalKey}</span>
                <span className="mx-1 text-zinc-500">→</span>
                Atual: <span className="text-amber-400">{currentKey}</span>{' '}
                <span className="tabular-nums text-xs text-amber-300/90">
                  ({formatSemitones(state.pitch)})
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => engine.setPitch(state.pitch + 1)}
              disabled={!ready || state.pitch >= PITCH_MAX}
              aria-label="Subir meio tom"
              className="flex h-12 w-14 items-center justify-center rounded-lg bg-zinc-800 text-2xl font-black text-white active:scale-95 disabled:opacity-30"
            >
              +
            </button>
          </div>

          {/* Botão rápido Mutar Voz Guia */}
          <button
            type="button"
            disabled={!ready || voiceChannels.length === 0}
            onClick={() => engine.setRoleMuted('voz', !voiceMuted)}
            className={`flex h-[60px] items-center justify-center gap-2.5 rounded-xl px-4 text-base font-extrabold transition active:scale-[0.98] disabled:opacity-35 ${
              voiceMuted
                ? 'bg-rose-600 text-white ring-2 ring-rose-400'
                : 'bg-zinc-900 text-amber-300 ring-1 ring-amber-500/40 hover:bg-zinc-800'
            }`}
          >
            {voiceMuted ? <MicOffIcon size={22} /> : <MicIcon size={22} />}
            <span>{voiceMuted ? 'Voz Guia Mutada' : 'Mutar Voz Guia'}</span>
          </button>
        </div>

        {/* Linha 2: Anterior / Play-Pause gigante / Próxima */}
        <div className="grid grid-cols-4 gap-2">
          <button
            type="button"
            onClick={onPrev}
            disabled={!hasPrev}
            aria-label="Música anterior"
            className="flex h-16 items-center justify-center gap-1.5 rounded-xl bg-zinc-900 text-sm font-bold text-white ring-1 ring-zinc-800 hover:bg-zinc-800 active:scale-95 disabled:opacity-30"
          >
            <SkipBackIcon size={22} />
            <span className="hidden sm:inline">Anterior</span>
          </button>

          <button
            type="button"
            onClick={handlePlayToggle}
            disabled={!ready}
            className={`col-span-2 flex h-16 items-center justify-center gap-3 rounded-xl text-xl font-black shadow transition active:scale-[0.98] disabled:opacity-40 ${
              state.playing
                ? 'bg-emerald-500 text-zinc-950 hover:bg-emerald-400'
                : 'bg-amber-500 text-zinc-950 hover:bg-amber-400'
            }`}
          >
            {state.playing ? <PauseIcon size={28} /> : <PlayIcon size={28} />}
            <span>{state.playing ? 'PAUSAR' : 'TOCAR'}</span>
          </button>

          <button
            type="button"
            onClick={onNext}
            disabled={!hasNext}
            aria-label="Próxima música"
            className="flex h-16 items-center justify-center gap-1.5 rounded-xl bg-zinc-900 text-sm font-bold text-white ring-1 ring-zinc-800 hover:bg-zinc-800 active:scale-95 disabled:opacity-30"
          >
            <span className="hidden sm:inline">Próxima</span>
            <SkipForwardIcon size={22} />
          </button>
        </div>
      </footer>
    </div>
  );
}
