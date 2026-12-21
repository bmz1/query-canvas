import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Columns2,
  GripVertical,
  LayoutGrid,
  PanelsTopLeft,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  X,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { GalleryLayout, SurfaceRecord } from '@/lib/types';
import { cn, formatRelativeTime } from '@/lib/utils';
import { A2uiSurfaceView } from '../a2ui/A2uiSurfaceRenderer';
import type { EditableChartType } from '../a2ui/ChartControls';
import type { GalleryDateRange } from '../a2ui/data-model';

const DATE_RANGES: Array<{ value: GalleryDateRange; label: string }> = [
  { value: 'all', label: 'All time' },
  { value: '30d', label: '30d' },
  { value: '90d', label: '90d' },
  { value: '12m', label: '12m' },
  { value: 'ytd', label: 'YTD' },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface ChartGalleryViewProps {
  artifacts: SurfaceRecord[];
  layout: GalleryLayout;
  onLayoutChange: (next: GalleryLayout) => void;
  refreshingSurfaceIds: Set<string>;
  isRefreshingAll: boolean;
  onRefresh: (surface: SurfaceRecord) => void;
  onRefreshAll: (targets: SurfaceRecord[]) => void;
  onTogglePin: (surface: SurfaceRecord) => void;
  onOpenThread: (conversationId: string) => void;
  onOpenSqlEditor: (sql: string, connectionId?: string) => void;
  onInspectJson: (surface: SurfaceRecord) => void;
  onOpenInCanvas: (surface: SurfaceRecord) => void;
  onUpdateChartSpec: (
    surfaceId: string,
    componentId: string,
    patch: {
      chartType?: EditableChartType;
      title?: string;
      showLegend?: boolean;
      topN?: number | null;
      asTable?: boolean;
    },
  ) => void;
  onBackToChat: () => void;
}

export function ChartGalleryView({
  artifacts,
  layout,
  onLayoutChange,
  refreshingSurfaceIds,
  isRefreshingAll,
  onRefresh,
  onRefreshAll,
  onTogglePin,
  onOpenThread,
  onOpenSqlEditor,
  onInspectJson,
  onOpenInCanvas,
  onUpdateChartSpec,
  onBackToChat,
}: ChartGalleryViewProps) {
  const [selectedDbId, setSelectedDbId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const databases = useMemo(() => {
    const map = new Map<string, { id: string; name: string; color: string; count: number }>();
    for (const art of artifacts) {
      const id = art.connectionId ?? 'unknown';
      const existing = map.get(id);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(id, {
          id,
          name: art.connectionName ?? 'Database',
          color: art.connectionColor ?? '#6366f1',
          count: 1,
        });
      }
    }
    return Array.from(map.values());
  }, [artifacts]);

  const orderedArtifacts = useMemo(() => {
    const orderIdx = new Map(layout.order.map((id, i) => [id, i]));
    return [...artifacts].sort((a, b) => {
      const ia = orderIdx.get(a.surfaceId) ?? Number.MAX_SAFE_INTEGER;
      const ib = orderIdx.get(b.surfaceId) ?? Number.MAX_SAFE_INTEGER;
      return ia - ib;
    });
  }, [artifacts, layout.order]);

  const filteredArtifacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orderedArtifacts.filter((art) => {
      if (selectedDbId !== 'all' && (art.connectionId ?? 'unknown') !== selectedDbId) {
        return false;
      }
      if (!q) return true;
      const haystack = [art.title, art.connectionName, art.sqlText].filter(Boolean).join(' ');
      return haystack.toLowerCase().includes(q);
    });
  }, [orderedArtifacts, selectedDbId, searchQuery]);

  const refreshableTargets = useMemo(
    () => filteredArtifacts.filter((a) => Boolean(a.sqlText)),
    [filteredArtifacts],
  );

  const hasActiveFilters = selectedDbId !== 'all' || searchQuery.trim().length > 0;
  const isCanvasMode = layout.viewMode === 'canvas';

  const handleDropOnCard = (targetId: string) => {
    if (!draggedId || draggedId === targetId) {
      setDraggedId(null);
      setDragOverId(null);
      return;
    }
    const baseOrder = orderedArtifacts.map((a) => a.surfaceId);
    const fromIdx = baseOrder.indexOf(draggedId);
    const toIdx = baseOrder.indexOf(targetId);
    if (fromIdx >= 0 && toIdx >= 0) {
      const nextOrder = [...baseOrder];
      const [moved] = nextOrder.splice(fromIdx, 1);
      nextOrder.splice(toIdx, 0, moved!);
      onLayoutChange({ ...layout, order: nextOrder });
    }
    setDraggedId(null);
    setDragOverId(null);
  };

  const toggleSpan = (surfaceId: string) => {
    const current = layout.spans[surfaceId] ?? 1;
    onLayoutChange({
      ...layout,
      spans: { ...layout.spans, [surfaceId]: current === 2 ? 1 : 2 },
    });
  };

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-[1440px] mx-auto px-5 sm:px-8 py-6 space-y-5">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-semibold tracking-tight text-foreground">
                Chart Gallery
              </h1>
              <Badge variant="secondary" className="text-[11px] tabular-nums">
                {artifacts.length} saved
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              Saved charts and dashboards across all conversations · Live SQL refresh, zero LLM
              tokens
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap sm:flex-nowrap">
            {/* Grid / Bento Canvas mode switch */}
            <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-[11px] font-medium shrink-0">
              <button
                type="button"
                onClick={() => onLayoutChange({ ...layout, viewMode: 'grid' })}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors cursor-pointer',
                  !isCanvasMode
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <LayoutGrid className="h-3 w-3" />
                Grid
              </button>
              <button
                type="button"
                onClick={() => onLayoutChange({ ...layout, viewMode: 'canvas' })}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-2 py-1 transition-colors cursor-pointer',
                  isCanvasMode
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <PanelsTopLeft className="h-3 w-3" />
                Canvas
              </button>
            </div>

            <div className="relative">
              <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter charts…"
                aria-label="Filter saved charts"
                className="h-8 w-44 sm:w-52 rounded-lg border border-border bg-background pl-8 pr-7 text-xs text-foreground placeholder:text-muted-foreground outline-none focus:ring-1 focus:ring-ring"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                  aria-label="Clear filter"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 text-xs shrink-0 whitespace-nowrap"
              disabled={refreshableTargets.length === 0 || isRefreshingAll}
              onClick={() => onRefreshAll(refreshableTargets)}
            >
              <RefreshCw className={cn('h-3.5 w-3.5', isRefreshingAll && 'animate-spin')} />
              Refresh all
            </Button>
          </div>
        </div>

        {/* Filter Bar: Databases + Global Date Range */}
        {artifacts.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedDbId('all')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer border',
                  selectedDbId === 'all'
                    ? 'bg-foreground text-background border-foreground'
                    : 'bg-background text-muted-foreground border-border hover:text-foreground hover:bg-accent/60',
                )}
              >
                All databases
                <span className="tabular-nums opacity-70">{artifacts.length}</span>
              </button>
              {databases.map((db) => (
                <button
                  key={db.id}
                  type="button"
                  onClick={() => setSelectedDbId(db.id)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer border',
                    selectedDbId === db.id
                      ? 'bg-foreground text-background border-foreground'
                      : 'bg-background text-muted-foreground border-border hover:text-foreground hover:bg-accent/60',
                  )}
                >
                  <span
                    className="h-2 w-2 rounded-full shrink-0"
                    style={{ backgroundColor: db.color }}
                  />
                  <span>{db.name}</span>
                  <span className="tabular-nums opacity-70">{db.count}</span>
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <div className="inline-flex items-center rounded-lg border border-border bg-muted/30 p-0.5 text-[11px]">
                {DATE_RANGES.map((dr) => (
                  <button
                    key={dr.value}
                    type="button"
                    onClick={() => onLayoutChange({ ...layout, dateRange: dr.value })}
                    className={cn(
                      'px-2 py-0.5 rounded-md transition-colors cursor-pointer font-medium',
                      layout.dateRange === dr.value
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {dr.label}
                  </button>
                ))}
              </div>
              {isCanvasMode &&
                (layout.order.length > 0 || Object.keys(layout.spans).length > 0) && (
                  <Button
                    variant="ghost"
                    size="xs"
                    className="h-7 px-2 text-[11px]"
                    onClick={() => onLayoutChange({ ...layout, order: [], spans: {} })}
                    title="Reset card order & widths"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset
                  </Button>
                )}
            </div>
          </div>
        )}

        {/* Content Grid / Bento Canvas / Empty States */}
        {artifacts.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-card/30 px-6 py-20 text-center space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
              <LayoutGrid className="h-5 w-5" />
            </div>
            <div className="space-y-1.5 max-w-md mx-auto">
              <h2 className="text-sm font-medium text-foreground">No saved charts yet</h2>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Click <strong className="text-foreground">Save</strong> on any generated chart or
                dashboard in a conversation to collect it here and refresh it live from your
                database.
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={onBackToChat}>
              Back to chat
            </Button>
          </div>
        ) : filteredArtifacts.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-card/30 px-6 py-16 text-center space-y-3">
            <p className="text-sm font-medium text-foreground">No matching charts</p>
            <p className="text-xs text-muted-foreground">
              Try a different search term or database filter.
            </p>
            {hasActiveFilters && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setSelectedDbId('all');
                  setSearchQuery('');
                }}
              >
                Clear filters
              </Button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            {filteredArtifacts.map((art) => {
              const span = isCanvasMode ? (layout.spans[art.surfaceId] ?? 1) : 1;
              const qStats = (
                art.dataModel?.query as
                  | { stats?: { rowsRead?: number; bytesRead?: number } }
                  | undefined
              )?.stats;
              return (
                <article
                  key={art.surfaceId}
                  draggable={isCanvasMode}
                  onDragStart={() => setDraggedId(art.surfaceId)}
                  onDragOver={(e) => {
                    if (!isCanvasMode) return;
                    e.preventDefault();
                    setDragOverId(art.surfaceId);
                  }}
                  onDragLeave={() => setDragOverId(null)}
                  onDrop={() => handleDropOnCard(art.surfaceId)}
                  onDragEnd={() => {
                    setDraggedId(null);
                    setDragOverId(null);
                  }}
                  className={cn(
                    'rounded-2xl border border-border/80 bg-card/40 p-4 flex flex-col gap-3 min-w-0 transition-all',
                    span === 2 && 'xl:col-span-2',
                    draggedId === art.surfaceId && 'opacity-50',
                    dragOverId === art.surfaceId &&
                      draggedId !== art.surfaceId &&
                      'ring-2 ring-indigo-500/60',
                  )}
                >
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-border/60">
                    <div className="flex items-center gap-2 min-w-0 text-[11.5px] text-muted-foreground">
                      {isCanvasMode && (
                        <GripVertical className="h-3.5 w-3.5 text-muted-foreground/60 cursor-grab shrink-0" />
                      )}
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: art.connectionColor ?? '#6366f1' }}
                      />
                      <span className="font-medium text-foreground/85 truncate">
                        {art.connectionName ?? 'Database'}
                      </span>
                      <span className="opacity-40">·</span>
                      <span className="truncate">{formatRelativeTime(art.updatedAt)}</span>
                      {qStats?.rowsRead !== undefined && (
                        <span className="hidden sm:inline font-mono text-[10px] px-1.5 py-0.5 rounded bg-muted/70 text-muted-foreground shrink-0">
                          {qStats.rowsRead.toLocaleString('en-US')} read
                          {qStats.bytesRead !== undefined
                            ? ` · ${formatBytes(qStats.bytesRead)}`
                            : ''}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {isCanvasMode && (
                        <Button
                          variant="ghost"
                          size="xs"
                          className="h-6 px-1.5 text-[11px] text-muted-foreground hover:text-foreground hidden xl:inline-flex"
                          onClick={() => toggleSpan(art.surfaceId)}
                          title={span === 2 ? 'Half width' : 'Full width'}
                        >
                          {span === 2 ? (
                            <Columns2 className="h-3 w-3" />
                          ) : (
                            <Square className="h-3 w-3" />
                          )}
                        </Button>
                      )}
                      {art.conversationId && (
                        <Button
                          variant="ghost"
                          size="xs"
                          className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                          onClick={() => onOpenThread(art.conversationId!)}
                        >
                          Open thread
                          <ArrowUpRight className="h-3 w-3" />
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="min-w-0">
                    <A2uiSurfaceView
                      surface={art}
                      compact={span === 1}
                      globalDateRange={layout.dateRange}
                      isRefreshing={refreshingSurfaceIds.has(art.surfaceId)}
                      onRefresh={onRefresh}
                      onTogglePin={onTogglePin}
                      onOpenSqlEditor={
                        art.sqlText ? (sql) => onOpenSqlEditor(sql, art.connectionId) : undefined
                      }
                      onInspectJson={onInspectJson}
                      onOpenInCanvas={onOpenInCanvas}
                      onUpdateChartSpec={onUpdateChartSpec}
                    />
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
