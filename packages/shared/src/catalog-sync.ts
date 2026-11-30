export interface AlterationState {
  parentSource: 'legisla' | 'site';
  parentExternalId: number;
  childSource: 'legisla' | 'site';
  childExternalId: number;
  incorporated: boolean;
  parentInChat: boolean;
  childInChat: boolean;
  childVigente: boolean;
}

export interface CatalogSyncReactions {
  /** Pais no chat que precisam ter o arquivo comparado agora. A marca distingue o dia da filha nova. */
  refreshParents: { source: 'legisla' | 'site'; externalId: number; slot: string }[];
  /** Alterações vigentes que ainda não estão no texto da pai e ainda não estão no chat. */
  companions: { source: 'legisla' | 'site'; externalId: number; joinedTo: { source: 'legisla' | 'site'; externalId: number } }[];
}

function linkKey(link: AlterationState): string {
  return `${link.parentSource}:${link.parentExternalId}:${link.childSource}:${link.childExternalId}`;
}

function parentKey(link: AlterationState): string {
  return `${link.parentSource}:${link.parentExternalId}`;
}

/**
 * Depois de recalcular os vínculos: confere na hora a pai que ganhou alteração,
 * confere de novo no dia a pai que ainda tem alteração fora do texto, e manda
 * essa alteração entrar no chat junto com a pai.
 */
export function catalogSyncReactions(before: readonly AlterationState[], after: readonly AlterationState[], day: string): CatalogSyncReactions {
  const known = new Set(before.map(linkKey));
  const refresh = new Map<string, { source: 'legisla' | 'site'; externalId: number; slot: string }>();
  const companions: CatalogSyncReactions['companions'] = [];
  const seenChildren = new Set<string>();
  for (const link of after) {
    if (!link.parentInChat || !link.childVigente) continue;
    const parent = parentKey(link);
    if (!known.has(linkKey(link))) {
      refresh.set(`${parent}:new:${link.childSource}:${link.childExternalId}`, {
        source: link.parentSource,
        externalId: link.parentExternalId,
        slot: `nova-${link.childSource}-${link.childExternalId}`,
      });
    }
    if (link.incorporated) continue;
    refresh.set(`${parent}:day`, { source: link.parentSource, externalId: link.parentExternalId, slot: day });
    const child = `${link.childSource}:${link.childExternalId}`;
    if (link.childInChat || seenChildren.has(child)) continue;
    seenChildren.add(child);
    companions.push({
      source: link.childSource,
      externalId: link.childExternalId,
      joinedTo: { source: link.parentSource, externalId: link.parentExternalId },
    });
  }
  return { refreshParents: [...refresh.values()], companions };
}
