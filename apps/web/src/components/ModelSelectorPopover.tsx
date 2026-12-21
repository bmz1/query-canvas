import { useMemo, useState } from 'react';
import { Check, ChevronDown, Loader2, RefreshCw, Search, Wrench } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import type { LlmModelOption, LlmProviderId } from '@/lib/types';
import { cn } from '@/lib/utils';

type ModelFilter = 'tools' | 'free' | 'all';

function formatContext(len?: number) {
  if (!len) return null;
  if (len >= 1_000_000) return `${Math.round((len / 1_000_000) * 10) / 10}M`;
  if (len >= 1000) return `${Math.round(len / 1000)}K`;
  return String(len);
}

interface ModelSelectorPopoverProps {
  provider: LlmProviderId;
  model: string;
  hasActiveKey: boolean;
  position: 'center' | 'docked';
  geminiModels: LlmModelOption[];
  openaiModels: LlmModelOption[];
  anthropicModels: LlmModelOption[];
  openRouterModels: LlmModelOption[];
  loadingOpenRouter: boolean;
  onRefreshOpenRouter: () => void;
  onOpen: () => void;
  onSelect: (provider: LlmProviderId, modelId: string) => void;
  onManageKeys: () => void;
}

export function ModelSelectorPopover({
  provider,
  model,
  hasActiveKey,
  position,
  geminiModels,
  openaiModels,
  anthropicModels,
  openRouterModels,
  loadingOpenRouter,
  onRefreshOpenRouter,
  onOpen,
  onSelect,
  onManageKeys,
}: ModelSelectorPopoverProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<ModelFilter>('tools');

  const allModels = useMemo(() => {
    return [...openaiModels, ...anthropicModels, ...geminiModels, ...openRouterModels];
  }, [openaiModels, anthropicModels, geminiModels, openRouterModels]);

  const activeLabel = useMemo(() => {
    const found = allModels.find((m) => m.provider === provider && m.id === model);
    if (found) return found.label;
    return model.split('/').pop() || model;
  }, [allModels, provider, model]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matches = (m: LlmModelOption) => {
      if (filter === 'tools' && m.supportsTools === false) return false;
      if (filter === 'free' && !m.isFree) return false;
      if (!q) return true;
      return m.id.toLowerCase().includes(q) || m.label.toLowerCase().includes(q);
    };
    return {
      openai: openaiModels.filter(matches),
      anthropic: anthropicModels.filter(matches),
      gemini: geminiModels.filter(matches),
      openrouter: openRouterModels.filter(matches).slice(0, 80),
    };
  }, [openaiModels, anthropicModels, geminiModels, openRouterModels, search, filter]);

  const handleToggle = () => {
    const next = !open;
    setOpen(next);
    if (next) onOpen();
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={handleToggle}
        className="inline-flex items-center gap-1.5 rounded-full hover:bg-accent px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer whitespace-nowrap"
      >
        <span
          className={cn(
            'h-1.5 w-1.5 rounded-full shrink-0',
            hasActiveKey ? 'bg-emerald-500' : 'bg-amber-500',
          )}
        />
        <span className="truncate max-w-[170px]">{activeLabel}</span>
        <ChevronDown className="h-3 w-3 opacity-60 shrink-0" />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div
            className={cn(
              'absolute left-0 w-[340px] sm:w-[370px] rounded-xl border border-border bg-popover shadow-2xl z-40 overflow-hidden flex flex-col',
              position === 'center'
                ? 'top-full mt-2 max-h-[290px]'
                : 'bottom-full mb-2 max-h-[380px]',
            )}
          >
            {/* Search & filters */}
            <div className="p-2 border-b border-border space-y-2 shrink-0">
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <Input
                    autoFocus
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={`Search ${openRouterModels.length + geminiModels.length + openaiModels.length + anthropicModels.length} models…`}
                    className="h-7 pl-7 text-xs bg-muted/40 border-transparent focus-visible:border-input"
                  />
                </div>
                <button
                  type="button"
                  onClick={onRefreshOpenRouter}
                  title="Refresh models from OpenRouter API"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md hover:bg-accent text-muted-foreground hover:text-foreground cursor-pointer shrink-0"
                >
                  {loadingOpenRouter ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  {(['tools', 'free', 'all'] as ModelFilter[]).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setFilter(f)}
                      className={cn(
                        'px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer capitalize inline-flex items-center gap-1',
                        filter === f
                          ? 'bg-accent text-foreground'
                          : 'text-muted-foreground hover:text-foreground hover:bg-accent/50',
                      )}
                    >
                      {f === 'tools' && <Wrench className="h-2.5 w-2.5" />}
                      {f}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onManageKeys();
                  }}
                  className="text-[11px] text-muted-foreground hover:text-foreground hover:underline cursor-pointer"
                >
                  API keys
                </button>
              </div>
            </div>

            {/* List */}
            <div className="flex-1 overflow-y-auto p-1.5 space-y-2">
              {filtered.openai.length > 0 && (
                <div className="space-y-0.5">
                  <div className="px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    OpenAI API
                  </div>
                  {filtered.openai.map((opt) => {
                    const selected = opt.provider === provider && opt.id === model;
                    return (
                      <button
                        key={`openai:${opt.id}`}
                        type="button"
                        onClick={() => {
                          onSelect('openai', opt.id);
                          setOpen(false);
                        }}
                        className={cn(
                          'w-full text-left rounded-lg px-2 py-1.5 transition-colors cursor-pointer flex items-center justify-between gap-2',
                          selected ? 'bg-accent' : 'hover:bg-accent/60',
                        )}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-foreground truncate">
                            {opt.label}
                          </div>
                          <div className="text-[10.5px] font-mono text-muted-foreground truncate">
                            {opt.id}
                          </div>
                        </div>
                        {selected && <Check className="h-3.5 w-3.5 text-foreground shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}

              {filtered.anthropic.length > 0 && (
                <div className="space-y-0.5">
                  <div className="px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Anthropic API
                  </div>
                  {filtered.anthropic.map((opt) => {
                    const selected = opt.provider === provider && opt.id === model;
                    return (
                      <button
                        key={`anthropic:${opt.id}`}
                        type="button"
                        onClick={() => {
                          onSelect('anthropic', opt.id);
                          setOpen(false);
                        }}
                        className={cn(
                          'w-full text-left rounded-lg px-2 py-1.5 transition-colors cursor-pointer flex items-center justify-between gap-2',
                          selected ? 'bg-accent' : 'hover:bg-accent/60',
                        )}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-foreground truncate">
                            {opt.label}
                          </div>
                          <div className="text-[10.5px] font-mono text-muted-foreground truncate">
                            {opt.id}
                          </div>
                        </div>
                        {selected && <Check className="h-3.5 w-3.5 text-foreground shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}

              {filtered.gemini.length > 0 && (
                <div className="space-y-0.5">
                  <div className="px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    Google Gemini API
                  </div>
                  {filtered.gemini.map((opt) => {
                    const selected = opt.provider === provider && opt.id === model;
                    return (
                      <button
                        key={`gemini:${opt.id}`}
                        type="button"
                        onClick={() => {
                          onSelect('gemini', opt.id);
                          setOpen(false);
                        }}
                        className={cn(
                          'w-full text-left rounded-lg px-2 py-1.5 transition-colors cursor-pointer flex items-center justify-between gap-2',
                          selected ? 'bg-accent' : 'hover:bg-accent/60',
                        )}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-foreground truncate">
                            {opt.label}
                          </div>
                          <div className="text-[10.5px] font-mono text-muted-foreground truncate">
                            {opt.id}
                          </div>
                        </div>
                        {selected && <Check className="h-3.5 w-3.5 text-foreground shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="space-y-0.5">
                <div className="px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground flex items-center justify-between">
                  <span>OpenRouter Live ({openRouterModels.length})</span>
                  {loadingOpenRouter && <Loader2 className="h-2.5 w-2.5 animate-spin" />}
                </div>
                {filtered.openrouter.length === 0 ? (
                  <div className="px-2 py-4 text-center text-[11.5px] text-muted-foreground">
                    {loadingOpenRouter
                      ? 'Loading models from OpenRouter…'
                      : 'No models match your filter.'}
                  </div>
                ) : (
                  filtered.openrouter.map((opt) => {
                    const selected = opt.provider === provider && opt.id === model;
                    const ctx = formatContext(opt.contextLength);
                    return (
                      <button
                        key={`openrouter:${opt.id}`}
                        type="button"
                        onClick={() => {
                          onSelect('openrouter', opt.id);
                          setOpen(false);
                        }}
                        className={cn(
                          'w-full text-left rounded-lg px-2 py-1.5 transition-colors cursor-pointer flex items-center justify-between gap-2',
                          selected ? 'bg-accent' : 'hover:bg-accent/60',
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium text-foreground flex items-center gap-1.5 min-w-0">
                            <span className="truncate">{opt.label}</span>
                            {opt.isFree && (
                              <Badge
                                variant="success"
                                className="text-[9.5px] py-0 px-1.5 shrink-0"
                              >
                                Free
                              </Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                            <span className="font-mono truncate">{opt.id}</span>
                            {ctx && <span className="shrink-0 opacity-75">· {ctx}</span>}
                            {!opt.isFree && opt.promptPricePer1M !== undefined && (
                              <span className="shrink-0 font-mono opacity-75">
                                · ${opt.promptPricePer1M}/1M
                              </span>
                            )}
                          </div>
                        </div>
                        {selected && <Check className="h-3.5 w-3.5 text-foreground shrink-0" />}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
