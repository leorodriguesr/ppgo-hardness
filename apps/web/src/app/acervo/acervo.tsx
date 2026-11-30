'use client';

import {
  CATALOG_STATUSES,
  actReference,
  shortActName,
  type CatalogActDto,
  type CatalogListDto,
  type CatalogRelationAct,
  type CatalogRelationsDto,
  type CatalogStatus,
  type CatalogSyncDto,
  type DocumentDetailDto,
  type DocumentVersionDto,
  type ValidityStatus,
} from '@rag/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronLeft, ChevronRight, FileText, Loader2, RefreshCw, Search, Upload } from 'lucide-react';
import { Switch, Tooltip } from 'radix-ui';
import Link from 'next/link';
import { useDeferredValue, useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { fileUrl } from '@/components/chat/source-panel';
import { isProcessing, ProcessingStatus } from '@/components/documents/badges';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Alert, EmptyState, Input, Skeleton } from '@/components/ui/primitives';
import { api, errorMessage, uploadWithProgress } from '@/lib/api';
import { useMe } from '@/lib/hooks';
import { cn, formatDate, formatDateTime } from '@/lib/utils';

const PAGE_SIZE = 20;
const COLS = 'md:grid-cols-[minmax(0,1fr)_6.5rem_10.5rem_12.5rem]';
const ROW = `grid grid-cols-1 gap-1 border-b border-border/80 py-3 md:items-start md:gap-0 md:py-0 ${COLS}`;

type Indexable = {
  origin: 'catalog' | 'upload';
  source: 'legisla' | 'site' | null;
  externalId: number | null;
  fileKind: 'legisla' | 'pdf' | null;
  status: CatalogStatus;
  documentId: string | null;
  validityStatus: ValidityStatus;
  title: string;
  incorporatedInto: string | null;
  followsParent: string | null;
  companionCount: number;
  joinedCount: number;
  errorMessage?: string | null;
  currentVersion?: DocumentVersionDto | null;
};

function SituationMark({ status, revokedBy }: { status: ValidityStatus; revokedBy?: string | null }) {
  const label = status === 'vigente' ? 'Em vigor' : status === 'revogado' ? 'Revogada' : status === 'substituido' ? 'Substituída' : 'Expirada';
  const tone = status === 'vigente' ? 'text-success' : status === 'revogado' ? 'text-destructive' : 'text-warning';
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium', tone)} title={status === 'revogado' && revokedBy ? `Revogada por ${revokedBy}` : undefined}>
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
      {label}
    </span>
  );
}

function legislaPdfUrl(externalId: number): string {
  return `https://legisla.casacivil.go.gov.br/api/v1/pesquisa/atos_infralegais/${externalId}/pdf`;
}

/** PDF da portaria: arquivo já indexado ou, na falta dele, o original na fonte. */
function ordinancePdfHref(act: Pick<CatalogActDto, 'documentId' | 'currentVersion' | 'fileKind' | 'fileUrl' | 'source' | 'externalId'>): string | null {
  if (act.documentId && act.currentVersion) return fileUrl(act.documentId, act.currentVersion.id, act.currentVersion.format === 'pdf');
  if (act.fileKind === 'pdf' && act.fileUrl) return act.fileUrl;
  if (act.externalId != null && (act.source === 'legisla' || act.fileKind === 'legisla')) return legislaPdfUrl(act.externalId);
  return null;
}

function relationLabel(act: CatalogActDto): string | null {
  const parts: string[] = [];
  if (act.amendments > 0) parts.push(act.amendments === 1 ? '1 alteração' : `${act.amendments} alterações`);
  if (act.revocations > 0) parts.push(act.revocations === 1 ? '1 revogação' : `${act.revocations} revogações`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

function withNumber(prefix: string, number: string | null, fallback: string): string {
  return number ? `${prefix} ${number}` : fallback;
}

function pendingRevocation(child: CatalogRelationAct): boolean {
  return child.linkKind === 'revogacao' && child.validityStatus !== 'revogado';
}

function childPlace(child: CatalogRelationAct, parentNumber: string | null): string {
  if (child.validityStatus === 'revogado' || pendingRevocation(child)) return '';
  if (child.incorporated) return withNumber('No texto da', parentNumber, 'No texto');
  if (child.documentId) return 'No chat';
  if (child.linkKind === 'alteracao') return withNumber('Entra com a', parentNumber, 'Entra com a portaria');
  return '';
}

function syncLabel(iso: string): string {
  const date = new Date(iso);
  const time = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' }).format(date);
  return date.toDateString() === new Date().toDateString() ? `Sincronizado às ${time}` : `Sincronizado em ${formatDateTime(iso)}`;
}

function SyncButton({ pending, syncedAt, onSync }: { pending: boolean; syncedAt: string | null; onSync: () => void }) {
  const button = (
    <Button type="button" size="sm" variant="outline" className="size-8 px-0" disabled={pending} onClick={onSync} aria-label="Sincronizar">
      <RefreshCw className={pending ? 'animate-spin' : undefined} />
    </Button>
  );
  if (!syncedAt) return button;
  return (
    <Tooltip.Provider delayDuration={200}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>{button}</Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content side="top" sideOffset={6} className="z-50 rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md">
            {syncLabel(syncedAt)}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}

function CatalogEntry({ act, admin, actions }: { act: CatalogActDto; admin: boolean; actions: (target: Indexable) => ReactNode }) {
  const hits = act.searchHits.join('|');
  const [open, setOpen] = useState(act.searchHits.length > 0);
  useEffect(() => {
    if (act.searchHits.length > 0) setOpen(true);
  }, [hits, act.searchHits.length]);
  const [confirming, setConfirming] = useState(false);
  const queryClient = useQueryClient();
  const confirmRevocation = useMutation({
    mutationFn: () => api(`/catalog/${act.externalId}/revoke?source=${act.source ?? 'legisla'}`, { method: 'POST' }),
    onSuccess: () => {
      toast.success('Revogação confirmada. O ato sai das respostas.');
      setConfirming(false);
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const summary = relationLabel(act);
  const name = shortActName(act);
  const related = useQuery({
    queryKey: ['catalog-links', act.source, act.externalId],
    queryFn: () => api<CatalogRelationsDto>(`/catalog/links?source=${act.source}&externalId=${act.externalId}`),
    enabled: open && act.source != null && act.externalId != null,
  });
  const expanded = Boolean(summary && open);
  const branchOpen = open && (related.isLoading || related.isError || related.data);
  return (
    <div className={cn(expanded && 'border-b border-border/80')}>
      <div role="row" className={cn(ROW, 'hover:bg-accent/60', expanded && 'border-b-0 bg-accent/40')} data-testid="document-row">
        <div role="cell" className="min-w-0 md:px-3 md:py-2.5">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              {act.documentId ? (
                <Link href={`/acervo/${act.documentId}`} className="font-medium text-foreground hover:underline" title={act.title}>
                  {name}
                </Link>
              ) : (
                <p className="font-medium" title={act.title}>
                  {name}
                </p>
              )}
              {act.description && <Ementa text={act.description} />}
              {!act.isActive && <p className="text-xs text-muted-foreground">Desativado</p>}
              {summary && (
                <button
                  type="button"
                  className="mt-1.5 inline-flex items-center gap-1.5 rounded-md border border-primary/30 bg-background px-2 py-1 text-xs font-medium text-primary shadow-xs hover:bg-accent"
                  aria-expanded={open}
                  onClick={() => setOpen((value) => !value)}
                >
                  <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} />
                  {open ? 'Ocultar' : 'Ver'} {summary}
                </button>
              )}
            </div>
            <OrdinancePdfLink act={act} />
          </div>
        </div>
        <div className="flex items-center gap-3 text-xs text-muted-foreground md:contents">
          <div role="cell" className="whitespace-nowrap md:px-3 md:py-2.5 md:text-sm md:text-foreground">
            {act.publicationDate ? formatDate(act.publicationDate) : ''}
          </div>
          <div role="cell" className="md:px-3 md:py-2.5">
            <div className="flex flex-col items-start gap-1">
              <SituationMark status={act.validityStatus} revokedBy={act.revokedBy} />
              {act.revocationClaim && admin && (
                <button
                  type="button"
                  className="text-left text-xs text-destructive hover:underline"
                  title={`${act.revocationClaim} diz revogar este ato`}
                  onClick={() => setConfirming(true)}
                >
                  Revogação a confirmar
                </button>
              )}
            </div>
          </div>
          <div role="cell" className="ml-auto md:ml-0 md:px-3 md:py-2.5 md:text-right">
            {actions(act)}
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={(next) => !next && setConfirming(false)}
        title="Confirmar revogação"
        description={`${act.revocationClaim ?? 'Outra portaria'} diz revogar ${act.title}. Isso só consta na ementa, então o ato só sai das respostas se você confirmar.`}
        confirmLabel="Confirmar revogação"
        destructive
        pending={confirmRevocation.isPending}
        onConfirm={() => confirmRevocation.mutate()}
      />
      {branchOpen && (
        <div className="border-t border-primary/15 bg-card">
          {related.isLoading && <BranchNote>Carregando…</BranchNote>}
          {related.isError && <BranchNote className="text-destructive">{errorMessage(related.error)}</BranchNote>}
          {related.data && (
            <ChildBranch children={related.data.children} parentNumber={act.documentNumber} parentTitle={act.title} admin={admin} hits={new Set(act.searchHits)} />
          )}
        </div>
      )}
    </div>
  );
}

type BranchTone = 'alteracao' | 'revogada' | 'citada';

const BRANCH_TONE: Record<BranchTone, { line: string; node: string; chip: string; dot: string }> = {
  alteracao: {
    line: 'bg-primary/45',
    node: 'bg-primary',
    chip: 'bg-primary/10 text-primary',
    dot: 'bg-primary',
  },
  revogada: {
    line: 'bg-destructive/40',
    node: 'bg-destructive',
    chip: 'bg-destructive/10 text-destructive',
    dot: 'bg-destructive',
  },
  citada: {
    line: 'bg-warning/80',
    node: 'bg-warning',
    chip: 'bg-warning/20 text-foreground',
    dot: 'bg-warning',
  },
};

function BranchNote({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('py-2.5 pr-3 pl-10 text-xs text-muted-foreground', className)}>{children}</div>;
}

function BranchRail({ last = false, tone }: { last?: boolean; tone: BranchTone }) {
  const mark = BRANCH_TONE[tone];
  return (
    <>
      <span aria-hidden className={cn('absolute left-3 w-0.5', mark.line, last ? 'top-0 h-[calc(50%+1px)]' : 'inset-y-0')} />
      <span aria-hidden className={cn('absolute top-1/2 left-2.5 size-1.5 -translate-y-1/2 rounded-full ring-2 ring-card', mark.node)} />
    </>
  );
}

function ChildBranch({
  children,
  parentNumber,
  parentTitle,
  admin,
  hits,
}: {
  children: CatalogRelationAct[];
  parentNumber: string | null;
  parentTitle: string;
  admin: boolean;
  hits: Set<string>;
}) {
  if (children.length === 0) return <BranchNote>Nenhum ato vinculado.</BranchNote>;
  const groups: { kind: BranchTone; label: string; items: CatalogRelationAct[] }[] = [
    { kind: 'alteracao', label: 'Alterações', items: children.filter((child) => child.linkKind !== 'revogacao') },
    { kind: 'revogada', label: 'Revogadas por esta', items: children.filter((child) => child.linkKind === 'revogacao' && child.validityStatus === 'revogado') },
    { kind: 'citada', label: 'Revogação citada', items: children.filter((child) => pendingRevocation(child)) },
  ];
  const visible = groups.filter((group) => group.items.length > 0);
  const last = visible.at(-1)?.items.at(-1);
  return (
    <div className="py-1">
      {visible.map((group) => {
        const mark = BRANCH_TONE[group.kind];
        return (
          <div key={group.kind}>
            <div className="relative flex items-center py-1.5 pr-3 pl-9">
              <span aria-hidden className={cn('absolute inset-y-0 left-3 w-0.5', mark.line)} />
              <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium tracking-wide', mark.chip)}>
                <span aria-hidden className={cn('size-1.5 rounded-full', mark.dot)} />
                {group.label}
                <span className="tabular-nums opacity-70">{group.items.length}</span>
              </span>
            </div>
            {group.items.map((child) => (
              <ChildBranchRow
                key={`${child.linkKind}-${child.source}-${child.externalId}`}
                child={child}
                parentNumber={parentNumber}
                parentTitle={parentTitle}
                admin={admin}
                highlighted={hits.has(`${child.source}:${child.externalId}`)}
                last={child === last}
                tone={group.kind}
              />
            ))}
          </div>
        );
      })}
    </div>
  );
}

function ChildBranchRow({
  child,
  parentNumber,
  parentTitle,
  admin,
  highlighted,
  last,
  tone,
}: {
  child: CatalogRelationAct;
  parentNumber: string | null;
  parentTitle: string;
  admin: boolean;
  highlighted: boolean;
  last: boolean;
  tone: BranchTone;
}) {
  const pdf = ordinancePdfHref({ ...child, currentVersion: null });
  const name = shortActName({ title: child.title, documentNumber: child.documentNumber });
  const place = childPlace(child, parentNumber);
  const titleClass = cn('font-medium text-foreground hover:text-primary', highlighted && 'font-semibold text-primary');
  return (
    <div role="row" className={cn(ROW, 'border-b-0 transition-colors', highlighted ? 'bg-primary/10 hover:bg-primary/15' : 'hover:bg-accent/55')}>
      <div role="cell" className="relative min-w-0 md:px-3 md:py-2">
        <BranchRail last={last} tone={tone} />
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1 pl-5">
            {child.documentId ? (
              <Link href={`/acervo/${child.documentId}`} className={cn(titleClass, 'hover:underline')} title={child.title}>
                {name}
              </Link>
            ) : (
              <span className={titleClass} title={child.title}>
                {name}
              </span>
            )}
          </div>
          {pdf && (
            <Button asChild variant="ghost" size="icon-sm" className="text-primary/70 hover:bg-primary/10 hover:text-primary">
              <a href={pdf} target="_blank" rel="noopener noreferrer" aria-label={`Abrir PDF de ${child.title}`}>
                <FileText />
              </a>
            </Button>
          )}
        </div>
      </div>
      <div className="flex items-center gap-3 pl-10 text-xs text-muted-foreground md:contents">
        <div role="cell" className="whitespace-nowrap md:px-3 md:py-2 md:text-sm md:text-foreground">
          {child.publicationDate ? formatDate(child.publicationDate) : ''}
        </div>
        <div role="cell" className="md:px-3 md:py-2">
          <div className="flex flex-col items-start gap-1">
            <SituationMark status={child.validityStatus} />
            {pendingRevocation(child) &&
              (admin ? (
                <RevocationClaim source={child.source} externalId={child.externalId} claim={parentTitle} childTitle={child.title} />
              ) : (
                <span className="text-xs text-muted-foreground">Citada na ementa</span>
              ))}
          </div>
        </div>
        <div role="cell" className="ml-auto md:ml-0 md:px-3 md:py-2 md:text-right">
          {place ? <PlaceChip text={place} /> : null}
        </div>
      </div>
    </div>
  );
}

function RevocationClaim({ source, externalId, claim, childTitle }: { source: 'legisla' | 'site'; externalId: number; claim: string; childTitle: string }) {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const confirm = useMutation({
    mutationFn: () => api(`/catalog/${externalId}/revoke?source=${source}`, { method: 'POST' }),
    onSuccess: () => {
      toast.success('Revogação confirmada. O ato sai das respostas.');
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
      void queryClient.invalidateQueries({ queryKey: ['catalog-links'] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  return (
    <>
      <button type="button" className="text-left text-xs text-destructive hover:underline" onClick={() => setOpen(true)}>
        Revogação a confirmar
      </button>
      <ConfirmDialog
        open={open}
        onOpenChange={(next) => !next && setOpen(false)}
        title="Confirmar revogação"
        description={`${claim} diz revogar ${childTitle}. Isso só consta na ementa, então o ato só sai das respostas se você confirmar.`}
        confirmLabel="Confirmar revogação"
        destructive
        pending={confirm.isPending}
        onConfirm={() => confirm.mutate()}
      />
    </>
  );
}

function IngestProgress({ version }: { version: DocumentVersionDto | null }) {
  if (version && isProcessing(version)) return <ProcessingStatus version={version} compact live={false} className="max-w-none" />;
  return (
    <div className="w-36">
      <div className="mb-1 flex items-center justify-end gap-1.5 text-xs">
        <Loader2 className="size-3 shrink-0 animate-spin" />
        <span>Baixando</span>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-muted" aria-label="Baixando o PDF">
        <div className="h-full w-1/3 animate-pulse rounded-full bg-foreground" />
      </div>
    </div>
  );
}

function Ementa({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [overflow, setOverflow] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setOverflow(el.scrollHeight - el.clientHeight > 1);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text]);
  return (
    <Tooltip.Provider delayDuration={300}>
      <Tooltip.Root open={overflow && open} onOpenChange={setOpen}>
        <Tooltip.Trigger asChild>
          <p ref={ref} className={cn('line-clamp-1 text-xs text-muted-foreground', overflow && 'cursor-help')}>
            {text}
          </p>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side="bottom"
            align="start"
            sideOffset={6}
            className="z-50 max-h-60 max-w-md overflow-y-auto rounded-lg border bg-popover px-3 py-2.5 text-xs leading-relaxed text-popover-foreground shadow-lg"
          >
            {text}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}

function ChatSwitch({ checked, disabled, label, onCheckedChange }: { checked: boolean; disabled: boolean; label: string; onCheckedChange: (on: boolean) => void }) {
  return (
    <Switch.Root
      checked={checked}
      disabled={disabled}
      onCheckedChange={onCheckedChange}
      aria-label={label}
      className="relative h-5 w-9 shrink-0 rounded-full bg-input transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=checked]:bg-primary disabled:cursor-not-allowed disabled:opacity-40"
    >
      <Switch.Thumb className="block size-4 translate-x-0.5 rounded-full bg-background shadow-sm transition-transform data-[state=checked]:translate-x-4" />
    </Switch.Root>
  );
}

function OrdinancePdfLink({ act }: { act: CatalogActDto }) {
  const href = ordinancePdfHref(act);
  if (!href) return null;
  return (
    <Button asChild variant="ghost" size="icon-sm" className="text-muted-foreground">
      <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`Abrir PDF de ${act.title}`}>
        <FileText />
      </a>
    </Button>
  );
}

function PlaceText({ text }: { text: string }) {
  return <p className="max-w-52 text-right text-xs text-muted-foreground">{text}</p>;
}

function PlaceChip({ text }: { text: string }) {
  return <span className="inline-flex max-w-52 rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium leading-4 text-secondary-foreground">{text}</span>;
}

function StatCard({ label, value, tone }: { label: string; value: number; tone?: 'destructive' }) {
  return (
    <div className="flex h-9 items-center gap-2 rounded-md border bg-card px-3">
      <span className={cn('font-mono text-sm font-semibold tabular-nums', tone === 'destructive' && 'text-destructive')}>{value.toLocaleString('pt-BR')}</span>
      <span className="text-xs text-muted-foreground">{label}</span>
    </div>
  );
}

export function AcervoPanel() {
  const { can } = useMe();
  const admin = can('admin');
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const q = useDeferredValue(search.trim());
  const [page, setPage] = useState(1);
  const [tracking, setTracking] = useState<{ externalId: number; documentId: string | null } | null>(null);
  const [detachTarget, setDetachTarget] = useState<{ id: string; title: string; companions: number } | null>(null);
  const [joinTarget, setJoinTarget] = useState<Indexable | null>(null);
  const joinLinks = useQuery({
    queryKey: ['catalog-links', joinTarget?.source, joinTarget?.externalId],
    queryFn: () => api<CatalogRelationsDto>(`/catalog/links?source=${joinTarget?.source}&externalId=${joinTarget?.externalId}`),
    enabled: joinTarget?.source != null && joinTarget.externalId != null,
  });
  const companionNames = (joinLinks.data?.children ?? [])
    .filter((child) => child.linkKind === 'alteracao' && !child.incorporated && child.validityStatus !== 'revogado')
    .map((child) => child.title);
  const fileRef = useRef<HTMLInputElement>(null);

  const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (q) params.set('q', q);

  const list = useQuery({
    queryKey: ['catalog', params.toString()],
    queryFn: () => api<CatalogListDto>(`/catalog?${params}`),
    placeholderData: keepPreviousData,
    refetchInterval: (query) => {
      if (tracking?.documentId) return false;
      const items = query.state.data?.items ?? [];
      const busy = items.some((act) => act.status === 'baixando' || (act.status === 'ingerido' && isProcessing(act.currentVersion)));
      return busy ? 4000 : false;
    },
  });

  const trackedDoc = useQuery({
    queryKey: ['document', tracking?.documentId],
    queryFn: () => api<DocumentDetailDto>(`/documents/${tracking!.documentId}`),
    enabled: Boolean(tracking?.documentId),
    refetchInterval: (query) => {
      const version = query.state.data?.currentVersion;
      return !version || isProcessing(version) ? 1000 : false;
    },
  });

  const syncState = useQuery({
    queryKey: ['catalog-sync'],
    queryFn: () => api<CatalogSyncDto>('/catalog/sync'),
    enabled: admin,
  });

  const syncNow = useMutation({
    mutationFn: () => api<{ queued: boolean }>('/catalog/sync', { method: 'POST' }),
    onSuccess: (result) => {
      toast.success(result.queued ? 'Sincronização iniciada.' : 'Já existe uma sincronização em andamento.');
      void queryClient.invalidateQueries({ queryKey: ['catalog-sync'] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const ingest = useMutation({
    mutationFn: (act: { externalId: number; source: 'legisla' | 'site' }) =>
      api<{ documentId: string; joined: number; failed: number }>(`/catalog/${act.externalId}/ingest?source=${act.source}`, { method: 'POST' }),
    onMutate: (act) => setTracking({ externalId: act.externalId, documentId: null }),
    onSuccess: (result, act) => {
      setTracking({ externalId: act.externalId, documentId: result.documentId });
      if (result.failed > 0) toast.warning(`${result.failed === 1 ? '1 alteração não entrou' : `${result.failed} alterações não entraram`} no chat.`);
      else if (result.joined > 0) toast.success(`Entrou no chat com ${result.joined === 1 ? '1 alteração' : `${result.joined} alterações`}.`);
    },
    onError: (err) => {
      toast.error(errorMessage(err));
      setTracking(null);
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
    },
  });

  const uploadPdf = useMutation({
    mutationFn: ({ externalId, source, file }: { externalId: number; source: 'legisla' | 'site'; file: File }) => {
      const form = new FormData();
      form.append('file', file);
      return uploadWithProgress<{ documentId: string }>(`/catalog/${externalId}/file?source=${source}`, form, () => {});
    },
    onMutate: ({ externalId }) => setTracking({ externalId, documentId: null }),
    onSuccess: (result, { externalId }) => {
      setTracking({ externalId, documentId: result.documentId });
    },
    onError: (err) => {
      toast.error(errorMessage(err));
      setTracking(null);
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
    },
  });

  const detach = useMutation({
    mutationFn: (documentId: string) => api(`/documents/${documentId}/detach`, { method: 'POST' }),
    onSuccess: () => {
      toast.success('Removido do chat. O ato continua na lista.');
      setDetachTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const catalogRefresh = useRef<string | null>(null);
  useEffect(() => {
    if (!tracking?.documentId || !trackedDoc.data?.currentVersion || isProcessing(trackedDoc.data.currentVersion)) return;
    if (catalogRefresh.current !== tracking.documentId) {
      catalogRefresh.current = tracking.documentId;
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
    }
    const listed = list.data?.items.find((item) => item.externalId === tracking.externalId);
    if (listed?.status === 'erro' || listed?.documentId) setTracking(null);
  }, [trackedDoc.data, tracking, list.data, queryClient]);

  const renderActions = (act: Indexable) => {
    const trackedHere = tracking?.externalId === act.externalId;
    const liveVersion = trackedHere ? (trackedDoc.data?.currentVersion ?? act.currentVersion) : act.currentVersion;
    const downloading = trackedHere && !liveVersion;
    const busy = act.origin === 'catalog' && (downloading || act.status === 'baixando' || isProcessing(liveVersion));
    const source = act.source ?? 'legisla';
    const canDownload = act.fileKind === 'pdf' || act.fileKind === 'legisla' || (source === 'legisla' && act.fileKind == null);
    const canIngest =
      act.validityStatus !== 'revogado' &&
      act.origin === 'catalog' &&
      act.externalId !== null &&
      admin &&
      (act.status === 'pendente' || act.status === 'erro' || (act.status === 'ingerido' && !act.documentId));
    const inChat = Boolean(act.documentId);
    const failed = liveVersion?.status === 'error' || act.status === 'erro';
    const contained = act.incorporatedInto ? withNumber('No texto da', actReference(act.incorporatedInto), 'No texto') : null;
    const follows = act.followsParent ? withNumber('Entra com a', actReference(act.followsParent), 'Entra com a portaria') : null;
    const place = contained ?? follows;
    const canToggle = admin && !place && (inChat || (canIngest && canDownload));
    const label = busy ? `Entrando no chat: ${act.title}` : inChat ? `No chat: ${act.title}` : `Fora do chat: ${act.title}`;
    if (!admin) return inChat ? <PlaceText text="No chat" /> : null;
    return (
      <div className="flex flex-col items-end gap-1">
        {place ? (
          <PlaceText text={place} />
        ) : (
          <ChatSwitch
            checked={(inChat || busy || trackedHere) && !failed}
            disabled={!canToggle || busy || detach.isPending}
            label={label}
            onCheckedChange={(on) => {
              if (on) {
                if (act.externalId === null) return;
                if (act.companionCount > 0) setJoinTarget(act);
                else ingest.mutate({ externalId: act.externalId, source });
                return;
              }
              if (act.documentId) setDetachTarget({ id: act.documentId, title: act.title, companions: act.joinedCount });
            }}
          />
        )}
        {!inChat && canIngest && !place && act.status === 'erro' && (
          <button
            type="button"
            className="text-xs hover:underline disabled:opacity-50"
            disabled={busy}
            onClick={() => {
              if (!fileRef.current || act.externalId === null) return;
              fileRef.current.dataset.externalId = String(act.externalId);
              fileRef.current.dataset.source = source;
              fileRef.current.click();
            }}
          >
            Enviar PDF
          </button>
        )}
        {act.errorMessage && act.status !== 'pendente' && !isProcessing(liveVersion) && <p className="max-w-52 text-right text-xs text-destructive">{act.errorMessage}</p>}
        {busy && <IngestProgress version={liveVersion ?? null} />}
      </div>
    );
  };

  const counts = list.data?.counts;
  const totalActs = counts ? CATALOG_STATUSES.reduce((sum, key) => sum + counts[key], 0) : null;
  const total = list.data?.total ?? 0;
  const from = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const to = Math.min(page * PAGE_SIZE, total);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Acervo</h1>
        {admin && (
          <div className="flex flex-wrap items-center gap-2">
            <SyncButton pending={syncNow.isPending} syncedAt={syncState.data?.lastSuccessAt ?? null} onSync={() => syncNow.mutate()} />
            <Button asChild size="sm">
              <Link href="/acervo/enviar">
                <Upload /> Enviar documentos
              </Link>
            </Button>
          </div>
        )}
      </div>
      {syncState.data?.lastError && <Alert variant="destructive">Última sincronização: {syncState.data.lastError}</Alert>}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Buscar por número, título ou ementa"
            className="pl-8"
            aria-label="Buscar no acervo"
          />
        </div>
        {counts && totalActs !== null && (
          <div className="flex shrink-0 flex-wrap gap-2">
            <StatCard label="Todos" value={totalActs} />
            <StatCard label="No chat" value={counts.ingerido} />
            {counts.erro > 0 && <StatCard label="Falhas" value={counts.erro} tone="destructive" />}
          </div>
        )}
      </div>

      {list.isError && <Alert variant="destructive">{errorMessage(list.error)}</Alert>}
      <input
        ref={fileRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        aria-label="PDF do ato"
        onChange={(e) => {
          const file = e.target.files?.[0];
          const externalId = Number(e.currentTarget.dataset.externalId);
          e.target.value = '';
          const source = e.currentTarget.dataset.source === 'site' ? 'site' : 'legisla';
          if (file && Number.isInteger(externalId) && externalId > 0) uploadPdf.mutate({ externalId, source, file });
        }}
      />

      <div role="table" className="overflow-hidden rounded-lg border bg-card text-sm shadow-xs">
        <div role="row" className={cn('hidden border-b bg-muted/60 text-xs text-muted-foreground md:grid', COLS)}>
          <div role="columnheader" className="px-3 py-2 font-medium">
            Ato
          </div>
          <div role="columnheader" className="px-3 py-2 font-medium">
            Data
          </div>
          <div role="columnheader" className="px-3 py-2 font-medium">
            Situação
          </div>
          <div role="columnheader" className="px-3 py-2 text-right font-medium">
            Chat
          </div>
        </div>
        {list.isLoading &&
          [1, 2, 3, 4].map((i) => (
            <div key={i} className="border-b px-3 py-2">
              <Skeleton className="h-6" />
            </div>
          ))}
        {list.data?.items.map((act) => (
          <CatalogEntry key={`${act.origin}-${act.externalId ?? act.documentId}`} act={act} admin={admin} actions={renderActions} />
        ))}
        {list.data?.items.length === 0 && (
          <EmptyState icon={<FileText />} title="Nenhum ato encontrado" className="m-4">
            {q ? 'Ajuste a busca.' : 'O acervo ainda não foi carregado.'}
          </EmptyState>
        )}
      </div>

      <ConfirmDialog
        open={detachTarget !== null}
        onOpenChange={(open) => !open && setDetachTarget(null)}
        title="Remover do chat?"
        description={
          detachTarget
            ? `${detachTarget.title} sai das respostas.${detachTarget.companions > 0 ? ` ${detachTarget.companions === 1 ? '1 alteração que entrou com ela também sai' : `${detachTarget.companions} alterações que entraram com ela também saem`}.` : ''} O ato permanece na lista e só volta ao chat se estiver em vigor.`
            : ''
        }
        confirmLabel="Remover do chat"
        pending={detach.isPending}
        onConfirm={() => detachTarget && detach.mutate(detachTarget.id)}
      />

      <ConfirmDialog
        open={joinTarget !== null}
        onOpenChange={(open) => !open && setJoinTarget(null)}
        title="Incluir no chat?"
        description={
          joinTarget
            ? `${joinTarget.title} entra com ${joinTarget.companionCount === 1 ? '1 alteração que ainda não está' : `${joinTarget.companionCount} alterações que ainda não estão`} no texto dela.`
            : ''
        }
        details={
          companionNames.length > 0 ? (
            <ul className="list-disc space-y-1 pl-4 text-sm">
              {companionNames.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          ) : null
        }
        confirmLabel="Incluir"
        pending={ingest.isPending}
        onConfirm={() => {
          if (!joinTarget?.externalId || !joinTarget.source) return;
          ingest.mutate({ externalId: joinTarget.externalId, source: joinTarget.source });
          setJoinTarget(null);
        }}
      />

      {list.data && total > 0 && (
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="text-muted-foreground tabular-nums">
            {from}–{to} de {total}
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="icon-sm" onClick={() => setPage((p) => p - 1)} disabled={page <= 1} aria-label="Página anterior">
              <ChevronLeft />
            </Button>
            <Button variant="outline" size="icon-sm" onClick={() => setPage((p) => p + 1)} disabled={page >= totalPages} aria-label="Próxima página">
              <ChevronRight />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
