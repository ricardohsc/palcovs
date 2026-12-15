import { useState, type ChangeEvent } from 'react';
import { downloadBackup, restoreBackup } from '../storage/backup';
import { deleteSong, type Song } from '../storage/db';
import { createDemoRepertoire, DEMO_SONG_IDS } from '../utils/demoSong';
import { formatBytes } from '../utils/format';
import { DownloadIcon, EditIcon, MusicIcon, PlayIcon, PlusIcon, TrashIcon, UploadIcon } from './Icons';

interface LibraryViewProps {
  songs: Song[];
  activeSongId: string | null;
  onSelectSong: (song: Song) => void;
  onOpenImporter: (editing?: Song) => void;
}

/**
 * Biblioteca offline de músicas (IndexedDB) + Backup/Restauração em JSON.
 */
export function LibraryView({ songs, activeSongId, onSelectSong, onOpenImporter }: LibraryViewProps) {
  const [query, setQuery] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [restoringDemo, setRestoringDemo] = useState(false);

  const hasAllDemos = DEMO_SONG_IDS.every((id) => songs.some((s) => s.id === id));
  const filtered = songs.filter((s) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return s.title.toLowerCase().includes(q) || s.artist.toLowerCase().includes(q);
  });

  const handleDelete = async (song: Song) => {
    if (!window.confirm(`Apagar "${song.title}" e todos os seus arquivos de áudio deste aparelho?`)) return;
    await deleteSong(song.id);
    setNotice(`"${song.title}" removida.`);
  };

  const handleRestoreDemo = async () => {
    setRestoringDemo(true);
    try {
      await createDemoRepertoire();
      setNotice('Repertório demo restaurado (3 músicas com 6 stems cada).');
    } finally {
      setRestoringDemo(false);
    }
  };

  const handleImportBackup = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const res = await restoreBackup(file);
      setNotice(
        `Backup restaurado: ${res.songs} música(s), ${res.setlists} setlist(s).` +
          (res.missingAudio > 0
            ? ` ${res.missingAudio} música(s) aguardando reimportação dos arquivos de áudio.`
            : ''),
      );
    } catch (err) {
      setNotice(err instanceof Error ? `Erro no backup: ${err.message}` : 'Erro ao ler backup.');
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 pb-28">
      {/* Ações principais */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-extrabold text-white">Biblioteca Offline</h1>
          <p className="text-xs text-zinc-400">
            {songs.length} {songs.length === 1 ? 'música salva' : 'músicas salvas'} no dispositivo (IndexedDB)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenImporter()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-sm font-bold text-zinc-950 hover:bg-amber-400"
          >
            <PlusIcon size={16} />
            Importar Música
          </button>

          {!hasAllDemos && (
            <button
              type="button"
              disabled={restoringDemo}
              onClick={() => void handleRestoreDemo()}
              className="rounded-lg bg-zinc-800 px-3 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-700 disabled:opacity-50"
            >
              {restoringDemo ? 'Gerando demos…' : 'Restaurar Demos'}
            </button>
          )}
        </div>
      </div>

      {/* Busca + Backup JSON */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar por título ou artista…"
          className="min-w-[200px] flex-1 rounded-lg bg-zinc-900 px-3 py-2 text-sm text-white ring-1 ring-zinc-800 placeholder:text-zinc-500 focus:ring-amber-500 focus:outline-none"
        />

        <button
          type="button"
          onClick={() => void downloadBackup().then(() => setNotice('Backup JSON exportado.'))}
          className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3 py-2 text-xs font-semibold text-zinc-300 ring-1 ring-zinc-800 hover:bg-zinc-800 hover:text-white"
          title="Exportar metadados, letras, cifras e setlists em JSON"
        >
          <DownloadIcon size={14} />
          Exportar JSON
        </button>

        <label
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-zinc-900 px-3 py-2 text-xs font-semibold text-zinc-300 ring-1 ring-zinc-800 hover:bg-zinc-800 hover:text-white"
          title="Importar backup JSON de outro aparelho"
        >
          <UploadIcon size={14} />
          Importar JSON
          <input type="file" accept="application/json,.json" onChange={handleImportBackup} className="hidden" />
        </label>
      </div>

      {notice && (
        <div className="flex items-center justify-between rounded-lg bg-zinc-900 px-3 py-2 text-xs text-amber-300 ring-1 ring-amber-500/40">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="ml-3 text-zinc-400 hover:text-white">
            OK
          </button>
        </div>
      )}

      {/* Lista de músicas */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-900/40 p-8 text-center">
          <MusicIcon size={32} className="mx-auto text-zinc-600" />
          <p className="mt-2 text-sm font-semibold text-zinc-300">Nenhuma música encontrada</p>
          <p className="mt-1 text-xs text-zinc-500">
            Clique em “Importar Música” para adicionar seus stems MP3/WAV/OGG.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {filtered.map((song) => {
            const totalSize = song.stems.reduce((acc, s) => acc + s.size, 0);
            const isCurrent = song.id === activeSongId;
            const noAudio = song.stems.length === 0;
            return (
              <div
                key={song.id}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl bg-zinc-900 p-3.5 ring-1 transition ${
                  isCurrent ? 'ring-amber-500/70' : 'ring-zinc-800 hover:ring-zinc-700'
                }`}
              >
                <button
                  type="button"
                  onClick={() => (noAudio ? onOpenImporter(song) : onSelectSong(song))}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <div
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
                      isCurrent ? 'bg-amber-500 text-zinc-950' : 'bg-zinc-800 text-amber-400'
                    }`}
                  >
                    <PlayIcon size={18} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-bold text-white">{song.title}</span>
                      {song.isDemo && (
                        <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-300">
                          Demo
                        </span>
                      )}
                      {noAudio && (
                        <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-rose-300">
                          Sem áudio
                        </span>
                      )}
                    </div>
                    <p className="truncate text-xs text-zinc-400">
                      {song.artist || 'Sem artista'} · Tom <strong className="text-zinc-200">{song.originalKey}</strong> ·{' '}
                      {song.bpm} BPM · {song.stems.length} {song.stems.length === 1 ? 'stem' : 'stems'} (
                      {formatBytes(totalSize)})
                    </p>
                  </div>
                </button>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onOpenImporter(song)}
                    aria-label={`Editar ${song.title}`}
                    className="rounded-lg bg-zinc-800 p-2 text-zinc-300 hover:bg-zinc-700 hover:text-white"
                  >
                    <EditIcon size={16} />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(song)}
                    aria-label={`Apagar ${song.title}`}
                    className="rounded-lg bg-zinc-800 p-2 text-zinc-400 hover:bg-rose-950 hover:text-rose-300"
                  >
                    <TrashIcon size={16} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
