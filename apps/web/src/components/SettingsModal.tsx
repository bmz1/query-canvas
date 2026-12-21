import { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Cpu,
  Globe,
  Loader2,
  Lock,
  Palette,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import type {
  DecisionProviderSelection,
  LlmModelOption,
  LlmProviderId,
  SettingsResponse,
} from '@/lib/types';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { CleanSelect, SettingRow } from './settings/SettingsRows';

type SettingsSection =
  | 'general'
  | 'openrouter'
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'decision'
  | 'appearance'
  | 'privacy';

const PROVIDER_LABELS: Record<LlmProviderId, string> = {
  openrouter: 'OpenRouter',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  gemini: 'Google Gemini',
};

const NAV_GROUPS: Array<{
  items: Array<{
    id: SettingsSection;
    label: string;
    icon: typeof Settings2;
    keywords: string;
    providerId?: LlmProviderId;
  }>;
}> = [
  {
    items: [
      { id: 'general', label: 'General', icon: Settings2, keywords: 'default overview providers' },
      {
        id: 'openrouter',
        label: 'OpenRouter',
        icon: Globe,
        keywords: 'openrouter free key models',
        providerId: 'openrouter',
      },
      {
        id: 'openai',
        label: 'OpenAI',
        icon: Sparkles,
        keywords: 'openai gpt key models',
        providerId: 'openai',
      },
      {
        id: 'anthropic',
        label: 'Anthropic',
        icon: Bot,
        keywords: 'anthropic claude key models',
        providerId: 'anthropic',
      },
      {
        id: 'gemini',
        label: 'Gemini',
        icon: Cpu,
        keywords: 'google gemini key models',
        providerId: 'gemini',
      },
    ],
  },
  {
    items: [
      {
        id: 'appearance',
        label: 'Appearance',
        icon: Palette,
        keywords: 'theme dark light mode',
      },
      {
        id: 'decision',
        label: 'Decision model',
        icon: SlidersHorizontal,
        keywords: 'decision jev gemini routing chart selection',
      },
      {
        id: 'privacy',
        label: 'Privacy & SQL',
        icon: ShieldCheck,
        keywords: 'security readonly ast encryption rows timeout',
      },
    ],
  },
];

interface SettingsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: SettingsResponse | null;
  openRouterModels: LlmModelOption[];
  geminiModels: LlmModelOption[];
  openaiModels: LlmModelOption[];
  anthropicModels: LlmModelOption[];
  loadingOpenRouter: boolean;
  loadingGemini: boolean;
  loadingOpenai: boolean;
  loadingAnthropic: boolean;
  isDark: boolean;
  onToggleTheme: () => void;
  onRefreshOpenRouter: () => void;
  onRefreshGemini: () => void;
  onRefreshOpenai: () => void;
  onRefreshAnthropic: () => void;
  onSaved: () => void;
}

export function SettingsModal({
  open,
  onOpenChange,
  settings,
  openRouterModels,
  geminiModels,
  openaiModels,
  anthropicModels,
  loadingOpenRouter,
  loadingGemini,
  loadingOpenai,
  loadingAnthropic,
  isDark,
  onToggleTheme,
  onRefreshOpenRouter,
  onRefreshGemini,
  onRefreshOpenai,
  onRefreshAnthropic,
  onSaved,
}: SettingsModalProps) {
  const [activeSection, setActiveSection] = useState<SettingsSection>('general');
  const [navSearch, setNavSearch] = useState('');

  const [geminiKey, setGeminiKey] = useState('');
  const [openRouterKey, setOpenRouterKey] = useState('');
  const [openaiKey, setOpenaiKey] = useState('');
  const [anthropicKey, setAnthropicKey] = useState('');
  const [defaultProvider, setDefaultProvider] = useState<LlmProviderId>('openrouter');
  const [defaultGeminiModel, setDefaultGeminiModel] = useState('gemini-3-flash-preview');
  const [defaultOpenRouterModel, setDefaultOpenRouterModel] = useState(
    'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
  );
  const [defaultOpenaiModel, setDefaultOpenaiModel] = useState('gpt-5.2');
  const [defaultAnthropicModel, setDefaultAnthropicModel] = useState('claude-sonnet-5-5');
  const [decisionProvider, setDecisionProvider] = useState<DecisionProviderSelection>('auto');
  const [decisionGeminiModel, setDecisionGeminiModel] = useState('gemini-decision-2');
  const [decisionOpenRouterModel, setDecisionOpenRouterModel] = useState('typesafe/jev-1.16');
  const [onlyFreeOpenRouter, setOnlyFreeOpenRouter] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testingProvider, setTestingProvider] = useState<LlmProviderId | null>(null);

  useEffect(() => {
    if (settings && open) {
      setDefaultProvider(settings.defaultProvider);
      setDefaultGeminiModel(settings.defaultGeminiModel);
      setDefaultOpenRouterModel(settings.defaultOpenRouterModel);
      setDefaultOpenaiModel(settings.defaultOpenaiModel || 'gpt-5.2');
      setDefaultAnthropicModel(settings.defaultAnthropicModel || 'claude-sonnet-5-5');
      setDecisionProvider(settings.decisionProvider ?? 'auto');
      setDecisionGeminiModel(settings.decisionGeminiModel || 'gemini-decision-2');
      setDecisionOpenRouterModel(settings.decisionOpenRouterModel || 'typesafe/jev-1.16');
      setGeminiKey('');
      setOpenRouterKey('');
      setOpenaiKey('');
      setAnthropicKey('');
      setNavSearch('');
    }
  }, [settings, open]);

  const hasKeyMap: Record<LlmProviderId, boolean> = {
    openrouter: Boolean(settings?.hasOpenRouterKey),
    openai: Boolean(settings?.hasOpenaiKey),
    anthropic: Boolean(settings?.hasAnthropicKey),
    gemini: Boolean(settings?.hasGeminiKey),
  };

  const hintMap: Record<LlmProviderId, string | undefined> = {
    openrouter: settings?.openRouterKeyHint,
    openai: settings?.openaiKeyHint,
    anthropic: settings?.anthropicKeyHint,
    gemini: settings?.geminiKeyHint,
  };

  const modelValueMap: Record<LlmProviderId, string> = {
    openrouter: defaultOpenRouterModel,
    openai: defaultOpenaiModel,
    anthropic: defaultAnthropicModel,
    gemini: defaultGeminiModel,
  };

  const filteredGroups = useMemo(() => {
    const q = navSearch.trim().toLowerCase();
    if (!q) return NAV_GROUPS;
    return NAV_GROUPS.map((group) => ({
      items: group.items.filter(
        (item) => item.label.toLowerCase().includes(q) || item.keywords.includes(q),
      ),
    })).filter((g) => g.items.length > 0);
  }, [navSearch]);

  const handleSave = async () => {
    setSaving(true);
    try {
      await api.updateSettings({
        ...(geminiKey.trim() ? { geminiApiKey: geminiKey.trim() } : {}),
        ...(openRouterKey.trim() ? { openRouterApiKey: openRouterKey.trim() } : {}),
        ...(openaiKey.trim() ? { openaiApiKey: openaiKey.trim() } : {}),
        ...(anthropicKey.trim() ? { anthropicApiKey: anthropicKey.trim() } : {}),
        defaultProvider,
        defaultGeminiModel,
        defaultOpenRouterModel,
        defaultOpenaiModel,
        defaultAnthropicModel,
        decisionProvider,
        decisionGeminiModel,
        decisionOpenRouterModel,
      });
      setGeminiKey('');
      setOpenRouterKey('');
      setOpenaiKey('');
      setAnthropicKey('');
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
    const clearPayload: Record<LlmProviderId, Record<string, boolean>> = {
      gemini: { clearGeminiKey: true },
      openrouter: { clearOpenRouterKey: true },
      openai: { clearOpenaiKey: true },
      anthropic: { clearAnthropicKey: true },
    };
    await api.updateSettings(clearPayload[provider]);
    onSaved();
    toast.success(`Cleared ${PROVIDER_LABELS[provider]} API key`);
  };

  const handleTest = async (provider: LlmProviderId) => {
    setTestingProvider(provider);
    try {
      const pendingKey: Record<LlmProviderId, string> = {
        gemini: geminiKey.trim(),
        openrouter: openRouterKey.trim(),
        openai: openaiKey.trim(),
        anthropic: anthropicKey.trim(),
      };
      if (pendingKey[provider]) {
        const keyPatch: Record<LlmProviderId, Record<string, string>> = {
          gemini: { geminiApiKey: pendingKey.gemini },
          openrouter: { openRouterApiKey: pendingKey.openrouter },
          openai: { openaiApiKey: pendingKey.openai },
          anthropic: { anthropicApiKey: pendingKey.anthropic },
        };
        await api.updateSettings(keyPatch[provider]);
        onSaved();
      }
      const res = await api.testLlm(provider, modelValueMap[provider]);
      toast.success(`${PROVIDER_LABELS[provider]} connected (${res.latencyMs}ms)`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Connection test failed');
    } finally {
      setTestingProvider(null);
    }
  };

  const orOptions = openRouterModels
    .filter((m) => m.supportsTools !== false && (!onlyFreeOpenRouter || m.isFree))
    .slice(0, 180);

  const renderProviderPanel = (p: LlmProviderId) => {
    const isOr = p === 'openrouter';
    const keyMap: Record<LlmProviderId, [string, (v: string) => void, string]> = {
      openrouter: [openRouterKey, setOpenRouterKey, 'sk-or-v1-…'],
      openai: [openaiKey, setOpenaiKey, 'sk-…'],
      anthropic: [anthropicKey, setAnthropicKey, 'sk-ant-…'],
      gemini: [geminiKey, setGeminiKey, 'AIza…'],
    };
    const modelSetterMap: Record<LlmProviderId, (v: string) => void> = {
      openrouter: setDefaultOpenRouterModel,
      openai: setDefaultOpenaiModel,
      anthropic: setDefaultAnthropicModel,
      gemini: setDefaultGeminiModel,
    };
    const modelListMap: Record<LlmProviderId, LlmModelOption[]> = {
      openrouter: orOptions,
      openai: openaiModels,
      anthropic: anthropicModels,
      gemini: geminiModels,
    };
    const loadingMap: Record<LlmProviderId, boolean> = {
      openrouter: loadingOpenRouter,
      openai: loadingOpenai,
      anthropic: loadingAnthropic,
      gemini: loadingGemini,
    };
    const refreshMap: Record<LlmProviderId, () => void> = {
      openrouter: onRefreshOpenRouter,
      openai: onRefreshOpenai,
      anthropic: onRefreshAnthropic,
      gemini: onRefreshGemini,
    };

    const [keyVal, setKeyVal, placeholder] = keyMap[p];
    const models = modelListMap[p];
    const modelVal = modelValueMap[p];
    const hasCurrent = models.some((m) => m.id === modelVal);
    const hasKey = hasKeyMap[p];

    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3 pb-3 border-b border-border/50">
          <div className="flex items-center gap-2.5">
            <h3 className="text-[15px] font-medium text-foreground">{PROVIDER_LABELS[p]}</h3>
            <Badge variant={hasKey ? 'success' : 'secondary'} className="text-[10.5px] py-0">
              {hasKey ? 'Connected' : 'Not set'}
            </Badge>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              variant="outline"
              onClick={() => void handleTest(p)}
              disabled={testingProvider === p}
            >
              {testingProvider === p && <Loader2 className="h-3 w-3 animate-spin" />}
              Test connection
            </Button>
            {hasKey && (
              <Button
                size="icon-sm"
                variant="ghost"
                onClick={() => void handleClear(p)}
                title="Remove saved key"
                className="h-7 w-7 text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>

        <SettingRow
          label="API key"
          description={
            hasKey
              ? `Saved locally (${hintMap[p]}). Enter a new key to replace it.`
              : 'Encrypted at rest in your local Postgres database.'
          }
          control={
            <Input
              type="password"
              value={keyVal}
              onChange={(e) => setKeyVal(e.target.value)}
              placeholder={hasKey ? 'Enter new key to replace…' : placeholder}
              className="w-full sm:w-[270px] h-8 font-mono text-xs bg-muted/40 border-border/60"
            />
          }
        />

        <SettingRow
          label="Default model"
          description={
            isOr
              ? `${openRouterModels.length} live models from OpenRouter API`
              : hasKey
                ? `${models.length} models loaded from API`
                : 'Save an API key to load your account’s live model list'
          }
          control={
            <div className="flex items-center gap-1.5 w-full sm:w-[300px]">
              <CleanSelect
                value={modelVal}
                onChange={modelSetterMap[p]}
                ariaLabel={`${PROVIDER_LABELS[p]} default model`}
                className="flex-1 min-w-0 font-mono"
                options={[
                  ...(!hasCurrent && modelVal ? [{ value: modelVal, label: modelVal }] : []),
                  ...models.map((m) => ({
                    value: m.id,
                    label: `${m.label}${m.isFree ? ' (Free)' : ''}`,
                  })),
                ]}
              />
              <Button
                size="icon-sm"
                variant="ghost"
                onClick={refreshMap[p]}
                title={`Refresh ${PROVIDER_LABELS[p]} models`}
                className="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
              >
                <RefreshCw className={cn('h-3.5 w-3.5', loadingMap[p] && 'animate-spin')} />
              </Button>
            </div>
          }
        />

        {isOr && (
          <SettingRow
            label="Free models only"
            description="Filter the OpenRouter default selector to zero-cost models."
            borderless
            control={
              <Switch checked={onlyFreeOpenRouter} onCheckedChange={setOnlyFreeOpenRouter} />
            }
          />
        )}

        {!isOr && (
          <SettingRow
            label="Use as default provider"
            description="Start every new conversation with this provider."
            borderless
            control={
              <Switch
                checked={defaultProvider === p}
                onCheckedChange={(checked) => {
                  if (checked) setDefaultProvider(p);
                }}
              />
            }
          />
        )}
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideClose
        className="max-w-[920px] w-[calc(100%-2rem)] h-[min(86vh,680px)] max-h-[86vh] p-0 gap-0 rounded-2xl border-border/80 bg-background flex flex-col overflow-hidden"
      >
        {/* Minimal Claude-style modal header */}
        <div className="h-14 px-6 flex items-center justify-between border-b border-border/60 shrink-0">
          <div>
            <DialogTitle className="text-[15.5px] font-medium tracking-tight">Settings</DialogTitle>
            <DialogDescription className="sr-only">
              Configure AI providers, default models, decision routing, appearance, and SQL
              guardrails.
            </DialogDescription>
          </div>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label="Close settings"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Two-pane body */}
        <div className="flex flex-1 min-h-0 overflow-hidden">
          {/* Left Navigation Rail */}
          <aside className="w-[210px] sm:w-[228px] shrink-0 border-r border-border/60 bg-muted/20 flex flex-col p-3">
            <div className="relative mb-3">
              <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={navSearch}
                onChange={(e) => setNavSearch(e.target.value)}
                placeholder="Search"
                className="h-8 w-full rounded-lg bg-muted/60 border border-transparent focus:border-border pl-8 pr-3 text-[12.5px] text-foreground placeholder:text-muted-foreground outline-none"
              />
            </div>

            <nav className="flex-1 overflow-y-auto space-y-2">
              {filteredGroups.map((group, gIdx) => (
                <div key={gIdx}>
                  {gIdx > 0 && <div className="my-2 border-t border-border/50" />}
                  <div className="space-y-0.5">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const active = activeSection === item.id;
                      const hasKey = item.providerId ? hasKeyMap[item.providerId] : false;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setActiveSection(item.id)}
                          className={cn(
                            'w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] transition-colors cursor-pointer text-left',
                            active
                              ? 'bg-accent text-foreground font-medium'
                              : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                          )}
                        >
                          <Icon className="h-4 w-4 shrink-0 opacity-80" />
                          <span className="truncate flex-1">{item.label}</span>
                          {item.providerId && (
                            <span
                              className={cn(
                                'h-1.5 w-1.5 rounded-full shrink-0',
                                hasKey ? 'bg-emerald-500' : 'bg-muted-foreground/30',
                              )}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>

            <div className="pt-3 mt-2 border-t border-border/50 flex items-center gap-2 px-2 text-[11.5px] text-muted-foreground">
              <Lock className="h-3.5 w-3.5 shrink-0 opacity-75" />
              <span className="truncate">AES-256-GCM local vault</span>
            </div>
          </aside>

          {/* Right Content Pane */}
          <div className="flex-1 min-w-0 flex flex-col">
            <div className="flex-1 overflow-y-auto px-7 sm:px-9 py-6">
              {activeSection === 'general' && (
                <div className="space-y-8">
                  <div>
                    <h3 className="text-[15px] font-medium text-foreground mb-1">General</h3>
                    <SettingRow
                      label="Default provider"
                      description="Used when starting a new conversation."
                      control={
                        <CleanSelect
                          value={defaultProvider}
                          onChange={(v) => setDefaultProvider(v as LlmProviderId)}
                          ariaLabel="Default provider"
                          className="w-full sm:w-[220px]"
                          options={[
                            { value: 'openrouter', label: 'OpenRouter' },
                            { value: 'openai', label: 'OpenAI' },
                            { value: 'anthropic', label: 'Anthropic' },
                            { value: 'gemini', label: 'Google Gemini' },
                          ]}
                        />
                      }
                    />
                    <SettingRow
                      label="Decision model"
                      description="Single-pass chart & UI selection (metadata only, zero raw rows)."
                      control={
                        <CleanSelect
                          value={decisionProvider}
                          onChange={(v) => setDecisionProvider(v as DecisionProviderSelection)}
                          ariaLabel="Decision model provider"
                          className="w-full sm:w-[220px]"
                          options={[
                            { value: 'auto', label: 'Auto' },
                            { value: 'gemini', label: 'Gemini Decisions' },
                            { value: 'openrouter', label: 'TypeSafe Jev (OpenRouter)' },
                            { value: 'none', label: 'Off (use LLM tool args)' },
                          ]}
                        />
                      }
                    />
                    <SettingRow
                      label="Dark mode"
                      description="Switch between light and dark interface themes."
                      borderless
                      control={<Switch checked={isDark} onCheckedChange={onToggleTheme} />}
                    />
                  </div>

                  {/* Clean provider overview table modeled after Claude's session table */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-[14px] font-medium text-foreground">
                        Configured providers
                      </h4>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border/60 text-muted-foreground">
                            <th className="text-left font-normal py-2.5 pr-4">Provider</th>
                            <th className="text-left font-normal py-2.5 pr-4">Default model</th>
                            <th className="text-right font-normal py-2.5">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/40">
                          {(['openrouter', 'openai', 'anthropic', 'gemini'] as LlmProviderId[]).map(
                            (p) => (
                              <tr key={p}>
                                <td className="py-3 pr-4">
                                  <div className="flex items-center gap-2">
                                    <span className="font-medium text-foreground">
                                      {PROVIDER_LABELS[p]}
                                    </span>
                                    {hasKeyMap[p] && (
                                      <Badge variant="success" className="text-[10px] py-0 px-1.5">
                                        {defaultProvider === p ? 'Default' : 'Active'}
                                      </Badge>
                                    )}
                                    {!hasKeyMap[p] && (
                                      <span className="text-[11px] text-muted-foreground">
                                        Not set
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="py-3 pr-4 font-mono text-[11px] text-muted-foreground truncate max-w-[240px]">
                                  {modelValueMap[p]}
                                </td>
                                <td className="py-3 text-right">
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    className="text-muted-foreground hover:text-foreground"
                                    onClick={() => setActiveSection(p)}
                                  >
                                    Configure
                                  </Button>
                                </td>
                              </tr>
                            ),
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {(activeSection === 'openrouter' ||
                activeSection === 'openai' ||
                activeSection === 'anthropic' ||
                activeSection === 'gemini') &&
                renderProviderPanel(activeSection)}

              {activeSection === 'appearance' && (
                <div>
                  <h3 className="text-[15px] font-medium text-foreground mb-1">Appearance</h3>
                  <SettingRow
                    label="Dark mode"
                    description="Toggle between the calm light workspace and high-contrast dark mode."
                    borderless
                    control={<Switch checked={isDark} onCheckedChange={onToggleTheme} />}
                  />
                </div>
              )}

              {activeSection === 'decision' && (
                <div>
                  <h3 className="text-[15px] font-medium text-foreground mb-1">Decision model</h3>
                  <p className="text-xs text-muted-foreground mb-4">
                    Picks the best visualization (`stacked_bar`, `area`, `kpi`, `table`, etc.) and
                    routes off-topic or restyle turns using query metadata only — zero raw rows.
                  </p>
                  <SettingRow
                    label="Provider"
                    control={
                      <CleanSelect
                        value={decisionProvider}
                        onChange={(v) => setDecisionProvider(v as DecisionProviderSelection)}
                        ariaLabel="Decision provider"
                        className="w-full sm:w-[240px]"
                        options={[
                          { value: 'auto', label: 'Auto (prefer Gemini, else Jev)' },
                          { value: 'gemini', label: 'Gemini Decisions API' },
                          { value: 'openrouter', label: 'OpenRouter (TypeSafe Jev)' },
                          { value: 'none', label: 'Off' },
                        ]}
                      />
                    }
                  />
                  <SettingRow
                    label="Gemini decision model"
                    description="Used when Provider is Gemini or Auto with a Gemini key set."
                    control={
                      <Input
                        value={decisionGeminiModel}
                        onChange={(e) => setDecisionGeminiModel(e.target.value)}
                        placeholder="gemini-decision-2"
                        className="w-full sm:w-[240px] h-8 font-mono text-xs bg-muted/40 border-border/60"
                      />
                    }
                  />
                  <SettingRow
                    label="OpenRouter decision model"
                    description="Used when Provider is OpenRouter or Auto fallback."
                    borderless
                    control={
                      <Input
                        value={decisionOpenRouterModel}
                        onChange={(e) => setDecisionOpenRouterModel(e.target.value)}
                        placeholder="typesafe/jev-1.16"
                        className="w-full sm:w-[240px] h-8 font-mono text-xs bg-muted/40 border-border/60"
                      />
                    }
                  />
                </div>
              )}

              {activeSection === 'privacy' && (
                <div>
                  <h3 className="text-[15px] font-medium text-foreground mb-1">
                    Privacy &amp; SQL
                  </h3>
                  <SettingRow
                    label="Read-only enforcement"
                    description="AST validation (PostgreSQL) & token guard (ClickHouse), plus read-only DB settings."
                    control={<Badge variant="success">Enforced</Badge>}
                  />
                  <SettingRow
                    label="Max rows per query"
                    description="Hard ceiling applied automatically to every executed query."
                    control={
                      <span className="font-mono text-xs text-muted-foreground tabular-nums">
                        {(settings?.sqlMaxRows ?? 1000).toLocaleString('en-US')} rows
                      </span>
                    }
                  />
                  <SettingRow
                    label="Statement timeout"
                    description="Maximum execution window before canceling a query."
                    control={
                      <span className="font-mono text-xs text-muted-foreground tabular-nums">
                        {(settings?.sqlStatementTimeoutMs ?? 10000) / 1000}s
                      </span>
                    }
                  />
                  <SettingRow
                    label="API key encryption"
                    description="Provider keys and DB passwords are encrypted locally before saving."
                    borderless
                    control={
                      <span className="font-mono text-xs text-muted-foreground">AES-256-GCM</span>
                    }
                  />
                </div>
              )}
            </div>

            {/* Quiet bottom save bar */}
            <div className="px-7 sm:px-9 py-3.5 border-t border-border/60 flex items-center justify-between gap-3 shrink-0 bg-background">
              <span className="text-[11.5px] text-muted-foreground truncate">
                Changes save locally to your workspace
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
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
