import { useState, type FormEvent } from 'react';
import {
  createSetlist,
  deleteSetlist,
  moveItem,
  updateSetlist,
  type Setlist,
  type Song,
} from '../storage/db';
import { ChevronDownIcon, ChevronUpIcon, MaximizeIcon, PlusIcon, TrashIcon } from './Icons';

interface SetlistViewProps {
  setlists: Setlist[];
  songs: Song[];
  onStartSetlist: (setlist: Setlist, startIndex?: number, openStage?: boolean) => void;
}

/**
 * Gerenciador de Setlists (Repertórios):
 * criar lista, adicionar/remover músicas da biblioteca, reordenar (botões subir/descer + drag-and-drop)
 * e iniciar direto no Modo Palco.
 */
export function SetlistView({ setlists, songs, onStartSetlist }: SetlistViewProps) {
  const [selectedId, setSelectedId] = useState<string | null>(setlists[0]?.id ?? null);
  const [newName, setNewName] = useState('');
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  const activeSetlist = setlists.find((s) => s.id === selectedId) ?? setlists[0] ?? null;
  const songMap = new Map(songs.map((s) => [s.id, s]));

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const id = await createSetlist(newName.trim());
    setSelectedId(id);
    setNewName('');
  };

  const handleAddSong = async (songId: string) => {
    if (!activeSetlist) return;
    await updateSetlist(activeSetlist.id, { songIds: [...activeSetlist.songIds, songId] });
  };

  const handleRemoveAt = async (index: number) => {
    if (!activeSetlist) return;
    const next = activeSetlist.songIds.filter((_, i) => i !== index);
    await updateSetlist(activeSetlist.id, { songIds: next });
  };

  const handleMove = async (from: number, to: number) => {
    if (!activeSetlist || from === to) return;
    await updateSetlist(activeSetlist.id, { songIds: moveItem(activeSetlist.songIds, from, to) });
  };

  const handleDeleteList = async (list: Setlist) => {
    if (!window.confirm(`Apagar o setlist "${list.name}"? (As músicas continuam na biblioteca.)`)) return;
    await deleteSetlist(list.id);
    if (selectedId === list.id) setSelectedId(null);
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 pb-28">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-extrabold text-white">Setlists (Repertórios)</h1>
          <p className="text-xs text-zinc-400">
            Monte a ordem do show e abra direto no Modo Palco
          </p>
        </div>
      </div>

      {/* Criar novo setlist */}
      <form onSubmit={handleCreate} className="flex gap-2">
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Nome do novo setlist (ex.: Culto Domingo, Show Bar)…"
          className="flex-1 rounded-lg bg-zinc-900 px-3 py-2 text-sm text-white ring-1 ring-zinc-800 placeholder:text-zinc-500 focus:ring-amber-500 focus:outline-none"
        />
        <button
          type="submit"
          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-sm font-bold text-zinc-950 hover:bg-amber-400"
        >
          <PlusIcon size={16} />
          Criar
        </button>
      </form>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Coluna esquerda: lista de setlists */}
        <div className="space-y-2 lg:col-span-4">
          {setlists.length === 0 ? (
            <p className="rounded-xl bg-zinc-900/60 p-4 text-xs text-zinc-500 ring-1 ring-zinc-800">
              Nenhum setlist criado ainda.
            </p>
          ) : (
            setlists.map((list) => {
              const selected = activeSetlist?.id === list.id;
              return (
                <div
                  key={list.id}
                  className={`flex items-center justify-between rounded-xl p-3 ring-1 transition ${
                    selected
                      ? 'bg-zinc-900 ring-amber-500/70'
                      : 'bg-zinc-900/50 ring-zinc-800 hover:bg-zinc-900'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedId(list.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="truncate text-sm font-bold text-white">{list.name}</div>
                    <div className="text-xs text-zinc-400">
                      {list.songIds.length} {list.songIds.length === 1 ? 'música' : 'músicas'}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteList(list)}
                    aria-label={`Apagar setlist ${list.name}`}
                    className="rounded-lg p-1.5 text-zinc-500 hover:bg-rose-950 hover:text-rose-300"
                  >
                    <TrashIcon size={15} />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Coluna direita: músicas do setlist selecionado */}
        <div className="lg:col-span-8">
          {!activeSetlist ? (
            <div className="rounded-xl border border-dashed border-zinc-800 p-8 text-center text-sm text-zinc-500">
              Crie ou selecione um setlist para organizar as músicas.
            </div>
          ) : (
            <div className="space-y-4 rounded-xl bg-zinc-900 p-4 ring-1 ring-zinc-800">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3">
                <input
                  type="text"
                  value={activeSetlist.name}
                  onChange={(e) => void updateSetlist(activeSetlist.id, { name: e.target.value })}
                  aria-label="Nome do setlist"
                  className="min-w-[160px] flex-1 bg-transparent text-lg font-extrabold text-white focus:outline-none"
                />
                <button
                  type="button"
                  disabled={activeSetlist.songIds.length === 0}
                  onClick={() => onStartSetlist(activeSetlist, 0, true)}
                  className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-sm font-bold text-zinc-950 hover:bg-amber-400 disabled:opacity-40"
                >
                  <MaximizeIcon size={16} />
                  Abrir no Modo Palco
                </button>
              </div>

              {/* Ordem das músicas no setlist */}
              {activeSetlist.songIds.length === 0 ? (
                <p className="py-4 text-center text-xs text-zinc-500">
                  Adicione músicas da biblioteca abaixo para montar este repertório.
                </p>
              ) : (
                <div className="space-y-2">
                  {activeSetlist.songIds.map((songId, idx) => {
                    const song = songMap.get(songId);
                    if (!song) return null;
                    return (
                      <div
                        key={`${songId}-${idx}`}
                        draggable
                        onDragStart={() => setDragIndex(idx)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => {
                          if (dragIndex !== null) void handleMove(dragIndex, idx);
                          setDragIndex(null);
                        }}
                        className="flex items-center gap-2 rounded-lg bg-zinc-950 p-2.5 ring-1 ring-zinc-800"
                      >
                        <span className="tabular-nums w-6 text-center text-xs font-bold text-amber-400">
                          {idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => onStartSetlist(activeSetlist, idx, false)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="truncate text-sm font-bold text-white">{song.title}</div>
                          <div className="text-xs text-zinc-400">
                            Tom {song.originalKey} · {song.bpm} BPM
                          </div>
                        </button>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => void handleMove(idx, idx - 1)}
                            aria-label="Subir música"
                            className="rounded-md bg-zinc-800 p-1.5 text-zinc-300 hover:bg-zinc-700 disabled:opacity-30"
                          >
                            <ChevronUpIcon size={16} />
                          </button>
                          <button
                            type="button"
                            disabled={idx === activeSetlist.songIds.length - 1}
                            onClick={() => void handleMove(idx, idx + 1)}
                            aria-label="Descer música"
                            className="rounded-md bg-zinc-800 p-1.5 text-zinc-300 hover:bg-zinc-700 disabled:opacity-30"
                          >
                            <ChevronDownIcon size={16} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRemoveAt(idx)}
                            aria-label="Remover do setlist"
                            className="rounded-md bg-zinc-800 p-1.5 text-zinc-400 hover:bg-rose-950 hover:text-rose-300"
                          >
                            <TrashIcon size={15} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Adicionar da Biblioteca */}
              <div className="border-t border-zinc-800 pt-3">
                <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-zinc-400">
                  Adicionar da Biblioteca
                </h3>
                <div className="flex flex-wrap gap-2">
                  {songs.map((song) => (
                    <button
                      key={song.id}
                      type="button"
                      onClick={() => void handleAddSong(song.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-zinc-200 ring-1 ring-zinc-800 hover:bg-zinc-800 hover:ring-amber-500/50"
                    >
                      <PlusIcon size={13} className="text-amber-400" />
                      <span>{song.title}</span>
                      <span className="text-zinc-500">({song.originalKey})</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
