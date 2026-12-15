/**
 * Motor de acordes: análise, transposição e escolha de grafia (sustenido x bemol).
 *
 * Um acorde é decomposto em três partes:
 *   raiz      -> letra A–G + acidente opcional (# ou b)       ex.: "C#"
 *   qualidade -> tudo o que vem depois da raiz (m, 7, maj7…)   ex.: "m7(9)"
 *   baixo     -> nota após a barra (slash chord), opcional     ex.: "/G#"
 *
 * Só a raiz e o baixo são transpostos; a qualidade é preservada intacta.
 */

/** Escala cromática usando sustenidos (índice 0 = C). */
export const SHARP_NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
/** Escala cromática usando bemóis (índice 0 = C). */
export const FLAT_NOTES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

/** Semitom de cada letra natural (C=0 … B=11). */
const NATURAL_SEMITONES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/**
 * Tonalidades maiores (pela tônica, em semitons) que são escritas com bemóis:
 * F(5), Bb(10), Eb(3), Ab(8), Db(1). F#/Gb(6) é escrito como F# (mais comum nas cifras brasileiras).
 */
const FLAT_MAJOR_KEYS = new Set([5, 10, 3, 8, 1]);
/**
 * Tonalidades menores escritas com bemóis: Dm(2), Gm(7), Cm(0), Fm(5), Bbm(10), Ebm(3).
 */
const FLAT_MINOR_KEYS = new Set([2, 7, 0, 5, 10, 3]);

/**
 * Regex de acorde.
 *  1: letra da raiz          2: acidente da raiz (#, b, ♯, ♭)
 *  3: qualidade/extensões    4: letra do baixo     5: acidente do baixo
 * A qualidade aceita apenas caracteres típicos de cifra para evitar que palavras comuns
 * (ex.: "Amor", "Do") sejam confundidas com acordes.
 */
const CHORD_REGEX =
  /^([A-G])([#b♯♭]?)((?:maj|min|dim|aug|sus|add|no|omit|alt|ø|°|º|M|m|\+|-|\d|[#b♯♭]|\(|\)|,|\.|\/(?=\d))*)(?:\/([A-G])([#b♯♭]?))?$/;

export interface ParsedChord {
  /** Semitom da raiz (0–11). */
  root: number;
  /** Grafia original da raiz, para preservar a preferência quando não há transposição. */
  rootName: string;
  /** Qualidade preservada (ex.: "m7", "maj7", "sus4", "dim", "7(9)"). */
  quality: string;
  /** Semitom do baixo, se houver slash chord. */
  bass: number | null;
  bassName: string | null;
}

/** Normaliza os símbolos tipográficos ♯/♭ para #/b. */
function normalizeAccidental(acc: string): '' | '#' | 'b' {
  if (acc === '#' || acc === '♯') return '#';
  if (acc === 'b' || acc === '♭') return 'b';
  return '';
}

/** Converte letra + acidente em semitom 0–11 (ex.: "C#" -> 1, "Db" -> 1, "Cb" -> 11). */
export function noteToSemitone(letter: string, accidental = ''): number {
  const base = NATURAL_SEMITONES[letter.toUpperCase()];
  if (base === undefined) throw new Error(`Nota inválida: ${letter}`);
  const acc = normalizeAccidental(accidental);
  const delta = acc === '#' ? 1 : acc === 'b' ? -1 : 0;
  return mod12(base + delta);
}

/** Módulo sempre positivo (−1 -> 11). */
export function mod12(n: number): number {
  return ((n % 12) + 12) % 12;
}

/** Analisa um acorde. Retorna null se o texto não for um acorde válido. */
export function parseChord(text: string): ParsedChord | null {
  const trimmed = text.trim();
  const m = CHORD_REGEX.exec(trimmed);
  if (!m) return null;
  const [, rootLetter = '', rootAcc = '', quality = '', bassLetter, bassAcc = ''] = m;
  return {
    root: noteToSemitone(rootLetter, rootAcc),
    rootName: rootLetter + normalizeAccidental(rootAcc),
    quality,
    bass: bassLetter ? noteToSemitone(bassLetter, bassAcc) : null,
    bassName: bassLetter ? bassLetter + normalizeAccidental(bassAcc) : null,
  };
}

/** Verifica se um texto é um acorde reconhecível. */
export function isChord(text: string): boolean {
  return parseChord(text) !== null;
}

/** Nome da nota para um semitom, usando bemóis ou sustenidos. */
export function semitoneToNote(semitone: number, preferFlats: boolean): string {
  const idx = mod12(semitone);
  return (preferFlats ? FLAT_NOTES[idx] : SHARP_NOTES[idx]) as string;
}

/** Informações de uma tonalidade, ex.: "Bbm" -> { tonic: 10, minor: true }. */
export interface KeyInfo {
  tonic: number;
  minor: boolean;
  name: string;
}

/** Analisa uma tonalidade (ex.: "G", "F#m", "Bb", "Ebm"). */
export function parseKey(key: string): KeyInfo | null {
  const m = /^\s*([A-Ga-g])([#b♯♭]?)\s*(m|min|menor|-)?\s*$/.exec(key);
  if (!m) return null;
  const [, letter = 'C', acc = '', minor] = m;
  const L = letter.toUpperCase();
  return { tonic: noteToSemitone(L, acc), minor: Boolean(minor), name: L + normalizeAccidental(acc) + (minor ? 'm' : '') };
}

/** Decide se a tonalidade (já transposta) deve ser escrita com bemóis. */
export function keyPrefersFlats(key: KeyInfo): boolean {
  return key.minor ? FLAT_MINOR_KEYS.has(key.tonic) : FLAT_MAJOR_KEYS.has(key.tonic);
}

/**
 * Transpõe uma tonalidade e devolve o nome resultante com a grafia convencional.
 * Ex.: transposeKey("G", 2) -> "A"; transposeKey("C", -2) -> "Bb"; transposeKey("Am", 1) -> "Bbm".
 */
export function transposeKey(key: string, semitones: number): string {
  const info = parseKey(key);
  if (!info) return key;
  const tonic = mod12(info.tonic + semitones);
  const prefersFlats = keyPrefersFlats({ ...info, tonic });
  return semitoneToNote(tonic, prefersFlats) + (info.minor ? 'm' : '');
}

export interface TransposeOptions {
  /**
   * Força a grafia. Se omitido: usa a tonalidade de destino (quando informada em `targetKey`);
   * sem tonalidade, mantém o tipo de acidente do acorde original (bemol continua bemol).
   */
  preferFlats?: boolean;
  /** Tonalidade de destino (já transposta), usada para decidir # ou b. */
  targetKey?: string;
}

/**
 * Transpõe um único acorde.
 * transposeChord("C#m7", 2) -> "D#m7"
 * transposeChord("D/F#", -2) -> "C/E"
 * transposeChord("Bb7", 1)  -> "B7"
 * Texto que não é acorde é devolvido sem alteração.
 */
export function transposeChord(chord: string, semitones: number, options: TransposeOptions = {}): string {
  const parsed = parseChord(chord);
  if (!parsed) return chord;

  // Sem transposição: devolve exatamente a grafia original (normalizando ♯/♭).
  if (mod12(semitones) === 0 && options.preferFlats === undefined && options.targetKey === undefined) {
    return parsed.rootName + parsed.quality + (parsed.bassName ? `/${parsed.bassName}` : '');
  }

  // 1) Decide a grafia: opção explícita > tonalidade de destino > acidente original.
  let preferFlats: boolean;
  if (options.preferFlats !== undefined) {
    preferFlats = options.preferFlats;
  } else if (options.targetKey && parseKey(options.targetKey)) {
    const key = parseKey(options.targetKey) as KeyInfo;
    // Se a tonalidade foi escrita com acidente explícito (C# / Db), respeita essa grafia;
    // caso contrário usa a convenção da armadura de clave.
    preferFlats = key.name.includes('b') ? true : key.name.includes('#') ? false : keyPrefersFlats(key);
  } else {
    preferFlats = parsed.rootName.includes('b') || (parsed.bassName?.includes('b') ?? false);
  }

  // 2) Transpõe a raiz (aritmética modular em 12 semitons).
  const newRoot = semitoneToNote(parsed.root + semitones, preferFlats);
  // 3) Transpõe o baixo do slash chord, se existir.
  const newBass = parsed.bass !== null ? `/${semitoneToNote(parsed.bass + semitones, preferFlats)}` : '';
  // 4) A qualidade (m, 7, maj7, sus4, dim, add9…) é mantida exatamente como estava.
  return newRoot + parsed.quality + newBass;
}

/** Intervalo em semitons entre duas tonalidades, normalizado para −6..+5. */
export function semitonesBetween(fromKey: string, toKey: string): number {
  const a = parseKey(fromKey);
  const b = parseKey(toKey);
  if (!a || !b) return 0;
  const diff = mod12(b.tonic - a.tonic);
  return diff > 6 ? diff - 12 : diff;
}

/** Lista de tonalidades para seletores da UI. */
export const KEY_OPTIONS: readonly string[] = [
  'C', 'C#', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B',
  'Cm', 'C#m', 'Dm', 'D#m', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm',
];
