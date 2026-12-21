import type { ConversationSummary, SurfaceRecord } from './types';

export type Thread = Pick<ConversationSummary, 'id' | 'connectionId'>;

// A saved thread is authoritative, even if the connections list is still loading.
export function resolveChatContext(
  thread: Thread | null,
  selectedId: string | null,
  routeId: string | null,
) {
  return {
    activeConversationId: thread?.id ?? null,
    activeConnectionId: thread?.connectionId ?? selectedId,
    pendingNavigation: (thread?.id ?? null) !== routeId,
  };
}

export type Deletion =
  | { kind: 'connection'; id: string; name: string }
  | { kind: 'chat'; id: string; name: string };

export function deletionWarning(
  target: Deletion,
  artifacts: Pick<SurfaceRecord, 'connectionId' | 'conversationId'>[],
) {
  const count = artifacts.filter((a) =>
    target.kind === 'connection' ? a.connectionId === target.id : a.conversationId === target.id,
  ).length;
  const impact = count
    ? `${count} saved ${count === 1 ? 'chart' : 'charts'} in the Chart Gallery`
    : 'any associated charts in the Chart Gallery';
  return target.kind === 'connection'
    ? `Removing this connection permanently deletes its local settings, chats, metrics and ${impact}. Your source database is unchanged.`
    : `This permanently deletes the chat and ${impact}.`;
}
