import { actReference, shortActName } from '@rag/shared';
import { describe, expect, it } from 'vitest';

describe('nome curto do ato', () => {
  it('encurta a data por extenso e guarda a sigla', () => {
    expect(
      shortActName({
        title: 'Portaria DGPP nº 319, de 09 de outubro de 2026',
        documentType: 'portaria',
        documentNumber: '319/2026',
      }),
    ).toBe('Portaria DGPP nº 319/2026');
  });

  it('mantém o título que já está curto', () => {
    expect(
      shortActName({
        title: 'Portaria Normativa DGPP nº 351/2026',
        documentType: 'portaria',
        documentNumber: '351/2026',
      }),
    ).toBe('Portaria Normativa DGPP nº 351/2026');
  });

  it('ignora o carimbo de revogação e usa o número do próprio ato', () => {
    expect(
      shortActName({
        title: '(Revogada pela Portaria DGPP nº 291, de 02 de setembro de 2026) Portaria DGPP nº 229, de 10 de julho de 2026',
        documentType: 'portaria',
        documentNumber: '229/2026',
      }),
    ).toBe('Portaria DGPP nº 229/2026');
  });

  it('cai no tipo quando o título não traz o número', () => {
    expect(shortActName({ title: 'Ato sem cabeçalho', documentType: 'portaria', documentNumber: '10/2024' })).toBe('Portaria nº 10/2024');
  });

  it('devolve o título quando não há número', () => {
    expect(shortActName({ title: 'Extrato de convênio', documentType: 'outro', documentNumber: null })).toBe('Extrato de convênio');
  });

  it('não inventa rótulo para tipo outro', () => {
    expect(shortActName({ title: 'Extrato de convênio', documentType: 'outro', documentNumber: '3/2020' })).toBe('Extrato de convênio');
  });

  it('aponta o último número citado, também com a data por extenso', () => {
    expect(actReference('Revogada pela Portaria nº 291/2026')).toBe('291/2026');
    expect(actReference('Portaria DGPP nº 229, de 04 de julho de 2026')).toBe('229/2026');
    expect(shortActName({ title: 'Portaria n 129, de 11 de abril de 2024', documentType: 'portaria', documentNumber: '129/2024' })).toBe('Portaria nº 129/2024');
    expect(actReference('sem número')).toBeNull();
  });
});
