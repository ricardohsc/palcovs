import { describe, expect, it } from 'vitest';
import {
  isChord,
  parseChord,
  semitonesBetween,
  transposeChord,
  transposeKey,
} from './chords';
import { parseChordPro, textToChordPro, transposeSong, lineChords, isChordLine } from './chordpro';

describe('parseChord', () => {
  it('decompõe raiz, qualidade e baixo', () => {
    expect(parseChord('C#m7')).toMatchObject({ root: 1, quality: 'm7', bass: null });
    expect(parseChord('D/F#')).toMatchObject({ root: 2, quality: '', bass: 6 });
    expect(parseChord('Bbmaj7')).toMatchObject({ root: 10, quality: 'maj7' });
    expect(parseChord('G7(9)/B')).toMatchObject({ root: 7, quality: '7(9)', bass: 11 });
  });

  it('rejeita palavras que não são acordes', () => {
    expect(isChord('Amor')).toBe(false);
    expect(isChord('Do')).toBe(false);
    expect(isChord('Hello')).toBe(false);
    expect(isChord('Intro')).toBe(false);
    expect(isChord('Esus4')).toBe(true);
    expect(isChord('F#°')).toBe(true);
    expect(isChord('C6/9')).toBe(true);
  });
});

describe('transposeChord', () => {
  it('transpõe acordes naturais para cima e para baixo', () => {
    expect(transposeChord('C', 2)).toBe('D');
    expect(transposeChord('G', 2)).toBe('A');
    expect(transposeChord('A', 3)).toBe('C');
    expect(transposeChord('C', -1)).toBe('B');
    expect(transposeChord('E', 12)).toBe('E');
    expect(transposeChord('E', -12)).toBe('E');
  });

  it('trata sustenidos', () => {
    expect(transposeChord('C#m7', 2)).toBe('D#m7');
    expect(transposeChord('F#', 1)).toBe('G');
    expect(transposeChord('G#m', -1)).toBe('Gm');
    expect(transposeChord('B', 1)).toBe('C');
  });

  it('trata bemóis e preserva a grafia em bemol', () => {
    expect(transposeChord('Bb', 2)).toBe('C');
    expect(transposeChord('Eb7', 1)).toBe('E7');
    expect(transposeChord('Ab', 1)).toBe('A');
    expect(transposeChord('Db', 2)).toBe('Eb');
    expect(transposeChord('Cb', 1)).toBe('C');
  });

  it('preserva extensões e qualidades', () => {
    expect(transposeChord('Cmaj7', 5)).toBe('Fmaj7');
    expect(transposeChord('Dsus4', 2)).toBe('Esus4');
    expect(transposeChord('Bdim', 1)).toBe('Cdim');
    expect(transposeChord('Am7(b5)', 2)).toBe('Bm7(b5)');
    expect(transposeChord('E7M', -2)).toBe('D7M');
    expect(transposeChord('Gadd9', 2)).toBe('Aadd9');
    expect(transposeChord('C6/9', 2)).toBe('D6/9');
  });

  it('transpõe slash chords (inversões)', () => {
    expect(transposeChord('G/B', 2)).toBe('A/C#');
    expect(transposeChord('D/F#', -2)).toBe('C/E');
    expect(transposeChord('C/E', 1)).toBe('C#/F');
    expect(transposeChord('Am/G', 3)).toBe('Cm/A#');
    expect(transposeChord('Bb/D', 2)).toBe('C/E');
  });

  it('usa a tonalidade de destino para escolher # ou b', () => {
    expect(transposeChord('G', 3, { targetKey: 'Bb' })).toBe('Bb');
    expect(transposeChord('D/F#', 3, { targetKey: 'Bb' })).toBe('F/A');
    expect(transposeChord('Em', 3, { targetKey: 'Bb' })).toBe('Gm');
    expect(transposeChord('C', 1, { targetKey: 'Db' })).toBe('Db');
    expect(transposeChord('C', 1, { targetKey: 'C#' })).toBe('C#');
    expect(transposeChord('A', 1, { preferFlats: true })).toBe('Bb');
  });

  it('não altera texto que não é acorde', () => {
    expect(transposeChord('Refrão', 2)).toBe('Refrão');
    expect(transposeChord('N.C.', 2)).toBe('N.C.');
  });

  it('com 0 semitons mantém o acorde original', () => {
    expect(transposeChord('Db7/F', 0)).toBe('Db7/F');
    expect(transposeChord('C♯m', 0)).toBe('C#m');
  });
});

describe('tonalidades', () => {
  it('transpõe tonalidades com grafia convencional', () => {
    expect(transposeKey('G', 2)).toBe('A');
    expect(transposeKey('C', -2)).toBe('Bb');
    expect(transposeKey('Am', 1)).toBe('Bbm');
    expect(transposeKey('E', 2)).toBe('F#');
    expect(transposeKey('F', -6)).toBe('B');
    expect(transposeKey('Dm', 0)).toBe('Dm');
  });

  it('calcula a distância entre tonalidades', () => {
    expect(semitonesBetween('G', 'A')).toBe(2);
    expect(semitonesBetween('C', 'Bb')).toBe(-2);
    expect(semitonesBetween('C', 'F#')).toBe(6);
  });
});

describe('ChordPro', () => {
  it('divide a linha em segmentos acorde + sílaba', () => {
    const song = parseChordPro('{title: Teste}\n[C#m7]Linha da [G/B]música');
    expect(song.meta.title).toBe('Teste');
    const line = song.lines[0];
    expect(line?.type).toBe('lyric');
    if (line?.type === 'lyric') {
      expect(line.segments).toEqual([
        { chord: 'C#m7', text: 'Linha da ' },
        { chord: 'G/B', text: 'música' },
      ]);
    }
  });

  it('transpõe a música inteira', () => {
    const song = transposeSong(parseChordPro('[G]Eu [D/F#]canto [Em7]a[C]qui'), 2);
    expect(lineChords(song.lines[0]!)).toEqual(['A', 'E/G#', 'F#m7', 'D']);
  });

  it('marca seções de refrão', () => {
    const song = parseChordPro('{soc}\n[C]Refrão\n{eoc}\n[G]Verso');
    expect(song.lines[0]).toMatchObject({ type: 'lyric', section: 'chorus' });
    expect(song.lines[1]).toMatchObject({ type: 'lyric', section: null });
  });

  it('converte cifra em texto (acordes sobre a letra) para ChordPro', () => {
    expect(isChordLine('G      D/F#    Em')).toBe(true);
    expect(isChordLine('Eu canto aqui')).toBe(false);
    const txt = 'G        D/F#\nEu canto aqui agora';
    expect(textToChordPro(txt)).toBe('[G]Eu canto [D/F#]aqui agora');
  });
});
