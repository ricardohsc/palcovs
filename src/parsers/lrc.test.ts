import { describe, expect, it } from 'vitest';
import { findActiveLineIndex, formatLrcTimestamp, parseLrc } from './lrc';
import { alignChordProToLrc } from './align';
import { parseChordPro } from './chordpro';

describe('parseLrc', () => {
  it('lê metadados e timestamps em vários formatos', () => {
    const doc = parseLrc(`[ti:Demo]
[ar:PalcoVS]
[00:01.50]Primeira
[00:03.250]Segunda
[00:05]Terceira`);
    expect(doc.meta).toMatchObject({ ti: 'Demo', ar: 'PalcoVS' });
    expect(doc.lines).toEqual([
      { time: 1.5, text: 'Primeira' },
      { time: 3.25, text: 'Segunda' },
      { time: 5, text: 'Terceira' },
    ]);
  });

  it('ordena timestamps fora de ordem e expande múltiplas tags', () => {
    const doc = parseLrc(`[00:20.00]C
[00:05.00][00:15.00]Refrão
[00:10.00]B`);
    expect(doc.lines.map((l) => l.time)).toEqual([5, 10, 15, 20]);
    expect(doc.lines.map((l) => l.text)).toEqual(['Refrão', 'B', 'Refrão', 'C']);
  });

  it('aplica o offset global', () => {
    const doc = parseLrc('[offset:500]\n[00:02.00]Linha');
    expect(doc.lines[0]?.time).toBeCloseTo(1.5);
  });

  it('suporta minutos acima de 1 e ignora linhas inválidas', () => {
    const doc = parseLrc('lixo sem tag\n[02:03.40]Fim\n\n');
    expect(doc.lines).toEqual([{ time: 123.4, text: 'Fim' }]);
  });

  it('remove tags de palavra do enhanced LRC', () => {
    const doc = parseLrc('[00:01.00]<00:01.00>Olá <00:01.50>mundo');
    expect(doc.lines[0]?.text).toBe('Olá mundo');
  });
});

describe('findActiveLineIndex', () => {
  const lines = [{ time: 2 }, { time: 4 }, { time: 6 }, { time: 8 }];

  it('retorna −1 antes da primeira linha', () => {
    expect(findActiveLineIndex(lines, 0)).toBe(-1);
    expect(findActiveLineIndex(lines, 1.99)).toBe(-1);
  });

  it('encontra a linha ativa no instante exato e entre linhas', () => {
    expect(findActiveLineIndex(lines, 2)).toBe(0);
    expect(findActiveLineIndex(lines, 5.5)).toBe(1);
    expect(findActiveLineIndex(lines, 6)).toBe(2);
  });

  it('mantém a última linha após o fim', () => {
    expect(findActiveLineIndex(lines, 999)).toBe(3);
  });

  it('lida com lista vazia', () => {
    expect(findActiveLineIndex([], 10)).toBe(-1);
  });
});

describe('formatLrcTimestamp', () => {
  it('formata em [mm:ss.xx]', () => {
    expect(formatLrcTimestamp(83.456)).toBe('[01:23.46]');
    expect(formatLrcTimestamp(0)).toBe('[00:00.00]');
  });
});

describe('alignChordProToLrc', () => {
  it('associa linhas da cifra aos tempos da letra', () => {
    const cp = parseChordPro('{c: Intro}\n[G]Céu azul, [D]sol\n\n[Em]Outra linha');
    const lrc = parseLrc('[00:04.00]Céu azul, sol\n[00:08.00]Outra linha');
    expect(alignChordProToLrc(cp.lines, lrc.lines)).toEqual([null, 4, null, 8]);
  });
});
