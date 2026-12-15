/**
 * Parser de letras sincronizadas no formato LRC.
 *
 *   [ti:Título]            -> metadado
 *   [offset:+250]          -> deslocamento global em milissegundos
 *   [00:12.50]Verso         -> linha com timestamp (mm:ss.xx ou mm:ss.xxx ou mm:ss)
 *   [00:12.50][01:30.00]Refrão -> mesma letra em vários instantes
 */

export interface LrcLine {
  /** Instante em segundos. */
  time: number;
  text: string;
}

export interface LrcDocument {
  meta: Record<string, string>;
  lines: LrcLine[];
}

const TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const META_TAG = /^\[([a-zA-Z#]+):(.*)\]$/;

/** Converte os componentes de um timestamp LRC em segundos. */
function tagToSeconds(min: string, sec: string, frac: string | undefined): number {
  let fraction = 0;
  if (frac) {
    // ".5" = 0,5s ; ".50" = 0,50s ; ".500" = 0,500s
    fraction = Number(frac) / 10 ** frac.length;
  }
  return Number(min) * 60 + Number(sec) + fraction;
}

/** Analisa um texto LRC, devolvendo as linhas ordenadas por tempo. */
export function parseLrc(source: string): LrcDocument {
  const meta: Record<string, string> = {};
  const lines: LrcLine[] = [];

  for (const raw of source.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) continue;

    // Coleta todos os timestamps do início da linha.
    const times: number[] = [];
    TIME_TAG.lastIndex = 0;
    let rest = line;
    let m: RegExpExecArray | null;
    while ((m = TIME_TAG.exec(line)) !== null) {
      // Só aceita tags contíguas no começo da linha (evita confundir texto com timestamp).
      if (m.index !== line.length - rest.length) break;
      times.push(tagToSeconds(m[1] ?? '0', m[2] ?? '0', m[3]));
      rest = line.slice(m.index + m[0].length);
    }

    if (times.length > 0) {
      // Remove tags de palavra do formato "enhanced LRC" (<mm:ss.xx>).
      const text = rest.replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '').trim();
      for (const time of times) lines.push({ time, text });
      continue;
    }

    const metaMatch = META_TAG.exec(line);
    if (metaMatch) meta[(metaMatch[1] ?? '').toLowerCase()] = (metaMatch[2] ?? '').trim();
  }

  // Aplica o [offset:] (positivo = letra aparece antes).
  const offsetMs = Number(meta.offset ?? 0);
  const offset = Number.isFinite(offsetMs) ? offsetMs / 1000 : 0;

  const adjusted = lines.map((l) => ({ time: Math.max(0, l.time - offset), text: l.text }));
  // Ordenação estável por tempo (linhas repetidas em vários instantes ficam na posição correta).
  adjusted.sort((a, b) => a.time - b.time);
  return { meta, lines: adjusted };
}

/**
 * Busca binária pela linha ativa: o último índice cujo tempo é <= `time`.
 * Retorna −1 se a música ainda não chegou na primeira linha.
 */
export function findActiveLineIndex(lines: readonly { time: number }[], time: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((lines[mid] as { time: number }).time <= time) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

/** Formata segundos como timestamp LRC "[mm:ss.xx]". */
export function formatLrcTimestamp(seconds: number): string {
  const s = Math.max(0, seconds);
  const min = Math.floor(s / 60);
  const sec = s - min * 60;
  return `[${String(min).padStart(2, '0')}:${sec.toFixed(2).padStart(5, '0')}]`;
}
