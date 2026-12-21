import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  Treemap,
  XAxis,
  YAxis,
} from 'recharts';
import {
  formatValue,
  resolveDynamic,
  resolvePointer,
  type A2uiComponent,
  type ValueFormat,
} from '@chat-with-db/a2ui-catalog';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { PIE_COLORS } from './chart-tooltips';
import type { NodeRenderContext } from './render-display-nodes';

interface TreemapCellProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  index?: number;
  name?: string;
}

function TreemapCell({ x = 0, y = 0, width = 0, height = 0, index = 0, name }: TreemapCellProps) {
  if (width <= 4 || height <= 4) return null;
  const fill = PIE_COLORS[index % PIE_COLORS.length]!;
  return (
    <g>
      <rect
        x={x + 1}
        y={y + 1}
        width={Math.max(0, width - 2)}
        height={Math.max(0, height - 2)}
        rx={6}
        ry={6}
        fill={fill}
        fillOpacity={0.9}
        stroke="var(--card)"
        strokeWidth={1.5}
      />
      {width > 54 && height > 26 && (
        <text
          x={x + 10}
          y={y + 20}
          fill="#ffffff"
          fontSize={11.5}
          fontWeight={600}
          style={{ pointerEvents: 'none' }}
        >
          {String(name ?? '').slice(0, Math.floor((width - 16) / 7))}
        </text>
      )}
    </g>
  );
}

function heatBg(ratio: number): string {
  const clamped = Math.max(0, Math.min(1, ratio));
  const alpha = 0.08 + clamped * 0.78;
  return `rgba(99, 102, 241, ${alpha.toFixed(2)})`;
}

export function renderAnalyticalNode(
  node: A2uiComponent,
  ctx: NodeRenderContext,
): React.ReactNode | undefined {
  const { dataModel } = ctx;

  switch (node.component) {
    case 'Heatmap': {
      const rows =
        (resolvePointer(dataModel, node.dataPath) as Record<string, unknown>[] | undefined) ?? [];
      const rowLabels = Array.from(new Set(rows.map((r) => String(r[node.rowKey] ?? '')))).slice(
        0,
        24,
      );
      const colLabels = Array.from(new Set(rows.map((r) => String(r[node.colKey] ?? '')))).slice(
        0,
        16,
      );
      const grid = new Map<string, number>();
      let maxVal = 0;
      for (const r of rows) {
        const key = `${String(r[node.rowKey] ?? '')}::${String(r[node.colKey] ?? '')}`;
        const v = Number(r[node.valueKey]) || 0;
        const next = (grid.get(key) ?? 0) + v;
        grid.set(key, next);
        if (next > maxVal) maxVal = next;
      }
      const fmt: ValueFormat = node.valueFormat ?? 'number';
      return (
        <Card key={node.id}>
          <CardHeader className="pb-2">
            {node.title && <CardTitle>{resolveDynamic(node.title, dataModel)}</CardTitle>}
            {node.subtitle && (
              <CardDescription>{resolveDynamic(node.subtitle, dataModel)}</CardDescription>
            )}
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full border-separate border-spacing-1 text-[11px]">
              <thead>
                <tr>
                  <th className="text-left font-medium text-muted-foreground px-2 py-1" />
                  {colLabels.map((c) => (
                    <th
                      key={c}
                      className="text-center font-medium text-muted-foreground px-1.5 py-1 whitespace-nowrap"
                    >
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rowLabels.map((rk) => (
                  <tr key={rk}>
                    <td className="font-mono text-muted-foreground pr-2 py-1 whitespace-nowrap">
                      {rk}
                    </td>
                    {colLabels.map((ck) => {
                      const val = grid.get(`${rk}::${ck}`) ?? 0;
                      const ratio = maxVal > 0 ? val / maxVal : 0;
                      return (
                        <td
                          key={ck}
                          title={`${rk} · ${ck}: ${formatValue(val, fmt)}`}
                          className={cn(
                            'rounded-md px-2 py-1.5 text-center font-mono tabular-nums transition-transform',
                            ratio > 0.55 ? 'text-white font-medium' : 'text-foreground/85',
                          )}
                          style={{ backgroundColor: val > 0 ? heatBg(ratio) : 'var(--muted)' }}
                        >
                          {val > 0 ? formatValue(val, fmt) : '—'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      );
    }

    case 'Funnel': {
      const rows =
        (resolvePointer(dataModel, node.dataPath) as Record<string, unknown>[] | undefined) ?? [];
      const stages = rows.slice(0, 10).map((r) => ({
        label: String(r[node.stageKey] ?? ''),
        value: Number(r[node.valueKey]) || 0,
      }));
      const maxVal = Math.max(1, ...stages.map((s) => s.value));
      const fmt: ValueFormat = node.valueFormat ?? 'number';
      return (
        <Card key={node.id}>
          <CardHeader className="pb-2">
            {node.title && <CardTitle>{resolveDynamic(node.title, dataModel)}</CardTitle>}
            {node.subtitle && (
              <CardDescription>{resolveDynamic(node.subtitle, dataModel)}</CardDescription>
            )}
          </CardHeader>
          <CardContent className="space-y-2.5">
            {stages.map((stage, idx) => {
              const widthPct = Math.max(6, (stage.value / maxVal) * 100);
              const prev = idx > 0 ? stages[idx - 1]!.value : stage.value;
              const convPct = prev > 0 ? (stage.value / prev) * 100 : 0;
              return (
                <div key={stage.label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="font-medium text-foreground truncate">{stage.label}</span>
                    <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                      <span className="text-foreground">{formatValue(stage.value, fmt)}</span>
                      {node.showConversion !== false && idx > 0 && (
                        <span className="text-[10.5px] text-muted-foreground">
                          {convPct.toFixed(1)}%
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="h-7 w-full rounded-lg bg-muted/50 overflow-hidden">
                    <div
                      className="h-full rounded-lg transition-all"
                      style={{
                        width: `${widthPct}%`,
                        backgroundColor: PIE_COLORS[idx % PIE_COLORS.length],
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      );
    }

    case 'PivotTable': {
      const rows =
        (resolvePointer(dataModel, node.dataPath) as Record<string, unknown>[] | undefined) ?? [];
      const rowLabels = Array.from(new Set(rows.map((r) => String(r[node.rowKey] ?? '')))).slice(
        0,
        30,
      );
      const colLabels = Array.from(new Set(rows.map((r) => String(r[node.colKey] ?? '')))).slice(
        0,
        14,
      );
      const sums = new Map<string, { sum: number; count: number }>();
      for (const r of rows) {
        const key = `${String(r[node.rowKey] ?? '')}::${String(r[node.colKey] ?? '')}`;
        const cur = sums.get(key) ?? { sum: 0, count: 0 };
        cur.sum += Number(r[node.valueKey]) || 0;
        cur.count += 1;
        sums.set(key, cur);
      }
      const getCellVal = (rk: string, ck: string) => {
        const b = sums.get(`${rk}::${ck}`);
        if (!b) return 0;
        if (node.agg === 'count') return b.count;
        if (node.agg === 'avg') return b.count > 0 ? b.sum / b.count : 0;
        return b.sum;
      };
      const fmt: ValueFormat = node.valueFormat ?? 'number';
      const colTotals = colLabels.map((ck) =>
        rowLabels.reduce((acc, rk) => acc + getCellVal(rk, ck), 0),
      );
      const grandTotal = colTotals.reduce((a, b) => a + b, 0);

      return (
        <Card key={node.id}>
          <CardHeader className="pb-2">
            {node.title && <CardTitle>{resolveDynamic(node.title, dataModel)}</CardTitle>}
            {node.subtitle && (
              <CardDescription>{resolveDynamic(node.subtitle, dataModel)}</CardDescription>
            )}
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border text-muted-foreground">
                  <th className="text-left font-medium py-2 pr-3">{node.rowKey}</th>
                  {colLabels.map((ck) => (
                    <th key={ck} className="text-right font-medium py-2 px-2 whitespace-nowrap">
                      {ck}
                    </th>
                  ))}
                  {node.showTotals !== false && (
                    <th className="text-right font-semibold py-2 pl-3 text-foreground">Total</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {rowLabels.map((rk) => {
                  const rowTotal = colLabels.reduce((acc, ck) => acc + getCellVal(rk, ck), 0);
                  return (
                    <tr key={rk} className="hover:bg-muted/30">
                      <td className="font-medium py-2 pr-3 whitespace-nowrap">{rk}</td>
                      {colLabels.map((ck) => (
                        <td
                          key={ck}
                          className="text-right font-mono tabular-nums py-2 px-2 text-foreground/85"
                        >
                          {formatValue(getCellVal(rk, ck), fmt)}
                        </td>
                      ))}
                      {node.showTotals !== false && (
                        <td className="text-right font-mono font-semibold tabular-nums py-2 pl-3">
                          {formatValue(rowTotal, fmt)}
                        </td>
                      )}
                    </tr>
                  );
                })}
                {node.showTotals !== false && (
                  <tr className="border-t-2 border-border font-semibold bg-muted/20">
                    <td className="py-2 pr-3">Total</td>
                    {colTotals.map((tot, idx) => (
                      <td
                        key={colLabels[idx]}
                        className="text-right font-mono tabular-nums py-2 px-2"
                      >
                        {formatValue(tot, fmt)}
                      </td>
                    ))}
                    <td className="text-right font-mono tabular-nums py-2 pl-3">
                      {formatValue(grandTotal, fmt)}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      );
    }

    case 'Treemap': {
      const rows =
        (resolvePointer(dataModel, node.dataPath) as Record<string, unknown>[] | undefined) ?? [];
      const data = rows
        .slice(0, 24)
        .map((r) => ({
          name: String(r[node.labelKey] ?? ''),
          size: Math.max(0, Number(r[node.valueKey]) || 0),
        }))
        .filter((d) => d.size > 0);
      const fmt: ValueFormat = node.valueFormat ?? 'number';
      return (
        <Card key={node.id}>
          <CardHeader className="pb-2">
            {node.title && <CardTitle>{resolveDynamic(node.title, dataModel)}</CardTitle>}
            {node.subtitle && (
              <CardDescription>{resolveDynamic(node.subtitle, dataModel)}</CardDescription>
            )}
          </CardHeader>
          <CardContent>
            <div style={{ width: '100%', height: node.height ?? 300 }}>
              <ResponsiveContainer width="100%" height="100%">
                <Treemap
                  data={data}
                  dataKey="size"
                  aspectRatio={4 / 3}
                  content={<TreemapCell />}
                  isAnimationActive={false}
                >
                  <Tooltip
                    formatter={(val) => formatValue(val, fmt)}
                    contentStyle={{
                      background: 'var(--popover)',
                      border: '1px solid var(--border)',
                      borderRadius: '10px',
                      fontSize: '12px',
                    }}
                  />
                </Treemap>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      );
    }

    case 'Histogram': {
      const rows =
        (resolvePointer(dataModel, node.dataPath) as Record<string, unknown>[] | undefined) ?? [];
      const values = rows.map((r) => Number(r[node.valueKey])).filter((n) => Number.isFinite(n));
      const min = values.length ? Math.min(...values) : 0;
      const max = values.length ? Math.max(...values) : 1;
      const binCount = node.bins ?? 10;
      const span = Math.max(0.0001, max - min);
      const step = span / binCount;
      const fmt: ValueFormat = node.valueFormat ?? 'number';
      const buckets = Array.from({ length: binCount }, (_, idx) => {
        const lo = min + idx * step;
        const hi = lo + step;
        return {
          range: `${formatValue(lo, fmt)}`,
          fullRange: `${formatValue(lo, fmt)} – ${formatValue(hi, fmt)}`,
          count: 0,
        };
      });
      for (const v of values) {
        const idx = Math.min(binCount - 1, Math.floor((v - min) / step));
        buckets[idx]!.count += 1;
      }
      return (
        <Card key={node.id}>
          <CardHeader className="pb-2">
            {node.title && <CardTitle>{resolveDynamic(node.title, dataModel)}</CardTitle>}
            {node.subtitle && (
              <CardDescription>{resolveDynamic(node.subtitle, dataModel)}</CardDescription>
            )}
          </CardHeader>
          <CardContent>
            <div style={{ width: '100%', height: node.height ?? 280 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={buckets}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis
                    dataKey="range"
                    tick={{ fontSize: 10.5, fill: 'var(--muted-foreground)' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 10.5, fill: 'var(--muted-foreground)' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    labelFormatter={(_, payload) =>
                      String((payload?.[0]?.payload as { fullRange?: string })?.fullRange ?? '')
                    }
                    contentStyle={{
                      background: 'var(--popover)',
                      border: '1px solid var(--border)',
                      borderRadius: '10px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar
                    dataKey="count"
                    fill="var(--chart-2)"
                    radius={[5, 5, 0, 0]}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      );
    }

    case 'MetricComparison': {
      const label = resolveDynamic(node.label, dataModel) ?? '';
      const currVal = Number(resolveDynamic(node.currentValue, dataModel) ?? 0);
      const prevVal = Number(resolveDynamic(node.previousValue, dataModel) ?? 0);
      const currLabel = resolveDynamic(node.currentLabel, dataModel) ?? 'Current';
      const prevLabel = resolveDynamic(node.previousLabel, dataModel) ?? 'Previous';
      const fmt: ValueFormat = node.format ?? 'number';
      const currency = node.currency ?? 'USD';
      const deltaPct = prevVal !== 0 ? ((currVal - prevVal) / Math.abs(prevVal)) * 100 : null;
      const isUp = deltaPct !== null && deltaPct > 0.5;
      const isDown = deltaPct !== null && deltaPct < -0.5;
      const maxBar = Math.max(1, Math.abs(currVal), Math.abs(prevVal));

      return (
        <Card key={node.id}>
          <CardContent className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">{label}</span>
              {deltaPct !== null && (
                <span
                  className={cn(
                    'inline-flex items-center gap-0.5 text-xs font-semibold tabular-nums',
                    isUp && 'text-emerald-600 dark:text-emerald-400',
                    isDown && 'text-rose-600 dark:text-rose-400',
                    !isUp && !isDown && 'text-muted-foreground',
                  )}
                >
                  {isUp && <ArrowUpRight className="h-3.5 w-3.5" />}
                  {isDown && <ArrowDownRight className="h-3.5 w-3.5" />}
                  {deltaPct > 0 ? '+' : ''}
                  {deltaPct.toFixed(1)}%
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <div className="text-[11px] text-muted-foreground truncate">{currLabel}</div>
                <div className="text-xl font-semibold tabular-nums">
                  {formatValue(currVal, fmt, currency)}
                </div>
                <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                  <div
                    className="h-full rounded-full bg-indigo-500"
                    style={{ width: `${(Math.abs(currVal) / maxBar) * 100}%` }}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="text-[11px] text-muted-foreground truncate">{prevLabel}</div>
                <div className="text-xl font-semibold tabular-nums text-muted-foreground">
                  {formatValue(prevVal, fmt, currency)}
                </div>
                <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                  <div
                    className="h-full rounded-full bg-muted-foreground/40"
                    style={{ width: `${(Math.abs(prevVal) / maxBar) * 100}%` }}
                  />
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      );
    }

    default:
      return undefined;
  }
}
