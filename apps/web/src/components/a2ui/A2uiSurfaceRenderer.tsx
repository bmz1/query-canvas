import { memo, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Braces,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Info,
  Maximize2,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import { Line, LineChart, ResponsiveContainer } from 'recharts';
import {
  formatValue,
  resolveDynamic,
  resolvePointer,
  setPointer,
  type A2uiActionSpec,
  type A2uiClientAction,
  type A2uiComponent,
} from '@chat-with-db/a2ui-catalog';
import { A2UI_PROTOCOL_VERSION } from '@chat-with-db/a2ui-catalog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Separator, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/primitives';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
  Checkbox,
  Progress,
  RadioGroup,
  RadioGroupItem,
  Slider,
} from '@/components/ui/extended';
import { cn } from '@/lib/utils';
import type { SurfaceRecord } from '@/lib/types';
import { A2uiChart } from './A2uiChart';
import { A2uiDataTable } from './A2uiDataTable';
import { SqlInspectorCard } from './SqlHighlighter';

interface A2uiSurfaceViewProps {
  surface: SurfaceRecord;
  compact?: boolean;
  onAction?: (action: A2uiClientAction) => void;
  onFollowUp?: (prompt: string) => void;
  onOpenInCanvas?: (surface: SurfaceRecord) => void;
  onTogglePin?: (surface: SurfaceRecord) => void;
  onRefresh?: (surface: SurfaceRecord) => void;
  onInspectJson?: (surface: SurfaceRecord) => void;
  onOpenSqlEditor?: (sql: string) => void;
  isRefreshing?: boolean;
}

const GAP_CLASSES: Record<string, string> = {
  none: 'gap-0',
  xs: 'gap-1.5',
  sm: 'gap-2.5',
  md: 'gap-4',
  lg: 'gap-6',
};

export function A2uiSurfaceSkeleton() {
  return (
    <div className="space-y-3 rounded-2xl border border-border bg-card/60 p-4">
      <div className="h-8 w-56 rounded-lg shimmer" />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="h-20 rounded-xl shimmer" />
        <div className="h-20 rounded-xl shimmer" />
        <div className="h-20 rounded-xl shimmer" />
        <div className="h-20 rounded-xl shimmer" />
      </div>
      <div className="h-64 w-full rounded-xl shimmer" />
    </div>
  );
}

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
    prev.isRefreshing === next.isRefreshing &&
    prev.onAction === next.onAction &&
    prev.onFollowUp === next.onFollowUp &&
    prev.onOpenInCanvas === next.onOpenInCanvas &&
    prev.onTogglePin === next.onTogglePin &&
    prev.onRefresh === next.onRefresh &&
    prev.onInspectJson === next.onInspectJson &&
    prev.onOpenSqlEditor === next.onOpenSqlEditor
  );
}

export const A2uiSurfaceView = memo(function A2uiSurfaceView({
  surface,
  compact = false,
  onAction,
  onFollowUp,
  onOpenInCanvas,
  onTogglePin,
  onRefresh,
  onInspectJson,
  onOpenSqlEditor,
  isRefreshing,
}: A2uiSurfaceViewProps) {
  const [localPatch, setLocalPatch] = useState<Record<string, unknown>>({});

  // Merge server dataModel with instant local two-way "@path" edits (plus live Slider threshold filtering!)
  const dataModel = useMemo(() => {
    const merged =
      Object.keys(localPatch).length === 0 ? surface.dataModel : { ...surface.dataModel, ...localPatch };
    const threshold = resolvePointer(merged, '/filters/minThreshold');
    if (typeof threshold !== 'number' || !Number.isFinite(threshold)) return merged;

    const queryObj = (merged.query as Record<string, unknown> | undefined) ?? {};
    const rawRows = queryObj.rows as Record<string, unknown>[] | undefined;
    if (!Array.isArray(rawRows) || rawRows.length === 0) return merged;

    // Detect the primary numeric metric column to filter against
    const firstRow = rawRows[0] ?? {};
    const metricKey = Object.keys(firstRow).find(
      (k) => !/^id$|_id$/i.test(k) && typeof firstRow[k] === 'number'
    );
    if (!metricKey) return merged;

    const filteredRows = rawRows.filter((r) => Number(r[metricKey]) >= threshold);
    const rawChartRows = queryObj.chartRows as Record<string, unknown>[] | undefined;
    const filteredChartRows = Array.isArray(rawChartRows)
      ? rawChartRows.filter((r) => Number(r[metricKey]) >= threshold)
      : undefined;

    return {
      ...merged,
      query: {
        ...queryObj,
        rows: filteredRows,
        ...(filteredChartRows ? { chartRows: filteredChartRows } : {}),
        rowCount: filteredRows.length,
      },
    };
  }, [surface.dataModel, localPatch]);

  const byId = useMemo(() => {
    const map = new Map<string, A2uiComponent>();
    for (const c of surface.components) map.set(c.id, c);
    return map;
  }, [surface.components]);

  if (surface.components.length === 0) {
    return <A2uiSurfaceSkeleton />;
  }

  const dispatchAction = (
    sourceComponentId: string,
    spec: A2uiActionSpec,
    extraContext?: Record<string, unknown>
  ) => {
    if (spec.prompt && onFollowUp) {
      onFollowUp(spec.prompt);
      return;
    }
    if (onAction) {
      onAction({
        version: A2UI_PROTOCOL_VERSION,
        action: {
          surfaceId: surface.surfaceId,
          name: spec.name,
          sourceComponentId,
          context: { ...spec.context, ...extraContext },
        },
      });
    }
  };

  const updateLocalPath = (path: string, value: unknown) => {
    setLocalPatch((prev) => setPointer({ ...surface.dataModel, ...prev }, path, value));
  };

  const renderNode = (id: string, depth = 0): React.ReactNode => {
    if (depth > 16) return null;
    const node = byId.get(id);
    if (!node) return null;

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
              node.justify === 'end' && 'justify-end'
            )}
          >
            {node.children.map((cid) => renderNode(cid, depth + 1))}
          </div>
        );

      case 'Grid': {
        const colsClass =
          node.columns === 4
            ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
            : node.columns === 3
              ? 'grid-cols-1 md:grid-cols-3'
              : node.columns === 1
                ? 'grid-cols-1'
                : 'grid-cols-1 md:grid-cols-2';
        return (
          <div key={node.id} className={cn('grid min-w-0', colsClass, GAP_CLASSES[node.gap ?? 'md'])}>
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
          <Tabs key={node.id} defaultValue={node.defaultTabId ?? node.tabs[0]?.id} className="w-full">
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

      case 'Heading': {
        const text = resolveDynamic(node.text, dataModel) ?? '';
        const sizeClass =
          node.level === 1
            ? 'text-xl font-semibold'
            : node.level === 2
              ? 'text-base font-semibold'
              : 'text-sm font-semibold';
        return (
          <div key={node.id} className={cn('tracking-tight text-foreground', sizeClass)}>
            {text}
          </div>
        );
      }

      case 'MarkdownText': {
        const text = resolveDynamic(node.text, dataModel) ?? '';
        return (
          <div key={node.id} className="prose-chat text-sm text-foreground/90">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
          </div>
        );
      }

      case 'Badge': {
        const text = resolveDynamic(node.text, dataModel) ?? '';
        return (
          <Badge key={node.id} variant={node.variant ?? 'secondary'}>
            {text}
          </Badge>
        );
      }

      case 'Alert': {
        const title = resolveDynamic(node.title, dataModel) ?? '';
        const message = resolveDynamic(node.message, dataModel) ?? '';
        const Icon =
          node.variant === 'destructive'
            ? AlertCircle
            : node.variant === 'warning'
              ? AlertTriangle
              : node.variant === 'success'
                ? CheckCircle2
                : Info;
        return (
          <div
            key={node.id}
            className={cn(
              'flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-xs',
              node.variant === 'warning' && 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300',
              node.variant === 'destructive' && 'border-destructive/30 bg-destructive/10 text-destructive',
              node.variant === 'success' && 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
              (!node.variant || node.variant === 'info' || node.variant === 'default') &&
                'border-border bg-muted/40 text-foreground'
            )}
          >
            <Icon className="h-4 w-4 shrink-0 mt-0.5" />
            <div className="space-y-0.5 flex-1">
              <div className="font-medium">{title}</div>
              <div className="opacity-90">{message}</div>
            </div>
            {node.action && (
              <Button size="xs" variant="outline" onClick={() => dispatchAction(node.id, node.action!)}>
                {node.action.label ?? 'Run'}
              </Button>
            )}
          </div>
        );
      }

      case 'Separator':
        return <Separator key={node.id} />;

      case 'KpiGrid': {
        const cols = node.columns ?? (node.children.length >= 4 ? 4 : node.children.length === 3 ? 3 : 2);
        return (
          <div
            key={node.id}
            className={cn(
              'grid gap-3',
              compact
                ? 'grid-cols-2'
                : cols === 4
                  ? 'grid-cols-2 lg:grid-cols-4'
                  : cols === 3
                    ? 'grid-cols-1 sm:grid-cols-3'
                    : 'grid-cols-2'
            )}
          >
            {node.children.map((cid) => renderNode(cid, depth + 1))}
          </div>
        );
      }

      case 'KpiCard': {
        const label = resolveDynamic(node.label, dataModel) ?? '';
        const rawVal = resolveDynamic(node.value, dataModel);
        const formatted = formatValue(rawVal, node.format ?? 'number', node.currency ?? 'USD');
        const delta = resolveDynamic(node.delta, dataModel);
        const deltaLabel = resolveDynamic(node.deltaLabel, dataModel);
        const hint = resolveDynamic(node.hint, dataModel);
        const sparkRows = node.sparklinePath
          ? (resolvePointer(dataModel, node.sparklinePath) as Record<string, unknown>[] | undefined)
          : undefined;
        const sparkData =
          sparkRows && node.sparklineKey
            ? sparkRows
                .slice(-24)
                .map((r) => ({ v: Number(r[node.sparklineKey!]) }))
                .filter((p) => Number.isFinite(p.v))
            : [];

        return (
          <Card
            key={node.id}
            onClick={() => node.action && dispatchAction(node.id, node.action)}
            className={cn(
              'relative overflow-hidden transition-colors',
              node.action && 'cursor-pointer hover:border-indigo-500/40'
            )}
          >
            <CardContent className="p-3.5 space-y-1">
              <div className="text-[11.5px] font-medium text-muted-foreground truncate">{label}</div>
              <div className="flex items-end justify-between gap-2">
                <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground leading-none">
                  {formatted}
                </div>
                {sparkData.length > 2 && (
                  <div className="w-16 h-7 shrink-0">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={sparkData}>
                        <Line type="monotone" dataKey="v" stroke="var(--chart-1)" strokeWidth={1.75} dot={false} isAnimationActive={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
              {(delta !== undefined || hint) && (
                <div className="flex items-center gap-1.5 pt-0.5 text-[11px]">
                  {delta !== undefined && (
                    <span
                      className={cn(
                        'inline-flex items-center font-medium tabular-nums',
                        node.trend === 'up' && 'text-emerald-600 dark:text-emerald-400',
                        node.trend === 'down' && 'text-rose-600 dark:text-rose-400',
                        (!node.trend || node.trend === 'neutral') && 'text-muted-foreground'
                      )}
                    >
                      {node.trend === 'up' && <ArrowUpRight className="h-3 w-3" />}
                      {node.trend === 'down' && <ArrowDownRight className="h-3 w-3" />}
                      {String(delta)}
                    </span>
                  )}
                  <span className="text-muted-foreground truncate">{deltaLabel ?? hint}</span>
                </div>
              )}
            </CardContent>
          </Card>
        );
      }

      case 'Chart': {
        const rows = (resolvePointer(dataModel, node.dataPath) as Record<string, unknown>[] | undefined) ?? [];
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
            height={compact ? Math.min(node.height ?? 280, 260) : node.height ?? 300}
            showLegend={node.showLegend}
            showGrid={node.showGrid}
            clickAction={node.clickAction}
            onAction={(spec, payload) => dispatchAction(node.id, spec, payload)}
          />
        );
      }

      case 'DataTable': {
        const rows = (resolvePointer(dataModel, node.dataPath) as Record<string, unknown>[] | undefined) ?? [];
        return (
          <A2uiDataTable
            key={node.id}
            title={resolveDynamic(node.title, dataModel)}
            subtitle={resolveDynamic(node.subtitle, dataModel)}
            columns={node.columns}
            rows={rows}
            pageSize={compact ? 8 : node.pageSize ?? 10}
            searchable={node.searchable ?? true}
            exportable={node.exportable ?? true}
            rowClickAction={node.rowClickAction}
            onAction={(spec, payload) => dispatchAction(node.id, spec, payload)}
          />
        );
      }

      case 'SqlInspector': {
        const sql = resolveDynamic(node.sql, dataModel) ?? surface.sqlText ?? '';
        const execMs = resolveDynamic(node.executionMs, dataModel);
        const rowCount = resolveDynamic(node.rowCount, dataModel);
        const truncated = resolveDynamic(node.truncated, dataModel);
        const tables = node.tables ?? (resolvePointer(dataModel, '/meta/tables') as string[] | undefined);
        return (
          <SqlInspectorCard
            key={node.id}
            title={node.title}
            sql={sql}
            executionMs={execMs}
            rowCount={rowCount}
            truncated={truncated}
            tables={tables}
            defaultOpen={node.defaultOpen}
            onOpenInEditor={onOpenSqlEditor}
          />
        );
      }

      case 'FilterBar':
        return (
          <div key={node.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted/30 px-3 py-2">
            {node.children.map((cid) => renderNode(cid, depth + 1))}
          </div>
        );

      case 'SelectFilter': {
        const value = String(resolvePointer(dataModel, node.valuePath) ?? '');
        return (
          <label key={node.id} className="inline-flex items-center gap-1.5 text-xs">
            {node.label && <span className="text-muted-foreground">{node.label}</span>}
            <select
              value={value}
              onChange={(e) => {
                updateLocalPath(node.valuePath, e.target.value);
                if (node.action) dispatchAction(node.id, node.action, { value: e.target.value });
              }}
              className="h-7 rounded-md border border-border bg-background px-2 text-xs outline-none focus:ring-2 focus:ring-ring/40"
            >
              {node.options.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        );
      }

      case 'SegmentedToggle': {
        const value = String(resolvePointer(dataModel, node.valuePath) ?? node.options[0]?.value ?? '');
        return (
          <div key={node.id} className="inline-flex items-center rounded-lg bg-muted p-0.5">
            {node.options.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  updateLocalPath(node.valuePath, opt.value);
                  if (node.action) dispatchAction(node.id, node.action, { value: opt.value });
                }}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-all cursor-pointer',
                  value === opt.value ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        );
      }

      case 'SearchInput': {
        const value = String(resolvePointer(dataModel, node.valuePath) ?? '');
        return (
          <div key={node.id} className="relative">
            <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
            <Input
              value={value}
              placeholder={node.placeholder ?? 'Search…'}
              onChange={(e) => {
                updateLocalPath(node.valuePath, e.target.value);
                if (node.action) dispatchAction(node.id, node.action, { value: e.target.value });
              }}
              className="h-7 pl-7 text-xs w-44"
            />
          </div>
        );
      }

      case 'Button':
        return (
          <Button
            key={node.id}
            variant={node.variant ?? 'outline'}
            size="sm"
            onClick={() => dispatchAction(node.id, node.action)}
          >
            {resolveDynamic(node.label, dataModel) ?? 'Action'}
          </Button>
        );

      case 'FollowUpChips':
        return (
          <div key={node.id} className="space-y-1.5 pt-1">
            {node.title && (
              <div className="text-[11px] font-medium text-muted-foreground flex items-center gap-1">
                <Sparkles className="h-3 w-3 text-indigo-500" />
                {node.title}
              </div>
            )}
            <div className="flex flex-wrap gap-1.5">
              {node.items.map((item, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    if (onFollowUp) onFollowUp(item.prompt);
                    else dispatchAction(node.id, { name: 'follow_up', prompt: item.prompt }, { prompt: item.prompt });
                  }}
                  className="rounded-full border border-border bg-card hover:bg-accent hover:border-indigo-500/35 px-3 py-1 text-xs text-foreground/90 transition-colors cursor-pointer"
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        );

      case 'EmptyState':
        return (
          <Card key={node.id}>
            <CardContent className="py-10 text-center space-y-2">
              <div className="text-sm font-medium">{resolveDynamic(node.title, dataModel)}</div>
              {node.description && (
                <div className="text-xs text-muted-foreground max-w-md mx-auto">
                  {resolveDynamic(node.description, dataModel)}
                </div>
              )}
            </CardContent>
          </Card>
        );

      case 'Accordion':
        return (
          <Card key={node.id} className="overflow-hidden">
            {node.type === 'multiple' ? (
              <Accordion type="multiple" defaultValue={node.defaultOpenIds ?? (node.items[0] ? [node.items[0].id] : [])}>
                {node.items.map((item) => (
                  <AccordionItem key={item.id} value={item.id}>
                    <AccordionTrigger>
                      <div className="flex items-center justify-between gap-3 flex-1 pr-2 min-w-0">
                        <span className="truncate">{resolveDynamic(item.title, dataModel)}</span>
                        {item.subtitle && (
                          <span className="text-[11.5px] font-mono text-muted-foreground shrink-0">
                            {resolveDynamic(item.subtitle, dataModel)}
                          </span>
                        )}
                      </div>
                    </AccordionTrigger>
                    <AccordionContent>
                      {item.content && (
                        <div className="prose-chat text-xs">
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>
                            {resolveDynamic(item.content, dataModel) ?? ''}
                          </ReactMarkdown>
                        </div>
                      )}
                      {item.childId && renderNode(item.childId, depth + 1)}
                    </AccordionContent>
                  </AccordionItem>
                ))}
              </Accordion>
            ) : (
              <Accordion type="single" collapsible defaultValue={node.defaultOpenIds?.[0] ?? node.items[0]?.id}>
                {node.items.map((item) => (
                  <AccordionItem key={item.id} value={item.id}>
                    <AccordionTrigger>
                      <div className="flex items-center justify-between gap-3 flex-1 pr-2 min-w-0">
                        <span className="truncate">{resolveDynamic(item.title, dataModel)}</span>
                        {item.subtitle && (
                          <span className="text-[11.5px] font-mono text-muted-foreground shrink-0">
                            {resolveDynamic(item.subtitle, dataModel)}
                          </span>
                        )}
                      </div>
                    </AccordionTrigger>
                    <AccordionContent>
                      {item.content && (
                        <div className="prose-chat text-xs">
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>
                            {resolveDynamic(item.content, dataModel) ?? ''}
                          </ReactMarkdown>
                        </div>
                      )}
                      {item.childId && renderNode(item.childId, depth + 1)}
                    </AccordionContent>
                  </AccordionItem>
                ))}
              </Accordion>
            )}
          </Card>
        );

      case 'Slider': {
        const current = Number(resolvePointer(dataModel, node.valuePath) ?? node.min);
        const display = node.format
          ? formatValue(current, node.format)
          : `${current}${node.unit ?? ''}`;
        return (
          <Card key={node.id}>
            <CardContent className="p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-foreground">{resolveDynamic(node.label, dataModel)}</span>
                <span className="font-mono font-semibold tabular-nums text-foreground">{display}</span>
              </div>
              <Slider
                value={[Number.isFinite(current) ? current : node.min]}
                min={node.min}
                max={node.max}
                step={node.step ?? 1}
                onValueChange={([v]) => {
                  if (v !== undefined) updateLocalPath(node.valuePath, v);
                }}
                onValueCommit={([v]) => {
                  if (v !== undefined && node.action) dispatchAction(node.id, node.action, { value: v });
                }}
              />
              <div className="flex items-center justify-between text-[10.5px] font-mono text-muted-foreground">
                <span>{node.format ? formatValue(node.min, node.format) : `${node.min}${node.unit ?? ''}`}</span>
                {node.description && (
                  <span className="font-sans text-[11px]">{resolveDynamic(node.description, dataModel)}</span>
                )}
                <span>{node.format ? formatValue(node.max, node.format) : `${node.max}${node.unit ?? ''}`}</span>
              </div>
            </CardContent>
          </Card>
        );
      }

      case 'Progress': {
        const rawVal = Number(resolveDynamic(node.value, dataModel) ?? 0);
        const maxVal = node.max ?? 100;
        const pct = Math.max(0, Math.min(100, (rawVal / maxVal) * 100));
        const formatted = node.showPercent ? `${pct.toFixed(0)}%` : formatValue(rawVal, node.format ?? 'number');
        return (
          <div key={node.id} className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-foreground truncate">{resolveDynamic(node.label, dataModel)}</span>
              <span className="font-mono tabular-nums text-muted-foreground shrink-0">{formatted}</span>
            </div>
            <Progress value={pct} />
            {node.hint && <div className="text-[11px] text-muted-foreground">{resolveDynamic(node.hint, dataModel)}</div>}
          </div>
        );
      }

      case 'Checkbox': {
        const checked = Boolean(resolvePointer(dataModel, node.valuePath));
        return (
          <label key={node.id} className="flex items-start gap-2.5 cursor-pointer py-1">
            <Checkbox
              checked={checked}
              onCheckedChange={(val) => {
                const next = val === true;
                updateLocalPath(node.valuePath, next);
                if (node.action) dispatchAction(node.id, node.action, { checked: next });
              }}
              className="mt-0.5"
            />
            <div className="space-y-0.5">
              <div className="text-xs font-medium text-foreground leading-none">
                {resolveDynamic(node.label, dataModel)}
              </div>
              {node.description && (
                <div className="text-[11px] text-muted-foreground">{resolveDynamic(node.description, dataModel)}</div>
              )}
            </div>
          </label>
        );
      }

      case 'RadioGroup': {
        const val = String(resolvePointer(dataModel, node.valuePath) ?? node.options[0]?.value ?? '');
        return (
          <div key={node.id} className="space-y-2">
            {node.label && <div className="text-xs font-medium text-foreground">{resolveDynamic(node.label, dataModel)}</div>}
            <RadioGroup
              value={val}
              onValueChange={(next) => {
                updateLocalPath(node.valuePath, next);
                if (node.action) dispatchAction(node.id, node.action, { value: next });
              }}
            >
              {node.options.map((opt) => (
                <label key={opt.value} className="flex items-start gap-2.5 cursor-pointer py-0.5">
                  <RadioGroupItem value={opt.value} className="mt-0.5" />
                  <div>
                    <div className="text-xs font-medium text-foreground leading-none">{opt.label}</div>
                    {opt.description && (
                      <div className="text-[11px] text-muted-foreground mt-0.5">{opt.description}</div>
                    )}
                  </div>
                </label>
              ))}
            </RadioGroup>
          </div>
        );
      }

      case 'CardGrid': {
        const cols = node.columns ?? 3;
        const gridClass =
          compact
            ? 'grid-cols-1 sm:grid-cols-2'
            : cols === 4
              ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
              : cols === 2
                ? 'grid-cols-1 sm:grid-cols-2'
                : cols === 1
                  ? 'grid-cols-1'
                  : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3';

        const boundRows = node.dataPath
          ? ((resolvePointer(dataModel, node.dataPath) as Record<string, unknown>[] | undefined) ?? [])
          : [];

        const items =
          node.cards && node.cards.length > 0
            ? node.cards.map((c) => ({
                id: c.id,
                title: resolveDynamic(c.title, dataModel) ?? '',
                subtitle: resolveDynamic(c.subtitle, dataModel),
                value: c.value !== undefined ? formatValue(resolveDynamic(c.value, dataModel), c.format ?? 'number') : undefined,
                badge: resolveDynamic(c.badge, dataModel),
                progress: c.progress,
                description: resolveDynamic(c.description, dataModel),
                action: c.action,
              }))
            : boundRows.slice(0, 12).map((row, idx) => ({
                id: `card_${idx}`,
                title: String(node.titleKey ? row[node.titleKey] ?? `Item ${idx + 1}` : `Item ${idx + 1}`),
                subtitle: node.subtitleKey && row[node.subtitleKey] !== undefined ? String(row[node.subtitleKey]) : undefined,
                value:
                  node.valueKey && row[node.valueKey] !== undefined
                    ? formatValue(row[node.valueKey], node.valueFormat ?? 'number')
                    : undefined,
                badge: node.badgeKey && row[node.badgeKey] !== undefined ? String(row[node.badgeKey]) : undefined,
                progress: node.progressKey && Number.isFinite(Number(row[node.progressKey])) ? Number(row[node.progressKey]) : undefined,
                description: undefined,
                action: undefined,
              }));

        return (
          <div key={node.id} className="space-y-2.5">
            {node.title && <div className="text-sm font-semibold tracking-tight">{resolveDynamic(node.title, dataModel)}</div>}
            <div className={cn('grid gap-3', gridClass)}>
              {items.map((item) => (
                <Card
                  key={item.id}
                  onClick={() => item.action && dispatchAction(node.id, item.action)}
                  className={cn(item.action && 'cursor-pointer hover:border-foreground/25 transition-colors')}
                >
                  <CardContent className="p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-foreground truncate">{item.title}</div>
                        {item.subtitle && (
                          <div className="text-[11px] text-muted-foreground truncate mt-0.5">{item.subtitle}</div>
                        )}
                      </div>
                      {item.badge && <Badge variant="secondary">{item.badge}</Badge>}
                    </div>
                    {item.value && (
                      <div className="text-xl font-semibold tracking-tight tabular-nums text-foreground">
                        {item.value}
                      </div>
                    )}
                    {item.progress !== undefined && <Progress value={item.progress} />}
                    {item.description && (
                      <div className="text-[11.5px] text-muted-foreground leading-relaxed">{item.description}</div>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        );
      }

      case 'Timeline':
        return (
          <Card key={node.id}>
            <CardContent className="p-4 space-y-3">
              {node.title && <div className="text-sm font-semibold">{resolveDynamic(node.title, dataModel)}</div>}
              <div className="relative pl-5 space-y-3.5 before:absolute before:left-[7px] before:top-2 before:bottom-2 before:w-px before:bg-border">
                {node.items.map((item) => (
                  <div key={item.id} className="relative space-y-0.5">
                    <span
                      className={cn(
                        'absolute -left-5 top-1 h-3.5 w-3.5 rounded-full border-2 border-card flex items-center justify-center',
                        item.status === 'done' && 'bg-emerald-500 text-white',
                        item.status === 'active' && 'bg-foreground',
                        item.status === 'warning' && 'bg-amber-500',
                        (!item.status || item.status === 'pending') && 'bg-muted-foreground/35'
                      )}
                    >
                      {item.status === 'done' && <Check className="h-2 w-2 stroke-[3]" />}
                    </span>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-medium text-foreground">{resolveDynamic(item.label, dataModel)}</span>
                      {item.meta && (
                        <span className="font-mono text-[10.5px] text-muted-foreground shrink-0">
                          {resolveDynamic(item.meta, dataModel)}
                        </span>
                      )}
                    </div>
                    {item.detail && (
                      <div className="text-[11.5px] text-muted-foreground">{resolveDynamic(item.detail, dataModel)}</div>
                    )}
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        );

      case 'CodeBlock': {
        const codeText = resolveDynamic(node.code, dataModel) ?? '';
        return (
          <Card key={node.id} className="overflow-hidden">
            <div className="flex items-center justify-between px-3.5 py-2 border-b border-border/70 bg-muted/30">
              <span className="text-xs font-medium text-foreground">
                {resolveDynamic(node.title, dataModel) || node.language || 'Code'}
              </span>
              <Button
                variant="ghost"
                size="xs"
                className="h-6 px-2 text-[11px]"
                onClick={() => navigator.clipboard.writeText(codeText)}
              >
                <Copy className="h-3 w-3" />
                Copy
              </Button>
            </div>
            <pre className="p-3.5 text-xs font-mono overflow-x-auto leading-relaxed text-foreground/90">
              {codeText}
            </pre>
          </Card>
        );
      }
    }
  };

  const privacyMode = resolvePointer(dataModel, '/meta/privacyMode') as string | undefined;

  return (
    <div className="space-y-2.5">
      {/* Surface Chrome Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
            <Sparkles className="h-3 w-3" />
            A2UI v1.0
          </span>
          {surface.title && (
            <span className="text-xs font-medium text-foreground truncate">{surface.title}</span>
          )}
          {privacyMode === 'schema_only' && (
            <Badge variant="success" className="text-[10px] py-0 hidden sm:inline-flex">
              Rows kept local
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-1">
          {onOpenSqlEditor && surface.sqlText && (
            <Button
              variant="ghost"
              size="xs"
              className="h-6 px-2 text-[11px]"
              onClick={() => onOpenSqlEditor(surface.sqlText!)}
              title="View or edit the SQL behind this component"
            >
              <Code2 className="h-3 w-3" />
              SQL
            </Button>
          )}
          {onRefresh && surface.sqlText && (
            <Button
              variant="ghost"
              size="xs"
              className="h-6 px-2 text-[11px]"
              onClick={() => onRefresh(surface)}
              disabled={isRefreshing}
              title="Re-run SQL live (zero LLM tokens)"
            >
              <RefreshCw className={cn('h-3 w-3', isRefreshing && 'animate-spin')} />
              Refresh
            </Button>
          )}
          {onTogglePin && (
            <Button
              variant="ghost"
              size="xs"
              className="h-6 px-2 text-[11px]"
              onClick={() => onTogglePin(surface)}
              title={surface.isPinned ? 'Unpin artifact' : 'Pin to Artifacts'}
            >
              {surface.isPinned ? <PinOff className="h-3 w-3 text-indigo-500" /> : <Pin className="h-3 w-3" />}
              {surface.isPinned ? 'Pinned' : 'Pin'}
            </Button>
          )}
          {onInspectJson && (
            <Button
              variant="ghost"
              size="xs"
              className="h-6 px-2 text-[11px]"
              onClick={() => onInspectJson(surface)}
              title="Inspect A2UI JSONL protocol messages"
            >
              <Braces className="h-3 w-3" />
              Protocol
            </Button>
          )}
          {onOpenInCanvas && (
            <Button
              variant="ghost"
              size="xs"
              className="h-6 px-2 text-[11px]"
              onClick={() => onOpenInCanvas(surface)}
              title="Open in side-by-side Canvas"
            >
              <Maximize2 className="h-3 w-3" />
              Canvas
            </Button>
          )}
        </div>
      </div>

      {renderNode(surface.rootId || 'root')}
    </div>
  );
}, areSurfacePropsEqual);
