/**
 * Alinha as linhas da cifra (ChordPro) com os timestamps da letra (.lrc), permitindo
 * destacar e rolar a cifra no tempo da música mesmo no modo "Letra + Cifra".
 */
import { lineLyricText, type ChordProLine } from './chordpro';
import type { LrcLine } from './lrc';

/** Normaliza texto para comparação: minúsculas, sem acentos e sem pontuação. */
export function normalizeLyric(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function similar(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const [shortStr, longStr] = a.length < b.length ? [a, b] : [b, a];
  return shortStr.length >= 4 && longStr.includes(shortStr);
}

/**
 * Para cada linha da cifra devolve o tempo (s) da linha LRC correspondente, ou null.
 * O casamento é guloso e preserva a ordem (janela de busca de 6 linhas à frente).
 */
export function alignChordProToLrc(cpLines: readonly ChordProLine[], lrcLines: readonly LrcLine[]): (number | null)[] {
  const normalizedLrc = lrcLines.map((l) => normalizeLyric(l.text));
  const result: (number | null)[] = [];
  let j = 0;
  for (const line of cpLines) {
    const text = normalizeLyric(lineLyricText(line));
    if (!text) {
      result.push(null);
      continue;
    }
    let found = -1;
    for (let k = j; k < Math.min(lrcLines.length, j + 6); k++) {
      if (similar(text, normalizedLrc[k] ?? '')) {
        found = k;
        break;
      }
    }
    if (found >= 0) {
      result.push((lrcLines[found] as LrcLine).time);
      j = found + 1;
    } else {
      result.push(null);
    }
  }
  return result;
}
