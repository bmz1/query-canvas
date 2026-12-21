import { Download, Table2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export type EditableChartType =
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

const TYPE_OPTIONS: Array<{ value: EditableChartType | 'table'; label: string }> = [
  { value: 'bar', label: 'Bar' },
  { value: 'stacked_bar', label: 'Stacked' },
  { value: 'horizontal_bar', label: 'H-Bar' },
  { value: 'line', label: 'Line' },
  { value: 'area', label: 'Area' },
  { value: 'pie', label: 'Pie' },
  { value: 'donut', label: 'Donut' },
  { value: 'table', label: 'Table' },
];

interface ChartControlsProps {
  chartType: EditableChartType;
  asTable: boolean;
  topN: number | null;
  showLegend: boolean;
  onChangeType: (next: EditableChartType | 'table') => void;
  onChangeTopN: (next: number | null) => void;
  onToggleLegend: () => void;
  onExportPng: () => void;
}

export function ChartControls({
  chartType,
  asTable,
  topN,
  showLegend,
  onChangeType,
  onChangeTopN,
  onToggleLegend,
  onExportPng,
}: ChartControlsProps) {
  const activeType = asTable ? 'table' : chartType;
  return (
    <div className="flex flex-wrap items-center gap-1.5 opacity-80 group-hover/chart:opacity-100 transition-opacity">
      <div className="inline-flex items-center rounded-md border border-border/70 bg-muted/40 p-0.5 gap-0.5">
        {TYPE_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChangeType(opt.value)}
            className={cn(
              'px-1.5 py-0.5 rounded text-[10px] font-medium transition-colors cursor-pointer',
              activeType === opt.value
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {opt.value === 'table' ? (
              <span className="inline-flex items-center gap-0.5">
                <Table2 className="h-2.5 w-2.5" />
                {opt.label}
              </span>
            ) : (
              opt.label
            )}
          </button>
        ))}
      </div>

      <select
        aria-label="Top rows limit"
        value={topN ?? 'all'}
        onChange={(e) => {
          const val = e.target.value;
          onChangeTopN(val === 'all' ? null : Number(val));
        }}
        className="h-6 rounded-md border border-border/70 bg-background px-1.5 text-[10px] text-muted-foreground outline-none cursor-pointer"
      >
        <option value="all">All</option>
        <option value="5">Top 5</option>
        <option value="10">Top 10</option>
        <option value="20">Top 20</option>
      </select>

      <Button
        variant={showLegend ? 'secondary' : 'ghost'}
        size="xs"
        className="h-6 px-1.5 text-[10px]"
        onClick={onToggleLegend}
        title="Toggle legend"
      >
        Legend
      </Button>

      <Button
        variant="ghost"
        size="xs"
        className="h-6 px-1.5 text-[10px]"
        onClick={onExportPng}
        title="Export chart as PNG"
      >
        <Download className="h-3 w-3" />
      </Button>
    </div>
  );
}

export function exportSvgContainerToPng(container: HTMLDivElement | null, filename: string) {
  if (!container) return;
  const svg = container.querySelector('svg');
  if (!svg) return;
  const rect = svg.getBoundingClientRect();
  const width = Math.max(400, Math.round(rect.width));
  const height = Math.max(240, Math.round(rect.height));

  const cloned = svg.cloneNode(true) as SVGSVGElement;
  cloned.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  cloned.setAttribute('width', String(width));
  cloned.setAttribute('height', String(height));

  const svgStr = new XMLSerializer().serializeToString(cloned);
  const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.onload = () => {
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const isDark = document.documentElement.classList.contains('dark');
      ctx.fillStyle = isDark ? '#09090b' : '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0, width, height);
      const a = document.createElement('a');
      a.download = `${filename.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'chart'}.png`;
      a.href = canvas.toDataURL('image/png');
      a.click();
    }
    URL.revokeObjectURL(url);
  };
  img.src = url;
}
