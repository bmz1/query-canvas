import { Data, type Effect } from 'effect';
import type { A2uiServerMessage } from '@chat-with-db/a2ui-catalog';
import type { RenderedSurfaceState } from './tools.js';

export interface AgentStepEvent {
  id: string;
  label: string;
  status: 'running' | 'done' | 'error';
  detail?: string;
  durationMs?: number;
}

export type TurnEvent =
  | { event: 'agent_step'; data: AgentStepEvent }
  | { event: 'text_delta'; data: { delta: string } }
  | { event: 'a2ui'; data: A2uiServerMessage }
  | {
      event: 'done';
      data: {
        messageId: string;
        userMessageId: string;
        surfaceId?: string;
        contentMarkdown: string;
      };
    };

export type Emit = (event: Exclude<TurnEvent, { event: 'done' }>) => Effect.Effect<void>;
export interface TurnResult {
  assistantNarrative: string;
  steps: AgentStepEvent[];
  renderedSurface: RenderedSurfaceState | null;
}

export class AgentFailure extends Data.TaggedError('AgentFailure')<{ message: string }> {}
