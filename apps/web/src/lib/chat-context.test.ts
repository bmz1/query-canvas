import { expect, test } from 'vitest';
import { deletionWarning, resolveChatContext } from './chat-context';

const thread = { id: 'chat1', connectionId: 'prod' };

test('a saved thread owns its connection until reset', () => {
  expect(resolveChatContext(thread, 'dev', 'chat1')).toEqual({
    activeConversationId: 'chat1',
    activeConnectionId: 'prod',
    pendingNavigation: false,
  });
  expect(resolveChatContext(null, 'dev', null)).toEqual({
    activeConversationId: null,
    activeConnectionId: 'dev',
    pendingNavigation: false,
  });
});

test('stale or unloaded threads are unavailable while navigating', () => {
  expect(resolveChatContext(thread, 'dev', 'chat2').pendingNavigation).toBe(true);
  expect(resolveChatContext(null, 'dev', 'chat2').pendingNavigation).toBe(true);
  expect(resolveChatContext(thread, 'dev', null).pendingNavigation).toBe(true);
});

test('delete warning counts pins for the selected chat or connection only', () => {
  const pins = [
    { connectionId: 'dev', conversationId: 'a' },
    { connectionId: 'dev', conversationId: 'b' },
    { connectionId: 'prod', conversationId: 'c' },
  ];
  expect(deletionWarning({ kind: 'chat', id: 'a', name: 'Chat' }, pins)).toContain(
    '1 saved chart ',
  );
  expect(deletionWarning({ kind: 'connection', id: 'dev', name: 'Dev' }, pins)).toContain(
    '2 saved charts ',
  );
});
