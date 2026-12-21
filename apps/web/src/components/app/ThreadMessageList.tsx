import { Braces, Check, Copy, Loader2, Sparkles } from 'lucide-react';
import type { A2uiClientAction } from '@chat-with-db/a2ui-catalog';
import type { ChatMessage, SurfaceRecord } from '@/lib/types';
import { cn } from '@/lib/utils';
import { A2uiSurfaceSkeleton } from '../a2ui/SurfaceToolbar';
import { A2uiSurfaceView } from '../a2ui/LazySurface';
import type { EditableChartType } from '../a2ui/ChartControls';
import { ChainOfThought } from '../ai-elements/chain-of-thought';
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from '../ai-elements/conversation';
import {
  Message,
  MessageAction,
  MessageActions,
  MessageContent,
  MessageResponse,
} from '../ai-elements/message';

interface ThreadMessageListProps {
  messages: ChatMessage[];
  surfaceByMessageId: Map<string, SurfaceRecord>;
  isStreaming: boolean;
  streamingMsgKey: string | null;
  isCanvasOpen: boolean;
  activeDrawerSurfaceId?: string | null;
  refreshingSurfaceIds: Set<string>;
  copiedId: string | null;
  onCopyMessage: (id: string, text: string) => void;
  onSelectDrawerSurface: (surfaceId: string) => void;
  onAction: (action: A2uiClientAction) => void;
  onFollowUp: (prompt: string) => void;
  onTogglePin: (surface: SurfaceRecord) => void;
  onRefresh: (surface: SurfaceRecord) => void;
  onOpenInCanvas: (surface: SurfaceRecord) => void;
  onInspectJson: (surface: SurfaceRecord) => void;
  onOpenSqlEditor: (sql: string) => void;
  onUpdateChartSpec?: (
    surfaceId: string,
    componentId: string,
    patch: {
      chartType?: EditableChartType;
      title?: string;
      showLegend?: boolean;
      topN?: number | null;
      asTable?: boolean;
    },
  ) => void;
}

export function ThreadMessageList({
  messages,
  surfaceByMessageId,
  isStreaming,
  streamingMsgKey,
  isCanvasOpen,
  activeDrawerSurfaceId,
  refreshingSurfaceIds,
  copiedId,
  onCopyMessage,
  onSelectDrawerSurface,
  onAction,
  onFollowUp,
  onTogglePin,
  onRefresh,
  onOpenInCanvas,
  onInspectJson,
  onOpenSqlEditor,
  onUpdateChartSpec,
}: ThreadMessageListProps) {
  return (
    <Conversation>
      <ConversationContent className="max-w-[980px] mx-auto w-full pb-10">
        {messages.map((msg) => {
          const stableKey = msg.clientKey ?? msg.id;
          if (msg.role === 'user') {
            return (
              <div key={stableKey} className="max-w-[740px] mx-auto w-full">
                <Message from="user">
                  <MessageContent>{msg.contentMarkdown}</MessageContent>
                </Message>
              </div>
            );
          }

          const attachedSurface = surfaceByMessageId.get(msg.id);
          const isThisStreaming = isStreaming && streamingMsgKey === stableKey;
          const showSkeleton =
            isThisStreaming &&
            !attachedSurface &&
            msg.agentSteps.some(
              (s) =>
                s.label.toLowerCase().includes('sql') || s.label.toLowerCase().includes('a2ui'),
            );

          return (
            <div key={stableKey} className="space-y-4 w-full">
              <div className="max-w-[740px] mx-auto w-full">
                <Message from="assistant">
                  <ChainOfThought steps={msg.agentSteps} />
                  {msg.contentMarkdown && (
                    <MessageContent>
                      <MessageResponse>{msg.contentMarkdown}</MessageResponse>
                    </MessageContent>
                  )}
                  {(msg.contentMarkdown || attachedSurface) && (
                    <MessageActions
                      className={cn(isThisStreaming && 'invisible pointer-events-none')}
                      aria-hidden={isThisStreaming}
                    >
                      <MessageAction
                        label="Copy response"
                        onClick={() => onCopyMessage(msg.id, msg.contentMarkdown)}
                      >
                        {copiedId === msg.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </MessageAction>
                      {attachedSurface && (
                        <MessageAction
                          label="Inspect A2UI protocol"
                          onClick={() => onInspectJson(attachedSurface)}
                        >
                          <Braces className="h-3.5 w-3.5" />
                        </MessageAction>
                      )}
                    </MessageActions>
                  )}
                </Message>
              </div>

              {attachedSurface &&
                (isCanvasOpen ? (
                  <div className="max-w-[740px] mx-auto w-full">
                    <button
                      type="button"
                      onClick={() => onSelectDrawerSurface(attachedSurface.surfaceId)}
                      className={cn(
                        'w-full text-left flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 transition-colors cursor-pointer',
                        activeDrawerSurfaceId === attachedSurface.surfaceId
                          ? 'border-foreground/25 bg-accent text-foreground'
                          : 'border-border bg-card hover:bg-accent/60 text-foreground/85',
                      )}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Sparkles className="h-4 w-4 text-muted-foreground shrink-0" />
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium truncate">
                            {attachedSurface.title || 'A2UI Dashboard'}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {(
                              (
                                attachedSurface.dataModel?.query as
                                  | { rowCount?: number }
                                  | undefined
                              )?.rowCount ?? 0
                            ).toLocaleString('en-US')}{' '}
                            rows · A2UI v1.0
                          </div>
                        </div>
                      </div>
                      <span className="text-[11.5px] font-medium text-muted-foreground shrink-0">
                        {activeDrawerSurfaceId === attachedSurface.surfaceId
                          ? 'Open in Canvas'
                          : 'View in Canvas →'}
                      </span>
                    </button>
                  </div>
                ) : (
                  <div className="max-w-[980px] mx-auto w-full">
                    <A2uiSurfaceView
                      key={attachedSurface.surfaceId}
                      surface={attachedSurface}
                      onAction={onAction}
                      onFollowUp={onFollowUp}
                      onTogglePin={onTogglePin}
                      onRefresh={onRefresh}
                      isRefreshing={refreshingSurfaceIds.has(attachedSurface.surfaceId)}
                      onOpenInCanvas={onOpenInCanvas}
                      onInspectJson={onInspectJson}
                      onOpenSqlEditor={onOpenSqlEditor}
                      onUpdateChartSpec={onUpdateChartSpec}
                    />
                  </div>
                ))}

              {!attachedSurface &&
                showSkeleton &&
                (isCanvasOpen ? (
                  <div className="max-w-[740px] mx-auto w-full">
                    <div className="flex items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Updating Canvas…</span>
                    </div>
                  </div>
                ) : (
                  <div className="max-w-[980px] mx-auto w-full">
                    <A2uiSurfaceSkeleton />
                  </div>
                ))}
            </div>
          );
        })}
      </ConversationContent>
      <ConversationScrollButton />
    </Conversation>
  );
}
