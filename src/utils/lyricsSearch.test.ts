import { describe, expect, it } from 'vitest';
import { parseFilenameMeta } from './lyricsSearch';

describe('parseFilenameMeta', () => {
  it('extrai artista e título de nomes comuns de MP3', () => {
    expect(parseFilenameMeta('Roberto Carlos - Detalhes.mp3')).toEqual({
      artist: 'Roberto Carlos',
      title: 'Detalhes',
    });
    expect(parseFilenameMeta('01 - Só Pra Contrariar - Essa Tal Liberdade (Official Audio).mp3')).toEqual({
      artist: 'Só Pra Contrariar',
      title: 'Essa Tal Liberdade',
    });
  });

  it('retorna apenas título quando não há separador', () => {
    expect(parseFilenameMeta('Evidencias_ao_vivo.wav')).toEqual({
      artist: '',
      title: 'Evidencias ao vivo',
    });
  });
});
