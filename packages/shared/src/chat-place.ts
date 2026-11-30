export interface AlterationParent {
  title: string;
  incorporated: boolean;
}

export type ChatPlace = { kind: 'alone' } | { kind: 'contained'; parentTitle: string } | { kind: 'with-parent'; parentTitle: string };

/**
 * Onde o ato pode entrar no chat.
 * Se alguma pai ainda não contém o texto, ele só entra com essa pai.
 * Se todas as pais já contêm o texto, ele não entra de novo.
 */
export function chatPlace(parents: readonly AlterationParent[]): ChatPlace {
  const open = parents.find((parent) => !parent.incorporated);
  if (open) return { kind: 'with-parent', parentTitle: open.title };
  const contained = parents.find((parent) => parent.incorporated);
  if (contained) return { kind: 'contained', parentTitle: contained.title };
  return { kind: 'alone' };
}
