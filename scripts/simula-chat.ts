/**
 * Simula o ajuste do que já está no chat. Não grava nada.
 * Uso: npm run catalog:simular
 *
 * Duas listas para revisar antes de aplicar:
 * - filhas no chat cujo texto já está na pai, e a pai também está no chat: sairiam;
 * - alterações vigentes fora do chat cuja pai já está no chat: entrariam junto.
 * Filha incorporada com a pai fora do chat fica de fora da lista de saída, para o texto não sumir das respostas.
 */
import { loadEnv } from '@rag/config';
import { createDatabase } from '@rag/database';

interface Row {
  filha_numero: string | null;
  filha_titulo: string;
  pai_numero: string | null;
  pai_titulo: string;
  prova: string | null;
}

const env = loadEnv();
const { sql, close } = createDatabase(env.DATABASE_URL, { max: 1, applicationName: 'rag-catalog-simular' });

function line(row: Row, extra?: string): string {
  const filha = row.filha_numero ? `${row.filha_titulo} (${row.filha_numero})` : row.filha_titulo;
  const pai = row.pai_numero ? `${row.pai_titulo} (${row.pai_numero})` : row.pai_titulo;
  const proof = row.prova ? ` Prova: ${row.prova}` : '';
  return `- ${filha} → ${pai}.${proof}${extra ? ` ${extra}` : ''}`;
}

function section(title: string, rows: Row[], empty: string): string {
  if (rows.length === 0) return `${title}\n${empty}`;
  return `${title}\n${rows.map((row) => line(row)).join('\n')}`;
}

try {
  const leaving = await sql<Row[]>`
    SELECT c.document_number AS filha_numero, c.title AS filha_titulo,
           p.document_number AS pai_numero, p.title AS pai_titulo,
           left(l.evidence_quote, 180) AS prova
    FROM catalog_act_links l
    JOIN catalog_acts c ON c.source = l.child_source AND c.external_id = l.child_external_id
    JOIN catalog_acts p ON p.source = l.parent_source AND p.external_id = l.parent_external_id
    WHERE l.kind = 'alteracao' AND l.incorporated
      AND c.document_id IS NOT NULL AND p.document_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM catalog_act_links other
        JOIN catalog_acts other_parent ON other_parent.source = other.parent_source AND other_parent.external_id = other.parent_external_id
        WHERE other.child_source = c.source AND other.child_external_id = c.external_id
          AND other.kind = 'alteracao' AND NOT other.incorporated
          AND other_parent.document_id IS NOT NULL
          AND NOT (other.parent_source = p.source AND other.parent_external_id = p.external_id)
      )
    ORDER BY p.document_number, c.document_number
  `;
  const held = await sql<Row[]>`
    SELECT c.document_number AS filha_numero, c.title AS filha_titulo,
           p.document_number AS pai_numero, p.title AS pai_titulo,
           left(l.evidence_quote, 180) AS prova
    FROM catalog_act_links l
    JOIN catalog_acts c ON c.source = l.child_source AND c.external_id = l.child_external_id
    JOIN catalog_acts p ON p.source = l.parent_source AND p.external_id = l.parent_external_id
    WHERE l.kind = 'alteracao' AND l.incorporated
      AND c.document_id IS NOT NULL AND p.document_id IS NULL
    ORDER BY c.document_number
  `;
  const entering = await sql<Row[]>`
    SELECT c.document_number AS filha_numero, c.title AS filha_titulo,
           p.document_number AS pai_numero, p.title AS pai_titulo,
           NULL::text AS prova
    FROM catalog_act_links l
    JOIN catalog_acts c ON c.source = l.child_source AND c.external_id = l.child_external_id
    JOIN catalog_acts p ON p.source = l.parent_source AND p.external_id = l.parent_external_id
    WHERE l.kind = 'alteracao' AND NOT l.incorporated
      AND p.document_id IS NOT NULL AND c.document_id IS NULL
      AND c.validity_status <> 'revogado'
    ORDER BY p.document_number, c.document_number
  `;
  const staying = await sql<Row[]>`
    SELECT c.document_number AS filha_numero, c.title AS filha_titulo,
           p.document_number AS pai_numero, p.title AS pai_titulo,
           NULL::text AS prova
    FROM catalog_act_links l
    JOIN catalog_acts c ON c.source = l.child_source AND c.external_id = l.child_external_id
    JOIN catalog_acts p ON p.source = l.parent_source AND p.external_id = l.parent_external_id
    WHERE l.kind = 'alteracao' AND NOT l.incorporated
      AND p.document_id IS NOT NULL AND c.document_id IS NOT NULL
      AND c.validity_status <> 'revogado'
    ORDER BY p.document_number, c.document_number
  `;
  console.log('Simulação do chat. Nenhum ato foi alterado.');
  console.log('');
  console.log(section('Sairiam do chat', leaving, 'Nenhuma. Não há filha no chat cujo texto já esteja numa pai que também está no chat.'));
  console.log('');
  console.log(section('Ficam no chat, porque a pai ainda está fora', held, 'Nenhuma.'));
  console.log('');
  console.log(section('Entrariam junto com a pai', entering, 'Nenhuma. Não há alteração vigente fora do chat cuja pai já esteja no chat.'));
  console.log('');
  console.log(section('Já estão no chat juntas e continuam', staying, 'Nenhuma.'));
} catch (err) {
  console.error('Falha na simulação:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await close();
}
