import { memo } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatValue, type A2uiActionSpec, type ChartSeries, type ValueFormat } from '@chat-with-db/a2ui-catalog';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

const CHART_COLORS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
  '#ec4899',
  '#14b8a6',
  '#f97316',
];

const PIE_COLORS = [
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
  'var(--chart-1)',
  '#ec4899',
  '#14b8a6',
  '#f97316',
  '#8b5cf6',
  '#84cc16',
];

interface A2uiChartProps {
  chartType:
    | 'bar'
    | 'stacked_bar'
    | 'horizontal_bar'
    | 'stacked_horizontal_bar'
    | 'line'
    | 'area'
    | 'stacked_area'
    | 'pie'
    | 'donut'
    | 'scatter'
    | 'composed';
  title?: string;
  subtitle?: string;
  rows: Record<string, unknown>[];
  xKey: string;
  series: ChartSeries[];
  xFormat?: ValueFormat;
  yFormat?: ValueFormat;
  height?: number;
  showLegend?: boolean;
  showGrid?: boolean;
  onAction?: (action: A2uiActionSpec, payload?: Record<string, unknown>) => void;
  clickAction?: A2uiActionSpec;
}

function PieCustomTooltip({
  active,
  payload,
  total,
  xFormat,
  yFormat,
}: {
  active?: boolean;
  payload?: Array<{ name?: unknown; value?: unknown; payload?: { fill?: string } }>;
  total: number;
  xFormat?: ValueFormat;
  yFormat?: ValueFormat;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const entry = payload[0]!;
  const nameText =
    entry.name !== undefined && entry.name !== null ? formatValue(entry.name, xFormat ?? 'text') : '';
  const numVal = Number(entry.value);
  const pct = total > 0 && Number.isFinite(numVal) ? (numVal / total) * 100 : null;

  return (
    <div className="rounded-xl border border-border bg-popover/95 px-3 py-2.5 shadow-lg backdrop-blur-md text-xs space-y-1">
      <div className="flex items-center gap-1.5 font-medium text-foreground">
        <span
          className="inline-block h-2 w-2 rounded-full shrink-0"
          style={{ backgroundColor: entry.payload?.fill || PIE_COLORS[0] }}
        />
        <span>{nameText}</span>
      </div>
      <div className="flex items-center justify-between gap-4 pl-3.5">
        <span className="font-mono font-medium tabular-nums text-foreground">
          {formatValue(entry.value, yFormat ?? 'number')}
        </span>
        {pct !== null && (
          <span className="font-mono tabular-nums text-muted-foreground">{pct.toFixed(1)}%</span>
        )}
      </div>
    </div>
  );
}

function CustomTooltip({
  active,
  payload,
  label,
  series,
  xFormat,
  yFormat,
  showTotal = false,
}: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: unknown; dataKey?: string; color?: string }>;
  label?: unknown;
  series: ChartSeries[];
  xFormat?: ValueFormat;
  yFormat?: ValueFormat;
  showTotal?: boolean;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const labelText = label !== undefined && label !== null ? formatValue(label, xFormat ?? 'text') : '';
  const total =
    showTotal && payload.length > 1
      ? payload.reduce((acc, entry) => {
          const n = Number(entry.value);
          return Number.isFinite(n) ? acc + n : acc;
        }, 0)
      : null;
  const totalFmt = series[0]?.format ?? yFormat ?? 'number';

  return (
    <div className="rounded-xl border border-border bg-popover/95 px-3 py-2.5 shadow-lg backdrop-blur-md text-xs">
      {labelText && <div className="mb-1.5 font-medium text-foreground">{labelText}</div>}
      <div className="space-y-1">
        {payload.map((entry, idx) => {
          const s = series.find((item) => item.key === entry.dataKey);
          const fmt = s?.format ?? yFormat ?? 'number';
          return (
            <div key={String(entry.dataKey ?? idx)} className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <span
                  className="inline-block h-2 w-2 rounded-full shrink-0"
                  style={{ backgroundColor: entry.color || CHART_COLORS[idx % CHART_COLORS.length] }}
                />
                <span>{s?.label ?? entry.name}</span>
              </div>
              <span className="font-mono font-medium tabular-nums text-foreground">
                {formatValue(entry.value, fmt)}
              </span>
            </div>
          );
        })}
      </div>
      {total !== null && (
        <div className="mt-1.5 pt-1.5 border-t border-border flex items-center justify-between gap-4 font-medium text-foreground">
          <span className="text-muted-foreground">Total</span>
          <span className="font-mono tabular-nums">{formatValue(total, totalFmt)}</span>
        </div>
      )}
    </div>
  );
}

export const A2uiChart = memo(function A2uiChart({
  chartType,
  title,
  subtitle,
  rows,
  xKey,
  series,
  xFormat,
  yFormat,
  height = 300,
  showLegend,
  showGrid = true,
  onAction,
  clickAction,
}: A2uiChartProps) {
  const legendVisible = showLegend ?? series.length > 1;
  const formatX = (v: unknown) => {
    const formatted = formatValue(v, xFormat ?? 'text');
    return formatted.length > 18 ? `${formatted.slice(0, 17)}…` : formatted;
  };
  const formatY = (v: unknown, fmt?: ValueFormat) => {
    const activeFmt = fmt ?? yFormat;
    if (activeFmt === 'currency' || activeFmt === 'currency_cents') {
      const n = activeFmt === 'currency_cents' ? Number(v) / 100 : Number(v);
      return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 }).format(n);
    }
    if (activeFmt === 'percent') return `${Number(v).toFixed(0)}%`;
    return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(Number(v));
  };

  // Automatically enable a right-hand Y-axis when series magnitudes diverge (>8x),
  // e.g. Revenue ($45,000) alongside Order Count (97).
  const seriesMaxes = series.map((s) =>
    rows.reduce((max, r) => {
      const n = Math.abs(Number(r[s.key]));
      return Number.isFinite(n) && n > max ? n : max;
    }, 0)
  );
  const useDualAxis =
    (chartType === 'line' || chartType === 'area' || chartType === 'composed') &&
    series.length >= 2 &&
    seriesMaxes[0]! > 0 &&
    seriesMaxes.slice(1).some((m) => m > 0 && (seriesMaxes[0]! / m >= 8 || m / seriesMaxes[0]! >= 8));

  const getAxisId = (s: ChartSeries, idx: number): 'left' | 'right' => {
    if (s.yAxis) return s.yAxis;
    if (!useDualAxis || idx === 0) return 'left';
    const ratio = seriesMaxes[0]! / Math.max(seriesMaxes[idx]!, 0.0001);
    return ratio >= 8 || ratio <= 0.125 ? 'right' : 'left';
  };
  const rightSeries = series.find((s, i) => getAxisId(s, i) === 'right');

  const handleClick = (data: unknown) => {
    if (!onAction || !clickAction) return;
    const record = (data as { payload?: Record<string, unknown> })?.payload ?? (data as Record<string, unknown>);
    const val = record?.[xKey];
    if (val === undefined) return;
    onAction(clickAction, { dimension: xKey, value: val });
  };

  const renderChart = () => {
    if (rows.length === 0) {
      return (
        <div className="flex items-center justify-center h-full text-xs text-muted-foreground">
          No data points to visualize.
        </div>
      );
    }

    if (chartType === 'pie' || chartType === 'donut') {
      const metric = series[0]!;
      const total = rows.reduce((sum, r) => {
        const n = Number(r[metric.key]);
        return Number.isFinite(n) && n > 0 ? sum + n : sum;
      }, 0);
      const showSliceLabels = rows.length <= 10;
      const RADIAN = Math.PI / 180;
      const renderSliceLabel = (props: {
        cx?: number;
        cy?: number;
        midAngle?: number;
        innerRadius?: number;
        outerRadius?: number;
        percent?: number;
      }) => {
        const pct = props.percent ?? 0;
        if (pct < 0.06 || props.cx === undefined || props.cy === undefined || props.midAngle === undefined) {
          return null;
        }
        const inner = props.innerRadius ?? 0;
        const outer = props.outerRadius ?? 0;
        const radius = inner + (outer - inner) * (chartType === 'donut' ? 0.5 : 0.62);
        const x = props.cx + radius * Math.cos(-props.midAngle * RADIAN);
        const y = props.cy + radius * Math.sin(-props.midAngle * RADIAN);
        return (
          <text
            x={x}
            y={y}
            fill="#ffffff"
            textAnchor="middle"
            dominantBaseline="central"
            className="text-[10.5px] font-medium pointer-events-none"
            style={{ textShadow: '0 1px 2px rgba(0,0,0,0.45)' }}
          >
            {`${Math.round(pct * 100)}%`}
          </text>
        );
      };

      return (
        <PieChart>
          <Tooltip
            content={
              <PieCustomTooltip
                total={total}
                xFormat={xFormat}
                yFormat={metric.format ?? yFormat}
              />
            }
          />
          {legendVisible && (
            <Legend
              wrapperStyle={{ fontSize: '12px' }}
              formatter={(value) => (
                <span className="text-muted-foreground">
                  {formatValue(value, xFormat ?? 'text')}
                </span>
              )}
            />
          )}
          <Pie
            data={rows}
            dataKey={metric.key}
            nameKey={xKey}
            cx="50%"
            cy="50%"
            innerRadius={chartType === 'donut' ? '56%' : 0}
            outerRadius="82%"
            paddingAngle={chartType === 'donut' ? 2 : 0}
            stroke="var(--card)"
            strokeWidth={2}
            labelLine={false}
            label={showSliceLabels ? renderSliceLabel : false}
            isAnimationActive={false}
            onClick={(d) => handleClick(d)}
            className={clickAction ? 'cursor-pointer' : undefined}
          >
            {rows.map((_, idx) => (
              <Cell key={`cell-${idx}`} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
            ))}
          </Pie>
        </PieChart>
      );
    }

    if (chartType === 'horizontal_bar' || chartType === 'stacked_horizontal_bar') {
      const isStacked = chartType === 'stacked_horizontal_bar';
      return (
        <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 4 }}>
          {showGrid && <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" horizontal={false} />}
          <XAxis type="number" tickFormatter={(v) => formatY(v)} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} />
          <YAxis
            type="category"
            dataKey={xKey}
            width={118}
            tickFormatter={formatX}
            tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip content={<CustomTooltip series={series} xFormat={xFormat} yFormat={yFormat} showTotal={isStacked} />} cursor={{ fill: 'var(--muted)', opacity: 0.45 }} />
          {legendVisible && <Legend wrapperStyle={{ fontSize: '12px' }} />}
          {series.map((s, idx) => (
            <Bar
              key={s.key}
              dataKey={s.key}
              name={s.label}
              stackId={isStacked ? 'stack' : undefined}
              fill={s.color || CHART_COLORS[idx % CHART_COLORS.length]}
              radius={isStacked && idx < series.length - 1 ? [0, 0, 0, 0] : [0, 6, 6, 0]}
              isAnimationActive={false}
              onClick={(d) => handleClick(d)}
              className={clickAction ? 'cursor-pointer' : undefined}
            />
          ))}
        </BarChart>
      );
    }

    if (chartType === 'line') {
      return (
        <LineChart data={rows} margin={{ top: 8, right: rightSeries ? 8 : 16, left: 0, bottom: 4 }}>
          {showGrid && <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />}
          <XAxis dataKey={xKey} tickFormatter={formatX} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} minTickGap={16} />
          <YAxis yAxisId="left" tickFormatter={(v) => formatY(v, series[0]?.format)} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} width={58} />
          {rightSeries && (
            <YAxis yAxisId="right" orientation="right" tickFormatter={(v) => formatY(v, rightSeries.format)} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} width={44} />
          )}
          <Tooltip content={<CustomTooltip series={series} xFormat={xFormat} yFormat={yFormat} />} />
          {legendVisible && <Legend wrapperStyle={{ fontSize: '12px' }} />}
          {series.map((s, idx) => {
            const color = s.color || CHART_COLORS[idx % CHART_COLORS.length];
            return (
              <Line
                key={s.key}
                yAxisId={getAxisId(s, idx)}
                type="monotone"
                dataKey={s.key}
                name={s.label}
                stroke={color}
                strokeWidth={2.25}
                isAnimationActive={false}
                dot={rows.length <= 24 ? { r: 2.5, fill: color, stroke: color, strokeWidth: 0 } : false}
                activeDot={{ r: 5, fill: color, strokeWidth: 2, stroke: 'var(--card)' }}
              />
            );
          })}
        </LineChart>
      );
    }

    if (chartType === 'area' || chartType === 'stacked_area') {
      const isStacked = chartType === 'stacked_area';
      const safeGradId = (key: string) => `grad-${key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
      return (
        <AreaChart data={rows} margin={{ top: 8, right: !isStacked && rightSeries ? 8 : 16, left: 0, bottom: 4 }}>
          <defs>
            {series.map((s, idx) => {
              const color = s.color || CHART_COLORS[idx % CHART_COLORS.length];
              return (
                <linearGradient key={s.key} id={safeGradId(s.key)} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={color} stopOpacity={isStacked ? 0.52 : 0.28} />
                  <stop offset="100%" stopColor={color} stopOpacity={isStacked ? 0.18 : 0.02} />
                </linearGradient>
              );
            })}
          </defs>
          {showGrid && <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />}
          <XAxis dataKey={xKey} tickFormatter={formatX} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} minTickGap={16} />
          <YAxis yAxisId="left" tickFormatter={(v) => formatY(v, series[0]?.format)} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} width={58} />
          {!isStacked && rightSeries && (
            <YAxis yAxisId="right" orientation="right" tickFormatter={(v) => formatY(v, rightSeries.format)} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} width={44} />
          )}
          <Tooltip content={<CustomTooltip series={series} xFormat={xFormat} yFormat={yFormat} showTotal={isStacked} />} />
          {legendVisible && <Legend wrapperStyle={{ fontSize: '12px' }} />}
          {series.map((s, idx) => {
            const color = s.color || CHART_COLORS[idx % CHART_COLORS.length];
            return (
              <Area
                key={s.key}
                yAxisId={isStacked ? 'left' : getAxisId(s, idx)}
                type="monotone"
                stackId={isStacked ? 'stack' : undefined}
                dataKey={s.key}
                name={s.label}
                stroke={color}
                strokeWidth={2}
                isAnimationActive={false}
                fill={`url(#${safeGradId(s.key)})`}
              />
            );
          })}
        </AreaChart>
      );
    }

    if (chartType === 'scatter') {
      const yMetric = series[0]!;
      return (
        <ScatterChart margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
          {showGrid && <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />}
          <XAxis dataKey={xKey} name={xKey} tickFormatter={(v) => formatY(v)} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} />
          <YAxis dataKey={yMetric.key} name={yMetric.label} tickFormatter={(v) => formatY(v)} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} width={58} />
          <Tooltip content={<CustomTooltip series={series} xFormat={xFormat} yFormat={yFormat} />} cursor={{ strokeDasharray: '3 3' }} />
          <Scatter data={rows} fill={CHART_COLORS[0]} isAnimationActive={false} />
        </ScatterChart>
      );
    }

    if (chartType === 'composed') {
      return (
        <ComposedChart data={rows} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
          {showGrid && <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />}
          <XAxis dataKey={xKey} tickFormatter={formatX} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} />
          <YAxis yAxisId="left" tickFormatter={(v) => formatY(v, series[0]?.format)} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} width={58} />
          {rightSeries && (
            <YAxis yAxisId="right" orientation="right" tickFormatter={(v) => formatY(v, rightSeries.format)} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} width={44} />
          )}
          <Tooltip content={<CustomTooltip series={series} xFormat={xFormat} yFormat={yFormat} />} />
          {legendVisible && <Legend wrapperStyle={{ fontSize: '12px' }} />}
          {series.map((s, idx) => {
            const color = s.color || CHART_COLORS[idx % CHART_COLORS.length];
            const axisId = getAxisId(s, idx);
            if (s.type === 'line' || (idx > 0 && !s.type)) {
              return <Line key={s.key} yAxisId={axisId} type="monotone" dataKey={s.key} name={s.label} stroke={color} strokeWidth={2.25} isAnimationActive={false} dot={false} />;
            }
            if (s.type === 'area') {
              return <Area key={s.key} yAxisId={axisId} type="monotone" dataKey={s.key} name={s.label} stroke={color} fill={color} fillOpacity={0.15} isAnimationActive={false} />;
            }
            return <Bar key={s.key} yAxisId={axisId} dataKey={s.key} name={s.label} fill={color} radius={[6, 6, 0, 0]} isAnimationActive={false} />;
          })}
        </ComposedChart>
      );
    }

    // Default: bar / stacked_bar
    const isStacked = chartType === 'stacked_bar';
    return (
      <BarChart data={rows} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
        {showGrid && <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />}
        <XAxis dataKey={xKey} tickFormatter={formatX} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} minTickGap={16} />
        <YAxis tickFormatter={(v) => formatY(v)} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} width={58} />
        <Tooltip content={<CustomTooltip series={series} xFormat={xFormat} yFormat={yFormat} showTotal={isStacked} />} cursor={{ fill: 'var(--muted)', opacity: 0.4 }} />
        {legendVisible && <Legend wrapperStyle={{ fontSize: '12px' }} />}
        {series.map((s, idx) => (
          <Bar
            key={s.key}
            dataKey={s.key}
            name={s.label}
            stackId={isStacked ? 'stack' : undefined}
            fill={s.color || CHART_COLORS[idx % CHART_COLORS.length]}
            radius={isStacked && idx < series.length - 1 ? [0, 0, 0, 0] : [6, 6, 0, 0]}
            isAnimationActive={false}
            onClick={(d) => handleClick(d)}
            className={clickAction ? 'cursor-pointer' : undefined}
          />
        ))}
      </BarChart>
    );
  };

  return (
    <Card className="overflow-hidden">
      {(title || subtitle) && (
        <CardHeader className="flex-row items-center justify-between gap-2 pb-2">
          <div>
            {title && <CardTitle>{title}</CardTitle>}
            {subtitle && <CardDescription className="mt-1">{subtitle}</CardDescription>}
          </div>
          {clickAction && (
            <span className="text-[11px] text-muted-foreground hidden sm:inline">Click a point to drill down</span>
          )}
        </CardHeader>
      )}
      <CardContent className="pt-1">
        <div style={{ width: '100%', height }}>
          <ResponsiveContainer width="100%" height="100%">
            {renderChart()}
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
});
