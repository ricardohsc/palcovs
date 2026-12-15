/**
 * Busca automática de letras sincronizadas (.lrc) na API pública gratuita LRCLIB (lrclib.net),
 * com fallback inteligente de consultas e conversão de letras simples para linhas temporizadas.
 */
import { formatLrcTimestamp } from '../parsers/lrc';

export interface LyricsCandidate {
  id: number;
  trackName: string;
  artistName: string;
  albumName: string;
  duration: number;
  syncedLyrics: string | null;
  plainLyrics: string | null;
}

/** Remove ruídos comuns de nomes de arquivos MP3 (bitrates, "(Ao Vivo)", "(Oficial)", etc.). */
export function cleanSearchTerm(text: string): string {
  return text
    .replace(/\s*[([][^)\]]*(?:official|oficial|audio|áudio|video|vídeo|lyric|clipe|hd|hq|kbps|320|128|192|remaster|ao vivo|live|dvd|acústico|acustico|versão|versao)[^)\]]*[)\]]/gi, '')
    .replace(/\b(?:feat\.?|ft\.?|part\.?)\s+[^-–—]+/gi, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Tenta extrair Artista e Título do nome de um arquivo MP3/WAV.
 * Ex.: "01 - Roberto Carlos - Detalhes (Ao Vivo).mp3" -> { artist: "Roberto Carlos", title: "Detalhes" }
 */
export function parseFilenameMeta(fileName: string): { artist: string; title: string } {
  const base = fileName
    .replace(/\.[^.]+$/, '')
    .replace(/^\s*\d{1,3}\s*[-._)]\s*/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const cleaned = cleanSearchTerm(base);
  const parts = cleaned.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) {
    return {
      artist: (parts[0] ?? '').trim(),
      title: parts.slice(1).join(' - ').trim(),
    };
  }
  return { artist: '', title: cleaned || base };
}

/** Converte letra sem timestamps em .lrc estimado distribuído ao longo da música. */
export function plainLyricsToEstimatedLrc(plain: string, durationSeconds = 210): string {
  const lines = plain
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return '';
  const start = Math.min(12, durationSeconds * 0.06);
  const usable = Math.max(30, durationSeconds - start - 8);
  const step = usable / lines.length;
  return lines.map((line, i) => `${formatLrcTimestamp(start + i * step)}${line}`).join('\n');
}

async function queryLrclib(q: string): Promise<LyricsCandidate[]> {
  const trimmed = q.trim();
  if (!trimmed) return [];
  const url = `https://lrclib.net/api/search?q=${encodeURIComponent(trimmed)}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) return [];
  const data = (await res.json()) as LyricsCandidate[];
  return Array.isArray(data) ? data : [];
}

/**
 * Consulta o LRCLIB com múltiplas tentativas progressivas (limpando ruídos e tentando só o título),
 * priorizando resultados com letra sincronizada (.lrc).
 */
export async function searchSyncedLyrics(title: string, artist = ''): Promise<LyricsCandidate[]> {
  const cTitle = cleanSearchTerm(title);
  const cArtist = cleanSearchTerm(artist);

  // Lista de consultas em ordem decrescente de especificidade
  const queries = Array.from(
    new Set(
      [
        [cArtist, cTitle].filter(Boolean).join(' '),
        [artist.trim(), title.trim()].filter(Boolean).join(' '),
        cTitle,
        // Se o nome veio todo junto sem hífen (ex.: "roberto carlos detalhes"), tenta sem acentos
        cTitle
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, ''),
      ].filter((q) => q.length >= 2),
    ),
  );

  for (const q of queries) {
    const raw = await queryLrclib(q);
    const valid = raw.filter((item) => Boolean(item.syncedLyrics || item.plainLyrics));
    if (valid.length > 0) {
      return valid
        .sort((a, b) => Number(Boolean(b.syncedLyrics)) - Number(Boolean(a.syncedLyrics)))
        .slice(0, 6);
    }
  }

  return [];
}
