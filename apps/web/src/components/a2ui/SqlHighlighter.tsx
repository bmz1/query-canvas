import { useState } from 'react';
import { Check, ChevronDown, ChevronRight, Code2, Copy, Database, Play } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const SQL_KEYWORDS = new Set([
  'SELECT',
  'FROM',
  'WHERE',
  'JOIN',
  'LEFT',
  'RIGHT',
  'INNER',
  'OUTER',
  'FULL',
  'CROSS',
  'ON',
  'GROUP',
  'BY',
  'ORDER',
  'HAVING',
  'LIMIT',
  'OFFSET',
  'WITH',
  'AS',
  'AND',
  'OR',
  'NOT',
  'IN',
  'IS',
  'NULL',
  'CASE',
  'WHEN',
  'THEN',
  'ELSE',
  'END',
  'DISTINCT',
  'UNION',
  'ALL',
  'ASC',
  'DESC',
  'COUNT',
  'SUM',
  'AVG',
  'MIN',
  'MAX',
  'COALESCE',
  'ROUND',
  'DATE_TRUNC',
  'TO_CHAR',
  'FILTER',
  'OVER',
  'PARTITION',
  'CAST',
  'BETWEEN',
  'EXISTS',
  'TRUE',
  'FALSE',
  'INTERVAL',
]);

export function SqlCodeBlock({ sql }: { sql: string }) {
  const tokens = sql.split(/(\s+|,|\(|\)|'[^']*')/g);
  return (
    <pre className="font-mono text-[12px] leading-relaxed overflow-x-auto text-foreground/90 whitespace-pre-wrap break-words">
      {tokens.map((tok, i) => {
        if (!tok) return null;
        if (tok.startsWith("'") && tok.endsWith("'")) {
          return (
            <span key={i} className="text-emerald-600 dark:text-emerald-400">
              {tok}
            </span>
          );
        }
        if (/^\d+(\.\d+)?$/.test(tok)) {
          return (
            <span key={i} className="text-amber-600 dark:text-amber-400">
              {tok}
            </span>
          );
        }
        if (SQL_KEYWORDS.has(tok.toUpperCase())) {
          return (
            <span key={i} className="text-indigo-600 dark:text-indigo-400 font-medium">
              {tok}
            </span>
          );
        }
        return <span key={i}>{tok}</span>;
      })}
    </pre>
  );
}

interface SqlInspectorCardProps {
  title?: string;
  sql: string;
  executionMs?: number;
  rowCount?: number;
  truncated?: boolean;
  stats?: {
    rowsRead?: number;
    bytesRead?: number;
    elapsedSec?: number;
  };
  tables?: string[];
  defaultOpen?: boolean;
  onOpenInEditor?: (sql: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function SqlInspectorCard({
  title = 'SQL Query',
  sql,
  executionMs,
  rowCount,
  truncated,
  stats,
  tables,
  defaultOpen = false,
  onOpenInEditor,
}: SqlInspectorCardProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [copied, setCopied] = useState(false);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    await navigator.clipboard.writeText(sql);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="rounded-xl border border-border bg-muted/30 overflow-hidden">
      <div
        role="button"
        tabIndex={0}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => e.key === 'Enter' && setOpen((o) => !o)}
        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 cursor-pointer hover:bg-muted/60 transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0">
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
          )}
          <Code2 className="h-3.5 w-3.5 text-indigo-500 shrink-0" />
          <span className="text-xs font-medium text-foreground">{title}</span>
          {executionMs !== undefined && (
            <Badge variant="outline" className="font-mono text-[10px] py-0 tabular-nums">
              {executionMs}ms
            </Badge>
          )}
          {rowCount !== undefined && (
            <Badge
              variant={truncated ? 'warning' : 'secondary'}
              className="font-mono text-[10px] py-0 tabular-nums"
            >
              {rowCount.toLocaleString('en-US')} row{rowCount === 1 ? '' : 's'}
              {truncated ? ' (capped)' : ''}
            </Badge>
          )}
          {stats?.rowsRead !== undefined && (
            <Badge variant="outline" className="font-mono text-[10px] py-0 tabular-nums">
              {stats.rowsRead.toLocaleString('en-US')} read
              {stats.bytesRead !== undefined ? ` · ${formatBytes(stats.bytesRead)}` : ''}
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          {onOpenInEditor && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => onOpenInEditor(sql)}
              className="h-6 px-2 text-[11px]"
            >
              <Play className="h-2.5 w-2.5" />
              Edit SQL
            </Button>
          )}
          <Button variant="ghost" size="xs" onClick={handleCopy} className="h-6 px-2 text-[11px]">
            {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
      </div>

      {open && (
        <div className="border-t border-border bg-card px-3.5 py-3 space-y-2.5">
          <SqlCodeBlock sql={sql} />
          {tables && tables.length > 0 && (
            <div
              className={cn('flex flex-wrap items-center gap-1.5 pt-2 border-t border-border/60')}
            >
              <Database className="h-3 w-3 text-muted-foreground" />
              {tables.map((t) => (
                <span
                  key={t}
                  className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground"
                >
                  {t}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
