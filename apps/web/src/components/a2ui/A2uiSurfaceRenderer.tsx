import { memo, useMemo, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import {
  A2UI_PROTOCOL_VERSION,
  deriveResultComponents,
  evaluateCondition,
  resolveDynamic,
  resolvePointer,
  type A2uiActionSpec,
  type A2uiClientAction,
  type A2uiComponent,
} from '@chat-with-db/a2ui-catalog';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';
import type { SurfaceRecord } from '@/lib/types';
import { A2uiChart } from './A2uiChart';
import type { EditableChartType } from './ChartControls';
import { A2uiDataTable } from './A2uiDataTable';
import { SqlInspectorCard } from './SqlHighlighter';
import { A2uiSurfaceSkeleton, SurfaceToolbar } from './SurfaceToolbar';
import {
  deriveEffectiveDataModel,
  type CrossFilterSelection,
  type GalleryDateRange,
} from './data-model';
import { renderAnalyticalNode } from './render-analytical-nodes';
import { renderDisplayNode, type NodeRenderContext } from './render-display-nodes';
import { renderInteractiveNode } from './render-interactive-nodes';

export { A2uiSurfaceSkeleton };

interface A2uiSurfaceViewProps {
  surface: SurfaceRecord;
  compact?: boolean;
  globalDateRange?: GalleryDateRange;
  onAction?: (action: A2uiClientAction) => void;
  onFollowUp?: (prompt: string) => void;
  onOpenInCanvas?: (surface: SurfaceRecord) => void;
  onTogglePin?: (surface: SurfaceRecord) => void;
  onRefresh?: (surface: SurfaceRecord) => void;
  onInspectJson?: (surface: SurfaceRecord) => void;
  onOpenSqlEditor?: (sql: string) => void;
  onUpdateChartSpec?: (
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
  isRefreshing?: boolean;
}

const GAP_CLASSES: Record<string, string> = {
  none: 'gap-0',
  xs: 'gap-1.5',
  sm: 'gap-2.5',
  md: 'gap-4',
  lg: 'gap-6',
};

function areSurfacePropsEqual(prev: A2uiSurfaceViewProps, next: A2uiSurfaceViewProps): boolean {
  const a = prev.surface;
  const b = next.surface;
  return (
    a.surfaceId === b.surfaceId &&
    a.rootId === b.rootId &&
    a.title === b.title &&
    a.sqlText === b.sqlText &&
    a.isPinned === b.isPinned &&
    a.components === b.components &&
    a.dataModel === b.dataModel &&
    prev.compact === next.compact &&
    prev.globalDateRange === next.globalDateRange &&
    prev.isRefreshing === next.isRefreshing &&
    prev.onAction === next.onAction &&
    prev.onFollowUp === next.onFollowUp &&
    prev.onOpenInCanvas === next.onOpenInCanvas &&
    prev.onTogglePin === next.onTogglePin &&
    prev.onRefresh === next.onRefresh &&
    prev.onInspectJson === next.onInspectJson &&
    prev.onOpenSqlEditor === next.onOpenSqlEditor &&
    prev.onUpdateChartSpec === next.onUpdateChartSpec
  );
}

export const A2uiSurfaceView = memo(function A2uiSurfaceView({
  surface,
  compact = false,
  globalDateRange = 'all',
  onAction,
  onFollowUp,
  onOpenInCanvas,
  onTogglePin,
  onRefresh,
  onInspectJson,
  onOpenSqlEditor,
  onUpdateChartSpec,
  isRefreshing,
}: A2uiSurfaceViewProps) {
  const [localPatch, setLocalPatch] = useState<Record<string, unknown>>({});

  const dataModel = useMemo(
    () =>
      deriveEffectiveDataModel(surface.dataModel, localPatch, globalDateRange, surface.components),
    [surface.dataModel, localPatch, globalDateRange, surface.components],
  );
  const activeSelection = resolvePointer(dataModel, '/filters/selection') as
    | CrossFilterSelection
    | null
    | undefined;

  const byId = useMemo(() => {
    const map = new Map<string, A2uiComponent>();
    const query = dataModel.query as Parameters<typeof deriveResultComponents>[1] | undefined;
    const components =
      query && Array.isArray(query.rows)
        ? deriveResultComponents(surface.components, query)
        : surface.components;
    for (const c of components) map.set(c.id, c);
    return map;
  }, [surface.components, dataModel]);

  if (surface.components.length === 0) {
    return <A2uiSurfaceSkeleton />;
  }

  const dispatchAction = (
    sourceComponentId: string,
    spec: A2uiActionSpec,
    extraContext?: Record<string, unknown>,
  ) => {
    if (spec.prompt && onFollowUp) {
      onFollowUp(spec.prompt);
      return;
    }
    onAction?.({
      version: A2UI_PROTOCOL_VERSION,
      action: {
        surfaceId: surface.surfaceId,
        name: spec.name,
        sourceComponentId,
        context: { ...spec.context, ...extraContext },
      },
    });
  };

  const updateLocalPath = (path: string, value: unknown) => {
    setLocalPatch((prev) => ({ ...prev, [path]: value }));
  };

  const renderNode = (id: string, depth = 0): React.ReactNode => {
    if (depth > 16) return null;
    const node = byId.get(id);
    if (!node) return null;
    if (!evaluateCondition(node.visible, dataModel)) return null;

    switch (node.component) {
      case 'Column':
        return (
          <div key={node.id} className={cn('flex flex-col min-w-0', GAP_CLASSES[node.gap ?? 'md'])}>
            {node.children.map((cid) => renderNode(cid, depth + 1))}
          </div>
        );

      case 'Row':
        return (
          <div
            key={node.id}
            className={cn(
              'flex flex-row min-w-0',
              GAP_CLASSES[node.gap ?? 'sm'],
              node.wrap && 'flex-wrap',
              node.align === 'center' && 'items-center',
              node.align === 'end' && 'items-end',
              node.justify === 'between' && 'justify-between',
              node.justify === 'center' && 'justify-center',
              node.justify === 'end' && 'justify-end',
            )}
          >
            {node.children.map((cid) => renderNode(cid, depth + 1))}
          </div>
        );

      case 'Grid': {
        let colsClass = 'grid-cols-1 md:grid-cols-2';
        switch (node.columns) {
          case 4:
            colsClass = 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4';
            break;
          case 3:
            colsClass = 'grid-cols-1 md:grid-cols-3';
            break;
          case 1:
            colsClass = 'grid-cols-1';
            break;
        }
        return (
          <div
            key={node.id}
            className={cn('grid min-w-0', colsClass, GAP_CLASSES[node.gap ?? 'md'])}
          >
            {node.children.map((cid) => renderNode(cid, depth + 1))}
          </div>
        );
      }

      case 'Card': {
        const title = resolveDynamic(node.title, dataModel);
        const subtitle = resolveDynamic(node.subtitle, dataModel);
        const badge = resolveDynamic(node.badge, dataModel);
        return (
          <Card key={node.id}>
            {(title || subtitle || badge) && (
              <CardHeader className="flex-row items-start justify-between gap-2 pb-2">
                <div>
                  {title && <CardTitle>{title}</CardTitle>}
                  {subtitle && <CardDescription className="mt-1">{subtitle}</CardDescription>}
                </div>
                {badge && <Badge variant="secondary">{badge}</Badge>}
              </CardHeader>
            )}
            <CardContent className="space-y-3">
              {node.children.map((cid) => renderNode(cid, depth + 1))}
            </CardContent>
          </Card>
        );
      }

      case 'Tabs':
        return (
          <Tabs
            key={node.id}
            defaultValue={node.defaultTabId ?? node.tabs[0]?.id}
            className="w-full"
          >
            <TabsList>
              {node.tabs.map((tab) => (
                <TabsTrigger key={tab.id} value={tab.id}>
                  {tab.label}
                </TabsTrigger>
              ))}
            </TabsList>
            {node.tabs.map((tab) => (
              <TabsContent key={tab.id} value={tab.id}>
                {renderNode(tab.childId, depth + 1)}
              </TabsContent>
            ))}
          </Tabs>
        );

      case 'Chart': {
        const rows =
          (resolvePointer(dataModel, node.dataPath) as Record<string, unknown>[] | undefined) ?? [];
        const chartControls = resolvePointer(dataModel, `/meta/chartControls/${node.id}`) as
          | { topN?: number | null; asTable?: boolean }
          | undefined;
        return (
          <A2uiChart
            key={node.id}
            chartType={node.chartType}
            title={resolveDynamic(node.title, dataModel)}
            subtitle={resolveDynamic(node.subtitle, dataModel)}
            rows={rows}
            xKey={node.xKey}
            series={node.series}
            xFormat={node.xFormat}
            yFormat={node.yFormat}
            height={compact ? Math.min(node.height ?? 280, 260) : (node.height ?? 300)}
            showLegend={node.showLegend}
            showGrid={node.showGrid}
            clickAction={node.clickAction}
            initialTopN={chartControls?.topN ?? null}
            initialAsTable={Boolean(chartControls?.asTable)}
            onCrossFilter={(column, value) => {
              const prev = resolvePointer(dataModel, '/filters/selection') as
                | CrossFilterSelection
                | null
                | undefined;
              const isSame = prev && prev.column === column && prev.value === value;
              updateLocalPath('/filters/selection', isSame ? null : { column, value });
            }}
            onUpdateSpec={
              onUpdateChartSpec
                ? (patch) => onUpdateChartSpec(surface.surfaceId, node.id, patch)
                : undefined
            }
            onAction={(spec, payload) => dispatchAction(node.id, spec, payload)}
          />
        );
      }

      case 'DataTable': {
        const rows =
          (resolvePointer(dataModel, node.dataPath) as Record<string, unknown>[] | undefined) ?? [];
        return (
          <A2uiDataTable
            key={node.id}
            title={resolveDynamic(node.title, dataModel)}
            subtitle={resolveDynamic(node.subtitle, dataModel)}
            columns={node.columns}
            rows={rows}
            pageSize={compact ? 8 : (node.pageSize ?? 10)}
            searchable={node.searchable ?? true}
            exportable={node.exportable ?? true}
            rowClickAction={node.rowClickAction}
            onAction={(spec, payload) => dispatchAction(node.id, spec, payload)}
          />
        );
      }

      case 'SqlInspector':
        return (
          <SqlInspectorCard
            key={node.id}
            title={node.title}
            sql={resolveDynamic(node.sql, dataModel) ?? surface.sqlText ?? ''}
            executionMs={resolveDynamic(node.executionMs, dataModel)}
            rowCount={resolveDynamic(node.rowCount, dataModel)}
            truncated={resolveDynamic(node.truncated, dataModel)}
            stats={
              resolvePointer(dataModel, '/query/stats') as
                | { rowsRead?: number; bytesRead?: number; elapsedSec?: number }
                | undefined
            }
            tables={
              node.tables ?? (resolvePointer(dataModel, '/meta/tables') as string[] | undefined)
            }
            defaultOpen={node.defaultOpen}
            onOpenInEditor={onOpenSqlEditor}
          />
        );

      default: {
        const ctx: NodeRenderContext = {
          dataModel,
          compact,
          depth,
          renderNode,
          dispatchAction,
          updateLocalPath,
          onFollowUp,
        };
        return (
          renderDisplayNode(node, ctx) ??
          renderInteractiveNode(node, ctx) ??
          renderAnalyticalNode(node, ctx) ??
          null
        );
      }
    }
  };

  return (
    <div className="space-y-2.5">
      <SurfaceToolbar
        surface={surface}
        privacyMode={resolvePointer(dataModel, '/meta/privacyMode') as string | undefined}
        isRefreshing={isRefreshing}
        onOpenSqlEditor={onOpenSqlEditor}
        onRefresh={onRefresh}
        onTogglePin={onTogglePin}
        onInspectJson={onInspectJson}
        onOpenInCanvas={onOpenInCanvas}
      />
      {activeSelection && (
        <div className="flex flex-wrap items-center gap-2 px-1">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/10 border border-indigo-500/25 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
            <span className="opacity-70">{activeSelection.column}:</span>
            <span>{activeSelection.value}</span>
            <button
              type="button"
              onClick={() => updateLocalPath('/filters/selection', null)}
              className="hover:opacity-100 opacity-70 cursor-pointer"
              aria-label="Clear cross-filter"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
          {onAction && resolvePointer(dataModel, '/meta/privacyMode') === 'sample_rows' && (
            <button
              type="button"
              onClick={() =>
                dispatchAction(
                  'root',
                  { name: 'drill_down' },
                  {
                    dimension: activeSelection.column,
                    value: activeSelection.value,
                  },
                )
              }
              className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <Sparkles className="h-3 w-3 text-indigo-500" />
              Drill down with AI
            </button>
          )}
        </div>
      )}
      {renderNode(surface.rootId || 'root')}
    </div>
  );
}, areSurfacePropsEqual);
