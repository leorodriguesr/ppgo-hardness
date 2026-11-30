import { loadEnv } from '@rag/config';
import {
  catalogActLinks,
  catalogActs,
  confirmCatalogRevocation,
  createDatabase,
  detachCatalogDocument,
  documentPages,
  documentVersions,
  documents,
  hardDeleteDocument,
  listAlterationStates,
  saveSiteAct,
  settleIndexedParent,
  type Database,
} from '@rag/database';
import { applyIncorporationProof, buildActLinks, catalogSyncReactions, parseWpPost, type ActRelationInput, type IncorporationText } from '@rag/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

const PARENT = 99101;
const CHILD = 99102;
const SITE = 99103;
const REVOKER = 99104;
const TARGET = 99105;

class Rollback extends Error {}

const env = loadEnv();
const handle = createDatabase(env.DATABASE_URL, { max: 1, applicationName: 'rag-catalog-flow' });

afterAll(async () => {
  await handle.close();
});

function relation(externalId: number, documentNumber: string, description: string): ActRelationInput {
  return {
    source: 'legisla',
    externalId,
    documentType: 'portaria',
    documentNumber,
    description,
    revokedBy: null,
    fileKind: 'legisla',
    validityStatus: 'vigente',
  };
}

async function storeDocument(db: Database, documentNumber: string, description: string, page: string) {
  const [doc] = await db
    .insert(documents)
    .values({
      title: `Portaria nº ${documentNumber}`,
      documentType: 'portaria',
      documentNumber,
      validityStatus: 'vigente',
      accessLevel: 'interno',
      description,
      createdBy: 'catalog-flow',
    })
    .returning({ id: documents.id });
  const [version] = await db
    .insert(documentVersions)
    .values({
      documentId: doc!.id,
      versionNumber: 1,
      fileName: `${documentNumber}.pdf`,
      storageKey: `catalog-flow/${documentNumber}/${doc!.id}`,
      format: 'pdf',
      mimeType: 'application/pdf',
      sizeBytes: page.length,
      sha256: `${documentNumber}${doc!.id}`.replace(/-/g, '').padEnd(64, 'a').slice(0, 64),
      status: 'completed',
      isCurrent: true,
      createdBy: 'catalog-flow',
    })
    .returning({ id: documentVersions.id });
  await db.update(documents).set({ currentVersionId: version!.id }).where(eq(documents.id, doc!.id));
  await db.insert(documentPages).values({ versionId: version!.id, pageNumber: 1, text: page, charCount: page.length });
  return { documentId: doc!.id, versionId: version!.id };
}

async function catalogAct(db: Database, externalId: number, documentNumber: string, description: string, documentId: string | null, joinedTo?: number) {
  await db.insert(catalogActs).values({
    source: 'legisla',
    externalId,
    title: `Portaria nº ${documentNumber}`,
    documentType: 'portaria',
    documentNumber,
    validityStatus: 'vigente',
    accessLevel: 'interno',
    description,
    status: documentId ? 'ingerido' : 'pendente',
    documentId,
    fileKind: 'legisla',
    joinedParentSource: joinedTo ? 'legisla' : null,
    joinedParentExternalId: joinedTo ?? null,
  });
}

async function rememberLinks(db: Database, links: ReturnType<typeof buildActLinks>) {
  await db.insert(catalogActLinks).values(
    links.map((link) => ({
      parentSource: link.parentSource,
      parentExternalId: link.parentExternalId,
      childSource: link.childSource,
      childExternalId: link.childExternalId,
      kind: link.kind,
      incorporated: link.incorporated,
      origin: link.origin,
    })),
  );
}

describe('fluxo da portaria nova até a revogação', () => {
  it('entra junto, sai quando a pai consolida, sai por revogação do site e espera confirmação quando a revogação está só na ementa', async () => {
    const parentNumber = `${PARENT}/2099`;
    const childNumber = `${CHILD}/2099`;
    const childEmenta = `Altera a Portaria nº ${PARENT}, de 1 de janeiro de 2099.`;
    const openParent = 'RESOLVE: Art. 1º A visita exige cadastro. Art. 2º Esta portaria entra em vigor.';
    const consolidated = `${openParent} Redação dada pela Portaria nº ${CHILD}, de 2 de fevereiro de 2099.`;
    const parentAct = relation(PARENT, parentNumber, 'Institui a visita.');
    const childAct = relation(CHILD, childNumber, childEmenta);

    try {
      await handle.db.transaction(async (tx) => {
        const parentFile = await storeDocument(tx, parentNumber, parentAct.description!, openParent);
        await catalogAct(tx, PARENT, parentNumber, parentAct.description!, parentFile.documentId);
        await catalogAct(tx, CHILD, childNumber, childEmenta, null);
        const openText = new Map<string, IncorporationText>([[`legisla:${PARENT}`, { pages: [{ page: 1, text: openParent }] }]]);
        const openLinks = applyIncorporationProof(buildActLinks([parentAct, childAct]), [parentAct, childAct], openText);
        expect(openLinks).toEqual([expect.objectContaining({ childExternalId: CHILD, kind: 'alteracao', incorporated: false })]);
        await rememberLinks(tx, openLinks);
        const discovered = (await listAlterationStates(tx)).filter((link) => link.childExternalId === CHILD);
        expect(catalogSyncReactions([], discovered, '2099-01-02').companions).toEqual([
          { source: 'legisla', externalId: CHILD, joinedTo: { source: 'legisla', externalId: PARENT } },
        ]);

        const childFile = await storeDocument(tx, childNumber, childEmenta, 'Art. 1º A visita exige cadastro.');
        await tx
          .update(catalogActs)
          .set({ status: 'ingerido', documentId: childFile.documentId, joinedParentSource: 'legisla', joinedParentExternalId: PARENT })
          .where(and(eq(catalogActs.source, 'legisla'), eq(catalogActs.externalId, CHILD)));
        await tx.update(documentPages).set({ text: consolidated, charCount: consolidated.length }).where(eq(documentPages.versionId, parentFile.versionId));
        const leaving = await settleIndexedParent(tx, parentFile.documentId);
        expect(leaving).toEqual([childFile.documentId]);
        await detachCatalogDocument(tx, childFile.documentId);
        await hardDeleteDocument(tx, childFile.documentId);
        const [childAfter] = await tx.select().from(catalogActs).where(and(eq(catalogActs.source, 'legisla'), eq(catalogActs.externalId, CHILD)));
        expect(childAfter?.documentId).toBeNull();
        expect(childAfter?.status).toBe('pendente');
        const [linkAfter] = await tx.select().from(catalogActLinks).where(eq(catalogActLinks.childExternalId, CHILD));
        expect(linkAfter?.incorporated).toBe(true);

        const siteFile = await storeDocument(tx, `${SITE}/2099`, 'Designa fiscais.', 'Art. 1º Ficam designados os fiscais.');
        await catalogAct(tx, SITE, `${SITE}/2099`, 'Designa fiscais.', siteFile.documentId);
        await tx.update(catalogActs).set({ source: 'site', wpPostId: SITE, fileKind: 'pdf' }).where(eq(catalogActs.externalId, SITE));
        const revokedPage = parseWpPost({
          id: SITE,
          link: 'https://www.policiapenal.go.gov.br/ato-99103.html',
          modified: '2099-04-04T00:00:00',
          title: `Portaria nº ${SITE}, de 04 de abril de 2099`,
          categories: ['Portarias'],
          html: '<p>( REVOGADO PELA PORTARIA Nº 12, DE 02 DE FEVEREIRO DE 2026 ) Designa os fiscais do contrato.</p>',
        });
        const saved = await saveSiteAct(tx, revokedPage, 'hash-revogado');
        expect(saved.revoked).toBe(true);
        const [siteDocument] = await tx.select({ validityStatus: documents.validityStatus }).from(documents).where(eq(documents.id, siteFile.documentId));
        expect(siteDocument?.validityStatus).toBe('revogado');

        const revokerEmenta = `Revoga a Portaria nº ${TARGET}, de 5 de maio de 2099.`;
        await catalogAct(tx, REVOKER, `${REVOKER}/2099`, revokerEmenta, null);
        await catalogAct(tx, TARGET, `${TARGET}/2099`, 'Institui o cadastro de visitantes.', null);
        const revocation = buildActLinks([relation(REVOKER, `${REVOKER}/2099`, revokerEmenta), relation(TARGET, `${TARGET}/2099`, 'Institui o cadastro de visitantes.')]);
        expect(revocation).toEqual([expect.objectContaining({ parentExternalId: REVOKER, childExternalId: TARGET, kind: 'revogacao', origin: 'ementa' })]);
        await rememberLinks(tx, revocation);
        const [beforeConfirm] = await tx.select({ validityStatus: catalogActs.validityStatus }).from(catalogActs).where(eq(catalogActs.externalId, TARGET));
        expect(beforeConfirm?.validityStatus).toBe('vigente');
        expect(await confirmCatalogRevocation(tx, TARGET)).toBe(true);
        const [afterConfirm] = await tx.select().from(catalogActs).where(eq(catalogActs.externalId, TARGET));
        expect(afterConfirm?.validityStatus).toBe('revogado');
        expect(afterConfirm?.revokedBy).toBe(`Portaria nº ${REVOKER}/2099`);

        throw new Rollback();
      });
    } catch (err) {
      if (!(err instanceof Rollback)) throw err;
    }
  });
});
