import { memo, useMemo, useState } from 'react';
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table';
import { ArrowUpDown, ChevronLeft, ChevronRight, Download, Search } from 'lucide-react';
import { formatValue, type A2uiActionSpec, type TableColumn } from '@chat-with-db/a2ui-catalog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { cn, exportRowsToCsv, exportRowsToJson } from '@/lib/utils';

interface A2uiDataTableProps {
  title?: string;
  subtitle?: string;
  columns: TableColumn[];
  rows: Record<string, unknown>[];
  pageSize?: number;
  searchable?: boolean;
  exportable?: boolean;
  rowClickAction?: A2uiActionSpec;
  onAction?: (action: A2uiActionSpec, payload?: Record<string, unknown>) => void;
}

function getBadgeTone(val: string) {
  const lower = val.toLowerCase();
  if (['paid', 'active', 'success', 'completed', 'owner'].includes(lower))
    return 'success' as const;
  if (['pending', 'trialing', 'past_due', 'warning', 'admin'].includes(lower))
    return 'warning' as const;
  if (['failed', 'refunded', 'canceled', 'error', 'destructive'].includes(lower))
    return 'destructive' as const;
  if (['enterprise', 'na', 'emea'].includes(lower)) return 'info' as const;
  return 'secondary' as const;
}

export const A2uiDataTable = memo(function A2uiDataTable({
  title,
  subtitle,
  columns,
  rows,
  pageSize = 10,
  searchable = true,
  exportable = true,
  rowClickAction,
  onAction,
}: A2uiDataTableProps) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [globalFilter, setGlobalFilter] = useState('');

  const tableCols = useMemo<ColumnDef<Record<string, unknown>>[]>(() => {
    return columns.map((col) => {
      const isRight =
        col.align === 'right' ||
        col.format === 'number' ||
        col.format === 'currency' ||
        col.format === 'currency_cents' ||
        col.format === 'compact' ||
        col.format === 'percent';

      return {
        accessorKey: col.key,
        header: ({ column }) => (
          <button
            type="button"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
            className={cn(
              'inline-flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground hover:text-foreground transition-colors cursor-pointer whitespace-nowrap',
              isRight && 'ml-auto',
            )}
          >
            {col.label}
            <ArrowUpDown className="h-3 w-3 opacity-50" />
          </button>
        ),
        cell: ({ getValue }) => {
          const val = getValue();
          if (val === null || val === undefined || val === '') {
            return <span className="text-muted-foreground/50">—</span>;
          }
          if (col.format === 'badge') {
            return <Badge variant={getBadgeTone(String(val))}>{String(val)}</Badge>;
          }
          const formatted = formatValue(val, col.format ?? 'text');
          return (
            <span
              className={cn(
                'block truncate max-w-[260px]',
                isRight && 'text-right font-mono tabular-nums',
                col.format === 'mono' && 'font-mono text-xs text-muted-foreground',
              )}
              title={String(val)}
            >
              {formatted}
            </span>
          );
        },
      };
    });
  }, [columns]);

  const table = useReactTable({
    data: rows,
    columns: tableCols,
    state: { sorting, globalFilter },
    onSortingChange: setSorting,
    onGlobalFilterChange: setGlobalFilter,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize } },
  });

  const safeFileBase = (title || 'query-results')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40);

  return (
    <Card className="overflow-hidden">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 pb-3">
        <div>
          {title && <CardTitle>{title}</CardTitle>}
          {subtitle && <CardDescription className="mt-1">{subtitle}</CardDescription>}
        </div>
        <div className="flex items-center gap-2">
          {searchable && rows.length > 4 && (
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
              <Input
                value={globalFilter ?? ''}
                onChange={(e) => setGlobalFilter(e.target.value)}
                placeholder="Filter rows…"
                className="h-7 w-40 pl-7 text-xs"
              />
            </div>
          )}
          {exportable && rows.length > 0 && (
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="xs"
                onClick={() => exportRowsToCsv(`${safeFileBase}.csv`, columns, rows)}
                title="Download CSV"
              >
                <Download className="h-3 w-3" />
                CSV
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => exportRowsToJson(`${safeFileBase}.json`, rows)}
                title="Download JSON"
              >
                JSON
              </Button>
            </div>
          )}
        </div>
      </CardHeader>

      <CardContent className="p-0">
        <div className="overflow-x-auto border-t border-border">
          <table className="w-full text-xs border-collapse">
            <thead className="bg-muted/40 sticky top-0">
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id} className="border-b border-border">
                  {hg.headers.map((header) => (
                    <th key={header.id} className="px-3.5 py-2.5 text-left font-medium">
                      {header.isPlaceholder
                        ? null
                        : flexRender(header.column.columnDef.header, header.getContext())}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody>
              {table.getRowModel().rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={columns.length}
                    className="px-4 py-8 text-center text-muted-foreground"
                  >
                    No rows match your filter.
                  </td>
                </tr>
              ) : (
                table.getRowModel().rows.map((row) => (
                  <tr
                    key={row.id}
                    onClick={() =>
                      rowClickAction && onAction?.(rowClickAction, { row: row.original })
                    }
                    className={cn(
                      'border-b border-border/60 last:border-b-0 transition-colors hover:bg-muted/40',
                      rowClickAction && 'cursor-pointer',
                    )}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className="px-3.5 py-2.5 text-[12.5px]">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {table.getPageCount() > 1 && (
          <div className="flex items-center justify-between px-3.5 py-2 border-t border-border bg-muted/20 text-[11px] text-muted-foreground">
            <span className="tabular-nums">
              Page {table.getState().pagination.pageIndex + 1} of {table.getPageCount()} ·{' '}
              {table.getFilteredRowModel().rows.length} rows
            </span>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon-sm"
                onClick={() => table.previousPage()}
                disabled={!table.getCanPreviousPage()}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="outline"
                size="icon-sm"
                onClick={() => table.nextPage()}
                disabled={!table.getCanNextPage()}
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
});
