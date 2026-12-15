import { useEffect, useRef } from 'react';
import {
  engine,
  PITCH_MAX,
  PITCH_MIN,
  TEMPO_MAX,
  TEMPO_MIN,
  TEMPO_STEP,
  type ChannelState,
  type EngineState,
} from '../audio/engine';
import { karaokeScorer, type KaraokeState } from '../audio/karaokeScorer';
import { roleInfo } from '../audio/roles';
import { transposeKey } from '../parsers/chords';
import type { Song } from '../storage/db';
import { formatSemitones, formatTempo, formatTime } from '../utils/format';
import { MaximizeIcon, MicIcon, PauseIcon, PlayIcon, RotateCcwIcon, VolumeIcon } from './Icons';

interface MixerProps {
  song: Song;
  state: EngineState;
  karaoke: KaraokeState;
  currentTime: number;
  countInEnabled: boolean;
  onToggleCountIn: () => void;
  onOpenStageMode: () => void;
  onSaveDefaults: () => void;
  onShowScore: () => void;
  savedFlash: boolean;
}

/**
 * Painel de transporte, controle independente de Tom/Velocidade e mixer multipista com VU meter.
 */
export function Mixer({
  song,
  state,
  karaoke,
  currentTime,
  countInEnabled,
  onToggleCountIn,
  onOpenStageMode,
  onSaveDefaults,
  onShowScore,
  savedFlash,
}: MixerProps) {
  const anySolo = state.channels.some((c) => c.solo);
  const currentKey = transposeKey(song.originalKey, state.pitch);
  const ready = state.status === 'ready';

  const handlePlayToggle = () => {
    if (!ready) return;
    void engine.toggle(countInEnabled ? { bpm: song.bpm, beats: 4 } : undefined);
  };

  return (
    <div className="flex flex-col gap-3">
      {/* Cabeçalho da música + botão Modo Palco */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-zinc-900 p-3 ring-1 ring-zinc-800">
        <div className="min-w-0">
          <h2 className="truncate text-base font-bold text-white">{song.title}</h2>
          <p className="truncate text-xs text-zinc-400">
            {song.artist || 'Artista desconhecido'} · {song.bpm} BPM · Tom original {song.originalKey}
            {state.mono && ' · Modo mono (economia de RAM)'}
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenStageMode}
          disabled={!ready}
          className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-3.5 py-2 text-sm font-bold text-zinc-950 transition hover:bg-amber-400 disabled:opacity-40"
        >
          <MaximizeIcon size={16} />
          Modo Palco
        </button>
      </div>

      {/* Estado de carga / erro */}
      {state.status === 'loading' && (
        <div className="rounded-xl bg-zinc-900 p-4 ring-1 ring-zinc-800">
          <div className="flex items-center justify-between text-xs text-zinc-300">
            <span>Decodificando faixas de áudio…</span>
            <span className="tabular-nums">{Math.round(state.loadProgress * 100)}%</span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-zinc-800">
            <div
              className="h-full bg-amber-500 transition-all"
              style={{ width: `${Math.max(8, state.loadProgress * 100)}%` }}
            />
          </div>
        </div>
      )}

      {state.status === 'error' && (
        <div className="rounded-xl bg-rose-950/60 p-3 text-sm text-rose-200 ring-1 ring-rose-500/40">
          Erro ao carregar áudio: {state.error}
        </div>
      )}

      {/* Transporte e Barra de Progresso */}
      <div className="rounded-xl bg-zinc-900 p-3 ring-1 ring-zinc-800">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handlePlayToggle}
            disabled={!ready}
            aria-label={state.playing ? 'Pausar' : 'Tocar'}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-amber-500 text-zinc-950 shadow transition hover:bg-amber-400 active:scale-95 disabled:opacity-40"
          >
            {state.playing ? <PauseIcon size={22} /> : <PlayIcon size={22} />}
          </button>

          <div className="min-w-0 flex-1">
            <input
              type="range"
              min={0}
              max={state.duration || 1}
              step={0.05}
              value={currentTime}
              disabled={!ready}
              onChange={(e) => engine.seek(Number(e.target.value))}
              aria-label="Posição da música"
              className="palco-range w-full"
            />
            <div className="mt-1 flex items-center justify-between text-xs text-zinc-400 tabular-nums">
              <span>{formatTime(currentTime)}</span>
              {state.countInBeat > 0 ? (
                <span className="font-bold text-amber-400">
                  Contagem: {state.countInBeat} / {state.countInTotal}
                </span>
              ) : (
                <span>−{formatTime(Math.max(0, state.duration - currentTime))}</span>
              )}
              <span>{formatTime(state.duration)}</span>
            </div>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800 pt-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => engine.seek(0)}
              disabled={!ready}
              className="inline-flex items-center gap-1 rounded-lg bg-zinc-800 px-2.5 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-zinc-700 disabled:opacity-40"
            >
              <RotateCcwIcon size={14} /> Início
            </button>
            <button
              type="button"
              onClick={onToggleCountIn}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ring-1 transition ${
                countInEnabled
                  ? 'bg-amber-500/20 text-amber-300 ring-amber-400/50'
                  : 'bg-zinc-950 text-zinc-400 ring-zinc-800 hover:text-zinc-200'
              }`}
            >
              Count-in 4T: {countInEnabled ? 'ON' : 'OFF'}
            </button>
          </div>

          <button
            type="button"
            onClick={onSaveDefaults}
            className="rounded-lg bg-zinc-800 px-2.5 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-zinc-700"
          >
            {savedFlash ? 'Tom/Velocidade salvos ✓' : 'Salvar ajuste na música'}
          </button>
        </div>
      </div>

      {/* Modo Karaokê com Nota (Microfone) */}
      <div className="rounded-xl bg-zinc-900 p-3 ring-1 ring-zinc-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => (karaoke.active ? karaokeScorer.stop() : void karaokeScorer.start())}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold ring-1 transition ${
                karaoke.active
                  ? 'bg-emerald-500/20 text-emerald-300 ring-emerald-500/50'
                  : 'bg-zinc-950 text-zinc-300 ring-zinc-700 hover:text-white'
              }`}
            >
              <MicIcon size={14} />
              {karaoke.active ? 'Nota ao Vivo: ON' : 'Cantar com Nota (Mic)'}
            </button>
            {karaoke.active && karaoke.comparedFrames > 0 && (
              <span className="tabular-nums text-xs font-extrabold text-amber-400">
                Nota: {karaoke.liveScore}/100
              </span>
            )}
          </div>

          {karaoke.active && (
            <button
              type="button"
              onClick={onShowScore}
              className="rounded-lg bg-amber-500/20 px-2.5 py-1 text-xs font-bold text-amber-300 ring-1 ring-amber-500/40 hover:bg-amber-500/30"
            >
              Ver Nota Final
            </button>
          )}
        </div>

        {karaoke.error && (
          <p className="mt-2 text-xs text-rose-300">{karaoke.error}</p>
        )}

        {karaoke.active && (
          <div className="mt-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-zinc-400">Baixo</span>
              <span
                className={`font-bold ${
                  karaoke.feedback === 'Perfeito!'
                    ? 'text-emerald-400'
                    : karaoke.feedback === 'Ótimo!'
                      ? 'text-amber-300'
                      : karaoke.feedback === 'Fora do tom'
                        ? 'text-rose-400'
                        : 'text-zinc-400'
                }`}
              >
                {karaoke.feedback}
              </span>
              <span className="text-zinc-400">Alto</span>
            </div>
            {/* Afinador visual (−6 a +6 semitons; centro = afinado) */}
            <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-zinc-950 ring-1 ring-zinc-800">
              <div className="absolute top-0 bottom-0 left-1/2 w-0.5 -translate-x-1/2 bg-emerald-500/60" />
              {karaoke.pitchOffset !== null && (
                <div
                  className="absolute top-0.5 h-1.5 w-3 -translate-x-1/2 rounded-full bg-amber-400 transition-all duration-75"
                  style={{
                    left: `${Math.max(5, Math.min(95, 50 + (karaoke.pitchOffset / 6) * 45))}%`,
                  }}
                />
              )}
            </div>
          </div>
        )}
      </div>

      {/* Tom e Velocidade independentes */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {/* Seletor de Tom */}
        <div className="rounded-xl bg-zinc-900 p-3 ring-1 ring-zinc-800">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-zinc-400">Tom (Pitch)</span>
            <button
              type="button"
              onClick={() => engine.setPitch(0)}
              disabled={state.pitch === 0}
              className="text-xs font-medium text-zinc-500 hover:text-amber-400 disabled:opacity-30"
            >
              Resetar
            </button>
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => engine.setPitch(state.pitch - 1)}
              disabled={!ready || state.pitch <= PITCH_MIN}
              aria-label="Baixar meio tom"
              className="h-10 w-11 rounded-lg bg-zinc-800 text-lg font-bold text-white hover:bg-zinc-700 active:scale-95 disabled:opacity-30"
            >
              −
            </button>
            <div className="text-center">
              <div className="text-base font-bold text-white">
                <span className="text-zinc-400">{song.originalKey}</span>
                <span className="mx-1.5 text-zinc-600">→</span>
                <span className="text-amber-400">{currentKey}</span>
              </div>
              <div className="tabular-nums text-[11px] text-zinc-400">
                {formatSemitones(state.pitch)} {Math.abs(state.pitch) === 1 ? 'semitom' : 'semitons'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => engine.setPitch(state.pitch + 1)}
              disabled={!ready || state.pitch >= PITCH_MAX}
              aria-label="Subir meio tom"
              className="h-10 w-11 rounded-lg bg-zinc-800 text-lg font-bold text-white hover:bg-zinc-700 active:scale-95 disabled:opacity-30"
            >
              +
            </button>
          </div>
        </div>

        {/* Seletor de Velocidade */}
        <div className="rounded-xl bg-zinc-900 p-3 ring-1 ring-zinc-800">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-zinc-400">Velocidade</span>
            <button
              type="button"
              onClick={() => engine.setTempo(1)}
              disabled={state.tempo === 1}
              className="text-xs font-medium text-zinc-500 hover:text-amber-400 disabled:opacity-30"
            >
              1,00x
            </button>
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => engine.setTempo(state.tempo - TEMPO_STEP)}
              disabled={!ready || state.tempo <= TEMPO_MIN}
              aria-label="Diminuir velocidade"
              className="h-10 w-11 rounded-lg bg-zinc-800 text-lg font-bold text-white hover:bg-zinc-700 active:scale-95 disabled:opacity-30"
            >
              −
            </button>
            <div className="text-center">
              <div className="tabular-nums text-base font-bold text-white">{formatTempo(state.tempo)}</div>
              <div className="tabular-nums text-[11px] text-zinc-400">
                ~{Math.round(song.bpm * state.tempo)} BPM
              </div>
            </div>
            <button
              type="button"
              onClick={() => engine.setTempo(state.tempo + TEMPO_STEP)}
              disabled={!ready || state.tempo >= TEMPO_MAX}
              aria-label="Aumentar velocidade"
              className="h-10 w-11 rounded-lg bg-zinc-800 text-lg font-bold text-white hover:bg-zinc-700 active:scale-95 disabled:opacity-30"
            >
              +
            </button>
          </div>
        </div>
      </div>

      {/* Canais Multipista (Stems) */}
      <div className="rounded-xl bg-zinc-900 p-3 ring-1 ring-zinc-800">
        <div className="mb-2.5 flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-wider text-zinc-400">
            Mixer Multipista ({state.channels.length} {state.channels.length === 1 ? 'faixa' : 'faixas'})
          </span>
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <VolumeIcon size={14} />
            <span className="sr-only">Volume Master</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={state.masterVolume}
              onChange={(e) => engine.setMasterVolume(Number(e.target.value))}
              aria-label="Volume Master"
              className="palco-range w-24"
            />
            <span className="tabular-nums w-8 text-right">{Math.round(state.masterVolume * 100)}%</span>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          {state.channels.map((ch, i) => (
            <ChannelStrip
              key={ch.id}
              index={i}
              channel={ch}
              anySolo={anySolo}
              playing={state.playing}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

interface ChannelStripProps {
  index: number;
  channel: ChannelState;
  anySolo: boolean;
  playing: boolean;
}

function ChannelStrip({ index, channel, anySolo, playing }: ChannelStripProps) {
  const info = roleInfo(channel.role);
  const meterRef = useRef<HTMLDivElement | null>(null);
  const silenced = channel.muted || (anySolo && !channel.solo);

  // Atualiza o medidor VU diretamente no DOM (via ref + rAF) para não re-renderizar o React a 60 fps.
  useEffect(() => {
    let raf = 0;
    let peak = 0;
    const draw = () => {
      const level = playing && !silenced ? engine.getLevel(index) : 0;
      // Escala perceptual: amplifica sinais moderados e suaviza a queda.
      const scaled = Math.min(1, Math.sqrt(level) * 1.45);
      peak = scaled > peak ? scaled : peak * 0.86;
      if (meterRef.current) {
        meterRef.current.style.transform = `scaleX(${peak.toFixed(3)})`;
      }
      if (playing || peak > 0.01) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [index, playing, silenced]);

  return (
    <div
      className={`rounded-lg bg-zinc-950/90 p-2.5 ring-1 transition ${
        silenced ? 'opacity-50 ring-zinc-800/60' : 'ring-zinc-800'
      }`}
    >
      <div className="flex items-center gap-2.5">
        {/* Papel + Nome */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className={`text-[11px] font-extrabold uppercase tracking-wider ${info.color}`}>
              {info.short}
            </span>
            <span className="truncate text-sm font-medium text-zinc-100">{channel.name}</span>
          </div>
          {/* VU Meter */}
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              ref={meterRef}
              className="h-full w-full origin-left rounded-full"
              style={{ backgroundColor: info.hex, transform: 'scaleX(0)' }}
            />
          </div>
        </div>

        {/* Botões M e S */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => engine.toggleMute(index)}
            aria-pressed={channel.muted}
            aria-label={`Mutar ${channel.name}`}
            className={`h-9 w-9 rounded-lg text-xs font-extrabold transition ${
              channel.muted
                ? 'bg-rose-500 text-white'
                : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
            }`}
          >
            M
          </button>
          <button
            type="button"
            onClick={() => engine.toggleSolo(index)}
            aria-pressed={channel.solo}
            aria-label={`Solo ${channel.name}`}
            className={`h-9 w-9 rounded-lg text-xs font-extrabold transition ${
              channel.solo
                ? 'bg-emerald-500 text-zinc-950'
                : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
            }`}
          >
            S
          </button>
        </div>
      </div>

      {/* Fader individual */}
      <div className="mt-2 flex items-center gap-2.5">
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={channel.volume}
          onChange={(e) => engine.setVolume(index, Number(e.target.value))}
          aria-label={`Volume de ${channel.name}`}
          className="palco-range flex-1"
        />
        <span className="tabular-nums w-10 text-right text-xs font-semibold text-zinc-300">
          {Math.round(channel.volume * 100)}%
        </span>
      </div>
    </div>
  );
}
