import { catalogSyncReactions, type AlterationState } from '@rag/shared';
import { describe, expect, it } from 'vitest';

function link(partial: Partial<AlterationState> & Pick<AlterationState, 'parentExternalId' | 'childExternalId'>): AlterationState {
  return {
    parentSource: 'legisla',
    childSource: 'legisla',
    incorporated: false,
    parentInChat: true,
    childInChat: false,
    childVigente: true,
    ...partial,
  };
}

describe('reação da sincronização a uma alteração nova', () => {
  const filha = link({ parentExternalId: 45, childExternalId: 316 });

  it('confere a pai e manda a filha entrar quando o texto ainda não está na pai', () => {
    const reactions = catalogSyncReactions([], [filha], '2026-11-26');
    expect(reactions.companions).toEqual([{ source: 'legisla', externalId: 316, joinedTo: { source: 'legisla', externalId: 45 } }]);
    expect(reactions.refreshParents.map((parent) => parent.slot).sort()).toEqual(['2026-11-26', 'nova-legisla-316']);
  });

  it('não anexa de novo a filha que já está no chat, mas confere a pai no dia', () => {
    const reactions = catalogSyncReactions([filha], [{ ...filha, childInChat: true }], '2026-11-26');
    expect(reactions.companions).toEqual([]);
    expect(reactions.refreshParents).toEqual([{ source: 'legisla', externalId: 45, slot: '2026-11-26' }]);
  });

  it('não manda entrar a filha cujo texto a pai já contém', () => {
    const incorporada = { ...filha, incorporated: true };
    const reactions = catalogSyncReactions([], [incorporada], '2026-11-26');
    expect(reactions.companions).toEqual([]);
    expect(reactions.refreshParents).toEqual([{ source: 'legisla', externalId: 45, slot: 'nova-legisla-316' }]);
  });

  it('ignora a alteração quando a pai está fora do chat', () => {
    const reactions = catalogSyncReactions([], [{ ...filha, parentInChat: false }], '2026-11-26');
    expect(reactions.refreshParents).toEqual([]);
    expect(reactions.companions).toEqual([]);
  });
});
