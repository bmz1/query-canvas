import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AtSign,
  ChevronDown,
  ChevronRight,
  Eye,
  Key,
  Link2,
  Loader2,
  Play,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import type { A2uiClientAction } from '@chat-with-db/a2ui-catalog';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import type { ConnectionSummary, DiscoveredSchema, QueryPreviewResult, SchemaDiff, SurfaceRecord } from '@/lib/types';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { A2uiDataTable } from './a2ui/A2uiDataTable';
import { A2uiSurfaceView } from './a2ui/A2uiSurfaceRenderer';

export type DrawerTab = 'schema' | 'sql' | 'protocol' | 'canvas';

interface RightDrawerProps {
  open: boolean;
  tab: DrawerTab;
  onTabChange: (tab: DrawerTab) => void;
  onClose: () => void;
  connection: ConnectionSummary | null;
  schema: DiscoveredSchema | null;
  onSchemaUpdated: (schema: DiscoveredSchema) => void;
  onInsertMention: (text: string) => void;
  sqlDraft: string;
  onSqlDraftChange: (sql: string) => void;
  activeSurface: SurfaceRecord | null;
  onAction?: (action: A2uiClientAction) => void;
  onFollowUp?: (prompt: string) => void;
  onTogglePin?: (surface: SurfaceRecord) => void;
  onRefreshSurface?: (surface: SurfaceRecord) => void;
}

export function RightDrawer({
  open,
  tab,
  onTabChange,
  onClose,
  connection,
  schema,
  onSchemaUpdated,
  onInsertMention,
  sqlDraft,
  onSqlDraftChange,
  activeSurface,
  onAction,
  onFollowUp,
  onTogglePin,
  onRefreshSurface,
}: RightDrawerProps) {
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [syncing, setSyncing] = useState(false);
  const [lastDiff, setLastDiff] = useState<SchemaDiff | null>(null);
  const [preview, setPreview] = useState<{ label: string; data: QueryPreviewResult } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [sqlResult, setSqlResult] = useState<QueryPreviewResult | null>(null);
  const [sqlError, setSqlError] = useState<string | null>(null);
  const [sqlRunning, setSqlRunning] = useState(false);

  useEffect(() => {
    if (schema?.objects.length && expanded.size === 0) {
      const orders = schema.objects.find((o) => o.tableName === 'orders') ?? schema.objects[0]!;
      setExpanded(new Set([`${orders.schemaName}.${orders.tableName}`]));
    }
  }, [schema, expanded.size]);

  const filteredObjects = useMemo(() => {
    if (!schema) return [];
    const q = search.trim().toLowerCase();
    if (!q) return schema.objects;
    return schema.objects.filter(
      (o) =>
        `${o.schemaName}.${o.tableName}`.toLowerCase().includes(q) ||
        o.columns.some((c) => c.columnName.toLowerCase().includes(q))
    );
  }, [schema, search]);

  const handleInspectJson = useCallback(() => onTabChange('protocol'), [onTabChange]);
  const handleOpenSqlEditor = useCallback(
    (sql: string) => {
      onSqlDraftChange(sql);
      onTabChange('sql');
    },
    [onSqlDraftChange, onTabChange]
  );

  if (!open) return null;

  const handleSync = async () => {
    if (!connection) return;
    setSyncing(true);
    try {
      const res = await api.syncSchema(connection.id);
      onSchemaUpdated(res.schema);
      setLastDiff(res.diff);
      const changes =
        res.diff.addedObjects.length +
        res.diff.removedObjects.length +
        res.diff.addedColumns.length +
        res.diff.removedColumns.length +
        res.diff.changedColumns.length;
      toast.success(changes === 0 ? 'Schema is up to date' : `Schema synced (${changes} change${changes === 1 ? '' : 's'})`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Schema sync failed');
    } finally {
      setSyncing(false);
    }
  };

  const handlePreview = async (schemaName: string, tableName: string) => {
    if (!connection) return;
    setPreviewLoading(true);
    try {
      const res = await api.previewTable(connection.id, schemaName, tableName);
      setPreview({ label: `${schemaName}.${tableName}`, data: res });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Preview failed');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleRunSql = async () => {
    if (!connection || !sqlDraft.trim()) return;
    setSqlRunning(true);
    setSqlError(null);
    try {
      const res = await api.executeSql(connection.id, sqlDraft);
      setSqlResult(res);
    } catch (err) {
      setSqlError(err instanceof Error ? err.message : 'Query failed');
      setSqlResult(null);
    } finally {
      setSqlRunning(false);
    }
  };

  const isWide = tab === 'canvas';

  return (
    <aside
      className={cn(
        'h-full border-l border-border bg-background flex flex-col shrink-0 transition-all',
        'fixed inset-y-0 right-0 z-40 shadow-2xl lg:static lg:z-auto lg:shadow-none',
        isWide ? 'w-[min(92vw,760px)] lg:w-[48vw] lg:min-w-[420px] lg:max-w-[780px]' : 'w-[min(92vw,340px)]'
      )}
    >
      {/* Minimal single-line header */}
      <div className="h-12 px-3 border-b border-border flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-0.5">
          {(['schema', 'sql', 'protocol', 'canvas'] as DrawerTab[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => onTabChange(t)}
              className={cn(
                'px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer capitalize',
                tab === t
                  ? 'bg-accent text-foreground'
                  : 'text-muted-foreground hover:text-foreground hover:bg-accent/50'
              )}
            >
              {t === 'sql' ? 'SQL' : t === 'protocol' ? 'A2UI' : t}
            </button>
          ))}
        </div>
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close panel">
          <X className="h-4 w-4 text-muted-foreground" />
        </Button>
      </div>

      {/* Content — flat hairline list, zero nested box soup */}
      <div className="flex-1 overflow-y-auto">
        {tab === 'schema' && (
          <div className="flex flex-col">
            {!connection ? (
              <div className="text-xs text-muted-foreground text-center py-12 px-6">
                Connect a PostgreSQL database to explore tables and columns.
              </div>
            ) : (
              <>
                <div className="sticky top-0 z-10 bg-background/95 backdrop-blur-sm px-3 py-2.5 border-b border-border flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <Input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Filter tables…"
                      className="h-7 pl-7 text-xs bg-muted/40 border-transparent focus-visible:border-input"
                    />
                  </div>
                  <Button variant="ghost" size="icon-sm" className="h-7 w-7" onClick={handleSync} disabled={syncing} title="Re-sync schema">
                    <RefreshCw className={cn('h-3.5 w-3.5 text-muted-foreground', syncing && 'animate-spin')} />
                  </Button>
                </div>

                {lastDiff &&
                  lastDiff.addedObjects.length +
                    lastDiff.removedObjects.length +
                    lastDiff.addedColumns.length +
                    lastDiff.removedColumns.length >
                    0 && (
                    <div className="mx-3 mt-2 rounded-lg bg-accent px-3 py-2 text-[11px] text-foreground/85 space-y-0.5">
                      <div className="font-medium">Schema updated</div>
                      {lastDiff.addedObjects.length > 0 && <div>+ {lastDiff.addedObjects.join(', ')}</div>}
                      {lastDiff.removedObjects.length > 0 && <div>- {lastDiff.removedObjects.join(', ')}</div>}
                    </div>
                  )}

                <div className="divide-y divide-border/50">
                  {filteredObjects.map((obj) => {
                    const key = `${obj.schemaName}.${obj.tableName}`;
                    const isOpen = expanded.has(key);
                    return (
                      <div key={key}>
                        <div className="group flex items-center justify-between gap-1 px-3 py-2 hover:bg-accent/50 transition-colors">
                          <button
                            type="button"
                            onClick={() =>
                              setExpanded((prev) => {
                                const next = new Set(prev);
                                if (next.has(key)) next.delete(key);
                                else next.add(key);
                                return next;
                              })
                            }
                            className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
                          >
                            {isOpen ? (
                              <ChevronDown className="h-3.5 w-3.5 text-muted-foreground/70 shrink-0" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/70 shrink-0" />
                            )}
                            <span className="font-mono text-[12px] font-medium text-foreground truncate">
                              {obj.tableName}
                            </span>
                            {obj.objectType !== 'table' && (
                              <span className="text-[10px] text-muted-foreground font-mono shrink-0">
                                {obj.objectType}
                              </span>
                            )}
                          </button>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <span className="text-[10.5px] text-muted-foreground tabular-nums mr-1 group-hover:hidden">
                              {obj.estimatedRows > 0 ? obj.estimatedRows.toLocaleString('en-US') : `${obj.columns.length}c`}
                            </span>
                            <button
                              type="button"
                              onClick={() => onInsertMention(`@${obj.tableName} `)}
                              title={`Mention @${obj.tableName}`}
                              className="hidden group-hover:inline-flex h-6 w-6 items-center justify-center rounded hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                              <AtSign className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePreview(obj.schemaName, obj.tableName)}
                              title="Preview 25 rows"
                              className="hidden group-hover:inline-flex h-6 w-6 items-center justify-center rounded hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                              <Eye className="h-3 w-3" />
                            </button>
                          </div>
                        </div>

                        {isOpen && (
                          <div className="px-3 pb-2.5 pl-8 space-y-1">
                            {obj.columns.map((col) => (
                              <div key={col.columnName} className="flex items-center justify-between gap-2 text-[11px] py-[1px]">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  {col.isPrimaryKey ? (
                                    <Key className="h-2.5 w-2.5 text-amber-500/80 shrink-0" />
                                  ) : col.isForeignKey ? (
                                    <Link2 className="h-2.5 w-2.5 text-sky-500/80 shrink-0" />
                                  ) : (
                                    <span className="w-2.5 shrink-0" />
                                  )}
                                  <span className="font-mono text-foreground/85 truncate">{col.columnName}</span>
                                </div>
                                <span className="font-mono text-[10px] text-muted-foreground/80 shrink-0">
                                  {col.dataType.replace('timestamp with time zone', 'timestamptz')}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {(previewLoading || preview) && (
                  <div className="p-3 border-t border-border space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-mono text-foreground/90">{preview?.label ?? 'Loading…'}</span>
                      <button
                        type="button"
                        onClick={() => setPreview(null)}
                        className="text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                    {previewLoading ? (
                      <div className="h-28 rounded-lg shimmer" />
                    ) : preview ? (
                      <A2uiDataTable
                        columns={preview.data.columns.map((c) => ({
                          key: c.name,
                          label: c.name,
                          format: c.format as 'text' | 'number' | 'currency' | 'date',
                        }))}
                        rows={preview.data.rows}
                        pageSize={8}
                        searchable={false}
                        exportable
                      />
                    ) : null}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {tab === 'sql' && (
          <div className="p-3.5 space-y-3">
            <Textarea
              value={sqlDraft}
              onChange={(e) => onSqlDraftChange(e.target.value)}
              rows={8}
              placeholder="SELECT region, COUNT(*) FROM public.orders GROUP BY 1"
              className="font-mono text-xs leading-relaxed bg-muted/30"
            />
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-muted-foreground">Read-only · max 1,000 rows</span>
              <Button size="sm" onClick={handleRunSql} disabled={sqlRunning || !connection || !sqlDraft.trim()}>
                {sqlRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                Run
              </Button>
            </div>
            {sqlError && (
              <div className="rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive font-mono">
                {sqlError}
              </div>
            )}
            {sqlResult && (
              <A2uiDataTable
                subtitle={`${sqlResult.rowCount} rows · ${sqlResult.executionMs}ms`}
                columns={sqlResult.columns.map((c) => ({
                  key: c.name,
                  label: c.name,
                  format: c.format as 'text' | 'number' | 'currency' | 'date',
                }))}
                rows={sqlResult.rows}
                pageSize={10}
                exportable
              />
            )}
          </div>
        )}

        {tab === 'protocol' && (
          <div className="p-3.5 space-y-3">
            {!activeSurface ? (
              <div className="text-xs text-muted-foreground text-center py-12 px-4">
                Select <strong className="text-foreground">Protocol</strong> on a generated dashboard to inspect its A2UI v1.0 message frames.
              </div>
            ) : (
              <Tabs defaultValue="messages">
                <TabsList className="w-full">
                  <TabsTrigger value="messages" className="flex-1">
                    Frames ({activeSurface.messages.length})
                  </TabsTrigger>
                  <TabsTrigger value="model" className="flex-1">
                    dataModel
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="messages" className="space-y-3 mt-3">
                  {activeSurface.messages.map((msg, i) => {
                    const kind =
                      'createSurface' in msg
                        ? 'createSurface'
                        : 'updateComponents' in msg
                          ? 'updateComponents'
                          : 'updateDataModel' in msg
                            ? 'updateDataModel'
                            : 'deleteSurface';
                    return (
                      <div key={i} className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-mono font-medium text-foreground">{kind}</span>
                          <span className="text-muted-foreground font-mono">v{msg.version}</span>
                        </div>
                        <pre className="rounded-lg bg-muted/50 p-2.5 text-[10.5px] font-mono overflow-x-auto max-h-56 leading-relaxed text-muted-foreground">
                          {JSON.stringify(msg, null, 2)}
                        </pre>
                      </div>
                    );
                  })}
                </TabsContent>
                <TabsContent value="model" className="mt-3">
                  <pre className="rounded-lg bg-muted/50 p-2.5 text-[10.5px] font-mono overflow-x-auto max-h-[68vh] leading-relaxed text-muted-foreground">
                    {JSON.stringify(activeSurface.dataModel, null, 2)}
                  </pre>
                </TabsContent>
              </Tabs>
            )}
          </div>
        )}

        {tab === 'canvas' && (
          <div className="p-4">
            {!activeSurface ? (
              <div className="text-xs text-muted-foreground text-center py-14 px-4">
                Open any A2UI response in <strong className="text-foreground">Canvas</strong> to keep it pinned beside your chat.
              </div>
            ) : (
              <A2uiSurfaceView
                surface={activeSurface}
                compact
                onAction={onAction}
                onFollowUp={onFollowUp}
                onTogglePin={onTogglePin}
                onRefresh={onRefreshSurface}
                onInspectJson={handleInspectJson}
                onOpenSqlEditor={handleOpenSqlEditor}
              />
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
