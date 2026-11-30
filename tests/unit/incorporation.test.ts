import { applyIncorporationProof, buildActLinks, incorporationProof, passageRevocations, titleRevocation, type ActRelationInput, type IncorporationText } from '@rag/shared';
import { describe, expect, it } from 'vitest';

function pages(text: string, page = 1): IncorporationText {
  return { pages: [{ page, text }] };
}

function child(partial: Partial<ActRelationInput> & Pick<ActRelationInput, 'externalId' | 'documentNumber'>): ActRelationInput {
  return {
    source: 'legisla',
    documentType: 'portaria',
    description: null,
    revokedBy: null,
    fileKind: 'pdf',
    validityStatus: 'vigente',
    ...partial,
  };
}

const nota255 = 'Art. 5º O agendamento observa a escala. - Acrescida pela Portaria DGPP nº 255, de 24 de julho de 2026. Parágrafo único. A criação das escalas ficará condicionada à disponibilidade orçamentária.';
const nota155 = '§ 7º. A justificativa de que trata o § 6º deste artigo, deverá ocorrer no prazo de até 48h (quarenta e oito horas), a contar da ocorrência do evento que ensejou o impedimento, sendo que a gestão da unidade contará com 5 (cinco) dias para análise e decisão. - Acrescida pela Portaria nº 155, de 02 de maio de 2024.';

describe('revogação confirmada no título', () => {
  it('lê o carimbo antes do artigo e ignora a revogação de um trecho', () => {
    const texto = 'PORTARIA DGPP Nº 229, DE 04 DE JULHO DE 2026 (Revogada pela Portaria DGPP nº 291, de 13 de setembro de 2026) Estabelece as denominações. RESOLVE: Art. 1º Ficam estabelecidas as denominações. Revogado pela Portaria nº 148, de 24 de abril de 2024.';
    expect(titleRevocation(texto)).toBe('Portaria DGPP nº 291, de 13 de setembro de 2026');
  });

  it('lê a nota que revoga um item e aponta o número do ato', () => {
    expect(passageRevocations('9. É VEDADA A VISITAÇÃO DE PESSOAS QUE RESPONDAM A PROCESSOS CRIMINAIS; - Revogado pela Portaria n° 148, de 24 de abril de 2024. 10. FICA A CARGO')).toEqual(['148/2024']);
  });

  it('não trata como revogação do ato a nota que vem depois do artigo', () => {
    expect(titleRevocation('RESOLVE: Art. 1º Regras de visita. Revogado pela Portaria nº 148, de 24 de abril de 2024.')).toBeNull();
  });
});

describe('prova de incorporação no texto da pai', () => {
  it('reconhece a nota de acréscimo mesmo com o número quebrado em duas linhas', () => {
    const proof = incorporationProof(
      pages('Art. 6º O sistema ficará disponível.\nAcrescido pela Portaria DGPP\nnº 255, de 24 de julho de\n2026.'),
      { documentType: 'portaria', documentNumber: '255/2026' },
    );
    expect(proof).toMatchObject({ page: 1, quote: expect.stringContaining('255') });
  });

  it('ignora nota de lei e o carimbo de revogação no título', () => {
    const parent = pages(
      'PORTARIA DGPP Nº 229, DE 04 DE JULHO DE 2026 (Revogada pela Portaria DGPP nº 291, de 13 de setembro de 2026) Estabelece as denominações. RESOLVE: Art. 1º Ficam estabelecidas as denominações antigas. Redação dada pela Lei nº 22.477, de 7 de dezembro de 2023.',
    );
    expect(incorporationProof(parent, { documentType: 'portaria', documentNumber: '291/2026' })).toBeNull();
    expect(incorporationProof(parent, { documentType: 'decreto', documentNumber: '22477/2023' })).toBeNull();
  });

  it('aceita a revogação de um trecho depois do artigo, e não a do título', () => {
    const parent = pages('PORTARIA Nº 533 (Revogada pela Portaria nº 9, de 01 de janeiro de 2020) RESOLVE: Art. 1º Regras de visita. 10. FICA A CARGO DO COORDENADOR. Revogado pela Portaria nº 148, de 24 de abril de 2024.');
    expect(incorporationProof(parent, { documentType: 'portaria', documentNumber: '9/2020' })).toBeNull();
    expect(incorporationProof(parent, { documentType: 'portaria', documentNumber: '148/2024' })?.quote).toContain('148');
  });

  it('reconhece o trecho novo quando a nota cita outra portaria', () => {
    const filha = pages(
      'PORTARIA Nº 157 RESOLVE: Art. 1º A Portaria n.º 45 passa a vigorar com a seguinte redação: § 7º. A justificativa de que trata o § 6º deste artigo, deverá ocorrer no prazo de até 48h (quarenta e oito horas), a contar da ocorrência do evento que ensejou o impedimento, sendo que a gestão da unidade contará com 5 (cinco) dias para análise e decisão.',
    );
    const proof = incorporationProof(pages(nota155), { documentType: 'portaria', documentNumber: '157/2024' }, filha);
    expect(proof?.quote).toContain('48h');
    expect(proof?.page).toBe(1);
  });

  it('reconhece os parágrafos da 157 mesmo sem aspas e com a nota citando a 155', () => {
    const filha = pages(`RESOLVE: Art. 1º A Portaria n.º 45, de 16 de fevereiro de 2024, passa a vigorar com a seguinte redação: Art. 9º ......................................................................................... § 7º. A justificativa de que trata o § 6º deste artigo, deverá ocorrer no prazo de até 48h (quarenta e oito horas), a contar da ocorrência do evento que ensejou o impedimento, sendo que a gestão da unidade contará com 5 (cinco) dias para análise e decisão e, em caso de apreciação pela 2ª instância, a Diretoria-Geral Adjunta disporá do mesmo período para reexame. § 8º. A contagem dos prazos estabelecidos no parágrafo anterior dar-se-á em dias corridos, sem efeito suspensivo. Art. 2º Esta portaria entrará em vigor na data de sua publicação.`);
    const pai = pages(`§ 7º. A justificativa de que trata o § 6º deste artigo, deverá ocorrer no prazo de até 48h (quarenta e oito horas), a contar da ocorrência do evento que ensejou o impedimento, sendo que a gestão da unidade contará com 5 (cinco) dias para análise e decisão e, em caso de apreciação pela 2ª instância, a Diretoria-Geral Adjunta disporá do mesmo período para reexame. - Acrescida pela Portaria nº 155, de 02 de maio de 2024. § 8º. A contagem dos prazos estabelecidos no parágrafo anterior dar-se-á em dias corridos, sem efeito suspensivo. - Acrescida pela Portaria nº 155, de 02 de maio de 2024.`);
    const proof = incorporationProof(pai, { documentType: 'portaria', documentNumber: '157/2024' }, filha);
    expect(proof?.quote).toContain('48h');
  });

  it('não incorpora a filha quando falta um dos trechos novos', () => {
    const filha = pages(
      'RESOLVE: passa a vigorar com a seguinte redação: § 7º. A justificativa de que trata o § 6º deste artigo, deverá ocorrer no prazo de até 48h (quarenta e oito horas), a contar da ocorrência do evento que ensejou o impedimento. § 9º. É vedada a utilização de quaisquer meios automatizados, como scripts, bots ou clickers, com o intuito de obter vantagem no agendamento.',
    );
    expect(incorporationProof(pages(nota155), { documentType: 'portaria', documentNumber: '157/2024' }, filha)).toBeNull();
  });

  it('reconhece o texto da 163 mesmo quando a nota cita a 155 e o parágrafo foi renumerado', () => {
    const filha = pages(`RESOLVE: Art. 1º A Portaria n.º 45 passa a vigorar com a seguinte redação: "Art. 9º ...................................................................
§ 9º É vedada a utilização de quaisquer meios automatizados, como scripts, bots, clickers ou outras ferramentas tecnológicas, com o intuito de obter vantagem no agendamento de serviços extraordinários, em prejuízo da isonomia entre os servidores.
§ 10. A constatação da utilização dos artifícios mencionados no parágrafo anterior acarretará o cancelamento dos agendamentos realizados e a suspensão preventiva do acesso ao sistema de agendamento pelos envolvidos, bem como a apuração dos fatos pela Corregedoria Setorial da DGPP, sem prejuízo da responsabilização criminal cabível.
§ 11. O cancelamento dos agendamentos mencionados no parágrafo anterior ensejará a imediata disponibilização das respectivas datas e horários para novos agendamentos.
§ 13. A suspensão preventiva de que trata o § 10 deste artigo perdurará até a conclusão dos procedimentos instaurados pela Corregedoria Setorial." Art. 2º Esta Portaria entra em vigor na data de sua publicação, revogando-se as disposições em contrário.`);
    const pai = pages(`§ 9º É vedada a utilização de quaisquer meios automatizados, como scripts, bots, clickers ou outras ferramentas tecnológicas, com o intuito de obter vantagem no agendamento de serviços extraordinários, em prejuízo da isonomia entre os servidores. - Acrescida pela Portaria nº 155, de 02 de maio de 2024.
§ 10. A constatação da utilização dos artifícios mencionados no parágrafo anterior acarretará o cancelamento dos agendamentos realizados e a suspensão preventiva do acesso ao sistema de agendamento pelos envolvidos, bem como a apuração dos fatos pela Corregedoria Setorial da DGPP, sem prejuízo da responsabilização criminal cabível. - Acrescida pela Portaria nº 155, de 02 de maio de 2024.
§ 11. O cancelamento dos agendamentos mencionados no parágrafo anterior ensejará a imediata disponibilização das respectivas datas e horários para novos agendamentos. - Acrescida pela Portaria nº 155, de 02 de maio de 2024.
§ 12. A suspensão preventiva de que trata o § 10 deste artigo perdurará até a conclusão dos procedimentos instaurados pela Corregedoria Setorial. - Acrescida pela Portaria nº 155, de 02 de maio de 2024.`);
    expect(incorporationProof(pai, { documentType: 'portaria', documentNumber: '163/2025' }, filha)?.quote).toContain('vedada a utilização');
  });

  it('reconhece a renumeração quando a pai já tem o número novo e perdeu o antigo', () => {
    const filha = pages('RESOLVE: Art. 1º O § 13º do art. 9º da Portaria nº 45, de 16 de fevereiro de 2024, passa a ser renumerado para § 12º, mantido o seu conteúdo. Art. 2º Esta Portaria entra em vigor na data de sua publicação.');
    const pai = pages('Art. 9º Regras de agendamento. § 11. O cancelamento dos agendamentos mencionados no parágrafo anterior ensejará a imediata disponibilização das respectivas datas e horários para novos agendamentos. § 12. A suspensão preventiva de que trata o § 10 deste artigo perdurará até a conclusão dos procedimentos instaurados pela Corregedoria Setorial. Art. 10. Os titulares deverão validar as escalas de serviços extraordinários no sistema de agendamento.');
    expect(incorporationProof(pai, { documentType: 'portaria', documentNumber: '166/2025' }, filha)?.quote).toContain('suspensão preventiva');
    const aindaCom13 = pages('Art. 9º Regras. § 13. A suspensão preventiva de que trata o § 10 deste artigo perdurará até a conclusão dos procedimentos instaurados pela Corregedoria Setorial. Art. 10. Os titulares deverão validar as escalas.');
    expect(incorporationProof(aindaCom13, { documentType: 'portaria', documentNumber: '166/2025' }, filha)).toBeNull();
  });

  it('incorpora a retificação quando a pai traz a nota da portaria', () => {
    const pai = child({ externalId: 26647, documentNumber: '319/2026', description: 'Dispõe sobre a designação de servidores.' });
    const filha = child({
      externalId: 26772,
      documentNumber: '324/2026',
      description: 'Retifica erros materiais e altera pontualmente a distribuição de função comissionada constante da Portaria DGPP nº 319, de 2 de outubro de 2026.',
    });
    const texto = pages('FCPE-15 - Redação dada pela Portaria DGPP n° 324, de 09 de outubro de 2026. FCPE-16 FCPE-9');
    const proved = applyIncorporationProof(buildActLinks([pai, filha]), [pai, filha], new Map([['legisla:26647', texto]]));
    expect(proved).toEqual(expect.arrayContaining([expect.objectContaining({ childExternalId: 26772, incorporated: true, evidenceQuote: expect.stringContaining('324') })]));
  });

  it('grava a prova no vínculo e recusa ementa com segundo assunto', () => {
    const pai = child({ externalId: 13905, documentNumber: '45/2024', description: 'Institui diretrizes.' });
    const altera = child({ externalId: 3, documentNumber: '255/2026', description: 'Altera a Portaria nº 45, de 16 de fevereiro de 2024, que institui diretrizes.' });
    const mista = child({
      externalId: 4,
      documentNumber: '316/2026',
      description: 'Revoga o Anexo Único da Portaria nº 229, de 4 de julho de 2026, e institui novo Anexo Único.',
    });
    const alvo = child({ externalId: 5, documentNumber: '229/2026', description: 'Estabelece denominações.' });
    const links = buildActLinks([pai, altera, mista, alvo]);
    const texts = new Map<string, IncorporationText>([
      ['legisla:13905', pages(nota255, 5)],
      ['legisla:5', pages('RESOLVE: Art. 1º Denominações. Redação dada pela Portaria nº 316, de 25 de setembro de 2026.')],
    ]);
    const proved = applyIncorporationProof(links, [pai, altera, mista, alvo], texts);
    expect(proved).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ childExternalId: 3, incorporated: true, evidencePage: 5, evidenceQuote: expect.stringContaining('255') }),
        expect.objectContaining({ childExternalId: 4, incorporated: false, evidenceQuote: null }),
      ]),
    );
  });

  it('não incorpora filha revogada ainda que a pai cite a nota', () => {
    const pai = child({ externalId: 1, documentNumber: '45/2024', description: 'Institui.' });
    const filha = child({
      externalId: 2,
      documentNumber: '155/2024',
      validityStatus: 'revogado',
      description: 'Altera a Portaria nº 45, de 16 de fevereiro de 2024.',
    });
    const proved = applyIncorporationProof(buildActLinks([pai, filha]), [pai, filha], new Map([['legisla:1', pages(nota155)]]));
    expect(proved.every((link) => !link.incorporated)).toBe(true);
  });
});
