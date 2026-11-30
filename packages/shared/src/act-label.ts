import { DOCUMENT_TYPE_LABELS, type DocumentType } from './domain';

const NUMBER_RE = /^0*(\d+)\/(\d{4})$/;

/** Último número do ato, em 319/2026 ou em “nº 319, de 09 de outubro de 2026”. */
export function actReference(text: string | null | undefined): string | null {
  if (!text) return null;
  const slash = text.match(/\d+\/\d{4}/g)?.at(-1);
  if (slash) {
    const [num, year] = slash.split('/');
    return `${Number(num)}/${year}`;
  }
  const written = [...text.matchAll(/n(?:º|°|\.º|\.|(?=\s))\s*0*(\d{1,5})(?:\s*,)?\s*de\s+\d{1,2}\s+de\s+\p{L}+\s+de\s+(\d{4})/giu)].at(-1);
  return written ? `${Number(written[1])}/${written[2]}` : null;
}

/**
 * Nome para a lista: "Portaria DGPP nº 319/2026".
 * Sem número identificável, devolve o título original.
 */
export function shortActName(act: { title: string; documentNumber: string | null; documentType?: DocumentType | null }): string {
  const title = act.title.trim().replace(/\s+/g, ' ');
  const parsed = act.documentNumber ? NUMBER_RE.exec(act.documentNumber.trim()) : null;
  if (!parsed) return title;
  const num = String(Number(parsed[1]));
  const year = parsed[2] ?? '';
  const fromTitle = nameBeforeNumber(title, num, year);
  if (fromTitle) return fromTitle;
  if (act.documentType && act.documentType !== 'outro') return `${DOCUMENT_TYPE_LABELS[act.documentType]} nº ${num}/${year}`;
  return title;
}

function nameBeforeNumber(title: string, num: string, year: string): string | null {
  const re = new RegExp(
    String.raw`((?:portaria(?:\s+normativa)?|resolu[cç][aã]o|instru[cç][aã]o normativa|decreto|of[ií]cio|lei)(?:\s+[\p{L}.]{2,}){0,3})\s+n(?:º|°|\.º|\.|(?=\s))\s*0*${num}(?:\s*/\s*${year}|(?:\s*,)?\s*de\s+\d{1,2}\s+de\s+\p{L}+\s+de\s+${year})\b`,
    'giu',
  );
  const prefix = [...title.matchAll(re)].at(-1)?.[1]?.replace(/\s+/g, ' ').trim();
  return prefix ? `${prefix} nº ${num}/${year}` : null;
}
