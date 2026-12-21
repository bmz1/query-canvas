import { formatValue, type ChartSeries, type ValueFormat } from '@chat-with-db/a2ui-catalog';

export const CHART_COLORS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
  '#ec4899',
  '#14b8a6',
  '#f97316',
];

export const PIE_COLORS = [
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

export function formatChartAxisX(v: unknown, xFormat?: ValueFormat): string {
  const formatted = formatValue(v, xFormat ?? 'text');
  return formatted.length > 18 ? `${formatted.slice(0, 17)}…` : formatted;
}

export function formatChartAxisY(v: unknown, fmt?: ValueFormat, fallbackFmt?: ValueFormat): string {
  const activeFmt = fmt ?? fallbackFmt;
  if (activeFmt === 'currency' || activeFmt === 'currency_cents') {
    const n = activeFmt === 'currency_cents' ? Number(v) / 100 : Number(v);
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(n);
  }
  if (activeFmt === 'percent') return `${Number(v).toFixed(0)}%`;
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(
    Number(v),
  );
}

export function PieCustomTooltip({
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
    entry.name !== undefined && entry.name !== null
      ? formatValue(entry.name, xFormat ?? 'text')
      : '';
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

export function CustomTooltip({
  active,
  payload,
  label,
  series,
  xFormat,
  yFormat,
  showTotal = false,
}: {
  active?: boolean;
  payload?: Array<{
    name?: string;
    value?: unknown;
    dataKey?: string;
    color?: string;
    payload?: { fill?: string };
  }>;
  label?: unknown;
  series: ChartSeries[];
  xFormat?: ValueFormat;
  yFormat?: ValueFormat;
  showTotal?: boolean;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const labelText =
    label !== undefined && label !== null ? formatValue(label, xFormat ?? 'text') : '';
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
            <div
              key={String(entry.dataKey ?? idx)}
              className="flex items-center justify-between gap-4"
            >
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <span
                  className="inline-block h-2 w-2 rounded-full shrink-0"
                  style={{
                    backgroundColor:
                      entry.payload?.fill || entry.color || CHART_COLORS[idx % CHART_COLORS.length],
                  }}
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
