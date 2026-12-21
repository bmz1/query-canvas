import { useEffect, useState } from 'react';
import { ChevronDown, Loader2, RefreshCw, Trash2 } from 'lucide-react';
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
import { api } from '@/lib/api';
import type {
  DecisionProviderSelection,
  LlmModelOption,
  LlmProviderId,
  SettingsResponse,
} from '@/lib/types';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

interface SettingsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: SettingsResponse | null;
  openRouterModels: LlmModelOption[];
  geminiModels: LlmModelOption[];
  loadingOpenRouter: boolean;
  loadingGemini: boolean;
  onRefreshOpenRouter: () => void;
  onRefreshGemini: () => void;
  onSaved: () => void;
}

export function SettingsModal({
  open,
  onOpenChange,
  settings,
  openRouterModels,
  geminiModels,
  loadingOpenRouter,
  loadingGemini,
  onRefreshOpenRouter,
  onRefreshGemini,
  onSaved,
}: SettingsModalProps) {
  const [geminiKey, setGeminiKey] = useState('');
  const [openRouterKey, setOpenRouterKey] = useState('');
  const [defaultProvider, setDefaultProvider] = useState<LlmProviderId>('openrouter');
  const [defaultGeminiModel, setDefaultGeminiModel] = useState('gemini-3-flash-preview');
  const [defaultOpenRouterModel, setDefaultOpenRouterModel] = useState(
    'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
  );
  const [decisionProvider, setDecisionProvider] = useState<DecisionProviderSelection>('auto');
  const [decisionGeminiModel, setDecisionGeminiModel] = useState('gemini-decision-2');
  const [decisionOpenRouterModel, setDecisionOpenRouterModel] = useState('typesafe/jev-latest');
  const [onlyFreeOpenRouter, setOnlyFreeOpenRouter] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testingProvider, setTestingProvider] = useState<LlmProviderId | null>(null);

  useEffect(() => {
    if (settings && open) {
      setDefaultProvider(settings.defaultProvider);
      setDefaultGeminiModel(settings.defaultGeminiModel);
      setDefaultOpenRouterModel(settings.defaultOpenRouterModel);
      setDecisionProvider(settings.decisionProvider ?? 'auto');
      setDecisionGeminiModel(settings.decisionGeminiModel || 'gemini-decision-2');
      setDecisionOpenRouterModel(settings.decisionOpenRouterModel || 'typesafe/jev-latest');
      setGeminiKey('');
      setOpenRouterKey('');
    }
  }, [settings, open]);

  const handleSave = async () => {
    setSaving(true);
    try {
      await api.updateSettings({
        ...(geminiKey.trim() ? { geminiApiKey: geminiKey.trim() } : {}),
        ...(openRouterKey.trim() ? { openRouterApiKey: openRouterKey.trim() } : {}),
        defaultProvider,
        defaultGeminiModel,
        defaultOpenRouterModel,
        decisionProvider,
        decisionGeminiModel,
        decisionOpenRouterModel,
      });
      setGeminiKey('');
      setOpenRouterKey('');
      onSaved();
      toast.success('Settings saved locally');
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async (provider: LlmProviderId) => {
    await api.updateSettings(
      provider === 'gemini' ? { clearGeminiKey: true } : { clearOpenRouterKey: true },
    );
    onSaved();
    toast.success(`Cleared ${provider === 'gemini' ? 'Gemini' : 'OpenRouter'} API key`);
  };

  const handleTest = async (provider: LlmProviderId) => {
    setTestingProvider(provider);
    try {
      if (
        (provider === 'gemini' && geminiKey.trim()) ||
        (provider === 'openrouter' && openRouterKey.trim())
      ) {
        await api.updateSettings({
          ...(provider === 'gemini'
            ? { geminiApiKey: geminiKey.trim() }
            : { openRouterApiKey: openRouterKey.trim() }),
        });
        onSaved();
      }
      const modelId = provider === 'gemini' ? defaultGeminiModel : defaultOpenRouterModel;
      const res = await api.testLlm(provider, modelId);
      toast.success(
        `${provider === 'gemini' ? 'Gemini' : 'OpenRouter'} connected (${res.latencyMs}ms)`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Connection test failed');
    } finally {
      setTestingProvider(null);
    }
  };

  // Show tool-capable OpenRouter models from live API (keep currently selected value selectable even if filtered)
  const orOptions = openRouterModels
    .filter((m) => m.supportsTools !== false && (!onlyFreeOpenRouter || m.isFree))
    .slice(0, 180);
  const orHasCurrent = orOptions.some((m) => m.id === defaultOpenRouterModel);
  const gemHasCurrent = geminiModels.some((m) => m.id === defaultGeminiModel);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[580px]">
        <DialogHeader className="border-b border-border/80">
          <DialogTitle>AI Providers</DialogTitle>
          <DialogDescription>
            Keys are encrypted locally with AES-256-GCM. Default models load directly from each
            provider API.
          </DialogDescription>
        </DialogHeader>

        <div className="overflow-y-auto flex-1 min-h-0 divide-y divide-border/70">
          {/* OpenRouter */}
          <section className="px-6 py-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={cn(
                    'h-2 w-2 rounded-full shrink-0',
                    settings?.hasOpenRouterKey ? 'bg-emerald-500' : 'bg-muted-foreground/35',
                  )}
                />
                <span className="text-[13.5px] font-medium text-foreground">OpenRouter</span>
                <span className="text-[11.5px] text-muted-foreground truncate">
                  {settings?.hasOpenRouterKey ? `Saved (${settings.openRouterKeyHint})` : 'Not set'}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => handleTest('openrouter')}
                  disabled={testingProvider === 'openrouter'}
                  className="text-muted-foreground hover:text-foreground"
                >
                  {testingProvider === 'openrouter' && <Loader2 className="h-3 w-3 animate-spin" />}
                  Test
                </Button>
                {settings?.hasOpenRouterKey && (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    onClick={() => handleClear('openrouter')}
                    title="Remove saved key"
                    className="h-7 w-7 text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            </div>

            <div className="space-y-2.5">
              <Input
                type="password"
                value={openRouterKey}
                onChange={(e) => setOpenRouterKey(e.target.value)}
                placeholder={
                  settings?.hasOpenRouterKey ? 'Enter new key to replace…' : 'sk-or-v1-…'
                }
                className="font-mono text-xs h-8 bg-muted/40 border-transparent focus-visible:border-input"
              />

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>Default model ({openRouterModels.length} live)</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setOnlyFreeOpenRouter((v) => !v)}
                      className={cn(
                        'cursor-pointer transition-colors',
                        onlyFreeOpenRouter
                          ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                          : 'hover:text-foreground',
                      )}
                    >
                      {onlyFreeOpenRouter ? 'Free only ✓' : 'Free only'}
                    </button>
                    <button
                      type="button"
                      onClick={onRefreshOpenRouter}
                      title="Refresh OpenRouter models"
                      className="hover:text-foreground cursor-pointer"
                    >
                      <RefreshCw className={cn('h-3 w-3', loadingOpenRouter && 'animate-spin')} />
                    </button>
                  </div>
                </div>
                <div className="relative">
                  <select
                    value={defaultOpenRouterModel}
                    onChange={(e) => setDefaultOpenRouterModel(e.target.value)}
                    className="block h-8 w-full appearance-none rounded-lg border border-transparent bg-muted/40 pl-3 pr-8 font-mono text-xs leading-8 outline-none focus:border-input focus:ring-2 focus:ring-ring/40 cursor-pointer"
                  >
                    {!orHasCurrent && defaultOpenRouterModel && (
                      <option value={defaultOpenRouterModel}>{defaultOpenRouterModel}</option>
                    )}
                    {orOptions.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                        {m.isFree ? ' (Free)' : ''} — {m.id}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none h-3.5 w-3.5 text-muted-foreground absolute right-2.5 top-1/2 -translate-y-1/2" />
                </div>
              </div>
            </div>
          </section>

          {/* Google Gemini */}
          <section className="px-6 py-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={cn(
                    'h-2 w-2 rounded-full shrink-0',
                    settings?.hasGeminiKey ? 'bg-emerald-500' : 'bg-muted-foreground/35',
                  )}
                />
                <span className="text-[13.5px] font-medium text-foreground">Google Gemini</span>
                <span className="text-[11.5px] text-muted-foreground truncate">
                  {settings?.hasGeminiKey ? `Saved (${settings.geminiKeyHint})` : 'Not set'}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => handleTest('gemini')}
                  disabled={testingProvider === 'gemini'}
                  className="text-muted-foreground hover:text-foreground"
                >
                  {testingProvider === 'gemini' && <Loader2 className="h-3 w-3 animate-spin" />}
                  Test
                </Button>
                {settings?.hasGeminiKey && (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    onClick={() => handleClear('gemini')}
                    title="Remove saved key"
                    className="h-7 w-7 text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            </div>

            <div className="space-y-2.5">
              <Input
                type="password"
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
                placeholder={settings?.hasGeminiKey ? 'Enter new key to replace…' : 'AIza…'}
                className="font-mono text-xs h-8 bg-muted/40 border-transparent focus-visible:border-input"
              />

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>
                    Default model (
                    {settings?.hasGeminiKey
                      ? `${geminiModels.length} from API`
                      : 'save key to load live list'}
                    )
                  </span>
                  <button
                    type="button"
                    onClick={onRefreshGemini}
                    title="Refresh Gemini models from Google AI API"
                    className="hover:text-foreground cursor-pointer"
                  >
                    <RefreshCw className={cn('h-3 w-3', loadingGemini && 'animate-spin')} />
                  </button>
                </div>
                <div className="relative">
                  <select
                    value={defaultGeminiModel}
                    onChange={(e) => setDefaultGeminiModel(e.target.value)}
                    className="block h-8 w-full appearance-none rounded-lg border border-transparent bg-muted/40 pl-3 pr-8 font-mono text-xs leading-8 outline-none focus:border-input focus:ring-2 focus:ring-ring/40 cursor-pointer"
                  >
                    {!gemHasCurrent && defaultGeminiModel && (
                      <option value={defaultGeminiModel}>{defaultGeminiModel}</option>
                    )}
                    {geminiModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label} — {m.id}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none h-3.5 w-3.5 text-muted-foreground absolute right-2.5 top-1/2 -translate-y-1/2" />
                </div>
              </div>
            </div>
          </section>

          {/* Default provider */}
          <section className="px-6 py-3.5 flex items-center justify-between gap-4">
            <div>
              <div className="text-[13px] font-medium text-foreground">Default provider</div>
              <div className="text-[11.5px] text-muted-foreground">
                Used when starting a new conversation
              </div>
            </div>
            <div className="inline-flex rounded-lg bg-muted p-0.5 text-xs font-medium shrink-0">
              {(['openrouter', 'gemini'] as LlmProviderId[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setDefaultProvider(p)}
                  className={cn(
                    'rounded-md px-3 py-1 transition-all cursor-pointer',
                    defaultProvider === p
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {p === 'openrouter' ? 'OpenRouter' : 'Gemini'}
                </button>
              ))}
            </div>
          </section>

          {/* Decision model */}
          <section className="px-6 py-4 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium text-foreground">Decision model</div>
                <div className="text-[11.5px] text-muted-foreground">
                  Single-pass UI &amp; chart selection (metadata only, zero output tokens)
                </div>
              </div>
              <div className="inline-flex rounded-lg bg-muted p-0.5 text-xs font-medium shrink-0">
                {(
                  [
                    { id: 'auto', label: 'Auto' },
                    { id: 'gemini', label: 'Gemini' },
                    { id: 'openrouter', label: 'Jev' },
                    { id: 'none', label: 'Off' },
                  ] as Array<{ id: DecisionProviderSelection; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDecisionProvider(opt.id)}
                    className={cn(
                      'rounded-md px-2.5 py-1 transition-all cursor-pointer',
                      decisionProvider === opt.id
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {decisionProvider === 'gemini' && (
              <Input
                value={decisionGeminiModel}
                onChange={(e) => setDecisionGeminiModel(e.target.value)}
                placeholder="gemini-decision-2"
                className="font-mono text-xs h-8 bg-muted/40 border-transparent focus-visible:border-input"
              />
            )}
            {decisionProvider === 'openrouter' && (
              <Input
                value={decisionOpenRouterModel}
                onChange={(e) => setDecisionOpenRouterModel(e.target.value)}
                placeholder="typesafe/jev-latest"
                className="font-mono text-xs h-8 bg-muted/40 border-transparent focus-visible:border-input"
              />
            )}
            {decisionProvider === 'auto' && (
              <div className="text-[11px] text-muted-foreground font-mono">
                Prefers {decisionGeminiModel} when Gemini key is set, else {decisionOpenRouterModel}
              </div>
            )}
          </section>
        </div>

        <DialogFooter>
          <span className="text-[11px] text-muted-foreground truncate">
            Read-only AST · max {settings?.sqlMaxRows ?? 1000} rows ·{' '}
            {(settings?.sqlStatementTimeoutMs ?? 10000) / 1000}s timeout
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button size="sm" onClick={handleSave} disabled={saving}>
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Save
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
