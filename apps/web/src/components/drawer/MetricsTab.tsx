import { useEffect, useState } from 'react';
import { Loader2, Plus, Sparkles, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import type { ConnectionSummary, SemanticMetricRecord } from '@/lib/types';
import { toast } from 'sonner';

interface MetricsTabProps {
  connection: ConnectionSummary | null;
}

export function MetricsTab({ connection }: MetricsTabProps) {
  const [metrics, setMetrics] = useState<SemanticMetricRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [seeding, setSeeding] = useState(false);

  const [displayName, setDisplayName] = useState('');
  const [name, setName] = useState('');
  const [sqlExpression, setSqlExpression] = useState('');
  const [tableName, setTableName] = useState('');
  const [filterClause, setFilterClause] = useState('');
  const [format, setFormat] = useState<SemanticMetricRecord['format']>('currency');
  const [synonymsInput, setSynonymsInput] = useState('');

  useEffect(() => {
    if (!connection) {
      setMetrics([]);
      return;
    }
    setLoading(true);
    api
      .listMetrics(connection.id)
      .then((res) => setMetrics(res.metrics))
      .catch(() => setMetrics([]))
      .finally(() => setLoading(false));
  }, [connection]);

  const handleSeed = async () => {
    if (!connection) return;
    setSeeding(true);
    try {
      const res = await api.seedSampleMetrics(connection.id);
      setMetrics(res.metrics);
      toast.success('Loaded starter metrics');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load starter metrics');
    } finally {
      setSeeding(false);
    }
  };

  const handleCreate = async () => {
    if (!connection || !displayName.trim() || !name.trim() || !sqlExpression.trim()) return;
    try {
      const synonyms = synonymsInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await api.createMetric(connection.id, {
        displayName: displayName.trim(),
        name: name.trim(),
        sqlExpression: sqlExpression.trim(),
        tableName: tableName.trim() || null,
        filterClause: filterClause.trim() || null,
        format,
        synonyms,
      });
      setMetrics(res.metrics);
      setDisplayName('');
      setName('');
      setSqlExpression('');
      setTableName('');
      setFilterClause('');
      setSynonymsInput('');
      setAdding(false);
      toast.success('Saved verified metric');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save metric');
    }
  };

  const handleDelete = async (metricId: string) => {
    if (!connection) return;
    try {
      const res = await api.deleteMetric(connection.id, metricId);
      setMetrics(res.metrics);
      toast.success('Metric removed');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete metric');
    }
  };

  if (!connection) {
    return (
      <div className="text-xs text-muted-foreground text-center py-12 px-6">
        Connect a database to define verified semantic metrics.
      </div>
    );
  }

  return (
    <div className="p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-xs font-medium text-foreground">Semantic Metrics</div>
          <div className="text-[10.5px] text-muted-foreground">
            Canonical SQL definitions injected into every prompt.
          </div>
        </div>
        <Button size="xs" variant="outline" onClick={() => setAdding((v) => !v)}>
          <Plus className="h-3 w-3" />
          Add
        </Button>
      </div>

      {adding && (
        <div className="rounded-xl border border-border bg-muted/30 p-3 space-y-2">
          <Input
            value={displayName}
            onChange={(e) => {
              const v = e.target.value;
              setDisplayName(v);
              if (!name) {
                setName(
                  v
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, '_')
                    .replace(/^_|_$/g, ''),
                );
              }
            }}
            placeholder="Display name (e.g. Paid Revenue)"
            className="h-7 text-xs"
          />
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="snake_case_key (e.g. paid_revenue_usd)"
            className="h-7 text-xs font-mono"
          />
          <Input
            value={sqlExpression}
            onChange={(e) => setSqlExpression(e.target.value)}
            placeholder="SQL expr (e.g. SUM(total_cents) / 100.0)"
            className="h-7 text-xs font-mono"
          />
          <div className="grid grid-cols-2 gap-2">
            <Input
              value={tableName}
              onChange={(e) => setTableName(e.target.value)}
              placeholder="Table (optional)"
              className="h-7 text-xs font-mono"
            />
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as SemanticMetricRecord['format'])}
              className="h-7 rounded-md border border-border bg-background px-2 text-xs outline-none"
            >
              <option value="currency">Currency</option>
              <option value="currency_cents">Cents ($)</option>
              <option value="number">Number</option>
              <option value="compact">Compact</option>
              <option value="percent">Percent</option>
            </select>
          </div>
          <Input
            value={filterClause}
            onChange={(e) => setFilterClause(e.target.value)}
            placeholder="WHERE filter (e.g. status = 'paid')"
            className="h-7 text-xs font-mono"
          />
          <Input
            value={synonymsInput}
            onChange={(e) => setSynonymsInput(e.target.value)}
            placeholder="Synonyms (comma-separated: revenue, sales)"
            className="h-7 text-xs"
          />
          <div className="flex justify-end gap-1.5 pt-1">
            <Button size="xs" variant="ghost" onClick={() => setAdding(false)}>
              Cancel
            </Button>
            <Button
              size="xs"
              onClick={handleCreate}
              disabled={!displayName.trim() || !name.trim() || !sqlExpression.trim()}
            >
              Save metric
            </Button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="py-8 flex justify-center">
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        </div>
      ) : metrics.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-5 text-center space-y-2.5">
          <p className="text-xs text-muted-foreground">
            No verified metrics defined yet for <strong>{connection.name}</strong>.
          </p>
          <Button size="xs" variant="secondary" onClick={handleSeed} disabled={seeding}>
            {seeding ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Sparkles className="h-3 w-3" />
            )}
            Load starter metrics
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          {metrics.map((m) => (
            <div
              key={m.id}
              className="group rounded-xl border border-border/80 bg-card/60 p-3 space-y-1.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-medium text-foreground truncate">
                      {m.displayName}
                    </span>
                    <Badge variant="success" className="text-[9.5px] py-0 px-1.5">
                      Verified
                    </Badge>
                  </div>
                  <div className="text-[10.5px] font-mono text-muted-foreground">{m.name}</div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDelete(m.id)}
                  className="opacity-0 group-hover:opacity-100 p-0.5 text-muted-foreground hover:text-destructive cursor-pointer"
                  title="Delete metric"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
              <div className="font-mono text-[10.5px] bg-muted/50 rounded-md px-2 py-1 text-foreground/85 break-all">
                {m.sqlExpression}
                {m.tableName ? ` FROM ${m.tableName}` : ''}
                {m.filterClause ? ` WHERE ${m.filterClause}` : ''}
              </div>
              {m.synonyms.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {m.synonyms.map((syn) => (
                    <span
                      key={syn}
                      className="text-[10px] rounded bg-muted px-1.5 py-0.5 text-muted-foreground"
                    >
                      {syn}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
