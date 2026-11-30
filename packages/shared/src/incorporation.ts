import { amendmentOnly, type ActRelationInput, type ActRelationLink } from './act-relations';

const NOTE_RE =
  /(Reda[cç][aã]o dada|Acrescid[oa]|Inclu[ií]d[oa]|Revogad[oa])\s+pela\s+(portaria|resolu[cç][aã]o|instru[cç][aã]o normativa|decreto)(?:\s+[A-Za-z]{2,12})?\s*n[ºo°.]*\s*(\d{1,5})\s*(?:\/\s*(\d{4})|,\s*de\s+(\d{1,2})\s+de\s+[a-zçã]+\s+de\s+(\d{4}))/giu;

const INLINE_REVOCATION_RE =
  /Revogad[oa]\s+pela\s+(?:portaria|resolu[cç][aã]o|instru[cç][aã]o normativa|decreto)(?:\s+[A-Za-z]{2,12})?\s*n[ºo°.]*\s*(\d{1,5})\s*(?:\/\s*(\d{4})|,\s*de\s+(\d{1,2})\s+de\s+[a-zçã]+\s+de\s+(\d{4}))/giu;

const QUOTE_MARK_RE = /seguinte reda[cç][aã]o\s*:\s*/iu;
/** Artigo final da própria filha. "Art. 2º ......" dentro da redação nova não fecha o trecho. */
const ENACTING_CLOSE_RE =
  /\s+Art\.?\s*\d+\s*[º°.]?\s*(?:A\s+)?Esta\s+(?:portaria|resolu[cç][aã]o|instru[cç][aã]o(?:\s+normativa)?|decreto)\s+entr/iu;
/** "O § 13 do art. 9 passa a ser renumerado para § 12, mantido o seu conteúdo." */
const RENUMBER_RE =
  /§\s*(\d+)\s*[º°.]?\s+do\s+art\.?\s*(\d+)\s*[º°.]?[\s\S]{0,240}?passa a ser renumerad[oa]\s+para\s+§\s*(\d+)\s*[º°.]?\s*,\s*mantido o seu conte[uú]do/giu;

/** Texto já extraído de um ato, página a página. */
export interface IncorporationText {
  pages: { page: number; text: string }[];
}

/** Busca o texto de um ato que ainda não foi indexado. Null quando a fonte não tem texto. */
export type ActTextLoader = (source: 'legisla' | 'site', externalId: number) => Promise<IncorporationText | null>;

export interface IncorporationProof {
  quote: string;
  page: number;
}

interface FlatPage {
  page: number;
  text: string;
  start: number;
}

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function fold(text: string): string {
  return collapse(text)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[º°]/g, 'o')
    .replace(/[“”«»]/g, '"')
    .replace(/[–—]/g, '-')
    .toLocaleLowerCase('pt-BR');
}

function documentTypeOf(word: string): string | null {
  const name = word.toLocaleLowerCase('pt-BR');
  if (name === 'portaria') return 'portaria';
  if (name.startsWith('resolu')) return 'resolucao';
  if (name.startsWith('instru')) return 'instrucao_normativa';
  if (name === 'decreto') return 'decreto';
  return null;
}

function flatten(pages: { page: number; text: string }[]): { parts: FlatPage[]; joined: string } {
  const parts: FlatPage[] = [];
  let joined = '';
  for (const page of [...pages].sort((a, b) => a.page - b.page)) {
    const text = collapse(page.text);
    if (!text) continue;
    if (joined) joined += '\n';
    parts.push({ page: page.page, text, start: joined.length });
    joined += text;
  }
  return { parts, joined };
}

/** Números dos atos citados em notas "Revogado pela…", no formato 148/2024. */
export function passageRevocations(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  INLINE_REVOCATION_RE.lastIndex = 0;
  for (const match of text.matchAll(INLINE_REVOCATION_RE)) {
    const year = match[2] ?? match[4];
    const number = match[1];
    if (!year || !number) continue;
    const key = `${Number(number)}/${year}`;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push(key);
  }
  return found;
}

/**
 * Revogação do ato inteiro, pelo carimbo no título.
 * "Revogado pela..." depois do artigo só revoga um trecho e não conta.
 */
export function titleRevocation(text: string): string | null {
  const flat = collapse(text);
  if (!flat) return null;
  const head = flat.slice(0, headerEnd(flat));
  const match = head.match(/\(\s*revogad[oa]\s+pela\s+([^)]+?)\s*\)/iu);
  const cited = match?.[1] ? collapse(match[1]) : '';
  return cited.length > 0 ? cited.slice(0, 300) : null;
}

/** O carimbo "(Revogada pela ...)" no título não prova que o texto da filha entrou na pai. */
function headerEnd(joined: string): number {
  const marker = joined.search(/\b(?:resolve|art\.?\s*1)\b/iu);
  return marker > 0 ? marker : Math.min(joined.length, 500);
}

function sameAct(documentType: string, documentNumber: string, citedType: string, citedNumber: string): boolean {
  return documentType.toLocaleLowerCase('pt-BR') === citedType && documentNumber === citedNumber;
}

function noteProof(parent: { parts: FlatPage[]; joined: string }, documentType: string, documentNumber: string): IncorporationProof | null {
  const limit = headerEnd(parent.joined);
  for (const part of parent.parts) {
    for (const match of part.text.matchAll(NOTE_RE)) {
      const kind = match[1] ?? '';
      const citedType = documentTypeOf(match[2] ?? '');
      const year = match[4] ?? match[6];
      const number = match[3];
      if (!citedType || !year || !number) continue;
      const index = part.start + (match.index ?? 0);
      if (/^revogad/iu.test(kind) && index < limit) continue;
      const citedNumber = `${Number(number)}/${year}`;
      if (!sameAct(documentType, documentNumber, citedType, citedNumber)) continue;
      return { quote: collapse(match[0]).slice(0, 220), page: part.page };
    }
  }
  return null;
}

/**
 * Trechos novos da filha, só o que está entre aspas depois de "seguinte redação:".
 * "§ 6º deste artigo" no meio da frase não começa outro parágrafo.
 */
/** Redação nova da filha. Com aspas, fica dentro delas. Sem aspas, para antes de "Art. 2º Esta portaria entra em vigor". */
function newWording(child: IncorporationText): string {
  const flat = collapse(child.pages.map((page) => page.text).join(' '));
  const marker = flat.match(QUOTE_MARK_RE);
  if (!marker || marker.index == null) return '';
  let quoted = flat.slice(marker.index + marker[0].length).trim();
  if (quoted.startsWith('"') || quoted.startsWith('“')) {
    const end = quoted.slice(1).search(/["”]/u);
    if (end >= 0) return quoted.slice(1, end + 1);
  }
  const close = quoted.match(ENACTING_CLOSE_RE);
  if (close?.index != null) quoted = quoted.slice(0, close.index);
  return quoted;
}

function quotedPassages(child: IncorporationText): string[] {
  return passages(newWording(child));
}

function passages(wording: string): string[] {
  return wording
    .split(/(?:^|(?<=[.:;”"]\s))(?=§\s*\d+\s*(?:[º°]|\.))/u)
    .map((part) => collapse(part))
    .filter((part) => part.replace(/[.\s…]/g, '').length >= 60);
}

/** Tira o número do parágrafo. A consolidação pode renumerar o § 13 para § 12 e manter o texto. */
function passageBody(text: string): string {
  return fold(text)
    .replace(/^["']+/, '')
    .replace(/^§\s*\d+\s*o?\.?\s*/, '')
    .replace(/["']+$/, '')
    .trim();
}

function pageOfFolded(parts: FlatPage[], foldedAt: number): number {
  let cursor = 0;
  let page = parts[0]?.page ?? 1;
  for (const part of parts) {
    if (cursor > foldedAt) break;
    page = part.page;
    cursor += fold(part.text).length + 1;
  }
  return page;
}

function articleSpan(joined: string, article: number): string | null {
  const found: { number: number; index: number }[] = [];
  for (const match of joined.matchAll(/(?:^|(?<=[.:;”"]\s))Art\.?\s*(\d+)\s*[º°.]/g)) {
    found.push({ number: Number(match[1]), index: match.index ?? 0 });
  }
  const start = found.find((item) => item.number === article);
  if (!start) return null;
  const next = found.find((item) => item.index > start.index);
  return joined.slice(start.index, next?.index ?? joined.length);
}

function provisions(article: string): { number: number; index: number }[] {
  const found: { number: number; index: number }[] = [];
  for (const match of article.matchAll(/(?:^|(?<=[.:;”"]\s))§\s*(\d+)\s*(?:[º°]|\.)/g)) {
    found.push({ number: Number(match[1]), index: match.index ?? 0 });
  }
  return found;
}

/**
 * Renumeração sem texto novo. Só conta se a pai já mostra o número novo
 * e o número antigo não existe mais nesse artigo.
 */
function renumberProof(parent: { parts: FlatPage[]; joined: string }, child: IncorporationText): IncorporationProof | null {
  const flat = collapse(child.pages.map((page) => page.text).join(' '));
  RENUMBER_RE.lastIndex = 0;
  const moves = [...flat.matchAll(RENUMBER_RE)];
  if (moves.length === 0) return null;
  const foldedParent = parent.parts.map((part) => fold(part.text)).join('\n');
  let first: IncorporationProof | null = null;
  for (const move of moves) {
    const from = Number(move[1]);
    const article = articleSpan(parent.joined, Number(move[2]));
    const to = Number(move[3]);
    if (!article) return null;
    const items = provisions(article);
    if (items.some((item) => item.number === from)) return null;
    const dest = items.find((item) => item.number === to);
    if (!dest) return null;
    const next = items.find((item) => item.index > dest.index);
    const quote = collapse(article.slice(dest.index, next?.index ?? article.length));
    const body = passageBody(quote);
    if (body.replace(/\s/g, '').length < 60) return null;
    const at = foldedParent.indexOf(body);
    if (at < 0) return null;
    first ??= { quote: quote.slice(0, 220), page: pageOfFolded(parent.parts, at) };
  }
  return first;
}

function passageProof(parent: { parts: FlatPage[]; joined: string }, child: IncorporationText): IncorporationProof | null {
  const wanted = quotedPassages(child)
    .map((quote) => ({ quote, body: passageBody(quote) }))
    .filter((passage) => passage.body.replace(/\s/g, '').length >= 60);
  if (wanted.length === 0) return null;
  const foldedParent = parent.parts.map((part) => fold(part.text)).join('\n');
  let first: IncorporationProof | null = null;
  for (const passage of wanted) {
    const at = foldedParent.indexOf(passage.body);
    if (at < 0) return null;
    first ??= { quote: passage.quote.slice(0, 220), page: pageOfFolded(parent.parts, at) };
  }
  return first;
}

/** Texto do HTML do Legisla, sem as imagens embutidas. */
export function plainActHtml(html: string): string {
  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/giu, ' ')
    .replace(/<style[\s\S]*?<\/style>/giu, ' ')
    .replace(/<[^>]+>/g, ' ');
  return collapse(
    stripped
      .replace(/&nbsp;/giu, ' ')
      .replace(/&amp;/giu, '&')
      .replace(/&quot;/giu, '"')
      .replace(/&#(\d+);/gu, (_, code: string) => String.fromCodePoint(Number(code)))
      .replace(/&#x([0-9a-f]+);/giu, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16))),
  );
}

/**
 * Prova de que o texto novo da filha já está na pai.
 * A nota de redação ou acréscimo basta. Sem nota, o texto depois de "seguinte redação:"
 * precisa aparecer na pai, mesmo que a nota ao lado cite outra portaria e mesmo que a
 * filha não use aspas. O número do parágrafo é ignorado. Uma filha que só renumera
 * entra quando a pai já tem o número novo e o antigo sumiu. O carimbo de revogação no título não conta.
 */
export function incorporationProof(
  parent: IncorporationText,
  child: { documentType: string; documentNumber: string },
  childText?: IncorporationText,
): IncorporationProof | null {
  const flat = flatten(parent.pages);
  if (!flat.joined) return null;
  const noted = noteProof(flat, child.documentType, child.documentNumber);
  if (noted) return noted;
  if (!childText) return null;
  return passageProof(flat, childText) ?? renumberProof(flat, childText);
}

function identity(source: string, externalId: number): string {
  return `${source}:${externalId}`;
}

/**
 * Marca a alteração como incorporada só quando o texto da pai comprova.
 * Filha revogada, ou ementa com um segundo assunto, continua fora da pai.
 */
export function applyIncorporationProof(
  links: ActRelationLink[],
  acts: ActRelationInput[],
  texts: ReadonlyMap<string, IncorporationText>,
): ActRelationLink[] {
  const byIdentity = new Map(acts.map((act) => [identity(act.source, act.externalId), act]));
  return links.map((link) => {
    if (link.kind !== 'alteracao') return link;
    const child = byIdentity.get(identity(link.childSource, link.childExternalId));
    if (!child?.documentNumber || child.validityStatus === 'revogado') return link;
    if (!amendmentOnly(child.description)) return link;
    const parentText = texts.get(identity(link.parentSource, link.parentExternalId));
    if (!parentText) return link;
    const proof = incorporationProof(
      parentText,
      { documentType: child.documentType, documentNumber: child.documentNumber },
      texts.get(identity(link.childSource, link.childExternalId)),
    );
    if (!proof) return link;
    return { ...link, incorporated: true, evidenceQuote: proof.quote, evidencePage: proof.page };
  });
}
