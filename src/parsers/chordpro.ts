/**
 * Parser de cifras no formato ChordPro e conversor de cifra "acordes sobre a letra" (texto simples).
 *
 * ChordPro:  "[C#m7]Linha da [G/B]música"
 *   -> segmentos [{chord:"C#m7", text:"Linha da "}, {chord:"G/B", text:"música"}]
 * Diretivas suportadas: {title}, {t}, {artist}, {key}, {tempo}, {comment}/{c}, {soc}/{eoc},
 * {start_of_verse}/{sov}, {start_of_bridge}/{sob} e seus finais.
 */
import { isChord, transposeChord, type TransposeOptions } from './chords';

export interface ChordSegment {
  /** Acorde posicionado no início deste segmento (pode ser vazio). */
  chord: string | null;
  /** Texto da letra que fica sob o acorde. */
  text: string;
}

export type SectionKind = 'verse' | 'chorus' | 'bridge' | null;

export type ChordProLine =
  | { type: 'lyric'; segments: ChordSegment[]; section: SectionKind }
  | { type: 'comment'; text: string }
  | { type: 'empty' };

export interface ChordProSong {
  meta: Record<string, string>;
  lines: ChordProLine[];
}

const DIRECTIVE_REGEX = /^\{\s*([a-zA-Z_]+)\s*(?::\s*(.*?))?\s*\}$/;

/** Divide uma linha ChordPro em segmentos acorde+texto. */
export function parseChordProLine(line: string): ChordSegment[] {
  const segments: ChordSegment[] = [];
  const re = /\[([^\]]*)\]/g;
  let last = 0;
  let pendingChord: string | null = null;
  let match: RegExpExecArray | null;

  while ((match = re.exec(line)) !== null) {
    const before = line.slice(last, match.index);
    // Texto entre o acorde anterior e este pertence ao acorde anterior (ou a nenhum, no início).
    if (before.length > 0 || pendingChord !== null) {
      segments.push({ chord: pendingChord, text: before });
    }
    pendingChord = (match[1] ?? '').trim();
    last = match.index + match[0].length;
  }
  const rest = line.slice(last);
  if (rest.length > 0 || pendingChord !== null) {
    segments.push({ chord: pendingChord, text: rest });
  }
  return segments;
}

/** Analisa um texto ChordPro completo. Texto sem colchetes é aceito como letra pura. */
export function parseChordPro(source: string): ChordProSong {
  const meta: Record<string, string> = {};
  const lines: ChordProLine[] = [];
  let section: SectionKind = null;

  for (const raw of source.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (line.trim() === '') {
      lines.push({ type: 'empty' });
      continue;
    }
    if (line.trim().startsWith('#')) continue; // comentário de arquivo ChordPro

    const directive = DIRECTIVE_REGEX.exec(line.trim());
    if (directive) {
      const name = (directive[1] ?? '').toLowerCase();
      const value = directive[2] ?? '';
      switch (name) {
        case 'title':
        case 't':
          meta.title = value;
          break;
        case 'subtitle':
        case 'st':
        case 'artist':
          meta.artist = value;
          break;
        case 'key':
          meta.key = value;
          break;
        case 'tempo':
          meta.tempo = value;
          break;
        case 'comment':
        case 'c':
        case 'ci':
        case 'comment_italic':
          lines.push({ type: 'comment', text: value });
          break;
        case 'start_of_chorus':
        case 'soc':
          section = 'chorus';
          if (value) lines.push({ type: 'comment', text: value });
          break;
        case 'start_of_verse':
        case 'sov':
          section = 'verse';
          if (value) lines.push({ type: 'comment', text: value });
          break;
        case 'start_of_bridge':
        case 'sob':
          section = 'bridge';
          if (value) lines.push({ type: 'comment', text: value });
          break;
        case 'end_of_chorus':
        case 'eoc':
        case 'end_of_verse':
        case 'eov':
        case 'end_of_bridge':
        case 'eob':
          section = null;
          break;
        default:
          meta[name] = value;
      }
      continue;
    }
    lines.push({ type: 'lyric', segments: parseChordProLine(line), section });
  }
  return { meta, lines };
}

/** Texto da letra de uma linha (sem acordes). */
export function lineLyricText(line: ChordProLine): string {
  if (line.type !== 'lyric') return '';
  return line.segments.map((s) => s.text).join('');
}

/** Acordes de uma linha, na ordem. */
export function lineChords(line: ChordProLine): string[] {
  if (line.type !== 'lyric') return [];
  return line.segments.map((s) => s.chord).filter((c): c is string => Boolean(c));
}

/** Transpõe todos os acordes de uma música ChordPro já analisada (imutável). */
export function transposeSong(song: ChordProSong, semitones: number, options: TransposeOptions = {}): ChordProSong {
  return {
    meta: song.meta,
    lines: song.lines.map((line) =>
      line.type === 'lyric'
        ? {
            ...line,
            segments: line.segments.map((seg) => ({
              ...seg,
              // Cada acorde é transposto individualmente; marcações que não são acordes ficam como estão.
              chord: seg.chord ? transposeChord(seg.chord, semitones, options) : null,
            })),
          }
        : line,
    ),
  };
}

/** Uma linha de texto contendo apenas acordes (cifra "acordes sobre a letra"). */
export function isChordLine(line: string): boolean {
  const tokens = line.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  // Aceita símbolos de compasso/repetição comuns em cifras (|, -, x2, %).
  const filtered = tokens.filter((t) => !/^(\||-+|\(?x\d+\)?|%|\/)$/i.test(t));
  return filtered.length > 0 && filtered.every((t) => isChord(t.replace(/^\(|\)$/g, '')));
}

/** Insere acordes posicionais (por coluna) dentro de uma linha de letra no formato ChordPro. */
function mergeChordsIntoLyric(chordLine: string, lyric: string): string {
  const chords: { col: number; chord: string }[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(chordLine)) !== null) chords.push({ col: m.index, chord: m[0] });

  let result = '';
  let cursor = 0;
  const padded = lyric.padEnd(Math.max(lyric.length, (chords.at(-1)?.col ?? 0) + 1), ' ');
  for (const { col, chord } of chords) {
    result += padded.slice(cursor, col) + `[${chord}]`;
    cursor = col;
  }
  result += padded.slice(cursor);
  return result.replace(/\s+$/, '');
}

/**
 * Converte cifra em texto simples (acordes numa linha, letra na linha de baixo) para ChordPro.
 * Se o texto já contiver acordes entre colchetes, é devolvido como está.
 */
export function textToChordPro(text: string): string {
  const src = text.replace(/\r\n?/g, '\n');
  if (/\[[A-G][^\]]*\]/.test(src)) return src;
  const lines = src.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (isChordLine(line)) {
      const next = lines[i + 1];
      if (next !== undefined && next.trim() !== '' && !isChordLine(next)) {
        out.push(mergeChordsIntoLyric(line, next));
        i++;
      } else {
        // Linha só de acordes (introdução, solo): mantém os acordes sem letra.
        out.push(line.trim().split(/\s+/).map((c) => `[${c}]`).join(' '));
      }
    } else {
      out.push(line);
    }
  }
  return out.join('\n');
}
