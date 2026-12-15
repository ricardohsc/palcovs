import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { alignChordProToLrc } from '../parsers/align';
import { lineChords, parseChordPro, textToChordPro, transposeSong, type ChordProLine } from '../parsers/chordpro';
import { transposeKey } from '../parsers/chords';
import { findActiveLineIndex, parseLrc } from '../parsers/lrc';
import { formatTime } from '../utils/format';
import {
  plainLyricsToEstimatedLrc,
  searchSyncedLyrics,
  type LyricsCandidate,
} from '../utils/lyricsSearch';

export type ViewMode = 'both' | 'lyrics' | 'chords';

interface TeleprompterProps {
  lrc: string;
  chordPro: string;
  originalKey: string;
  pitch: number;
  currentTime: number;
  onSeek: (seconds: number) => void;
  stageMode?: boolean;
  /** Metadados opcionais para busca rápida de letra diretamente no Teleprompter. */
  songTitle?: string;
  songArtist?: string;
  duration?: number;
  onSaveLyrics?: (newLrc: string) => Promise<void>;
}

/**
 * Teleprompter sincronizado: exibe letras (.lrc) e cifras (ChordPro) com transposição
 * em tempo real, rolagem automática centralizada, clique em qualquer verso para buscar
 * e busca direta de letras na internet (LRCLIB) com 1 clique.
 */
export function Teleprompter({
  lrc,
  chordPro,
  originalKey,
  pitch,
  currentTime,
  onSeek,
  stageMode = false,
  songTitle = '',
  songArtist = '',
  duration = 210,
  onSaveLyrics,
}: TeleprompterProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('both');
  const [fontSize, setFontSize] = useState(stageMode ? 26 : 19);
  const [autoFollow, setAutoFollow] = useState(true);

  // Busca rápida de letra direto no Teleprompter
  const [showSearch, setShowSearch] = useState(false);
  const [qTitle, setQTitle] = useState(songTitle);
  const [qArtist, setQArtist] = useState(songArtist);
  const [searching, setSearching] = useState(false);
  const [searchMsg, setSearchMsg] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<LyricsCandidate[]>([]);

  useEffect(() => {
    setQTitle(songTitle);
    setQArtist(songArtist);
    setCandidates([]);
    setSearchMsg(null);
    setShowSearch(false);
  }, [songTitle, songArtist]);

  const activeRef = useRef<HTMLButtonElement | HTMLDivElement | null>(null);
  const lastScrolledKey = useRef<string>('');

  const targetKey = useMemo(() => transposeKey(originalKey, pitch), [originalKey, pitch]);

  // Se o texto colado não tiver timestamps [mm:ss.xx], gera timestamps estimados para rolar na tela.
  const lrcDoc = useMemo(() => {
    const parsed = parseLrc(lrc);
    if (parsed.lines.length > 0 || !lrc.trim()) return parsed;
    return parseLrc(plainLyricsToEstimatedLrc(lrc, duration || 210));
  }, [lrc, duration]);

  const transposedSong = useMemo(() => {
    if (!chordPro.trim()) return null;
    const normalized = textToChordPro(chordPro);
    const parsed = parseChordPro(normalized);
    return transposeSong(parsed, pitch, { targetKey });
  }, [chordPro, pitch, targetKey]);

  const chordLineTimes = useMemo(() => {
    if (!transposedSong || lrcDoc.lines.length === 0) return [];
    return alignChordProToLrc(transposedSong.lines, lrcDoc.lines);
  }, [transposedSong, lrcDoc.lines]);

  const activeLrcIdx = useMemo(
    () => findActiveLineIndex(lrcDoc.lines, currentTime),
    [lrcDoc.lines, currentTime],
  );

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

  useEffect(() => {
    if (!autoFollow) return;
    const hasActive = effectiveMode === 'lyrics' ? activeLrcIdx >= 0 : activeChordIdx >= 0;
    if (!hasActive || activeKey === lastScrolledKey.current) return;
    lastScrolledKey.current = activeKey;
    activeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [activeKey, autoFollow, effectiveMode, activeLrcIdx, activeChordIdx]);

  const hasContent = lrcDoc.lines.length > 0 || Boolean(transposedSong);

  const handleSearchLyrics = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!qTitle.trim() && !qArtist.trim()) return;
    setSearching(true);
    setSearchMsg('Pesquisando letra sincronizada na internet…');
    setCandidates([]);
    try {
      const found = await searchSyncedLyrics(qTitle, qArtist);
      setCandidates(found);
      if (found.length === 0) {
        setSearchMsg('Nenhuma letra encontrada. Tente digitar só o nome da música ou do cantor.');
      } else if (found.length === 1 && onSaveLyrics) {
        const only = found[0]!;
        const text = only.syncedLyrics ?? plainLyricsToEstimatedLrc(only.plainLyrics ?? '', duration || 210);
        await onSaveLyrics(text);
        setShowSearch(false);
        setSearchMsg(null);
      } else {
        setSearchMsg(`Encontradas ${found.length} versões — clique em uma para aplicar:`);
      }
    } catch {
      setSearchMsg('Erro ao pesquisar letra (verifique sua conexão com a internet).');
    } finally {
      setSearching(false);
    }
  };

  const applyCandidate = async (cand: LyricsCandidate) => {
    if (!onSaveLyrics) return;
    const text = cand.syncedLyrics ?? plainLyricsToEstimatedLrc(cand.plainLyrics ?? '', duration || 210);
    await onSaveLyrics(text);
    setShowSearch(false);
    setCandidates([]);
    setSearchMsg(null);
  };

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
          {onSaveLyrics && !stageMode && (
            <button
              type="button"
              onClick={() => setShowSearch((v) => !v)}
              className="rounded-md bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-500/40 hover:bg-emerald-500/25"
            >
              {showSearch ? 'Fechar busca' : 'Buscar Letra'}
            </button>
          )}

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

      {/* Painel expansível de busca de letra */}
      {showSearch && onSaveLyrics && (
        <form
          onSubmit={(e) => void handleSearchLyrics(e)}
          className="space-y-2 border-b border-zinc-800 bg-zinc-900/90 p-3"
        >
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={qTitle}
              onChange={(e) => setQTitle(e.target.value)}
              placeholder="Nome da música (ex.: Detalhes)"
              className="min-w-[140px] flex-1 rounded-lg bg-zinc-950 px-3 py-1.5 text-xs text-white ring-1 ring-zinc-800 focus:ring-emerald-500 focus:outline-none"
            />
            <input
              type="text"
              value={qArtist}
              onChange={(e) => setQArtist(e.target.value)}
              placeholder="Cantor / Banda (ex.: Roberto Carlos)"
              className="min-w-[140px] flex-1 rounded-lg bg-zinc-950 px-3 py-1.5 text-xs text-white ring-1 ring-zinc-800 focus:ring-emerald-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={searching}
              className="rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-bold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {searching ? 'Buscando…' : 'Pesquisar'}
            </button>
          </div>
          {searchMsg && <p className="text-xs text-emerald-300">{searchMsg}</p>}
          {candidates.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {candidates.map((cand) => (
                <button
                  key={cand.id}
                  type="button"
                  onClick={() => void applyCandidate(cand)}
                  className="rounded-lg bg-zinc-950 px-2.5 py-1.5 text-left text-xs text-zinc-200 ring-1 ring-zinc-700 hover:bg-zinc-800 hover:ring-emerald-400"
                >
                  <strong>{cand.trackName}</strong> · {cand.artistName} ({formatTime(cand.duration)})
                  {cand.syncedLyrics ? ' · Sincronizada ✓' : ' · Texto'}
                </button>
              ))}
            </div>
          )}
        </form>
      )}

      {/* Área rolável */}
      <div className={`min-h-0 flex-1 overflow-y-auto ${stageMode ? 'px-5 py-8' : 'px-4 py-6'}`}>
        {!hasContent ? (
          <div className="mx-auto flex h-full max-w-md flex-col items-center justify-center text-center">
            <p className="text-base font-bold text-white">Esta música ainda está sem letra</p>
            <p className="mt-1 text-xs text-zinc-400">
              Pesquise a letra sincronizada na internet agora mesmo para cantar acompanhando os instrumentos:
            </p>
            {onSaveLyrics && (
              <form
                onSubmit={(e) => void handleSearchLyrics(e)}
                className="mt-4 w-full space-y-2 rounded-xl bg-zinc-900 p-3.5 text-left ring-1 ring-zinc-800"
              >
                <input
                  type="text"
                  value={qTitle}
                  onChange={(e) => setQTitle(e.target.value)}
                  placeholder="Nome da música (ex.: Depois do Prazer)"
                  className="w-full rounded-lg bg-zinc-950 px-3 py-2 text-sm text-white ring-1 ring-zinc-800 focus:ring-emerald-500 focus:outline-none"
                />
                <input
                  type="text"
                  value={qArtist}
                  onChange={(e) => setQArtist(e.target.value)}
                  placeholder="Cantor / Banda (ex.: Só Pra Contrariar)"
                  className="w-full rounded-lg bg-zinc-950 px-3 py-2 text-sm text-white ring-1 ring-zinc-800 focus:ring-emerald-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={searching}
                  className="w-full rounded-lg bg-emerald-500 py-2.5 text-sm font-extrabold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
                >
                  {searching ? 'Pesquisando na internet…' : 'Buscar Letra Sincronizada Agora'}
                </button>

                {searchMsg && <p className="pt-1 text-xs text-emerald-300">{searchMsg}</p>}
                {candidates.length > 0 && (
                  <div className="flex flex-col gap-1.5 pt-1">
                    {candidates.map((cand) => (
                      <button
                        key={cand.id}
                        type="button"
                        onClick={() => void applyCandidate(cand)}
                        className="rounded-lg bg-zinc-950 px-3 py-2 text-left text-xs text-zinc-200 ring-1 ring-zinc-700 hover:bg-zinc-800 hover:ring-emerald-400"
                      >
                        <div className="font-bold text-white">{cand.trackName}</div>
                        <div className="text-zinc-400">
                          {cand.artistName} · {formatTime(cand.duration)}{' '}
                          {cand.syncedLyrics ? '· Sincronizada ✓' : '· Letra simples'}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </form>
            )}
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
