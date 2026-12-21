import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AtSign,
  ChevronDown,
  ChevronRight,
  Eye,
  Key,
  Link2,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import type {
  ConnectionSummary,
  DiscoveredSchema,
  QueryPreviewResult,
  SchemaDiff,
} from '@/lib/types';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { A2uiDataTable } from '../a2ui/A2uiDataTable';

interface SchemaTabProps {
  connection: ConnectionSummary | null;
  schema: DiscoveredSchema | null;
  onSchemaUpdated: (schema: DiscoveredSchema) => void;
  onInsertMention: (text: string) => void;
}

export function SchemaTab({
  connection,
  schema,
  onSchemaUpdated,
  onInsertMention,
}: SchemaTabProps) {
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [syncing, setSyncing] = useState(false);
  const [lastDiff, setLastDiff] = useState<SchemaDiff | null>(null);
  const [preview, setPreview] = useState<{ label: string; data: QueryPreviewResult } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<string | null>(null);
  const initializedConnectionId = useRef<string | null>(null);

  useEffect(() => {
    const connId = connection?.id ?? null;
    if (!connId || !schema?.objects.length) return;
    if (initializedConnectionId.current === connId) return;
    initializedConnectionId.current = connId;
    const orders = schema.objects.find((o) => o.tableName === 'orders') ?? schema.objects[0]!;
    setExpanded(new Set([`${orders.schemaName}.${orders.tableName}`]));
  }, [connection?.id, schema]);

  const filteredObjects = useMemo(() => {
    if (!schema) return [];
    const q = search.trim().toLowerCase();
    if (!q) return schema.objects;
    return schema.objects.filter(
      (o) =>
        `${o.schemaName}.${o.tableName}`.toLowerCase().includes(q) ||
        o.columns.some((c) => c.columnName.toLowerCase().includes(q)),
    );
  }, [schema, search]);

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
      toast.success(
        changes === 0
          ? 'Schema is up to date'
          : `Schema synced (${changes} change${changes === 1 ? '' : 's'})`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Schema sync failed');
    } finally {
      setSyncing(false);
    }
  };

  const handlePreview = async (schemaName: string, tableName: string) => {
    if (!connection) return;
    const target = `${schemaName}.${tableName}`;
    if (!previewLoading && previewTarget === target && preview) {
      setPreview(null);
      setPreviewTarget(null);
      return;
    }
    setPreviewTarget(target);
    setPreviewLoading(true);
    try {
      const res = await api.previewTable(connection.id, schemaName, tableName);
      setPreview({ label: target, data: res });
    } catch (err) {
      setPreviewTarget(null);
      toast.error(err instanceof Error ? err.message : 'Preview failed');
    } finally {
      setPreviewLoading(false);
    }
  };

  if (!connection) {
    return (
      <div className="text-xs text-muted-foreground text-center py-12 px-6">
        Connect a PostgreSQL or ClickHouse database to explore tables and columns.
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="shrink-0 bg-background/95 backdrop-blur-sm px-3 py-2.5 border-b border-border flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter tables…"
            className="h-7 pl-7 text-xs bg-muted/40 border-transparent focus-visible:border-input"
          />
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          className="h-7 w-7"
          onClick={handleSync}
          disabled={syncing}
          title="Re-sync schema"
        >
          <RefreshCw
            className={cn('h-3.5 w-3.5 text-muted-foreground', syncing && 'animate-spin')}
          />
        </Button>
      </div>

      {lastDiff &&
        lastDiff.addedObjects.length +
          lastDiff.removedObjects.length +
          lastDiff.addedColumns.length +
          lastDiff.removedColumns.length >
          0 && (
          <div className="shrink-0 mx-3 mt-2 rounded-lg bg-accent px-3 py-2 text-[11px] text-foreground/85 space-y-0.5">
            <div className="font-medium">Schema updated</div>
            {lastDiff.addedObjects.length > 0 && <div>+ {lastDiff.addedObjects.join(', ')}</div>}
            {lastDiff.removedObjects.length > 0 && (
              <div>- {lastDiff.removedObjects.join(', ')}</div>
            )}
          </div>
        )}

      <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-border/50">
        {filteredObjects.map((obj) => {
          const key = `${obj.schemaName}.${obj.tableName}`;
          const isOpen = expanded.has(key);
          const isPreviewActive = previewTarget === key && (previewLoading || preview !== null);
          const isPreviewLoadingHere = previewLoading && previewTarget === key;
          return (
            <div key={key}>
              <div className="group flex items-center justify-between gap-1 px-3 py-2 hover:bg-accent/50 transition-colors">
                <button
                  type="button"
                  aria-expanded={isOpen}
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
                  <span className="text-[10.5px] text-muted-foreground tabular-nums mr-1">
                    {obj.estimatedRows > 0
                      ? obj.estimatedRows.toLocaleString('en-US')
                      : `${obj.columns.length}c`}
                  </span>
                  <button
                    type="button"
                    onClick={() => onInsertMention(`@${obj.tableName} `)}
                    title={`Mention @${obj.tableName}`}
                    aria-label={`Mention ${obj.tableName}`}
                    className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground/70 hover:text-foreground hover:bg-accent cursor-pointer transition-colors"
                  >
                    <AtSign className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePreview(obj.schemaName, obj.tableName)}
                    disabled={isPreviewLoadingHere}
                    title={isPreviewActive ? `Hide ${obj.tableName} preview` : 'Preview 25 rows'}
                    aria-label={`Preview ${obj.tableName}`}
                    aria-pressed={isPreviewActive}
                    className={cn(
                      'inline-flex h-6 w-6 items-center justify-center rounded cursor-pointer transition-colors',
                      isPreviewActive
                        ? 'bg-accent text-foreground'
                        : 'text-muted-foreground/70 hover:text-foreground hover:bg-accent',
                    )}
                  >
                    {isPreviewLoadingHere ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Eye className="h-3 w-3" />
                    )}
                  </button>
                </div>
              </div>

              {isOpen && (
                <div className="px-3 pb-2.5 pl-8 space-y-1">
                  {obj.columns.map((col) => (
                    <div
                      key={col.columnName}
                      className="flex items-center justify-between gap-2 text-[11px] py-[1px]"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        {(() => {
                          if (col.isPrimaryKey)
                            return <Key className="h-2.5 w-2.5 text-amber-500/80 shrink-0" />;
                          if (col.isForeignKey)
                            return <Link2 className="h-2.5 w-2.5 text-sky-500/80 shrink-0" />;
                          return <span className="w-2.5 shrink-0" />;
                        })()}
                        <span className="font-mono text-foreground/85 truncate">
                          {col.columnName}
                        </span>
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
        <div className="shrink-0 max-h-[50%] overflow-y-auto p-3 border-t border-border bg-background space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-mono text-foreground/90">
              {previewLoading && previewTarget ? `Loading ${previewTarget}…` : preview?.label}
            </span>
            <button
              type="button"
              onClick={() => {
                setPreview(null);
                setPreviewTarget(null);
              }}
              className="text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
            >
              Dismiss
            </button>
          </div>
          {previewLoading && <div className="h-28 rounded-lg shimmer" />}
          {!previewLoading && preview && (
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
          )}
        </div>
      )}
    </div>
  );
}
