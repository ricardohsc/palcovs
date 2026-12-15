/**
 * Busca automática de letras sincronizadas (.lrc) na API pública gratuita LRCLIB (lrclib.net).
 * Roda 100% no navegador (CORS liberado, sem chave de API, sem custo de servidor).
 */

export interface LyricsCandidate {
  id: number;
  trackName: string;
  artistName: string;
  albumName: string;
  duration: number;
  syncedLyrics: string | null;
  plainLyrics: string | null;
}

/**
 * Tenta extrair Artista e Título do nome de um arquivo MP3/WAV.
 * Ex.: "01 - Roberto Carlos - Detalhes (Ao Vivo).mp3" -> { artist: "Roberto Carlos", title: "Detalhes" }
 */
export function parseFilenameMeta(fileName: string): { artist: string; title: string } {
  // Remove extensão e prefixos numéricos de faixa (ex.: "01 - ", "02. ")
  const base = fileName
    .replace(/\.[^.]+$/, '')
    .replace(/^\s*\d{1,3}\s*[-._)]\s*/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Remove sufixos comuns de YouTube/rip entre parênteses/colchetes para melhorar a busca
  const cleaned = base
    .replace(/\s*[([](?:official|oficial|audio|áudio|video|vídeo|lyric|clipe|hd|hq|remaster\w*)[^)\]]*[)\]]/gi, '')
    .trim();

  const parts = cleaned.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) {
    return {
      artist: (parts[0] ?? '').trim(),
      title: parts.slice(1).join(' - ').trim(),
    };
  }
  return { artist: '', title: cleaned || base };
}

/**
 * Consulta o LRCLIB por título e artista, priorizando resultados com letra sincronizada (.lrc).
 */
export async function searchSyncedLyrics(title: string, artist = ''): Promise<LyricsCandidate[]> {
  const query = [artist.trim(), title.trim()].filter(Boolean).join(' ');
  if (!query) return [];

  const url = `https://lrclib.net/api/search?q=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`LRCLIB respondeu HTTP ${res.status}`);

  const data = (await res.json()) as LyricsCandidate[];
  if (!Array.isArray(data)) return [];

  // Ordena colocando letras sincronizadas (.lrc) primeiro.
  return data
    .filter((item) => Boolean(item.syncedLyrics || item.plainLyrics))
    .sort((a, b) => Number(Boolean(b.syncedLyrics)) - Number(Boolean(a.syncedLyrics)))
    .slice(0, 6);
}
