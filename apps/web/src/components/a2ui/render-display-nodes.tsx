import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  Info,
} from 'lucide-react';
import { Line, LineChart, ResponsiveContainer } from 'recharts';
import {
  formatValue,
  resolveDynamic,
  resolvePointer,
  type A2uiActionSpec,
  type A2uiComponent,
} from '@chat-with-db/a2ui-catalog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
  Progress,
} from '@/components/ui/extended';
import { Separator } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';

export interface NodeRenderContext {
  dataModel: Record<string, unknown>;
  compact: boolean;
  depth: number;
  renderNode: (id: string, depth: number) => React.ReactNode;
  dispatchAction: (sourceId: string, spec: A2uiActionSpec, extra?: Record<string, unknown>) => void;
  updateLocalPath: (path: string, value: unknown) => void;
  onFollowUp?: (prompt: string) => void;
}

export function renderDisplayNode(
  node: A2uiComponent,
  ctx: NodeRenderContext,
): React.ReactNode | undefined {
  const { dataModel, compact, depth, renderNode, dispatchAction } = ctx;

  switch (node.component) {
    case 'Heading': {
      const text = resolveDynamic(node.text, dataModel) ?? '';
      let sizeClass = 'text-sm font-semibold';
      switch (node.level) {
        case 1:
          sizeClass = 'text-xl font-semibold';
          break;
        case 2:
          sizeClass = 'text-base font-semibold';
          break;
      }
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
      let Icon = Info;
      switch (node.variant) {
        case 'destructive':
          Icon = AlertCircle;
          break;
        case 'warning':
          Icon = AlertTriangle;
          break;
        case 'success':
          Icon = CheckCircle2;
          break;
      }
      return (
        <div
          key={node.id}
          className={cn(
            'flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-xs',
            node.variant === 'warning' &&
              'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300',
            node.variant === 'destructive' &&
              'border-destructive/30 bg-destructive/10 text-destructive',
            node.variant === 'success' &&
              'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
            (!node.variant || node.variant === 'info' || node.variant === 'default') &&
              'border-border bg-muted/40 text-foreground',
          )}
        >
          <Icon className="h-4 w-4 shrink-0 mt-0.5" />
          <div className="space-y-0.5 flex-1">
            <div className="font-medium">{title}</div>
            <div className="opacity-90">{message}</div>
          </div>
          {node.action && (
            <Button
              size="xs"
              variant="outline"
              onClick={() => dispatchAction(node.id, node.action!)}
            >
              {node.action.label ?? 'Run'}
            </Button>
          )}
        </div>
      );
    }

    case 'Separator':
      return <Separator key={node.id} />;

    case 'KpiGrid': {
      let defaultCols = 2;
      if (node.children.length >= 4) defaultCols = 4;
      else if (node.children.length === 3) defaultCols = 3;
      const cols = node.columns ?? defaultCols;

      let kpiGridClass = 'grid-cols-2';
      if (!compact) {
        switch (cols) {
          case 4:
            kpiGridClass = 'grid-cols-2 lg:grid-cols-4';
            break;
          case 3:
            kpiGridClass = 'grid-cols-1 sm:grid-cols-3';
            break;
        }
      }

      return (
        <div key={node.id} className={cn('grid gap-3', kpiGridClass)}>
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
            node.action && 'cursor-pointer hover:border-indigo-500/40',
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
                      <Line
                        type="monotone"
                        dataKey="v"
                        stroke="var(--chart-1)"
                        strokeWidth={1.75}
                        dot={false}
                        isAnimationActive={false}
                      />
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
                      (!node.trend || node.trend === 'neutral') && 'text-muted-foreground',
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

    case 'Accordion': {
      const renderItems = () =>
        node.items.map((item) => (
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
        ));

      return (
        <Card key={node.id} className="overflow-hidden">
          {node.type === 'multiple' ? (
            <Accordion
              type="multiple"
              defaultValue={node.defaultOpenIds ?? (node.items[0] ? [node.items[0].id] : [])}
            >
              {renderItems()}
            </Accordion>
          ) : (
            <Accordion
              type="single"
              collapsible
              defaultValue={node.defaultOpenIds?.[0] ?? node.items[0]?.id}
            >
              {renderItems()}
            </Accordion>
          )}
        </Card>
      );
    }

    case 'Progress': {
      const rawVal = Number(resolveDynamic(node.value, dataModel) ?? 0);
      const maxVal = node.max ?? 100;
      const pct = Math.max(0, Math.min(100, (rawVal / maxVal) * 100));
      const formatted = node.showPercent
        ? `${pct.toFixed(0)}%`
        : formatValue(rawVal, node.format ?? 'number');
      return (
        <div key={node.id} className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-foreground truncate">
              {resolveDynamic(node.label, dataModel)}
            </span>
            <span className="font-mono tabular-nums text-muted-foreground shrink-0">
              {formatted}
            </span>
          </div>
          <Progress value={pct} />
          {node.hint && (
            <div className="text-[11px] text-muted-foreground">
              {resolveDynamic(node.hint, dataModel)}
            </div>
          )}
        </div>
      );
    }

    case 'CardGrid': {
      const cols = node.columns ?? 3;
      let gridClass = 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3';
      if (compact) {
        gridClass = 'grid-cols-1 sm:grid-cols-2';
      } else {
        switch (cols) {
          case 4:
            gridClass = 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4';
            break;
          case 2:
            gridClass = 'grid-cols-1 sm:grid-cols-2';
            break;
          case 1:
            gridClass = 'grid-cols-1';
            break;
        }
      }

      const boundRows = node.dataPath
        ? ((resolvePointer(dataModel, node.dataPath) as Record<string, unknown>[] | undefined) ??
          [])
        : [];

      const items =
        node.cards && node.cards.length > 0
          ? node.cards.map((c) => ({
              id: c.id,
              title: resolveDynamic(c.title, dataModel) ?? '',
              subtitle: resolveDynamic(c.subtitle, dataModel),
              value:
                c.value !== undefined
                  ? formatValue(resolveDynamic(c.value, dataModel), c.format ?? 'number')
                  : undefined,
              badge: resolveDynamic(c.badge, dataModel),
              progress: c.progress,
              description: resolveDynamic(c.description, dataModel),
              action: c.action,
            }))
          : boundRows.slice(0, 12).map((row, idx) => ({
              id: `card_${idx}`,
              title: String(
                node.titleKey ? (row[node.titleKey] ?? `Item ${idx + 1}`) : `Item ${idx + 1}`,
              ),
              subtitle:
                node.subtitleKey && row[node.subtitleKey] !== undefined
                  ? String(row[node.subtitleKey])
                  : undefined,
              value:
                node.valueKey && row[node.valueKey] !== undefined
                  ? formatValue(row[node.valueKey], node.valueFormat ?? 'number')
                  : undefined,
              badge:
                node.badgeKey && row[node.badgeKey] !== undefined
                  ? String(row[node.badgeKey])
                  : undefined,
              progress:
                node.progressKey && Number.isFinite(Number(row[node.progressKey]))
                  ? Number(row[node.progressKey])
                  : undefined,
              description: undefined,
              action: undefined,
            }));

      return (
        <div key={node.id} className="space-y-2.5">
          {node.title && (
            <div className="text-sm font-semibold tracking-tight">
              {resolveDynamic(node.title, dataModel)}
            </div>
          )}
          <div className={cn('grid gap-3', gridClass)}>
            {items.map((item) => (
              <Card
                key={item.id}
                onClick={() => item.action && dispatchAction(node.id, item.action)}
                className={cn(
                  item.action && 'cursor-pointer hover:border-foreground/25 transition-colors',
                )}
              >
                <CardContent className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-foreground truncate">
                        {item.title}
                      </div>
                      {item.subtitle && (
                        <div className="text-[11px] text-muted-foreground truncate mt-0.5">
                          {item.subtitle}
                        </div>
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
                    <div className="text-[11.5px] text-muted-foreground leading-relaxed">
                      {item.description}
                    </div>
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
            {node.title && (
              <div className="text-sm font-semibold">{resolveDynamic(node.title, dataModel)}</div>
            )}
            <div className="relative pl-5 space-y-3.5 before:absolute before:left-[7px] before:top-2 before:bottom-2 before:w-px before:bg-border">
              {node.items.map((item) => (
                <div key={item.id} className="relative space-y-0.5">
                  <span
                    className={cn(
                      'absolute -left-5 top-1 h-3.5 w-3.5 rounded-full border-2 border-card flex items-center justify-center',
                      item.status === 'done' && 'bg-emerald-500 text-white',
                      item.status === 'active' && 'bg-foreground',
                      item.status === 'warning' && 'bg-amber-500',
                      (!item.status || item.status === 'pending') && 'bg-muted-foreground/35',
                    )}
                  >
                    {item.status === 'done' && <Check className="h-2 w-2 stroke-[3]" />}
                  </span>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-xs font-medium text-foreground">
                      {resolveDynamic(item.label, dataModel)}
                    </span>
                    {item.meta && (
                      <span className="font-mono text-[10.5px] text-muted-foreground shrink-0">
                        {resolveDynamic(item.meta, dataModel)}
                      </span>
                    )}
                  </div>
                  {item.detail && (
                    <div className="text-[11.5px] text-muted-foreground">
                      {resolveDynamic(item.detail, dataModel)}
                    </div>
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

    default:
      return undefined;
  }
}
