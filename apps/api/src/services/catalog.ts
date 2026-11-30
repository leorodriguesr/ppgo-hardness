import { claimCatalogAct, catalogDocumentsLeavingChat, getCatalogAct, listAlterationParents, listChatCompanions, markCatalogError, markCatalogIngested, rememberJoinedParent } from '@rag/database';
import { downloadActPdf } from '@rag/rag';
import { AppError, canAccess, chatPlace, type AccessLevel, type Principal } from '@rag/shared';
import type { AppDeps } from '../context';
import { ingestUpload, type ReceivedFile } from './documents';

type CatalogSource = 'legisla' | 'site';

function catalogReceivedFile(claimed: { documentNumber: string | null; documentType: string; title: string; issuingBody: string | null; publicationDate: string | null; effectiveDate: string | null; validityStatus: string; accessLevel: string; description: string | null }, data: Buffer, fileName?: string): ReceivedFile {
  const number = (claimed.documentNumber ?? 'ato').replaceAll('/', '-');
  const fallback = `${claimed.documentType === 'portaria' ? 'portaria' : 'ato'}-${number}.pdf`;
  const name = fileName?.toLowerCase().endsWith('.pdf') ? fileName : fallback;
  return {
    fileName: name,
    mimeType: 'application/pdf',
    data,
    fields: {
      metadata: JSON.stringify({
        title: claimed.title,
        documentType: claimed.documentType,
        issuingBody: claimed.issuingBody,
        documentNumber: claimed.documentNumber,
        publicationDate: claimed.publicationDate,
        effectiveDate: claimed.effectiveDate,
        validityStatus: claimed.validityStatus,
        accessLevel: claimed.accessLevel,
        description: claimed.description,
      }),
    },
  };
}

async function indexCatalogPdf(
  deps: AppDeps,
  externalId: number,
  source: CatalogSource,
  claimed: NonNullable<Awaited<ReturnType<typeof claimCatalogAct>>>,
  data: Buffer,
  etag: string | null,
  fileName: string | undefined,
  principal: Principal,
  ip: string,
  failure: string,
  joinedTo?: { source: CatalogSource; externalId: number } | null,
) {
  const { db } = deps.runtime;
  try {
    const result = await ingestUpload(deps, catalogReceivedFile(claimed, data, fileName), principal, ip);
    const documentId = result.documentId ?? result.duplicateOfDocumentId;
    if (!documentId) {
      const message = result.reason ?? 'Não foi possível indexar o ato.';
      await markCatalogError(db, externalId, message, source);
      throw new AppError('CONFLICT', message);
    }
    await markCatalogIngested(db, externalId, documentId, source, etag, joinedTo === undefined ? undefined : joinedTo);
    return { externalId, documentId, status: result.status };
  } catch (err) {
    const message = err instanceof AppError ? err.message : failure;
    await markCatalogError(db, externalId, message, source).catch(() => {});
    if (err instanceof AppError) throw err;
    throw new AppError('PROVIDER_ERROR', message);
  }
}

async function readyCatalogAct(deps: AppDeps, externalId: number, source: CatalogSource, principal: Principal) {
  const existing = await getCatalogAct(deps.runtime.db, externalId, source);
  if (!existing) throw new AppError('NOT_FOUND', 'Ato não encontrado no acervo.');
  if (!canAccess(principal.clearance, existing.accessLevel as AccessLevel)) {
    throw new AppError('FORBIDDEN', 'Não é possível indexar um ato acima da sua credencial.');
  }
  if (existing.validityStatus === 'revogado') {
    throw new AppError('CONFLICT', 'Ato revogado não é indexado.');
  }
  if (existing.status === 'ingerido' && existing.documentId) {
    throw new AppError('CONFLICT', 'Este ato já foi indexado.');
  }
  return existing;
}

async function claimReadyAct(deps: AppDeps, externalId: number, source: CatalogSource, principal: Principal) {
  await readyCatalogAct(deps, externalId, source, principal);
  const claimed = await claimCatalogAct(deps.runtime.db, externalId, source);
  if (!claimed) throw new AppError('CONFLICT', 'Este ato já está sendo baixado.');
  return claimed;
}

async function assertCanEnterAlone(deps: AppDeps, externalId: number, source: CatalogSource): Promise<void> {
  const parents = await listAlterationParents(deps.runtime.db, source, externalId);
  const place = chatPlace(parents);
  if (place.kind === 'contained') throw new AppError('CONFLICT', `Já está contida em ${place.parentTitle}.`);
  if (place.kind === 'with-parent') throw new AppError('CONFLICT', `Esta portaria entra no chat junto com ${place.parentTitle}.`);
}

async function ingestWithCompanions(
  deps: AppDeps,
  externalId: number,
  source: CatalogSource,
  principal: Principal,
  ip: string,
  joinedTo: { source: CatalogSource; externalId: number } | null,
  seen: Set<string>,
  download: () => Promise<{ documentId: string; status?: string }>,
): Promise<{ documentId: string; joined: number; failed: number; created: boolean; status: string }> {
  const key = `${source}:${externalId}`;
  if (seen.has(key)) {
    const current = await getCatalogAct(deps.runtime.db, externalId, source);
    return { documentId: current?.documentId ?? '', joined: 0, failed: 0, created: false, status: 'accepted' };
  }
  seen.add(key);
  if (!joinedTo) await assertCanEnterAlone(deps, externalId, source);
  const existing = await getCatalogAct(deps.runtime.db, externalId, source);
  const already = Boolean(existing?.status === 'ingerido' && existing.documentId);
  const indexed = already ? { documentId: existing?.documentId ?? '', status: 'accepted' } : await download();
  if (joinedTo && existing && !existing.joinedParentSource) await rememberJoinedParent(deps.runtime.db, source, externalId, joinedTo);
  let joined = 0;
  let failed = 0;
  const companions = await listChatCompanions(deps.runtime.db, source, externalId);
  for (const child of companions) {
    if (seen.has(`${child.source}:${child.externalId}`)) continue;
    try {
      const result = await ingestCatalogAct(deps, child.externalId, child.source, principal, ip, { source, externalId }, seen);
      if (result.created) joined += 1;
      joined += result.joined;
      failed += result.failed;
    } catch {
      failed += 1;
    }
  }
  return { documentId: indexed.documentId, joined, failed, created: !already, status: indexed.status ?? 'accepted' };
}

/** Baixa o PDF de um ato do acervo e enfileira a mesma ingestão do envio avulso. As alterações que ainda não estão no texto entram junto. */
export async function ingestCatalogAct(
  deps: AppDeps,
  externalId: number,
  source: CatalogSource,
  principal: Principal,
  ip: string,
  joinedTo?: { source: CatalogSource; externalId: number },
  seen = new Set<string>(),
) {
  return ingestWithCompanions(deps, externalId, source, principal, ip, joinedTo ?? null, seen, async () => {
    const claimed = await claimReadyAct(deps, externalId, source, principal);
    try {
      const settings = await deps.runtime.settings.get();
      const maxBytes = Math.min(settings.upload.maxBytes, deps.runtime.env.UPLOAD_MAX_BYTES);
      const file = await downloadActPdf(
        { source, externalId, fileKind: claimed.fileKind === 'pdf' || claimed.fileKind === 'legisla' ? claimed.fileKind : null, fileUrl: claimed.fileUrl },
        maxBytes,
      );
      const indexed = await indexCatalogPdf(deps, externalId, source, claimed, file.data, file.etag, undefined, principal, ip, 'Não foi possível baixar o PDF deste ato.', joinedTo ?? null);
      return { documentId: indexed.documentId, status: indexed.status };
    } catch (err) {
      const message = err instanceof AppError ? err.message : 'Não foi possível baixar o PDF deste ato.';
      await markCatalogError(deps.runtime.db, externalId, message, source).catch(() => {});
      if (err instanceof AppError) throw err;
      throw new AppError('PROVIDER_ERROR', message);
    }
  });
}

/** Indexa um ato do acervo com o PDF enviado pelo usuário, quando a fonte não tem o arquivo. */
export async function ingestCatalogUpload(deps: AppDeps, externalId: number, source: CatalogSource, file: ReceivedFile, principal: Principal, ip: string) {
  if (!file.data.subarray(0, 5).toString('latin1').startsWith('%PDF-')) {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE', 'Envie um arquivo PDF.');
  }
  return ingestWithCompanions(deps, externalId, source, principal, ip, null, new Set(), async () => {
    const claimed = await claimReadyAct(deps, externalId, source, principal);
    const indexed = await indexCatalogPdf(deps, externalId, source, claimed, file.data, null, file.fileName, principal, ip, 'Não foi possível indexar o PDF enviado.', null);
    return { documentId: indexed.documentId, status: indexed.status };
  });
}
