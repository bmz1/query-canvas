import type { RefObject } from 'react';
import { Eye, KeyRound, Lock } from 'lucide-react';
import type {
  ConnectionSummary,
  DiscoveredObject,
  LlmModelOption,
  LlmProviderId,
} from '@/lib/types';
import { cn } from '@/lib/utils';
import {
  PromptInput,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
} from '../ai-elements/prompt-input';
import { ModelSelectorPopover } from '../ModelSelectorPopover';

interface ComposerProps {
  position: 'center' | 'docked';
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  prompt: string;
  onPromptChange: (val: string) => void;
  onSend: () => void;
  onAbort: () => void;
  isStreaming: boolean;
  activeConnection: ConnectionSummary | null;
  mentionSuggestions: DiscoveredObject[];
  onInsertMention: (tableName: string) => void;
  provider: LlmProviderId;
  model: string;
  hasActiveKey: boolean;
  geminiModels: LlmModelOption[];
  openaiModels: LlmModelOption[];
  anthropicModels: LlmModelOption[];
  openRouterModels: LlmModelOption[];
  loadingOpenRouter: boolean;
  onRefreshOpenRouter: () => void;
  onOpenModels: () => void;
  onSelectModel: (provider: LlmProviderId, model: string) => void;
  onTogglePrivacy: () => Promise<void>;
  onOpenSettings: () => void;
}

export function Composer({
  position,
  textareaRef,
  prompt,
  onPromptChange,
  onSend,
  onAbort,
  isStreaming,
  activeConnection,
  mentionSuggestions,
  onInsertMention,
  provider,
  model,
  hasActiveKey,
  geminiModels,
  openaiModels,
  anthropicModels,
  openRouterModels,
  loadingOpenRouter,
  onRefreshOpenRouter,
  onOpenModels,
  onSelectModel,
  onTogglePrivacy,
  onOpenSettings,
}: ComposerProps) {
  return (
    <div className="w-full max-w-[720px] mx-auto relative">
      {mentionSuggestions.length > 0 && (
        <div
          className={cn(
            'absolute left-0 w-64 rounded-xl border border-border bg-popover shadow-xl p-1 z-30',
            position === 'center' ? 'top-full mt-2' : 'bottom-full mb-2',
          )}
        >
          {mentionSuggestions.map((obj) => (
            <button
              key={`${obj.schemaName}.${obj.tableName}`}
              type="button"
              onClick={() => onInsertMention(obj.tableName)}
              className="w-full text-left flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs hover:bg-accent cursor-pointer"
            >
              <span className="font-mono text-foreground">{obj.tableName}</span>
              <span className="text-[10.5px] text-muted-foreground">{obj.columns.length} cols</span>
            </button>
          ))}
        </div>
      )}

      <PromptInput>
        <PromptInputTextarea
          ref={textareaRef}
          value={prompt}
          onChange={(e) => onPromptChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              onSend();
            }
          }}
          placeholder={
            activeConnection
              ? `Ask ${activeConnection.name} anything…`
              : 'Connect a PostgreSQL database to begin…'
          }
          className={position === 'center' ? 'min-h-[58px]' : undefined}
        />

        <PromptInputFooter>
          <PromptInputTools>
            <ModelSelectorPopover
              provider={provider}
              model={model}
              hasActiveKey={hasActiveKey}
              position={position}
              geminiModels={geminiModels}
              openaiModels={openaiModels}
              anthropicModels={anthropicModels}
              openRouterModels={openRouterModels}
              loadingOpenRouter={loadingOpenRouter}
              onRefreshOpenRouter={onRefreshOpenRouter}
              onOpen={onOpenModels}
              onSelect={onSelectModel}
              onManageKeys={onOpenSettings}
            />

            {activeConnection && (
              <button
                type="button"
                onClick={() => void onTogglePrivacy()}
                title={
                  activeConnection.privacyMode === 'schema_only'
                    ? 'Schema-only privacy mode (click to allow sample rows)'
                    : 'Sample rows allowed (click for schema-only mode)'
                }
                className="inline-flex items-center gap-1 rounded-full hover:bg-accent px-2 py-1.5 text-[11.5px] text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
              >
                {activeConnection.privacyMode === 'schema_only' ? (
                  <Lock className="h-3.5 w-3.5" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
                <span className="hidden sm:inline">
                  {activeConnection.privacyMode === 'schema_only' ? 'Schema-only' : 'Sample rows'}
                </span>
              </button>
            )}

            {!hasActiveKey && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="inline-flex items-center gap-1 rounded-full hover:bg-accent px-2 py-1.5 text-[11.5px] text-amber-600 dark:text-amber-400 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <KeyRound className="h-3 w-3" />
                <span>Add key</span>
              </button>
            )}
          </PromptInputTools>

          <PromptInputSubmit
            isStreaming={isStreaming}
            disabled={!prompt.trim()}
            onClick={() => (isStreaming ? onAbort() : onSend())}
          />
        </PromptInputFooter>
      </PromptInput>

      {position === 'docked' && (
        <div className="text-center text-[11px] text-muted-foreground/65 mt-2">
          TanStack AI · A2UI v1.0 · Read-only PostgreSQL
        </div>
      )}
    </div>
  );
}
