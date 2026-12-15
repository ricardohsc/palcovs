import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { engine, installAudioUnlock } from './audio/engine';
import { karaokeScorer, type KaraokeSummary } from './audio/karaokeScorer';
import { ListMusicIcon, MaximizeIcon, MusicIcon, SlidersIcon, WifiOffIcon } from './components/Icons';
import { ImporterModal } from './components/ImporterModal';
import { KaraokeScoreModal } from './components/KaraokeScoreModal';
import { LibraryView } from './components/LibraryView';
import { Mixer } from './components/Mixer';
import { SetlistView } from './components/SetlistView';
import { StageMode } from './components/StageMode';
import { Teleprompter } from './components/Teleprompter';
import { useAudioEngine, useKaraokeScorer, usePlaybackTime } from './components/useAudioEngine';
import {
  db,
  loadStemBlobs,
  requestPersistentStorage,
  updateSong,
  type Setlist,
  type Song,
} from './storage/db';
import { ensureDemoSeeded } from './utils/demoSong';

type Tab = 'player' | 'library' | 'setlists';

export default function App() {
  const [tab, setTab] = useState<Tab>('player');
  const [activeSongId, setActiveSongId] = useState<string | null>(null);
  const [activeSetlistId, setActiveSetlistId] = useState<string | null>(null);
  const [queueIndex, setQueueIndex] = useState(0);
  const [stageMode, setStageMode] = useState(false);
  const [countInEnabled, setCountInEnabled] = useState(true);
  const [importerOpen, setImporterOpen] = useState(false);
  const [editingSong, setEditingSong] = useState<Song | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);
  const [scoreSummary, setScoreSummary] = useState<KaraokeSummary | null>(null);
  const [offline, setOffline] = useState(() => (typeof navigator !== 'undefined' ? !navigator.onLine : false));
  const [seeding, setSeeding] = useState(true);

  const engineState = useAudioEngine();
  const karaokeState = useKaraokeScorer();
  const currentTime = usePlaybackTime(engineState.playing, engineState.songId);

  const songs = useLiveQuery(() => db.songs.orderBy('updatedAt').reverse().toArray(), [], []);
  const setlists = useLiveQuery(() => db.setlists.orderBy('updatedAt').reverse().toArray(), [], []);

  const loadedSongRef = useRef<string | null>(null);

  // Inicialização: desbloqueio iOS, persistência de armazenamento e música demo.
  useEffect(() => {
    installAudioUnlock();
    void requestPersistentStorage();
    void ensureDemoSeeded().finally(() => setSeeding(false));

    const onOnline = () => setOffline(false);
    const onOffline = () => setOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    // Quando a música termina, exibe automaticamente o placar final se o modo "Cantar com Nota" estiver ativo.
    const unsubEnded = engine.onEnded(() => {
      if (karaokeScorer.getState().active) {
        setScoreSummary(karaokeScorer.buildSummary());
      }
    });

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      unsubEnded();
    };
  }, []);

  const activeSong = useMemo(
    () => songs.find((s) => s.id === activeSongId) ?? songs[0] ?? null,
    [songs, activeSongId],
  );

  const activeSetlist = useMemo(
    () => setlists.find((l) => l.id === activeSetlistId) ?? null,
    [setlists, activeSetlistId],
  );

  // Fila de músicas para Anterior / Próxima no Modo Palco.
  const queue = useMemo<Song[]>(() => {
    if (activeSetlist) {
      const map = new Map(songs.map((s) => [s.id, s]));
      return activeSetlist.songIds
        .map((id) => map.get(id))
        .filter((s): s is Song => Boolean(s));
    }
    return songs;
  }, [activeSetlist, songs]);

  const loadSongIntoEngine = useCallback(async (song: Song, force = false) => {
    if (!force && loadedSongRef.current === song.id && engine.getState().status !== 'idle') return;
    loadedSongRef.current = song.id;
    karaokeScorer.resetSession();
    setScoreSummary(null);
    const blobs = await loadStemBlobs(song);
    if (blobs.length === 0) return;
    await engine.load(
      song.id,
      blobs.map(({ meta, blob }) => ({
        id: meta.id,
        role: meta.role,
        name: meta.name,
        blob,
      })),
      {
        pitch: song.defaultPitch ?? 0,
        tempo: song.defaultTempo ?? 1,
        voiceMuted: song.defaultVoiceMuted ?? false,
      },
    );
  }, []);

  const handleSaveLyrics = useCallback(
    async (newLrc: string) => {
      if (!activeSong) return;
      await updateSong(activeSong.id, { lrc: newLrc });
    },
    [activeSong],
  );

  // Carrega automaticamente a primeira música disponível (ex.: Demo no primeiro acesso).
  useEffect(() => {
    if (seeding || !activeSong) return;
    if (activeSongId !== activeSong.id) {
      setActiveSongId(activeSong.id);
    }
    if (loadedSongRef.current !== activeSong.id && activeSong.stems.length > 0) {
      void loadSongIntoEngine(activeSong);
    }
  }, [seeding, activeSong, activeSongId, loadSongIntoEngine]);

  const handleSelectSong = (song: Song) => {
    setActiveSetlistId(null);
    setActiveSongId(song.id);
    const idx = songs.findIndex((s) => s.id === song.id);
    setQueueIndex(Math.max(0, idx));
    setTab('player');
    void loadSongIntoEngine(song, true);
  };

  const handleStartSetlist = (setlist: Setlist, startIndex = 0, openStage = false) => {
    const map = new Map(songs.map((s) => [s.id, s]));
    const listSongs = setlist.songIds.map((id) => map.get(id)).filter((s): s is Song => Boolean(s));
    const target = listSongs[startIndex];
    if (!target) return;
    setActiveSetlistId(setlist.id);
    setQueueIndex(startIndex);
    setActiveSongId(target.id);
    setTab('player');
    void loadSongIntoEngine(target, true);
    if (openStage) setStageMode(true);
  };

  const navigateQueue = useCallback(
    (delta: number) => {
      const nextIdx = queueIndex + delta;
      const target = queue[nextIdx];
      if (!target) return;
      setQueueIndex(nextIdx);
      setActiveSongId(target.id);
      void loadSongIntoEngine(target, true);
    },
    [queue, queueIndex, loadSongIntoEngine],
  );

  const handleSaveDefaults = async () => {
    if (!activeSong) return;
    await updateSong(activeSong.id, {
      defaultPitch: engineState.pitch,
      defaultTempo: engineState.tempo,
    });
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), 1800);
  };

  const handleOpenImporter = (editing?: Song) => {
    setEditingSong(editing ?? null);
    setImporterOpen(true);
  };

  const handleSongSaved = async (songId: string) => {
    setImporterOpen(false);
    setEditingSong(null);
    const fresh = await db.songs.get(songId);
    if (fresh) {
      setActiveSongId(fresh.id);
      setTab('player');
      void loadSongIntoEngine(fresh, true);
    }
  };

  return (
    <div className="flex h-full flex-col bg-zinc-950 text-zinc-100">
      {/* Cabeçalho principal */}
      <header className="safe-top flex items-center justify-between gap-3 border-b border-zinc-800 bg-zinc-950/95 px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <img src="/favicon.svg" alt="" className="h-7 w-7 rounded-lg" />
          <div className="leading-tight">
            <span className="text-base font-black tracking-tight text-white">PalcoVS</span>
            <span className="ml-2 hidden rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-zinc-400 sm:inline">
              Local-First PWA
            </span>
          </div>
        </div>

        {/* Navegação desktop */}
        <nav className="hidden items-center gap-1 rounded-xl bg-zinc-900 p-1 ring-1 ring-zinc-800 md:flex" aria-label="Navegação principal">
          {(
            [
              ['player', 'Player & Mixer', SlidersIcon],
              ['library', 'Biblioteca', MusicIcon],
              ['setlists', 'Setlists', ListMusicIcon],
            ] as const
          ).map(([id, label, IconComp]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                tab === id
                  ? 'bg-amber-500 text-zinc-950'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <IconComp size={15} />
              {label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          {offline && (
            <span
              className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-300 ring-1 ring-emerald-500/40"
              title="Rodando 100% offline no dispositivo"
            >
              <WifiOffIcon size={12} />
              Offline
            </span>
          )}
          {activeSong && (
            <button
              type="button"
              onClick={() => setStageMode(true)}
              disabled={engineState.status !== 'ready'}
              className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-bold text-amber-300 ring-1 ring-amber-500/40 hover:bg-zinc-700 disabled:opacity-40"
            >
              <MaximizeIcon size={14} />
              <span className="hidden sm:inline">Modo Palco</span>
            </button>
          )}
        </div>
      </header>

      {/* Conteúdo */}
      <main className="min-h-0 flex-1 overflow-y-auto">
        {seeding ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-zinc-700 border-t-amber-500" />
            <p className="text-sm font-semibold text-zinc-300">Preparando repertório demo offline…</p>
            <p className="text-xs text-zinc-500">Sintetizando 3 músicas completas de 6 stems WAV no navegador</p>
          </div>
        ) : tab === 'player' ? (
          activeSong ? (
            <div className="mx-auto grid h-full max-w-7xl grid-cols-1 lg:grid-cols-12">
              {/* Mixer & Transporte */}
              <section className="overflow-y-auto border-b border-zinc-800 p-3 pb-6 lg:col-span-5 lg:border-r lg:border-b-0 lg:pb-8">
                <Mixer
                  song={activeSong}
                  state={engineState}
                  karaoke={karaokeState}
                  currentTime={currentTime}
                  countInEnabled={countInEnabled}
                  onToggleCountIn={() => setCountInEnabled((v) => !v)}
                  onOpenStageMode={() => setStageMode(true)}
                  onSaveDefaults={() => void handleSaveDefaults()}
                  onShowScore={() => {
                    engine.pause();
                    setScoreSummary(karaokeScorer.buildSummary());
                  }}
                  savedFlash={savedFlash}
                />
              </section>

              {/* Teleprompter (Letra LRC + Cifra ChordPro) */}
              <section className="flex min-h-[60vh] flex-col lg:col-span-7 lg:min-h-0">
                <Teleprompter
                  lrc={activeSong.lrc}
                  chordPro={activeSong.chordPro}
                  originalKey={activeSong.originalKey}
                  pitch={engineState.pitch}
                  currentTime={currentTime}
                  onSeek={(t) => engine.seek(t)}
                  songTitle={activeSong.title}
                  songArtist={activeSong.artist}
                  duration={engineState.duration}
                  onSaveLyrics={handleSaveLyrics}
                />
              </section>
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center p-6 text-center">
              <p className="text-base font-bold text-white">Nenhuma música carregada</p>
              <button
                type="button"
                onClick={() => handleOpenImporter()}
                className="mt-3 rounded-lg bg-amber-500 px-4 py-2 text-sm font-bold text-zinc-950"
              >
                Importar primeira música
              </button>
            </div>
          )
        ) : tab === 'library' ? (
          <LibraryView
            songs={songs}
            activeSongId={activeSong?.id ?? null}
            onSelectSong={handleSelectSong}
            onOpenImporter={handleOpenImporter}
          />
        ) : (
          <SetlistView
            setlists={setlists}
            songs={songs}
            onStartSetlist={handleStartSetlist}
          />
        )}
      </main>

      {/* Navegação inferior (Mobile) */}
      <nav
        className="safe-bottom grid grid-cols-3 border-t border-zinc-800 bg-zinc-950 px-2 pt-1.5 md:hidden"
        aria-label="Navegação mobile"
      >
        {(
          [
            ['player', 'Mixer', SlidersIcon],
            ['library', 'Biblioteca', MusicIcon],
            ['setlists', 'Setlists', ListMusicIcon],
          ] as const
        ).map(([id, label, IconComp]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`flex flex-col items-center gap-0.5 rounded-lg py-1.5 text-[11px] font-bold transition ${
              tab === id ? 'text-amber-400' : 'text-zinc-500'
            }`}
          >
            <IconComp size={20} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {/* Modo Palco em tela cheia */}
      {stageMode && activeSong && (
        <StageMode
          song={activeSong}
          state={engineState}
          karaoke={karaokeState}
          currentTime={currentTime}
          countInEnabled={countInEnabled}
          onToggleCountIn={() => setCountInEnabled((v) => !v)}
          setlistName={activeSetlist?.name ?? null}
          queueIndex={queueIndex}
          queueTotal={queue.length}
          hasPrev={queueIndex > 0}
          hasNext={queueIndex < queue.length - 1}
          onPrev={() => navigateQueue(-1)}
          onNext={() => navigateQueue(1)}
          onExit={() => setStageMode(false)}
          onSaveLyrics={handleSaveLyrics}
        />
      )}

      {/* Placar final de karaokê */}
      {scoreSummary && activeSong && (
        <KaraokeScoreModal
          songTitle={activeSong.title}
          summary={scoreSummary}
          onSingAgain={() => {
            setScoreSummary(null);
            karaokeScorer.resetSession();
            engine.seek(0);
            void engine.play();
          }}
          onClose={() => setScoreSummary(null)}
        />
      )}

      {/* Modal de importação/edição */}
      {importerOpen && (
        <ImporterModal
          editingSong={editingSong}
          onClose={() => {
            setImporterOpen(false);
            setEditingSong(null);
          }}
          onSaved={(id) => void handleSongSaved(id)}
        />
      )}
    </div>
  );
}
