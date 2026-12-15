import { useState, type ChangeEvent, type FormEvent } from 'react';
import { guessRole, ROLES, type StemRole } from '../audio/roles';
import { textToChordPro } from '../parsers/chordpro';
import { KEY_OPTIONS } from '../parsers/chords';
import { saveSong, type NewStem, type Song, type StemMeta } from '../storage/db';
import { formatBytes } from '../utils/format';
import { TrashIcon, UploadIcon, XIcon } from './Icons';

interface ImporterModalProps {
  /** Se informado, edita a música existente em vez de criar uma nova. */
  editingSong?: Song | null;
  onClose: () => void;
  onSaved: (songId: string) => void;
}

interface PendingStem {
  key: string;
  existingMeta?: StemMeta;
  file?: File;
  name: string;
  role: StemRole;
  size: number;
}

/**
 * Modal de importação e edição de músicas multipista (100% offline no IndexedDB).
 */
export function ImporterModal({ editingSong, onClose, onSaved }: ImporterModalProps) {
  const [title, setTitle] = useState(editingSong?.title ?? '');
  const [artist, setArtist] = useState(editingSong?.artist ?? '');
  const [originalKey, setOriginalKey] = useState(editingSong?.originalKey ?? 'G');
  const [bpm, setBpm] = useState(String(editingSong?.bpm ?? 100));
  const [lrc, setLrc] = useState(editingSong?.lrc ?? '');
  const [chordPro, setChordPro] = useState(editingSong?.chordPro ?? '');
  const [stems, setStems] = useState<PendingStem[]>(() =>
    (editingSong?.stems ?? []).map((s) => ({
      key: s.id,
      existingMeta: s,
      name: s.name,
      role: s.role,
      size: s.size,
    })),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleAudioFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    const added: PendingStem[] = files.map((file) => ({
      key: `${file.name}-${file.size}-${Math.random()}`,
      file,
      name: file.name.replace(/\.[^.]+$/, ''),
      role: guessRole(file.name),
      size: file.size,
    }));

    setStems((prev) => [...prev, ...added].slice(0, 6));
    // Preenche título automaticamente se estiver vazio, usando o nome do primeiro arquivo.
    if (!title.trim() && files[0]) {
      setTitle(files[0].name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '));
    }
    e.target.value = '';
  };

  const handleTextFile = async (e: ChangeEvent<HTMLInputElement>, target: 'lrc' | 'chordPro') => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    if (target === 'lrc') setLrc(text);
    else setChordPro(text);
    e.target.value = '';
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!title.trim()) {
      setError('Informe o título da música.');
      return;
    }
    if (stems.length === 0) {
      setError('Adicione pelo menos 1 arquivo de áudio (stem).');
      return;
    }

    setSaving(true);
    try {
      const keepStems: StemMeta[] = stems
        .filter((s) => s.existingMeta)
        .map((s) => ({ ...(s.existingMeta as StemMeta), role: s.role, name: s.name }));

      const newStems: NewStem[] = stems
        .filter((s) => s.file)
        .map((s) => ({
          role: s.role,
          name: s.name,
          blob: s.file as File,
        }));

      const parsedBpm = Math.max(30, Math.min(300, Math.round(Number(bpm) || 100)));
      const id = await saveSong(
        {
          id: editingSong?.id,
          title: title.trim(),
          artist: artist.trim(),
          originalKey,
          bpm: parsedBpm,
          lrc,
          chordPro,
          isDemo: editingSong?.isDemo,
          defaultPitch: editingSong?.defaultPitch,
          defaultTempo: editingSong?.defaultTempo,
        },
        newStems,
        keepStems,
      );
      onSaved(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar no IndexedDB.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={editingSong ? 'Editar música' : 'Importar música multipista'}
    >
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl bg-zinc-900 ring-1 ring-zinc-700 sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
          <h2 className="text-base font-bold text-white">
            {editingSong ? 'Editar Música' : 'Importar Música Multipista'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
          >
            <XIcon size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto p-4">
          {error && (
            <div className="rounded-lg bg-rose-950/80 px-3 py-2 text-sm text-rose-200 ring-1 ring-rose-500/40">
              {error}
            </div>
          )}

          {/* Metadados */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-400">Título *</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ex.: Evidências"
                className="w-full rounded-lg bg-zinc-950 px-3 py-2 text-sm text-white ring-1 ring-zinc-800 focus:ring-amber-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-400">Artista</label>
              <input
                type="text"
                value={artist}
                onChange={(e) => setArtist(e.target.value)}
                placeholder="Ex.: Chitãozinho & Xororó"
                className="w-full rounded-lg bg-zinc-950 px-3 py-2 text-sm text-white ring-1 ring-zinc-800 focus:ring-amber-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-400">Tom Original</label>
              <select
                value={originalKey}
                onChange={(e) => setOriginalKey(e.target.value)}
                className="w-full rounded-lg bg-zinc-950 px-3 py-2 text-sm text-white ring-1 ring-zinc-800 focus:ring-amber-500 focus:outline-none"
              >
                {KEY_OPTIONS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-zinc-400">BPM</label>
              <input
                type="number"
                min={30}
                max={300}
                value={bpm}
                onChange={(e) => setBpm(e.target.value)}
                className="w-full rounded-lg bg-zinc-950 px-3 py-2 text-sm text-white ring-1 ring-zinc-800 focus:ring-amber-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Seleção de Stems */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-semibold text-zinc-300">
                Faixas de Áudio / Stems ({stems.length}/6) — MP3, WAV ou OGG
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-zinc-950 hover:bg-amber-400">
                <UploadIcon size={14} />
                Selecionar arquivos
                <input
                  type="file"
                  multiple
                  accept="audio/*,.mp3,.wav,.ogg,.m4a,.flac"
                  onChange={handleAudioFiles}
                  className="hidden"
                />
              </label>
            </div>

            {stems.length === 0 ? (
              <p className="rounded-lg border border-dashed border-zinc-700 bg-zinc-950/60 p-4 text-center text-xs text-zinc-400">
                Selecione de 2 a 6 faixas (ex.: saída do script Demucs: vocals.wav, drums.wav, bass.wav…). O papel de cada faixa é detectado automaticamente pelo nome.
              </p>
            ) : (
              <div className="space-y-2">
                {stems.map((s, idx) => (
                  <div
                    key={s.key}
                    className="flex flex-wrap items-center gap-2 rounded-lg bg-zinc-950 p-2 ring-1 ring-zinc-800"
                  >
                    <select
                      value={s.role}
                      onChange={(e) => {
                        const role = e.target.value as StemRole;
                        setStems((prev) => prev.map((it, i) => (i === idx ? { ...it, role } : it)));
                      }}
                      aria-label="Papel da faixa"
                      className="rounded-md bg-zinc-900 px-2 py-1.5 text-xs font-semibold text-amber-300 ring-1 ring-zinc-700"
                    >
                      {ROLES.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={s.name}
                      onChange={(e) => {
                        const name = e.target.value;
                        setStems((prev) => prev.map((it, i) => (i === idx ? { ...it, name } : it)));
                      }}
                      className="min-w-[120px] flex-1 rounded-md bg-zinc-900 px-2 py-1.5 text-xs text-white ring-1 ring-zinc-800"
                    />
                    <span className="tabular-nums text-[11px] text-zinc-500">{formatBytes(s.size)}</span>
                    <button
                      type="button"
                      onClick={() => setStems((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label="Remover faixa"
                      className="rounded-md p-1.5 text-zinc-400 hover:bg-rose-950 hover:text-rose-300"
                    >
                      <TrashIcon size={15} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Letra .LRC */}
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-semibold text-zinc-300">Letra Sincronizada (.lrc)</label>
              <label className="cursor-pointer text-xs font-semibold text-amber-400 hover:text-amber-300">
                Carregar arquivo .lrc
                <input
                  type="file"
                  accept=".lrc,.txt,text/plain"
                  onChange={(e) => void handleTextFile(e, 'lrc')}
                  className="hidden"
                />
              </label>
            </div>
            <textarea
              rows={4}
              value={lrc}
              onChange={(e) => setLrc(e.target.value)}
              placeholder="[00:12.50]Primeira linha da música&#10;[00:16.00]Segunda linha..."
              className="w-full rounded-lg bg-zinc-950 p-2.5 font-mono text-xs text-zinc-200 ring-1 ring-zinc-800 focus:ring-amber-500 focus:outline-none"
            />
          </div>

          {/* Cifra ChordPro */}
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-semibold text-zinc-300">Cifra (ChordPro ou texto)</label>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setChordPro((prev) => textToChordPro(prev))}
                  className="text-xs font-semibold text-zinc-400 hover:text-white"
                  title="Converte cifra tradicional (acordes na linha de cima) para ChordPro"
                >
                  Converter texto → ChordPro
                </button>
                <label className="cursor-pointer text-xs font-semibold text-amber-400 hover:text-amber-300">
                  Carregar cifra
                  <input
                    type="file"
                    accept=".cho,.chopro,.chordpro,.txt,text/plain"
                    onChange={(e) => void handleTextFile(e, 'chordPro')}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
            <textarea
              rows={5}
              value={chordPro}
              onChange={(e) => setChordPro(e.target.value)}
              placeholder="{c: Refrão}&#10;[G]Linha da [D/F#]música com [Em7]acordes [C]alinhados"
              className="w-full rounded-lg bg-zinc-950 p-2.5 font-mono text-xs text-zinc-200 ring-1 ring-zinc-800 focus:ring-amber-500 focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-zinc-800 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-zinc-800 px-4 py-2 text-sm font-semibold text-zinc-300 hover:bg-zinc-700"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-amber-500 px-5 py-2 text-sm font-bold text-zinc-950 hover:bg-amber-400 disabled:opacity-50"
            >
              {saving ? 'Salvando offline…' : 'Salvar na Biblioteca'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
