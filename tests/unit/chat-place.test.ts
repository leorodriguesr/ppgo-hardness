import { chatPlace } from '@rag/shared';
import { describe, expect, it } from 'vitest';

describe('lugar do ato no chat', () => {
  it('deixa o ato entrar sozinho quando ele não altera outro', () => {
    expect(chatPlace([])).toEqual({ kind: 'alone' });
  });

  it('manda a filha entrar com a pai quando o texto ainda não está nela', () => {
    expect(chatPlace([{ title: 'Portaria nº 45, de 16 de fevereiro de 2024', incorporated: false }])).toEqual({
      kind: 'with-parent',
      parentTitle: 'Portaria nº 45, de 16 de fevereiro de 2024',
    });
  });

  it('recusa a filha quando o texto já está na pai', () => {
    expect(chatPlace([{ title: 'Portaria nº 45, de 16 de fevereiro de 2024', incorporated: true }])).toEqual({
      kind: 'contained',
      parentTitle: 'Portaria nº 45, de 16 de fevereiro de 2024',
    });
  });

  it('prefere a pai que ainda não contém o texto', () => {
    expect(
      chatPlace([
        { title: 'Portaria nº 45', incorporated: true },
        { title: 'Portaria nº 16', incorporated: false },
      ]),
    ).toEqual({ kind: 'with-parent', parentTitle: 'Portaria nº 16' });
  });
});
