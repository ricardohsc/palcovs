/**
 * Backup/restauração em JSON de metadados, letras, cifras e setlists.
 * O áudio NÃO entra no backup (seria enorme); músicas restauradas sem áudio ficam marcadas
 * para reimportar os stems.
 */
import { db, type Setlist, type Song } from './db';

export const BACKUP_FORMAT = 'palcovs-backup';
export const BACKUP_VERSION = 1;

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  songs: Song[];
  setlists: Setlist[];
}

export async function createBackup(): Promise<BackupFile> {
  const [songs, setlists] = await Promise.all([db.songs.toArray(), db.setlists.toArray()]);
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    songs,
    setlists,
  };
}

/** Gera e baixa o arquivo de backup. */
export async function downloadBackup(): Promise<void> {
  const data = await createBackup();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const date = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `palcovs-backup-${date}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function validateBackup(raw: unknown): BackupFile {
  if (!raw || typeof raw !== 'object') throw new Error('Arquivo inválido.');
  const data = raw as Partial<BackupFile>;
  if (data.format !== BACKUP_FORMAT) throw new Error('Este arquivo não é um backup do PalcoVS.');
  if (!Array.isArray(data.songs) || !Array.isArray(data.setlists)) throw new Error('Backup incompleto.');
  return data as BackupFile;
}

export interface RestoreResult {
  songs: number;
  setlists: number;
  missingAudio: number;
}

/**
 * Restaura um backup. Músicas que já existem (mesmo id) têm apenas os metadados atualizados,
 * preservando o áudio já salvo neste aparelho.
 */
export async function restoreBackup(file: File): Promise<RestoreResult> {
  const data = validateBackup(JSON.parse(await file.text()));
  let missingAudio = 0;
  await db.transaction('rw', db.songs, db.setlists, db.stemBlobs, async () => {
    for (const song of data.songs) {
      const existing = await db.songs.get(song.id);
      // Mantém a lista de stems local (o backup não tem o áudio).
      const stems = existing?.stems ?? [];
      if (stems.length === 0) missingAudio++;
      await db.songs.put({ ...song, stems });
    }
    await db.setlists.bulkPut(data.setlists);
  });
  return { songs: data.songs.length, setlists: data.setlists.length, missingAudio };
}
