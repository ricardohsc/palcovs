import { useEffect, useMemo, useRef, useState } from 'react';
import { alignChordProToLrc } from '../parsers/align';
import { lineChords, parseChordPro, textToChordPro, transposeSong, type ChordProLine } from '../parsers/chordpro';
import { transposeKey } from '../parsers/chords';
import { findActiveLineIndex, parseLrc } from '../parsers/lrc';
import { formatTime } from '../utils/format';

export type ViewMode = 'both' | 'lyrics' | 'chords';

interface TeleprompterProps {
  lrc: string;
  chordPro: string;
  originalKey: string;
  pitch: number;
  currentTime: number;
  onSeek: (seconds: number) => void;
  stageMode?: boolean;
}

/**
 * Teleprompter sincronizado: exibe letras (.lrc) e cifras (ChordPro) com transposição
 * em tempo real, rolagem automática centralizada e clique em qualquer verso para buscar.
 */
export function Teleprompter({
  lrc,
  chordPro,
  originalKey,
  pitch,
  currentTime,
  onSeek,
  stageMode = false,
}: TeleprompterProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('both');
  const [fontSize, setFontSize] = useState(stageMode ? 26 : 19);
  const [autoFollow, setAutoFollow] = useState(true);

  const activeRef = useRef<HTMLButtonElement | HTMLDivElement | null>(null);
  const lastScrolledKey = useRef<string>('');

  // Tonalidade já transposta, usada para escolher sustenido (#) ou bemol (b) corretamente.
  const targetKey = useMemo(() => transposeKey(originalKey, pitch), [originalKey, pitch]);

  const lrcDoc = useMemo(() => parseLrc(lrc), [lrc]);

  const transposedSong = useMemo(() => {
    if (!chordPro.trim()) return null;
    const normalized = textToChordPro(chordPro);
    const parsed = parseChordPro(normalized);
    return transposeSong(parsed, pitch, { targetKey });
  }, [chordPro, pitch, targetKey]);

  // Alinha cada linha do ChordPro ao timestamp correspondente no LRC.
  const chordLineTimes = useMemo(() => {
    if (!transposedSong || lrcDoc.lines.length === 0) return [];
    return alignChordProToLrc(transposedSong.lines, lrcDoc.lines);
  }, [transposedSong, lrcDoc.lines]);

  // Índice ativo no modo Só Letra (LRC puro).
  const activeLrcIdx = useMemo(
    () => findActiveLineIndex(lrcDoc.lines, currentTime),
    [lrcDoc.lines, currentTime],
  );

  // Índice ativo no modo Cifra (última linha alinhada cujo tempo <= currentTime).
  const activeChordIdx = useMemo(() => {
    let best = -1;
    for (let i = 0; i < chordLineTimes.length; i++) {
      const t = chordLineTimes[i];
      if (t !== null && t !== undefined && t <= currentTime) best = i;
    }
    return best;
  }, [chordLineTimes, currentTime]);

  const effectiveMode: ViewMode =
    viewMode === 'lyrics' && lrcDoc.lines.length === 0 && transposedSong
      ? 'both'
      : viewMode !== 'lyrics' && !transposedSong && lrcDoc.lines.length > 0
        ? 'lyrics'
        : viewMode;

  const activeKey =
    effectiveMode === 'lyrics' ? `lrc-${activeLrcIdx}` : `cp-${activeChordIdx}`;

  // Rolagem automática suave centralizando a linha ativa.
  useEffect(() => {
    if (!autoFollow) return;
    const hasActive = effectiveMode === 'lyrics' ? activeLrcIdx >= 0 : activeChordIdx >= 0;
    if (!hasActive || activeKey === lastScrolledKey.current) return;
    lastScrolledKey.current = activeKey;
    activeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [activeKey, autoFollow, effectiveMode, activeLrcIdx, activeChordIdx]);

  const hasContent = lrcDoc.lines.length > 0 || Boolean(transposedSong);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Barra de controles do teleprompter */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 ${
          stageMode ? 'bg-zinc-950/90 px-4 py-2' : 'bg-zinc-900/70 px-3 py-2'
        }`}
      >
        <div className="inline-flex rounded-lg bg-zinc-950 p-1 ring-1 ring-zinc-800" role="tablist" aria-label="Modo de visualização">
          {(
            [
              ['both', 'Letra + Cifra'],
              ['lyrics', 'Só Letra'],
              ['chords', 'Só Cifra'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={effectiveMode === id}
              onClick={() => setViewMode(id)}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                effectiveMode === id
                  ? 'bg-amber-500 text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setAutoFollow((v) => !v)}
            className={`rounded-md px-2.5 py-1 text-xs font-semibold ring-1 transition ${
              autoFollow
                ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/40'
                : 'bg-zinc-900 text-zinc-400 ring-zinc-700 hover:text-zinc-200'
            }`}
            title="Centralizar automaticamente a linha ativa"
          >
            {autoFollow ? 'Auto-rolagem' : 'Rolagem livre'}
          </button>

          <div className="inline-flex items-center rounded-md bg-zinc-950 ring-1 ring-zinc-800">
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.max(14, s - 2))}
              className="px-2.5 py-1 text-xs font-bold text-zinc-300 hover:text-white"
              aria-label="Diminuir fonte"
            >
              A−
            </button>
            <span className="tabular-nums px-1 text-[11px] text-zinc-500">{fontSize}</span>
            <button
              type="button"
              onClick={() => setFontSize((s) => Math.min(40, s + 2))}
              className="px-2.5 py-1 text-xs font-bold text-zinc-300 hover:text-white"
              aria-label="Aumentar fonte"
            >
              A+
            </button>
          </div>
        </div>
      </div>

      {/* Área rolável */}
      <div className={`min-h-0 flex-1 overflow-y-auto ${stageMode ? 'px-5 py-8' : 'px-4 py-6'}`}>
        {!hasContent ? (
          <div className="flex h-full flex-col items-center justify-center text-center text-zinc-500">
            <p className="text-base font-medium text-zinc-300">Sem letra ou cifra cadastrada</p>
            <p className="mt-1 max-w-sm text-sm">
              Edite esta música na Biblioteca para colar uma letra <code className="text-zinc-300">.lrc</code> ou cifra ChordPro.
            </p>
          </div>
        ) : effectiveMode === 'lyrics' ? (
          <div className="mx-auto flex max-w-3xl flex-col gap-3 pb-28">
            {lrcDoc.lines.map((line, idx) => {
              const isActive = idx === activeLrcIdx;
              const isPast = activeLrcIdx >= 0 && idx < activeLrcIdx;
              return (
                <button
                  key={`${line.time}-${idx}`}
                  ref={isActive ? (el) => { activeRef.current = el; } : undefined}
                  type="button"
                  onClick={() => onSeek(line.time)}
                  style={{ fontSize: `${fontSize}px`, lineHeight: 1.4 }}
                  className={`group flex w-full items-baseline gap-3 rounded-xl px-3 py-2 text-left transition ${
                    isActive
                      ? 'bg-amber-500/15 font-bold text-white ring-1 ring-amber-400/50'
                      : isPast
                        ? 'text-zinc-500 hover:bg-zinc-900 hover:text-zinc-300'
                        : 'text-zinc-300 hover:bg-zinc-900 hover:text-white'
                  }`}
                >
                  <span className="tabular-nums shrink-0 text-xs font-normal text-zinc-500 group-hover:text-amber-400">
                    {formatTime(line.time)}
                  </span>
                  <span>{line.text || '···'}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="mx-auto flex max-w-4xl flex-col gap-2.5 pb-32">
            {transposedSong?.lines.map((line, idx) => (
              <ChordProRow
                key={idx}
                line={line}
                mode={effectiveMode}
                fontSize={fontSize}
                time={chordLineTimes[idx] ?? null}
                isActive={idx === activeChordIdx}
                isPast={activeChordIdx >= 0 && idx < activeChordIdx}
                activeRef={idx === activeChordIdx ? (el) => { activeRef.current = el; } : undefined}
                onSeek={onSeek}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

interface ChordProRowProps {
  line: ChordProLine;
  mode: 'both' | 'chords';
  fontSize: number;
  time: number | null;
  isActive: boolean;
  isPast: boolean;
  activeRef?: (el: HTMLButtonElement | HTMLDivElement | null) => void;
  onSeek: (s: number) => void;
}

function ChordProRow({
  line,
  mode,
  fontSize,
  time,
  isActive,
  isPast,
  activeRef,
  onSeek,
}: ChordProRowProps) {
  if (line.type === 'empty') return <div className="h-3" />;

  if (line.type === 'comment') {
    return (
      <div className="mt-3 text-xs font-bold uppercase tracking-widest text-amber-400/90">
        {line.text}
      </div>
    );
  }

  const chordsOnly = lineChords(line);
  if (mode === 'chords') {
    if (chordsOnly.length === 0) return null;
    const content = (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {time !== null && (
          <span className="tabular-nums text-xs font-normal text-zinc-500">{formatTime(time)}</span>
        )}
        {chordsOnly.map((ch, i) => (
          <span
            key={i}
            style={{ fontSize: `${Math.round(fontSize * 1.15)}px` }}
            className="font-mono font-bold text-amber-300"
          >
            {ch}
          </span>
        ))}
      </div>
    );
    return time !== null ? (
      <button
        ref={activeRef}
        type="button"
        onClick={() => onSeek(time)}
        className={`w-full rounded-xl px-3 py-2 text-left transition ${
          isActive
            ? 'bg-amber-500/15 ring-1 ring-amber-400/60'
            : 'hover:bg-zinc-900'
        }`}
      >
        {content}
      </button>
    ) : (
      <div className="px-3 py-1">{content}</div>
    );
  }

  // Modo Letra + Cifra: cada acorde fica alinhado exatamente acima da sílaba inicial do segmento.
  const chordSize = Math.max(13, Math.round(fontSize * 0.82));
  const rowContent = (
    <div className="flex flex-wrap items-end leading-snug">
      {line.segments.map((seg, i) => (
        <span key={i} className="inline-flex flex-col items-start">
          <span
            style={{ fontSize: `${chordSize}px`, minHeight: `${Math.round(chordSize * 1.25)}px` }}
            className={`pr-2 font-mono font-bold tracking-tight ${
              isActive ? 'text-amber-300' : 'text-amber-400/90'
            }`}
          >
            {seg.chord ?? '\u00A0'}
          </span>
          <span
            style={{ fontSize: `${fontSize}px` }}
            className={`whitespace-pre-wrap ${
              isActive
                ? 'font-semibold text-white'
                : isPast
                  ? 'text-zinc-500'
                  : 'text-zinc-200'
            }`}
          >
            {seg.text || (seg.chord ? '\u00A0\u00A0' : '')}
          </span>
        </span>
      ))}
    </div>
  );

  const chorusBorder = line.section === 'chorus' ? 'border-l-2 border-amber-500/60 pl-3' : '';

  if (time !== null) {
    return (
      <button
        ref={activeRef}
        type="button"
        onClick={() => onSeek(time)}
        className={`w-full rounded-xl px-3 py-1.5 text-left transition ${chorusBorder} ${
          isActive
            ? 'bg-amber-500/15 ring-1 ring-amber-400/50'
            : 'hover:bg-zinc-900/90'
        }`}
      >
        {rowContent}
      </button>
    );
  }

  return <div className={`px-3 py-1 ${chorusBorder}`}>{rowContent}</div>;
}
