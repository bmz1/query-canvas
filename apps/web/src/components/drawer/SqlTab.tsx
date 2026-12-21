import { useState } from 'react';
import { Loader2, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { api } from '@/lib/api';
import type { ConnectionSummary, QueryPreviewResult } from '@/lib/types';
import { A2uiDataTable } from '../a2ui/A2uiDataTable';

interface SqlTabProps {
  connection: ConnectionSummary | null;
  sqlDraft: string;
  onSqlDraftChange: (sql: string) => void;
}

export function SqlTab({ connection, sqlDraft, onSqlDraftChange }: SqlTabProps) {
  const [sqlResult, setSqlResult] = useState<QueryPreviewResult | null>(null);
  const [sqlError, setSqlError] = useState<string | null>(null);
  const [sqlRunning, setSqlRunning] = useState(false);

  const handleRunSql = async () => {
    if (!connection || !sqlDraft.trim()) return;
    setSqlRunning(true);
    setSqlError(null);
    try {
      const res = await api.executeSql(connection.id, sqlDraft);
      setSqlResult(res);
    } catch (err) {
      setSqlError(err instanceof Error ? err.message : 'Query failed');
      setSqlResult(null);
    } finally {
      setSqlRunning(false);
    }
  };

  return (
    <div className="p-3.5 space-y-3">
      <Textarea
        value={sqlDraft}
        onChange={(e) => onSqlDraftChange(e.target.value)}
        rows={8}
        placeholder={
          connection?.engine === 'clickhouse'
            ? 'SELECT toStartOfMonth(event_time) AS month, count() FROM default.events GROUP BY 1'
            : 'SELECT region, COUNT(*) FROM public.orders GROUP BY 1'
        }
        className="font-mono text-xs leading-relaxed bg-muted/30"
      />
      <div className="flex items-center justify-between">
        <span className="text-[11px] text-muted-foreground">Read-only · max 1,000 rows</span>
        <Button
          size="sm"
          onClick={handleRunSql}
          disabled={sqlRunning || !connection || !sqlDraft.trim()}
        >
          {sqlRunning ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Play className="h-3.5 w-3.5" />
          )}
          Run
        </Button>
      </div>
      {sqlError && (
        <div className="rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive font-mono">
          {sqlError}
        </div>
      )}
      {sqlResult && (
        <A2uiDataTable
          subtitle={`${sqlResult.rowCount} rows · ${sqlResult.executionMs}ms`}
          columns={sqlResult.columns.map((c) => ({
            key: c.name,
            label: c.name,
            format: c.format as 'text' | 'number' | 'currency' | 'date',
          }))}
          rows={sqlResult.rows}
          pageSize={10}
          exportable
        />
      )}
    </div>
  );
}
