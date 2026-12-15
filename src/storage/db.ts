/**
 * Banco de dados local (IndexedDB via Dexie). Tudo fica no aparelho do usuário: nenhum servidor.
 *
 * Tabelas:
 *   songs     -> metadados, letra .lrc, cifra ChordPro e lista de stems (sem o áudio)
 *   stemBlobs -> o áudio de cada stem (Blob), separado para a biblioteca carregar rápido
 *   setlists  -> repertórios (lista ordenada de ids de músicas)
 */
import Dexie, { type EntityTable } from 'dexie';
import type { StemRole } from '../audio/roles';
import { uid } from '../utils/format';

export interface StemMeta {
  id: string;
  role: StemRole;
  /** Nome original do arquivo (ex.: "vocals.wav"). */
  name: string;
  size: number;
}

export interface Song {
  id: string;
  title: string;
  artist: string;
  /** Tom original (ex.: "G", "F#m"). */
  originalKey: string;
  bpm: number;
  lrc: string;
  chordPro: string;
  stems: StemMeta[];
  isDemo?: boolean;
  /** Ajustes salvos por música (tom/velocidade/voz guia preferidos para o show). */
  defaultPitch?: number;
  defaultTempo?: number;
  defaultVoiceMuted?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface StemBlob {
  id: string;
  songId: string;
  blob: Blob;
}

export interface Setlist {
  id: string;
  name: string;
  songIds: string[];
  createdAt: number;
  updatedAt: number;
}

class PalcoDB extends Dexie {
  songs!: EntityTable<Song, 'id'>;
  stemBlobs!: EntityTable<StemBlob, 'id'>;
  setlists!: EntityTable<Setlist, 'id'>;

  constructor() {
    super('palcovs');
    // Versão 1 do esquema. Só os campos indexados são listados (o resto é salvo livremente).
    // "id" = chave primária; "songId" permite apagar todos os blobs de uma música de uma vez.
    this.version(1).stores({
      songs: 'id, title, artist, updatedAt',
      stemBlobs: 'id, songId',
      setlists: 'id, name, updatedAt',
    });
  }
}

export const db = new PalcoDB();

/** Pede ao navegador para não apagar os dados sob pressão de espaço (importante no iOS). */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch {
    /* sem suporte */
  }
  return false;
}

export interface NewStem {
  role: StemRole;
  name: string;
  blob: Blob;
}

/**
 * Salva uma música e seus stems numa ÚNICA transação: ou grava tudo, ou nada
 * (evita músicas "pela metade" se o espaço acabar no meio da gravação).
 */
export async function saveSong(
  data: Omit<Song, 'id' | 'stems' | 'createdAt' | 'updatedAt'> & { id?: string },
  newStems: NewStem[],
  keepStems: StemMeta[] = [],
): Promise<string> {
  const now = Date.now();
  const id = data.id ?? uid();
  return db.transaction('rw', db.songs, db.stemBlobs, async () => {
    const existing = await db.songs.get(id);
    // Stems que existiam e não foram mantidos são apagados.
    if (existing) {
      const keepIds = new Set(keepStems.map((s) => s.id));
      const removed = existing.stems.filter((s) => !keepIds.has(s.id)).map((s) => s.id);
      if (removed.length) await db.stemBlobs.bulkDelete(removed);
    }
    const created: StemMeta[] = [];
    for (const s of newStems) {
      const stemId = uid();
      await db.stemBlobs.put({ id: stemId, songId: id, blob: s.blob });
      created.push({ id: stemId, role: s.role, name: s.name, size: s.blob.size });
    }
    await db.songs.put({
      ...data,
      id,
      stems: [...keepStems, ...created],
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
    return id;
  });
}

/** Atualiza apenas campos de metadados (sem tocar no áudio). */
export async function updateSong(id: string, patch: Partial<Omit<Song, 'id' | 'stems'>>): Promise<void> {
  await db.songs.update(id, { ...patch, updatedAt: Date.now() });
}

/** Apaga a música, seus blobs de áudio e a remove de todos os setlists. */
export async function deleteSong(id: string): Promise<void> {
  await db.transaction('rw', db.songs, db.stemBlobs, db.setlists, async () => {
    await db.stemBlobs.where('songId').equals(id).delete();
    await db.songs.delete(id);
    const lists = await db.setlists.toArray();
    for (const l of lists) {
      if (l.songIds.includes(id)) {
        await db.setlists.update(l.id, { songIds: l.songIds.filter((s) => s !== id), updatedAt: Date.now() });
      }
    }
  });
}

/** Carrega os blobs de áudio de uma música, na ordem dos stems. */
export async function loadStemBlobs(song: Song): Promise<{ meta: StemMeta; blob: Blob }[]> {
  const blobs = await db.stemBlobs.bulkGet(song.stems.map((s) => s.id));
  const result: { meta: StemMeta; blob: Blob }[] = [];
  song.stems.forEach((meta, i) => {
    const b = blobs[i];
    if (b) result.push({ meta, blob: b.blob });
  });
  return result;
}

// ------------------------------------------------------------------ setlists
export async function createSetlist(name: string): Promise<string> {
  const now = Date.now();
  const id = uid();
  await db.setlists.put({ id, name: name.trim() || 'Novo repertório', songIds: [], createdAt: now, updatedAt: now });
  return id;
}

export async function updateSetlist(id: string, patch: Partial<Omit<Setlist, 'id'>>): Promise<void> {
  await db.setlists.update(id, { ...patch, updatedAt: Date.now() });
}

export async function deleteSetlist(id: string): Promise<void> {
  await db.setlists.delete(id);
}

/** Move um item da lista (reordenação imutável). */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const copy = [...list];
  if (from < 0 || from >= copy.length || to < 0 || to >= copy.length) return copy;
  const [item] = copy.splice(from, 1);
  copy.splice(to, 0, item as T);
  return copy;
}
