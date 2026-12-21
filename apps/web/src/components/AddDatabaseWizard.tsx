import { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  Eye,
  Loader2,
  Lock,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import type {
  ConnectionSummary,
  DatabaseEngine,
  DiscoveredObject,
  DiscoveredSchema,
  PrivilegeAudit,
} from '@/lib/types';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

const DB_COLORS = ['#6366f1', '#10b981', '#0ea5e9', '#f59e0b', '#ec4899', '#71717a'];

const PG_RO_ROLE_SNIPPET = `CREATE ROLE chatdb_ro WITH LOGIN PASSWORD 'change_me';
GRANT CONNECT ON DATABASE your_db TO chatdb_ro;
GRANT USAGE ON SCHEMA public TO chatdb_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO chatdb_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO chatdb_ro;
ALTER ROLE chatdb_ro SET default_transaction_read_only = on;`;

const CH_RO_ROLE_SNIPPET = `CREATE USER chatdb_ro IDENTIFIED WITH sha256_password BY 'change_me'
  SETTINGS readonly = 1;
GRANT SELECT ON your_db.* TO chatdb_ro;`;

const STEPS = [
  { n: 1 as const, label: 'Connect' },
  { n: 2 as const, label: 'Verify' },
  { n: 3 as const, label: 'Schema' },
  { n: 4 as const, label: 'Done' },
];

interface AddDatabaseWizardProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConnected: (connection: ConnectionSummary) => void;
}

export function AddDatabaseWizard({ open, onOpenChange, onConnected }: AddDatabaseWizardProps) {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [inputMode, setInputMode] = useState<'form' | 'uri'>('form');
  const [uriInput, setUriInput] = useState('');
  const [showHelper, setShowHelper] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  const [engine, setEngine] = useState<DatabaseEngine>('postgres');
  const [name, setName] = useState('');
  const [color, setColor] = useState('#6366f1');
  const [host, setHost] = useState('localhost');
  const [port, setPort] = useState('5432');
  const [database, setDatabase] = useState('postgres');
  const [username, setUsername] = useState('postgres');
  const [password, setPassword] = useState('');
  const [sslMode, setSslMode] = useState<'disable' | 'require' | 'verify-full'>('disable');
  const [privacyMode, setPrivacyMode] = useState<'schema_only' | 'sample_rows'>('schema_only');

  const isClickHouse = engine === 'clickhouse';
  const engineLabel = isClickHouse ? 'ClickHouse' : 'PostgreSQL';
  const roSnippet = isClickHouse ? CH_RO_ROLE_SNIPPET : PG_RO_ROLE_SNIPPET;

  const handleSelectEngine = (next: DatabaseEngine) => {
    setEngine(next);
    setTestError(null);
    setTestResult(null);
    if (next === 'clickhouse') {
      if (port === '5432' || !port) setPort('8123');
      if (database === 'postgres' || !database) setDatabase('default');
      if (username === 'postgres' || !username) setUsername('default');
    } else {
      if (port === '8123' || port === '8443' || !port) setPort('5432');
      if (database === 'default' || !database) setDatabase('postgres');
      if (username === 'default' || !username) setUsername('postgres');
    }
  };

  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{
    latencyMs: number;
    audit?: PrivilegeAudit;
  } | null>(null);

  const [discovering, setDiscovering] = useState(false);
  const [createdConn, setCreatedConn] = useState<ConnectionSummary | null>(null);
  const [discoveredSchema, setDiscoveredSchema] = useState<DiscoveredSchema | null>(null);
  const [curatedObjects, setCuratedObjects] = useState<DiscoveredObject[]>([]);
  const [schemaSearch, setSchemaSearch] = useState('');
  const [savingCuration, setSavingCuration] = useState(false);

  const reset = () => {
    setStep(1);
    setTestError(null);
    setTestResult(null);
    setCreatedConn(null);
    setDiscoveredSchema(null);
    setCuratedObjects([]);
    setSchemaSearch('');
    setShowHelper(false);
  };

  const handleClose = (next: boolean) => {
    onOpenChange(next);
    if (!next) setTimeout(reset, 200);
  };

  const handleParseUri = async () => {
    if (!uriInput.trim()) return;
    try {
      const res = await api.parseUri(uriInput.trim());
      const parsedEngine = res.config.engine ?? engine;
      setEngine(parsedEngine);
      setHost(res.config.host);
      setPort(String(res.config.port));
      setDatabase(res.config.database);
      setUsername(res.config.username);
      setPassword(res.config.password);
      setSslMode(res.config.sslMode);
      if (!name) {
        setName(
          res.config.database || (parsedEngine === 'clickhouse' ? 'ClickHouse DB' : 'Postgres DB'),
        );
      }
      setInputMode('form');
      toast.success('Parsed connection URI');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Invalid connection URI');
    }
  };

  const handleConnectSample = async () => {
    setDiscovering(true);
    setTestError(null);
    try {
      const res = await api.connectSample();
      setCreatedConn(res.connection);
      setDiscoveredSchema(res.schema);
      setCuratedObjects(res.schema.objects);
      setStep(3);
      toast.success(res.alreadyExists ? 'Loaded Northstar Cloud' : 'Connected sample database');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setTestError(msg);
      toast.error(msg);
    } finally {
      setDiscovering(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestError(null);
    setTestResult(null);
    try {
      const res = await api.testConnection({
        engine,
        host,
        port: Number(port) || (isClickHouse ? 8123 : 5432),
        database,
        username,
        password,
        sslMode,
      });
      if (!res.ok) setTestError(res.error || 'Connection failed');
      else {
        setTestResult({ latencyMs: res.latencyMs, audit: res.audit });
        setStep(2);
      }
    } catch (err) {
      setTestError(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  const handleDiscover = async () => {
    setDiscovering(true);
    setTestError(null);
    try {
      const res = await api.createConnection({
        name:
          name.trim() || database || (isClickHouse ? 'ClickHouse Database' : 'Postgres Database'),
        engine,
        color,
        host: host.trim(),
        port: Number(port) || (isClickHouse ? 8123 : 5432),
        database: database.trim(),
        username: username.trim(),
        password,
        sslMode,
        privacyMode,
        profileSamples: true,
      });
      setCreatedConn(res.connection);
      setDiscoveredSchema(res.schema);
      setCuratedObjects(res.schema.objects);
      setStep(3);
    } catch (err) {
      setTestError(err instanceof Error ? err.message : String(err));
    } finally {
      setDiscovering(false);
    }
  };

  const handleSaveCuration = async () => {
    if (!createdConn) return;
    setSavingCuration(true);
    try {
      await api.saveSchemaCuration(
        createdConn.id,
        curatedObjects.map((o) => ({
          schemaName: o.schemaName,
          tableName: o.tableName,
          isIncluded: o.isIncluded,
          description: o.description,
        })),
      );
      await api.updateConnection(createdConn.id, { privacyMode });
      setStep(4);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save curation');
    } finally {
      setSavingCuration(false);
    }
  };

  const filteredObjects = useMemo(() => {
    const q = schemaSearch.trim().toLowerCase();
    if (!q) return curatedObjects;
    return curatedObjects.filter(
      (o) =>
        `${o.schemaName}.${o.tableName}`.toLowerCase().includes(q) ||
        o.columns.some((c) => c.columnName.toLowerCase().includes(q)),
    );
  }, [curatedObjects, schemaSearch]);

  const includedCount = curatedObjects.filter((o) => o.isIncluded).length;
  const totalCols = curatedObjects
    .filter((o) => o.isIncluded)
    .reduce((acc, o) => acc + o.columns.length, 0);

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-[580px]">
        <DialogHeader className="border-b border-border/80 space-y-3">
          <div>
            <DialogTitle>Connect database</DialogTitle>
            <DialogDescription>
              Read-only PostgreSQL or ClickHouse connection with automatic table &amp; column
              discovery.
            </DialogDescription>
          </div>

          {/* Minimal calm stepper */}
          <div className="flex items-center gap-4 text-[11.5px]">
            {STEPS.map((item) => {
              const active = step === item.n;
              const done = step > item.n;
              let labelTone = 'text-muted-foreground/60';
              if (active) labelTone = 'text-foreground font-medium';
              else if (done) labelTone = 'text-foreground/70';

              let badgeTone = 'bg-muted text-muted-foreground';
              if (done) badgeTone = 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400';
              else if (active) badgeTone = 'bg-foreground text-background';

              return (
                <div
                  key={item.n}
                  className={cn('flex items-center gap-1.5 transition-colors', labelTone)}
                >
                  <span
                    className={cn(
                      'inline-flex h-4.5 w-4.5 items-center justify-center rounded-full text-[10px] font-medium',
                      badgeTone,
                    )}
                  >
                    {done ? <Check className="h-2.5 w-2.5" /> : item.n}
                  </span>
                  <span>{item.label}</span>
                </div>
              );
            })}
          </div>
        </DialogHeader>

        {/* Body */}
        <div className="overflow-y-auto flex-1 min-h-0">
          {step === 1 && (
            <div className="px-6 py-4 space-y-4">
              {/* Engine switcher */}
              <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-muted p-1 text-xs font-medium">
                {[
                  { id: 'postgres' as const, label: 'PostgreSQL' },
                  { id: 'clickhouse' as const, label: 'ClickHouse' },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectEngine(item.id)}
                    className={cn(
                      'rounded-md px-3 py-1.5 transition-all cursor-pointer',
                      engine === item.id
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {/* Quiet one-click sample shortcut (Postgres) */}
              {!isClickHouse && (
                <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/50 px-3.5 py-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Database className="h-4 w-4 text-emerald-500 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-foreground">
                        Northstar Cloud (Sample)
                      </div>
                      <div className="text-[11px] text-muted-foreground truncate">
                        Docker Postgres · 9 tables, 2 views, read-only role
                      </div>
                    </div>
                  </div>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={handleConnectSample}
                    disabled={discovering}
                  >
                    {discovering ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                    Load
                  </Button>
                </div>
              )}

              {/* Mode toggle */}
              <div className="inline-flex rounded-lg bg-muted p-0.5 text-xs font-medium">
                {(['form', 'uri'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setInputMode(m)}
                    className={cn(
                      'rounded-md px-3 py-1 transition-all cursor-pointer',
                      inputMode === m
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {m === 'form' ? 'Connection form' : 'Paste URI'}
                  </button>
                ))}
              </div>

              {inputMode === 'uri' ? (
                <div className="space-y-2.5">
                  <label className="text-[11.5px] font-medium text-muted-foreground block">
                    {engineLabel} URI
                  </label>
                  <Input
                    value={uriInput}
                    onChange={(e) => setUriInput(e.target.value)}
                    placeholder={
                      isClickHouse
                        ? 'clickhouse://default:password@localhost:8123/default'
                        : 'postgres://user:password@localhost:5432/database'
                    }
                    className="font-mono text-xs h-9 bg-muted/40 border-transparent focus-visible:border-input"
                  />
                  <Button size="sm" variant="secondary" onClick={handleParseUri}>
                    Parse into form
                  </Button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-[1fr_auto] gap-3 items-end">
                    <div className="space-y-1">
                      <label className="text-[11.5px] font-medium text-muted-foreground block">
                        Display name
                      </label>
                      <Input
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Production replica"
                        className="h-9 text-xs bg-muted/40 border-transparent focus-visible:border-input"
                      />
                    </div>
                    <div className="flex items-center gap-1.5 h-9 px-1">
                      {DB_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setColor(c)}
                          aria-label={`Color ${c}`}
                          className={cn(
                            'h-4 w-4 rounded-full transition-transform cursor-pointer',
                            color === c &&
                              'ring-2 ring-offset-2 ring-offset-popover ring-foreground scale-110',
                          )}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-[1fr_92px] gap-3">
                    <div className="space-y-1">
                      <label className="text-[11.5px] font-medium text-muted-foreground block">
                        Host
                      </label>
                      <Input
                        value={host}
                        onChange={(e) => setHost(e.target.value)}
                        placeholder="localhost"
                        className="font-mono text-xs h-9 bg-muted/40 border-transparent focus-visible:border-input"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11.5px] font-medium text-muted-foreground block">
                        Port
                      </label>
                      <Input
                        value={port}
                        onChange={(e) => setPort(e.target.value)}
                        placeholder={isClickHouse ? '8123' : '5432'}
                        className="font-mono text-xs h-9 bg-muted/40 border-transparent focus-visible:border-input"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 items-end">
                    <div className="space-y-1">
                      <label className="text-[11.5px] font-medium text-muted-foreground block">
                        Database
                      </label>
                      <Input
                        value={database}
                        onChange={(e) => setDatabase(e.target.value)}
                        placeholder={isClickHouse ? 'default' : 'postgres'}
                        className="font-mono text-xs h-9 bg-muted/40 border-transparent focus-visible:border-input"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11.5px] font-medium text-muted-foreground block">
                        SSL mode
                      </label>
                      <div className="relative">
                        <select
                          value={sslMode}
                          onChange={(e) => setSslMode(e.target.value as typeof sslMode)}
                          className="block h-9 w-full appearance-none rounded-lg border border-transparent bg-muted/40 pl-3 pr-8 text-xs leading-9 outline-none focus:border-input focus:ring-2 focus:ring-ring/40 cursor-pointer"
                        >
                          <option value="disable">Disable (local)</option>
                          <option value="require">Require</option>
                          <option value="verify-full">Verify full</option>
                        </select>
                        <ChevronDown className="pointer-events-none h-3.5 w-3.5 text-muted-foreground absolute right-2.5 top-1/2 -translate-y-1/2" />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[11.5px] font-medium text-muted-foreground block">
                        Username
                      </label>
                      <Input
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="chatdb_ro"
                        className="font-mono text-xs h-9 bg-muted/40 border-transparent focus-visible:border-input"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11.5px] font-medium text-muted-foreground block">
                        Password
                      </label>
                      <Input
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Encrypted locally"
                        className="text-xs h-9 bg-muted/40 border-transparent focus-visible:border-input"
                      />
                    </div>
                  </div>
                </div>
              )}

              {testError && (
                <div className="rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {testError}
                </div>
              )}

              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setShowHelper((v) => !v)}
                  className="text-[11.5px] text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                >
                  {showHelper
                    ? 'Hide read-only role SQL'
                    : `Need a read-only ${engineLabel} user? Show SQL`}
                </button>
                {showHelper && (
                  <div className="mt-2 rounded-lg bg-muted/50 p-3 space-y-2">
                    <pre className="font-mono text-[10.5px] leading-relaxed overflow-x-auto text-muted-foreground">
                      {roSnippet}
                    </pre>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={async () => {
                        await navigator.clipboard.writeText(roSnippet);
                        setCopiedSql(true);
                        setTimeout(() => setCopiedSql(false), 1500);
                      }}
                    >
                      {copiedSql ? (
                        <Check className="h-3 w-3 text-emerald-500" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      Copy SQL
                    </Button>
                  </div>
                )}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="divide-y divide-border/70">
              <div className="px-6 py-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                  <div>
                    <div className="text-[13px] font-medium text-foreground">
                      Connected to {database}
                    </div>
                    <div className="text-[11.5px] font-mono text-muted-foreground">
                      {engineLabel} {testResult?.audit?.postgresVersion} · {host}:{port}
                    </div>
                  </div>
                </div>
                <span className="font-mono text-[11.5px] text-muted-foreground tabular-nums">
                  {testResult?.latencyMs}ms
                </span>
              </div>

              <div className="px-6 py-4 flex items-start gap-2.5 text-xs">
                {testResult?.audit?.isReadOnlyRole ? (
                  <>
                    <ShieldCheck className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-medium text-foreground">Read-only role verified</div>
                      <div className="text-muted-foreground mt-0.5">
                        <span className="font-mono">{username}</span> has no write privileges.
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <ShieldAlert className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-medium text-foreground">Write-capable role detected</div>
                      <div className="text-muted-foreground mt-0.5">
                        QueryCanvas still enforces read-only SQL validation and{' '}
                        <code className="font-mono">
                          {isClickHouse ? 'readonly=1' : 'BEGIN READ ONLY'}
                        </code>
                        {isClickHouse ? ' HTTP query settings.' : ' transactions.'}
                      </div>
                    </div>
                  </>
                )}
              </div>

              <div className="px-6 py-4 space-y-2.5">
                <div className="text-[12px] font-medium text-foreground">Privacy mode</div>
                <div className="space-y-2">
                  {[
                    {
                      id: 'schema_only' as const,
                      icon: Lock,
                      title: 'Schema-only (recommended)',
                      desc: 'Only schema & stats go to the LLM. Real rows stay local and inject directly into A2UI dataModel.',
                    },
                    {
                      id: 'sample_rows' as const,
                      icon: Eye,
                      title: 'Allow sample rows',
                      desc: 'Shares up to 5 sample rows so the model can cite concrete entities in narrative takeaways.',
                    },
                  ].map((opt) => {
                    const active = privacyMode === opt.id;
                    const Icon = opt.icon;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPrivacyMode(opt.id)}
                        className={cn(
                          'w-full text-left flex items-start gap-3 rounded-lg px-3.5 py-2.5 transition-colors cursor-pointer',
                          active
                            ? 'bg-accent text-foreground'
                            : 'hover:bg-muted/50 text-muted-foreground',
                        )}
                      >
                        <Icon
                          className={cn(
                            'h-4 w-4 shrink-0 mt-0.5',
                            active ? 'text-foreground' : 'text-muted-foreground',
                          )}
                        />
                        <div className="flex-1 min-w-0">
                          <div className="text-xs font-medium text-foreground">{opt.title}</div>
                          <div className="text-[11px] text-muted-foreground leading-relaxed mt-0.5">
                            {opt.desc}
                          </div>
                        </div>
                        <span
                          className={cn(
                            'mt-1 h-3.5 w-3.5 rounded-full border shrink-0 flex items-center justify-center',
                            active
                              ? 'border-foreground bg-foreground'
                              : 'border-muted-foreground/40',
                          )}
                        >
                          {active && <span className="h-1.5 w-1.5 rounded-full bg-background" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {testError && <div className="px-6 py-3 text-xs text-destructive">{testError}</div>}
            </div>
          )}

          {step === 3 && (
            <div className="flex flex-col">
              <div className="px-6 py-3 border-b border-border/70 flex items-center justify-between gap-3 sticky top-0 bg-popover z-10">
                <div className="text-[12px] text-muted-foreground tabular-nums">
                  <strong className="text-foreground">{includedCount}</strong> /{' '}
                  {curatedObjects.length} included · {totalCols} columns
                </div>
                <div className="relative w-48">
                  <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <Input
                    value={schemaSearch}
                    onChange={(e) => setSchemaSearch(e.target.value)}
                    placeholder="Filter tables…"
                    className="h-7 pl-7 text-xs bg-muted/40 border-transparent focus-visible:border-input"
                  />
                </div>
              </div>

              <div className="divide-y divide-border/60 max-h-[340px] overflow-y-auto">
                {filteredObjects.map((obj) => (
                  <div
                    key={`${obj.schemaName}.${obj.tableName}`}
                    className={cn(
                      'px-6 py-2.5 space-y-1.5 transition-opacity',
                      !obj.isIncluded && 'opacity-50',
                    )}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-xs font-medium text-foreground truncate">
                          {obj.schemaName}.{obj.tableName}
                        </span>
                        <span className="text-[10.5px] text-muted-foreground font-mono shrink-0">
                          {obj.objectType} · {obj.columns.length}c
                        </span>
                      </div>
                      <Switch
                        checked={obj.isIncluded}
                        onCheckedChange={(checked) =>
                          setCuratedObjects((prev) =>
                            prev.map((item) =>
                              item.schemaName === obj.schemaName && item.tableName === obj.tableName
                                ? { ...item, isIncluded: checked }
                                : item,
                            ),
                          )
                        }
                      />
                    </div>
                    {obj.isIncluded && (
                      <input
                        type="text"
                        value={obj.description ?? obj.comment ?? ''}
                        onChange={(e) =>
                          setCuratedObjects((prev) =>
                            prev.map((item) =>
                              item.schemaName === obj.schemaName && item.tableName === obj.tableName
                                ? { ...item, description: e.target.value }
                                : item,
                            ),
                          )
                        }
                        placeholder="Optional AI context hint…"
                        className="w-full bg-transparent text-[11.5px] text-muted-foreground placeholder:text-muted-foreground/50 outline-none focus:text-foreground"
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {step === 4 && createdConn && (
            <div className="px-6 py-10 text-center space-y-3">
              <CheckCircle2 className="h-8 w-8 text-emerald-500 mx-auto" />
              <div className="space-y-1">
                <h3 className="text-base font-semibold tracking-tight text-foreground">
                  {createdConn.name} is ready
                </h3>
                <p className="text-xs text-muted-foreground">
                  {includedCount} tables &amp; views · {totalCols} columns ·{' '}
                  {discoveredSchema?.relationshipCount ?? 0} foreign keys
                </p>
              </div>
            </div>
          )}
        </div>

        <DialogFooter>
          <div>
            {step > 1 && step < 4 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setStep((s) => (s - 1) as 1 | 2 | 3)}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Back
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {step === 1 && (
              <Button
                size="sm"
                onClick={handleTest}
                disabled={testing || !host || !database || !username}
              >
                {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Test connection
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            )}
            {step === 2 && (
              <Button size="sm" onClick={handleDiscover} disabled={discovering}>
                {discovering && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Discover schema
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            )}
            {step === 3 && (
              <Button
                size="sm"
                onClick={handleSaveCuration}
                disabled={savingCuration || includedCount === 0}
              >
                {savingCuration && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save schema
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            )}
            {step === 4 && createdConn && (
              <Button
                size="sm"
                onClick={() => {
                  onConnected({ ...createdConn, tableCount: includedCount, privacyMode });
                  handleClose(false);
                }}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Start chatting
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
