import { buildContext, type FusedCandidate, type OpenAlteration } from '@rag/rag';
import { describe, expect, it } from 'vitest';

function chunk(partial: Pick<FusedCandidate, 'chunkId' | 'documentId' | 'documentTitle' | 'content'>): FusedCandidate {
  return {
    versionId: '00000000-0000-4000-8000-000000000001',
    chunkIndex: 0,
    contextHeader: partial.documentTitle,
    headingPath: [],
    sectionTitle: null,
    structuralRef: null,
    pageStart: 1,
    pageEnd: 1,
    flags: [],
    metadata: {},
    contentHash: 'a',
    tokenCount: 20,
    documentNumber: null,
    documentDescription: null,
    documentType: 'portaria',
    validityStatus: 'vigente',
    accessLevel: 'interno',
    publicationDate: '2024-02-16',
    versionNumber: 1,
    isCurrentVersion: true,
    fusedScore: 1,
    ...partial,
  };
}

const opts = { topK: 4, maxTokens: 4000, maxChunksPerDocument: 2 };

describe('alteração ainda fora da pai no contexto', () => {
  const pai = chunk({ chunkId: 'pai', documentId: 'doc-pai', documentTitle: 'Portaria 45/2024', content: '§ 12. Texto antigo da escala.' });
  const filha = chunk({
    chunkId: 'filha',
    documentId: 'doc-filha',
    documentTitle: 'Portaria 316/2026',
    content: 'Fica alterado o prazo da escala para 72 horas.',
  });
  const aberta: OpenAlteration[] = [{ childDocumentId: 'doc-filha', parentDocumentId: 'doc-pai' }];

  it('marca a filha como posterior à pai que também está nas fontes', () => {
    const context = buildContext([filha, pai], { ...opts, openAlterations: aberta });
    expect(context.text).toContain('altera="Fonte 2"');
    expect(context.text).not.toMatch(/id="2"[^>]*altera=/);
  });

  it('não marca a filha quando a pai ficou de fora das fontes', () => {
    const context = buildContext([filha], { ...opts, openAlterations: aberta });
    expect(context.text).not.toContain('altera=');
  });
});
