import { memo, useRef, useState } from 'react';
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
import {
  formatValue,
  type A2uiActionSpec,
  type ChartSeries,
  type ValueFormat,
} from '@chat-with-db/a2ui-catalog';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { A2uiDataTable } from './A2uiDataTable';
import { ChartControls, exportSvgContainerToPng, type EditableChartType } from './ChartControls';
import {
  CHART_COLORS,
  CustomTooltip,
  PIE_COLORS,
  PieCustomTooltip,
  formatChartAxisX,
  formatChartAxisY,
} from './chart-tooltips';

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
  onCrossFilter?: (column: string, value: string) => void;
  onUpdateSpec?: (patch: {
    chartType?: EditableChartType;
    title?: string;
    showLegend?: boolean;
    topN?: number | null;
    asTable?: boolean;
  }) => void;
  initialTopN?: number | null;
  initialAsTable?: boolean;
  clickAction?: A2uiActionSpec;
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
  onCrossFilter,
  onUpdateSpec,
  initialTopN = null,
  initialAsTable = false,
  clickAction,
}: A2uiChartProps) {
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const [localType, setLocalType] = useState<EditableChartType>(chartType);
  const [asTable, setAsTable] = useState(initialAsTable);
  const [topN, setTopN] = useState<number | null>(initialTopN);
  const [localLegend, setLocalLegend] = useState<boolean | undefined>(showLegend);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(title ?? '');

  // Keep local state in sync when parent surface updates (e.g. server RPC or reload)
  const effectiveType = onUpdateSpec ? chartType : localType;
  const legendVisible = localLegend ?? showLegend ?? series.length > 1;
  const displayedRows = topN ? rows.slice(0, topN) : rows;
  const formatX = (v: unknown) => formatChartAxisX(v, xFormat);
  const formatY = (v: unknown, fmt?: ValueFormat) => formatChartAxisY(v, fmt, yFormat);

  // Automatically enable a right-hand Y-axis when series magnitudes diverge (>8x)
  const seriesMaxes = series.map((s) =>
    displayedRows.reduce((max, r) => {
      const n = Math.abs(Number(r[s.key]));
      return Number.isFinite(n) && n > max ? n : max;
    }, 0),
  );
  const useDualAxis =
    (effectiveType === 'line' || effectiveType === 'area' || effectiveType === 'composed') &&
    series.length >= 2 &&
    seriesMaxes[0]! > 0 &&
    seriesMaxes
      .slice(1)
      .some((m) => m > 0 && (seriesMaxes[0]! / m >= 8 || m / seriesMaxes[0]! >= 8));

  const getAxisId = (s: ChartSeries, idx: number): 'left' | 'right' => {
    if (s.yAxis) return s.yAxis;
    if (!useDualAxis || idx === 0) return 'left';
    const ratio = seriesMaxes[0]! / Math.max(seriesMaxes[idx]!, 0.0001);
    return ratio >= 8 || ratio <= 0.125 ? 'right' : 'left';
  };
  const rightSeries = series.find((s, i) => getAxisId(s, i) === 'right');
  const isInteractive = Boolean(onCrossFilter || (onAction && clickAction));

  const handleClick = (data: unknown) => {
    const record =
      (data as { payload?: Record<string, unknown> })?.payload ?? (data as Record<string, unknown>);
    const val = record?.[xKey];
    if (val === undefined) return;
    if (onCrossFilter) {
      onCrossFilter(xKey, String(val));
      return;
    }
    if (onAction && clickAction) {
      onAction(clickAction, { dimension: xKey, value: val });
    }
  };

  const commitTitleEdit = () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === (title ?? '')) return;
    onUpdateSpec?.({ title: trimmed });
  };

  const renderChart = () => {
    if (displayedRows.length === 0) {
      return (
        <div className="flex items-center justify-center h-full text-xs text-muted-foreground">
          No data points to visualize.
        </div>
      );
    }

    if (effectiveType === 'pie' || effectiveType === 'donut') {
      const metric = series[0]!;
      const total = displayedRows.reduce((sum, r) => {
        const n = Number(r[metric.key]);
        return Number.isFinite(n) && n > 0 ? sum + n : sum;
      }, 0);
      const showSliceLabels = displayedRows.length <= 10;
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
        if (
          pct < 0.06 ||
          props.cx === undefined ||
          props.cy === undefined ||
          props.midAngle === undefined
        ) {
          return null;
        }
        const inner = props.innerRadius ?? 0;
        const outer = props.outerRadius ?? 0;
        const radius = inner + (outer - inner) * (effectiveType === 'donut' ? 0.5 : 0.62);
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
            data={displayedRows}
            dataKey={metric.key}
            nameKey={xKey}
            cx="50%"
            cy="50%"
            innerRadius={effectiveType === 'donut' ? '56%' : 0}
            outerRadius="82%"
            paddingAngle={effectiveType === 'donut' ? 2 : 0}
            stroke="var(--card)"
            strokeWidth={2}
            labelLine={false}
            label={showSliceLabels ? renderSliceLabel : false}
            isAnimationActive={false}
            onClick={(d) => handleClick(d)}
            className={isInteractive ? 'cursor-pointer' : undefined}
          >
            {displayedRows.map((_, idx) => (
              <Cell key={`cell-${idx}`} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
            ))}
          </Pie>
        </PieChart>
      );
    }

    if (effectiveType === 'horizontal_bar' || effectiveType === 'stacked_horizontal_bar') {
      const isStacked = effectiveType === 'stacked_horizontal_bar';
      const colorPerBar =
        !isStacked && series.length === 1 && xFormat !== 'date' && xFormat !== 'datetime';
      const chartData = colorPerBar
        ? displayedRows.map((r, rowIdx) => ({ ...r, fill: PIE_COLORS[rowIdx % PIE_COLORS.length] }))
        : displayedRows;
      return (
        <BarChart
          data={chartData}
          layout="vertical"
          margin={{ top: 4, right: 16, left: 8, bottom: 4 }}
        >
          {showGrid && (
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" horizontal={false} />
          )}
          <XAxis
            type="number"
            tickFormatter={(v) => formatY(v)}
            tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            type="category"
            dataKey={xKey}
            width={118}
            tickFormatter={formatX}
            tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            content={
              <CustomTooltip
                series={series}
                xFormat={xFormat}
                yFormat={yFormat}
                showTotal={isStacked}
              />
            }
            cursor={{ fill: 'var(--muted)', opacity: 0.45 }}
          />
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
              className={isInteractive ? 'cursor-pointer' : undefined}
            >
              {colorPerBar &&
                !s.color &&
                displayedRows.map((_, rowIdx) => (
                  <Cell key={`hbar-${rowIdx}`} fill={PIE_COLORS[rowIdx % PIE_COLORS.length]} />
                ))}
            </Bar>
          ))}
        </BarChart>
      );
    }

    if (effectiveType === 'line') {
      return (
        <LineChart
          data={displayedRows}
          margin={{ top: 8, right: rightSeries ? 8 : 16, left: 0, bottom: 4 }}
        >
          {showGrid && (
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          )}
          <XAxis
            dataKey={xKey}
            tickFormatter={formatX}
            tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
            axisLine={false}
            tickLine={false}
            minTickGap={16}
          />
          <YAxis
            yAxisId="left"
            tickFormatter={(v) => formatY(v, series[0]?.format)}
            tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
            axisLine={false}
            tickLine={false}
            width={58}
          />
          {rightSeries && (
            <YAxis
              yAxisId="right"
              orientation="right"
              tickFormatter={(v) => formatY(v, rightSeries.format)}
              tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
              axisLine={false}
              tickLine={false}
              width={44}
            />
          )}
          <Tooltip
            content={<CustomTooltip series={series} xFormat={xFormat} yFormat={yFormat} />}
          />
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
                dot={
                  displayedRows.length <= 24
                    ? { r: 2.5, fill: color, stroke: color, strokeWidth: 0 }
                    : false
                }
                activeDot={{ r: 5, fill: color, strokeWidth: 2, stroke: 'var(--card)' }}
              />
            );
          })}
        </LineChart>
      );
    }

    if (effectiveType === 'area' || effectiveType === 'stacked_area') {
      const isStacked = effectiveType === 'stacked_area';
      const safeGradId = (key: string) => `grad-${key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
      return (
        <AreaChart
          data={displayedRows}
          margin={{ top: 8, right: !isStacked && rightSeries ? 8 : 16, left: 0, bottom: 4 }}
        >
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
          {showGrid && (
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          )}
          <XAxis
            dataKey={xKey}
            tickFormatter={formatX}
            tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
            axisLine={false}
            tickLine={false}
            minTickGap={16}
          />
          <YAxis
            yAxisId="left"
            tickFormatter={(v) => formatY(v, series[0]?.format)}
            tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
            axisLine={false}
            tickLine={false}
            width={58}
          />
          {!isStacked && rightSeries && (
            <YAxis
              yAxisId="right"
              orientation="right"
              tickFormatter={(v) => formatY(v, rightSeries.format)}
              tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
              axisLine={false}
              tickLine={false}
              width={44}
            />
          )}
          <Tooltip
            content={
              <CustomTooltip
                series={series}
                xFormat={xFormat}
                yFormat={yFormat}
                showTotal={isStacked}
              />
            }
          />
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

    if (effectiveType === 'scatter') {
      const yMetric = series[0]!;
      return (
        <ScatterChart margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
          {showGrid && <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />}
          <XAxis
            dataKey={xKey}
            name={xKey}
            tickFormatter={(v) => formatY(v)}
            tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            dataKey={yMetric.key}
            name={yMetric.label}
            tickFormatter={(v) => formatY(v)}
            tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
            axisLine={false}
            tickLine={false}
            width={58}
          />
          <Tooltip
            content={<CustomTooltip series={series} xFormat={xFormat} yFormat={yFormat} />}
            cursor={{ strokeDasharray: '3 3' }}
          />
          <Scatter data={displayedRows} fill={CHART_COLORS[0]} isAnimationActive={false} />
        </ScatterChart>
      );
    }

    if (effectiveType === 'composed') {
      return (
        <ComposedChart data={displayedRows} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
          {showGrid && (
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          )}
          <XAxis
            dataKey={xKey}
            tickFormatter={formatX}
            tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            yAxisId="left"
            tickFormatter={(v) => formatY(v, series[0]?.format)}
            tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
            axisLine={false}
            tickLine={false}
            width={58}
          />
          {rightSeries && (
            <YAxis
              yAxisId="right"
              orientation="right"
              tickFormatter={(v) => formatY(v, rightSeries.format)}
              tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
              axisLine={false}
              tickLine={false}
              width={44}
            />
          )}
          <Tooltip
            content={<CustomTooltip series={series} xFormat={xFormat} yFormat={yFormat} />}
          />
          {legendVisible && <Legend wrapperStyle={{ fontSize: '12px' }} />}
          {series.map((s, idx) => {
            const color = s.color || CHART_COLORS[idx % CHART_COLORS.length];
            const axisId = getAxisId(s, idx);
            if (s.type === 'line' || (idx > 0 && !s.type)) {
              return (
                <Line
                  key={s.key}
                  yAxisId={axisId}
                  type="monotone"
                  dataKey={s.key}
                  name={s.label}
                  stroke={color}
                  strokeWidth={2.25}
                  isAnimationActive={false}
                  dot={false}
                />
              );
            }
            if (s.type === 'area') {
              return (
                <Area
                  key={s.key}
                  yAxisId={axisId}
                  type="monotone"
                  dataKey={s.key}
                  name={s.label}
                  stroke={color}
                  fill={color}
                  fillOpacity={0.15}
                  isAnimationActive={false}
                />
              );
            }
            return (
              <Bar
                key={s.key}
                yAxisId={axisId}
                dataKey={s.key}
                name={s.label}
                fill={color}
                radius={[6, 6, 0, 0]}
                isAnimationActive={false}
              />
            );
          })}
        </ComposedChart>
      );
    }

    const isStacked = effectiveType === 'stacked_bar';
    const colorPerBar =
      !isStacked && series.length === 1 && xFormat !== 'date' && xFormat !== 'datetime';
    const chartData = colorPerBar
      ? displayedRows.map((r, rowIdx) => ({ ...r, fill: PIE_COLORS[rowIdx % PIE_COLORS.length] }))
      : displayedRows;
    return (
      <BarChart data={chartData} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
        {showGrid && (
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
        )}
        <XAxis
          dataKey={xKey}
          tickFormatter={formatX}
          tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
          axisLine={false}
          tickLine={false}
          minTickGap={16}
        />
        <YAxis
          tickFormatter={(v) => formatY(v)}
          tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
          axisLine={false}
          tickLine={false}
          width={58}
        />
        <Tooltip
          content={
            <CustomTooltip
              series={series}
              xFormat={xFormat}
              yFormat={yFormat}
              showTotal={isStacked}
            />
          }
          cursor={{ fill: 'var(--muted)', opacity: 0.4 }}
        />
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
            className={isInteractive ? 'cursor-pointer' : undefined}
          >
            {colorPerBar &&
              !s.color &&
              displayedRows.map((_, rowIdx) => (
                <Cell key={`bar-${rowIdx}`} fill={PIE_COLORS[rowIdx % PIE_COLORS.length]} />
              ))}
          </Bar>
        ))}
      </BarChart>
    );
  };

  const displayChartType = effectiveType;
  const activeRows = displayedRows;

  return (
    <Card className="overflow-hidden group/chart">
      <CardHeader className="space-y-2 pb-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            {editingTitle ? (
              <input
                type="text"
                autoFocus
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitleEdit}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitTitleEdit();
                  if (e.key === 'Escape') {
                    setTitleDraft(title ?? '');
                    setEditingTitle(false);
                  }
                }}
                className="w-full max-w-sm rounded-md border border-ring bg-background px-2 py-0.5 text-sm font-semibold outline-none"
              />
            ) : (
              title && (
                <CardTitle
                  className={
                    onUpdateSpec ? 'cursor-text hover:text-indigo-500 transition-colors' : undefined
                  }
                  title={onUpdateSpec ? 'Click to rename chart' : undefined}
                  onClick={() => {
                    if (!onUpdateSpec) return;
                    setTitleDraft(title);
                    setEditingTitle(true);
                  }}
                >
                  {title}
                </CardTitle>
              )
            )}
            {subtitle && <CardDescription className="mt-1">{subtitle}</CardDescription>}
          </div>
          {isInteractive && !asTable && (
            <span className="text-[11px] text-muted-foreground hidden sm:inline shrink-0">
              {onCrossFilter ? 'Click a bar/point to cross-filter' : 'Click a point to drill down'}
            </span>
          )}
        </div>

        <ChartControls
          chartType={displayChartType}
          asTable={asTable}
          topN={topN}
          showLegend={legendVisible}
          onChangeType={(next) => {
            if (next === 'table') {
              setAsTable(true);
              onUpdateSpec?.({ asTable: true });
            } else {
              setAsTable(false);
              setLocalType(next);
              onUpdateSpec?.({ chartType: next, asTable: false });
            }
          }}
          onChangeTopN={(next) => {
            setTopN(next);
            onUpdateSpec?.({ topN: next });
          }}
          onToggleLegend={() => {
            const next = !legendVisible;
            setLocalLegend(next);
            onUpdateSpec?.({ showLegend: next });
          }}
          onExportPng={() => exportSvgContainerToPng(chartContainerRef.current, title ?? 'chart')}
        />
      </CardHeader>
      <CardContent className="pt-1">
        {asTable ? (
          <A2uiDataTable
            columns={[
              { key: xKey, label: xKey, format: xFormat },
              ...series.map((s) => ({
                key: s.key,
                label: s.label,
                format: s.format ?? yFormat,
                align: 'right' as const,
              })),
            ]}
            rows={activeRows}
            pageSize={10}
            searchable={activeRows.length > 5}
            exportable
          />
        ) : (
          <div ref={chartContainerRef} style={{ width: '100%', height }}>
            <ResponsiveContainer width="100%" height="100%">
              {renderChart()}
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
});
