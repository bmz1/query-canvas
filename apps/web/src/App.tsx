import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMatch, useNavigate } from '@tanstack/react-router';
import {
  Braces,
  Check,
  ChevronDown,
  Code2,
  Copy,
  Database,
  Eye,
  KeyRound,
  Loader2,
  Lock,
  Maximize2,
  Moon,
  PanelLeft,
  Pin,
  Plus,
  Search,
  Settings,
  Sparkles,
  SquarePen,
  Sun,
  Table2,
  Trash2,
} from 'lucide-react';
import {
  mergeComponents,
  type A2uiClientAction,
  type A2uiServerMessage,
} from '@chat-with-db/a2ui-catalog';
import { Button } from '@/components/ui/button';
import { api, consumeSsePost, sendA2uiActionStream } from '@/lib/api';
import type {
  AgentStep,
  ChatMessage,
  ConnectionSummary,
  ConversationSummary,
  DiscoveredSchema,
  LlmModelOption,
  LlmProviderId,
  SettingsResponse,
  SurfaceRecord,
} from '@/lib/types';
import { cn, groupConversationsByDate } from '@/lib/utils';
import { toast } from 'sonner';
import { ChainOfThought } from './components/ai-elements/chain-of-thought';
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from './components/ai-elements/conversation';
import {
  Message,
  MessageAction,
  MessageActions,
  MessageContent,
  MessageResponse,
} from './components/ai-elements/message';
import {
  PromptInput,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
} from './components/ai-elements/prompt-input';
import { Suggestion, Suggestions } from './components/ai-elements/suggestion';
import { A2uiSurfaceSkeleton, A2uiSurfaceView } from './components/a2ui/A2uiSurfaceRenderer';
import { AddDatabaseWizard } from './components/AddDatabaseWizard';
import { CommandPalette } from './components/CommandPalette';
import { ModelSelectorPopover } from './components/ModelSelectorPopover';
import { RightDrawer, type DrawerTab } from './components/RightDrawer';
import { SettingsModal } from './components/SettingsModal';

export function App() {
  const navigate = useNavigate();
  const threadMatch = useMatch({ from: '/t/$threadId', shouldThrow: false });
  const routeThreadId = threadMatch?.params.threadId ?? null;
  const justCreatedConvIdRef = useRef<string | null>(null);
  const initialRouteHasThreadRef = useRef<boolean>(Boolean(routeThreadId));
  const [isDark, setIsDark] = useState<boolean>(() => {
    const saved = localStorage.getItem('qc_theme');
    if (saved) return saved === 'dark';
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    localStorage.setItem('qc_theme', isDark ? 'dark' : 'light');
  }, [isDark]);

  // Data state
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [connections, setConnections] = useState<ConnectionSummary[]>([]);
  const [activeConnectionId, setActiveConnectionId] = useState<string | null>(null);
  const [schema, setSchema] = useState<DiscoveredSchema | null>(null);
  const [starters, setStarters] = useState<Array<{ label: string; prompt: string }>>([]);

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [surfaces, setSurfaces] = useState<SurfaceRecord[]>([]);
  const [artifacts, setArtifacts] = useState<SurfaceRecord[]>([]);

  // Streaming state
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingMsgKey, setStreamingMsgKey] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Composer state (selected model persisted in localStorage)
  const [prompt, setPrompt] = useState('');
  const [provider, setProvider] = useState<LlmProviderId>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('qc_selected_model') || 'null') as {
        provider?: LlmProviderId;
      } | null;
      if (saved?.provider === 'gemini' || saved?.provider === 'openrouter') return saved.provider;
    } catch {
      // Ignore malformed storage
    }
    return 'openrouter';
  });
  const [model, setModel] = useState<string>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('qc_selected_model') || 'null') as {
        model?: string;
      } | null;
      if (typeof saved?.model === 'string' && saved.model.trim()) return saved.model;
    } catch {
      // Ignore malformed storage
    }
    return 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free';
  });
  const [openRouterModels, setOpenRouterModels] = useState<LlmModelOption[]>([]);
  const [geminiApiModels, setGeminiApiModels] = useState<LlmModelOption[]>([]);
  const [loadingOpenRouter, setLoadingOpenRouter] = useState(false);
  const [loadingGemini, setLoadingGemini] = useState(false);
  const [dbMenuOpen, setDbMenuOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Chrome state
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('schema');
  const [activeDrawerSurfaceId, setActiveDrawerSurfaceId] = useState<string | null>(null);
  const [sqlDraft, setSqlDraft] = useState('');
  const [refreshingSurfaceId, setRefreshingSurfaceId] = useState<string | null>(null);
  const [connectingSample, setConnectingSample] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  const activeConnection = useMemo(
    () => connections.find((c) => c.id === activeConnectionId) ?? null,
    [connections, activeConnectionId]
  );

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) ?? null,
    [conversations, activeConversationId]
  );

  const activeDrawerSurface = useMemo(() => {
    if (!activeDrawerSurfaceId) return surfaces[surfaces.length - 1] ?? null;
    return (
      surfaces.find((s) => s.surfaceId === activeDrawerSurfaceId) ??
      artifacts.find((a) => a.surfaceId === activeDrawerSurfaceId) ??
      surfaces[surfaces.length - 1] ??
      null
    );
  }, [activeDrawerSurfaceId, surfaces, artifacts]);

  const loadSettings = useCallback(async () => {
    const s = await api.getSettings();
    setSettings(s);
    // Automatically pick a provider that actually has an API key configured
    const chosenProvider: LlmProviderId =
      s.defaultProvider === 'openrouter' && s.hasOpenRouterKey
        ? 'openrouter'
        : s.defaultProvider === 'gemini' && s.hasGeminiKey
          ? 'gemini'
          : s.hasOpenRouterKey
            ? 'openrouter'
            : s.hasGeminiKey
              ? 'gemini'
              : s.defaultProvider;
    if (!initialRouteHasThreadRef.current) {
      let savedChoice: { provider?: LlmProviderId; model?: string } | null = null;
      try {
        savedChoice = JSON.parse(localStorage.getItem('qc_selected_model') || 'null');
      } catch {
        savedChoice = null;
      }
      const savedUsable =
        savedChoice?.provider &&
        savedChoice?.model &&
        ((savedChoice.provider === 'openrouter' && s.hasOpenRouterKey) ||
          (savedChoice.provider === 'gemini' && s.hasGeminiKey) ||
          (!s.hasOpenRouterKey && !s.hasGeminiKey));
      if (savedUsable && savedChoice?.provider && savedChoice?.model) {
        setProvider(savedChoice.provider);
        setModel(savedChoice.model);
      } else {
        setProvider(chosenProvider);
        setModel(chosenProvider === 'openrouter' ? s.defaultOpenRouterModel : s.defaultGeminiModel);
      }
    }
  }, []);

  const loadConnections = useCallback(async () => {
    const res = await api.listConnections();
    setConnections(res.connections);
    setActiveConnectionId((prev) => {
      if (prev && res.connections.some((c) => c.id === prev)) return prev;
      return res.connections[0]?.id ?? null;
    });
  }, []);

  const loadConversations = useCallback(async () => {
    const res = await api.listConversations();
    setConversations(res.conversations);
  }, []);

  const loadArtifacts = useCallback(async () => {
    const res = await api.listArtifacts();
    setArtifacts(res.artifacts);
  }, []);

  const loadOpenRouterModels = useCallback(async (refresh = false) => {
    setLoadingOpenRouter(true);
    try {
      const res = await api.listOpenRouterModels(refresh);
      setOpenRouterModels(res.models);
    } catch (err) {
      if (refresh) toast.error(err instanceof Error ? err.message : 'Failed to load OpenRouter models');
    } finally {
      setLoadingOpenRouter(false);
    }
  }, []);

  const loadGeminiModels = useCallback(async (refresh = false) => {
    setLoadingGemini(true);
    try {
      const res = await api.listGeminiModels(refresh);
      setGeminiApiModels(res.models);
    } catch (err) {
      if (refresh) toast.error(err instanceof Error ? err.message : 'Failed to load Gemini models');
    } finally {
      setLoadingGemini(false);
    }
  }, []);

  useEffect(() => {
    Promise.all([
      loadSettings(),
      loadConnections(),
      loadConversations(),
      loadArtifacts(),
      loadOpenRouterModels(false),
      loadGeminiModels(false),
    ]).catch((err) => {
      setBootError(err instanceof Error ? err.message : 'Unable to reach backend server on :4100');
    });
  }, [loadSettings, loadConnections, loadConversations, loadArtifacts, loadOpenRouterModels, loadGeminiModels]);

  useEffect(() => {
    if (!activeConnectionId) {
      setSchema(null);
      setStarters([]);
      return;
    }
    api.getSchema(activeConnectionId).then(setSchema).catch(() => setSchema(null));
    api
      .getStarters(activeConnectionId)
      .then((r) => setStarters(r.starters))
      .catch(() => setStarters([]));
  }, [activeConnectionId]);

  const openConversation = useCallback(async (id: string) => {
    try {
      const res = await api.getConversation(id);
      setActiveConversationId(res.conversation.id);
      setActiveConnectionId(res.conversation.connectionId);
      setProvider(res.conversation.modelProvider);
      setModel(res.conversation.modelName);
      setMessages(res.messages);
      setSurfaces(res.surfaces);
      setActiveDrawerSurfaceId(res.surfaces[res.surfaces.length - 1]?.surfaceId ?? null);
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Conversation not found');
      setActiveConversationId(null);
      setMessages([]);
      setSurfaces([]);
      navigate({ to: '/', replace: true });
      return false;
    }
  }, [navigate]);

  const handleNewChat = useCallback((opts?: { skipNavigate?: boolean }) => {
    abortRef.current?.abort();
    setIsStreaming(false);
    setStreamingMsgKey(null);
    setActiveConversationId(null);
    setMessages([]);
    setSurfaces([]);
    setPrompt('');
    if (!opts?.skipNavigate && routeThreadId) {
      navigate({ to: '/' });
    }
    setTimeout(() => textareaRef.current?.focus(), 40);
  }, [navigate, routeThreadId]);

  // Keep local thread view synced with TanStack Router (/ vs /t/$threadId)
  useEffect(() => {
    if (!routeThreadId) {
      if (activeConversationId !== null && !isStreaming) {
        handleNewChat({ skipNavigate: true });
      }
      return;
    }
    // Skip re-fetching if we just created this thread and are actively streaming its first turn
    if (justCreatedConvIdRef.current === routeThreadId) {
      justCreatedConvIdRef.current = null;
      return;
    }
    if (routeThreadId !== activeConversationId && !isStreaming) {
      openConversation(routeThreadId);
    }
  }, [routeThreadId, activeConversationId, isStreaming, openConversation, handleNewChat]);

  // Keep document title synced with active thread
  useEffect(() => {
    const title = activeConversation?.title;
    document.title =
      title && title !== 'New chat'
        ? `${title} — QueryCanvas`
        : 'QueryCanvas — Local-First Chat with Your Database';
  }, [activeConversation?.title]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((o) => !o);
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        handleNewChat();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleNewChat]);

  const handleQuickConnectSample = async () => {
    setConnectingSample(true);
    try {
      const res = await api.connectSample();
      await loadConnections();
      setActiveConnectionId(res.connection.id);
      setSchema(res.schema);
      toast.success('Connected to Northstar Cloud (Sample)');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to connect sample DB');
    } finally {
      setConnectingSample(false);
    }
  };

  const applyA2uiMessage = (current: SurfaceRecord | null, msg: A2uiServerMessage): SurfaceRecord | null => {
    if ('createSurface' in msg) {
      return {
        surfaceId: msg.createSurface.surfaceId,
        messageId: null,
        catalogId: msg.createSurface.catalogId,
        rootId: 'root',
        title: msg.createSurface.title,
        components: [],
        dataModel: {},
        messages: [msg],
        isPinned: false,
      };
    }
    if (!current) return null;
    if ('updateComponents' in msg) {
      return {
        ...current,
        rootId: msg.updateComponents.rootId || current.rootId,
        components: mergeComponents(current.components, msg.updateComponents.components),
        messages: [...current.messages, msg],
      };
    }
    if ('updateDataModel' in msg) {
      return {
        ...current,
        dataModel: { ...current.dataModel, ...msg.updateDataModel.dataModel },
        sqlText:
          typeof (msg.updateDataModel.dataModel.meta as Record<string, unknown> | undefined)?.sql === 'string'
            ? ((msg.updateDataModel.dataModel.meta as Record<string, unknown>).sql as string)
            : current.sqlText,
        messages: [...current.messages, msg],
      };
    }
    return current;
  };

  const runStreamTurn = async (
    convId: string,
    mode: { kind: 'prompt'; text: string } | { kind: 'action'; action: A2uiClientAction }
  ) => {
    const nonce = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const tempUserKey = mode.kind === 'prompt' ? `temp_user_${nonce}` : null;
    const tempAssistantKey = `temp_asst_${nonce}`;
    const nowIso = new Date().toISOString();

    setIsStreaming(true);
    setStreamingMsgKey(tempAssistantKey);
    setMessages((prev) => [
      ...prev,
      ...(tempUserKey && mode.kind === 'prompt'
        ? [
            {
              id: tempUserKey,
              clientKey: tempUserKey,
              role: 'user' as const,
              contentMarkdown: mode.text,
              agentSteps: [],
              createdAt: nowIso,
            },
          ]
        : []),
      {
        id: tempAssistantKey,
        clientKey: tempAssistantKey,
        role: 'assistant' as const,
        contentMarkdown: '',
        agentSteps: [],
        createdAt: nowIso,
      },
    ]);

    const controller = new AbortController();
    abortRef.current = controller;
    let draftSurface: SurfaceRecord | null = null;
    let hasPendingSurfaceFlush = false;
    let flushedSurfaceId: string | null = null;
    let reconciledAssistantId: string | null = null;
    let receivedDone = false;

    const upsertSurface = (next: SurfaceRecord) => {
      flushedSurfaceId = next.surfaceId;
      hasPendingSurfaceFlush = false;
      setSurfaces((prev) => {
        const idx = prev.findIndex((s) => s.surfaceId === next.surfaceId);
        if (idx >= 0) {
          const existing = prev[idx]!;
          const copy = [...prev];
          copy[idx] = {
            ...next,
            isPinned: existing.isPinned,
            messageId: reconciledAssistantId ?? existing.messageId ?? next.messageId,
          };
          return copy;
        }
        return [...prev, next];
      });
      setActiveDrawerSurfaceId(next.surfaceId);
    };

    const flushPendingSurface = (messageId?: string) => {
      if (hasPendingSurfaceFlush && draftSurface && draftSurface.components.length > 0) {
        upsertSurface(messageId ? { ...draftSurface, messageId } : draftSurface);
      }
    };

    const onEvent = (event: string, data: unknown) => {
      if (event === 'agent_step') {
        const step = data as AgentStep;
        setMessages((prev) =>
          prev.map((m) => {
            if (m.clientKey !== tempAssistantKey) return m;
            const idx = m.agentSteps.findIndex((s) => s.id === step.id);
            const nextSteps =
              idx >= 0
                ? m.agentSteps.map((s, i) => (i === idx ? step : s))
                : [...m.agentSteps, step];
            return { ...m, agentSteps: nextSteps };
          })
        );
      } else if (event === 'a2ui') {
        const a2uiMsg = data as A2uiServerMessage;
        draftSurface = applyA2uiMessage(draftSurface, a2uiMsg);
        if (draftSurface) {
          draftSurface = {
            ...draftSurface,
            messageId: reconciledAssistantId ?? tempAssistantKey,
          };
          // Batch createSurface + updateComponents + updateDataModel so the surface mounts once with real rows
          const hasData = Object.keys(draftSurface.dataModel).length > 0;
          if (draftSurface.components.length > 0 && ('updateDataModel' in a2uiMsg || hasData)) {
            upsertSurface(draftSurface);
          } else {
            hasPendingSurfaceFlush = true;
          }
        }
      } else if (event === 'text_delta') {
        const d = (data as { delta?: string }).delta ?? '';
        if (d) {
          setMessages((prev) =>
            prev.map((m) =>
              m.clientKey === tempAssistantKey
                ? { ...m, contentMarkdown: m.contentMarkdown + d }
                : m
            )
          );
        }
      } else if (event === 'done') {
        const done = data as {
          messageId?: string;
          userMessageId?: string;
          surfaceId?: string;
          contentMarkdown?: string;
        };
        receivedDone = true;
        if (done.messageId) reconciledAssistantId = done.messageId;
        flushPendingSurface(done.messageId ?? tempAssistantKey);
        setMessages((prev) =>
          prev.map((m) => {
            if (tempUserKey && done.userMessageId && m.clientKey === tempUserKey) {
              return { ...m, id: done.userMessageId };
            }
            if (m.clientKey === tempAssistantKey) {
              const nextContent =
                typeof done.contentMarkdown === 'string' && done.contentMarkdown.length > 0
                  ? done.contentMarkdown
                  : m.contentMarkdown;
              const nextId = done.messageId ?? m.id;
              if (nextId === m.id && nextContent === m.contentMarkdown) return m;
              return { ...m, id: nextId, contentMarkdown: nextContent };
            }
            return m;
          })
        );
        const targetSurfId = done.surfaceId ?? flushedSurfaceId;
        if (targetSurfId && done.messageId) {
          setSurfaces((prev) =>
            prev.map((s) =>
              s.surfaceId === targetSurfId ? { ...s, messageId: done.messageId! } : s
            )
          );
        }
      } else if (event === 'error') {
        toast.error((data as { message?: string }).message ?? 'Streaming error');
      }
    };

    try {
      if (mode.kind === 'prompt') {
        await consumeSsePost(
          `/api/chat/${convId}/stream`,
          { prompt: mode.text, provider, model },
          { onEvent, signal: controller.signal }
        );
      } else {
        await sendA2uiActionStream(convId, mode.action, { onEvent, signal: controller.signal });
      }
      flushPendingSurface();
      if (!receivedDone && !controller.signal.aborted) {
        const refreshed = await api.getConversation(convId);
        setMessages(refreshed.messages);
        setSurfaces(refreshed.surfaces);
      }
      await loadConversations();
    } catch (err) {
      if (!controller.signal.aborted) {
        toast.error(err instanceof Error ? err.message : 'Chat stream failed');
      }
    } finally {
      setMessages((prev) =>
        prev.filter(
          (m) =>
            m.clientKey !== tempAssistantKey ||
            m.contentMarkdown.length > 0 ||
            m.agentSteps.length > 0 ||
            flushedSurfaceId !== null
        )
      );
      setIsStreaming(false);
      setStreamingMsgKey(null);
      abortRef.current = null;
    }
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? prompt).trim();
    if (!text || isStreaming) return;
    if (!activeConnection) {
      setWizardOpen(true);
      return;
    }

    const missingKey =
      (provider === 'gemini' && !settings?.hasGeminiKey) ||
      (provider === 'openrouter' && !settings?.hasOpenRouterKey);
    if (missingKey) {
      toast.error(`Add your ${provider === 'gemini' ? 'Gemini' : 'OpenRouter'} API key to start querying.`);
      setSettingsOpen(true);
      return;
    }

    setPrompt('');
    setMentionQuery(null);
    if (textareaRef.current) textareaRef.current.style.height = 'auto';

    let convId = activeConversationId;
    if (!convId) {
      try {
        const created = await api.createConversation({
          connectionId: activeConnection.id,
          modelProvider: provider,
          modelName: model,
        });
        convId = created.conversation.id;
        justCreatedConvIdRef.current = convId;
        setActiveConversationId(convId);
        navigate({ to: '/t/$threadId', params: { threadId: convId }, replace: true });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to create conversation');
        return;
      }
    }

    await runStreamTurn(convId, { kind: 'prompt', text });
  };

  const handleA2uiAction = async (action: A2uiClientAction) => {
    if (!activeConversationId || isStreaming) return;
    await runStreamTurn(activeConversationId, { kind: 'action', action });
  };

  const handleTogglePin = async (surface: SurfaceRecord) => {
    if (!surface.messageId || surface.messageId.startsWith('temp_asst_')) {
      toast.message('Saving dashboard…');
      return;
    }
    const nextPinned = !surface.isPinned;
    try {
      await api.pinSurface(surface.surfaceId, nextPinned);
      setSurfaces((prev) =>
        prev.map((s) => (s.surfaceId === surface.surfaceId ? { ...s, isPinned: nextPinned } : s))
      );
      await loadArtifacts();
      toast.success(nextPinned ? 'Pinned to Artifacts' : 'Unpinned');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update pin');
    }
  };

  const handleRefreshSurface = async (surface: SurfaceRecord) => {
    if (!surface.messageId || surface.messageId.startsWith('temp_asst_')) {
      toast.message('Saving dashboard…');
      return;
    }
    setRefreshingSurfaceId(surface.surfaceId);
    try {
      const res = await api.refreshSurface(surface.surfaceId);
      setSurfaces((prev) =>
        prev.map((s) => (s.surfaceId === surface.surfaceId ? { ...s, dataModel: res.dataModel } : s))
      );
      setArtifacts((prev) =>
        prev.map((a) => (a.surfaceId === surface.surfaceId ? { ...a, dataModel: res.dataModel } : a))
      );
      toast.success('Refreshed live from Postgres');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Refresh failed');
    } finally {
      setRefreshingSurfaceId(null);
    }
  };

  // Stable callback wrappers so memoized A2uiSurfaceView never re-renders on unrelated stream ticks
  const handleSendRef = useRef(handleSend);
  handleSendRef.current = handleSend;
  const handleA2uiActionRef = useRef(handleA2uiAction);
  handleA2uiActionRef.current = handleA2uiAction;
  const handleTogglePinRef = useRef(handleTogglePin);
  handleTogglePinRef.current = handleTogglePin;
  const handleRefreshSurfaceRef = useRef(handleRefreshSurface);
  handleRefreshSurfaceRef.current = handleRefreshSurface;

  const stableOnFollowUp = useCallback((p: string) => {
    void handleSendRef.current(p);
  }, []);
  const stableOnAction = useCallback((action: A2uiClientAction) => {
    void handleA2uiActionRef.current(action);
  }, []);
  const stableOnTogglePin = useCallback((surface: SurfaceRecord) => {
    void handleTogglePinRef.current(surface);
  }, []);
  const stableOnRefresh = useCallback((surface: SurfaceRecord) => {
    void handleRefreshSurfaceRef.current(surface);
  }, []);
  const stableOnOpenInCanvas = useCallback((s: SurfaceRecord) => {
    setActiveDrawerSurfaceId(s.surfaceId);
    setDrawerTab('canvas');
    setDrawerOpen(true);
  }, []);
  const stableOnInspectJson = useCallback((s: SurfaceRecord) => {
    setActiveDrawerSurfaceId(s.surfaceId);
    setDrawerTab('protocol');
    setDrawerOpen(true);
  }, []);
  const stableOnOpenSqlEditor = useCallback((sql: string) => {
    setSqlDraft(sql);
    setDrawerTab('sql');
    setDrawerOpen(true);
  }, []);

  const handlePromptChange = (val: string) => {
    setPrompt(val);
    const match = val.match(/@([a-zA-Z0-9_]*)$/);
    setMentionQuery(match ? match[1]! : null);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 200)}px`;
    }
  };

  const mentionSuggestions = useMemo(() => {
    if (mentionQuery === null || !schema) return [];
    const q = mentionQuery.toLowerCase();
    return schema.objects
      .filter((o) => o.isIncluded && o.tableName.toLowerCase().includes(q))
      .slice(0, 6);
  }, [mentionQuery, schema]);

  const groupedConversations = useMemo(() => groupConversationsByDate(conversations), [conversations]);

  const surfaceByMessageId = useMemo(() => {
    const map = new Map<string, SurfaceRecord>();
    for (const s of surfaces) {
      if (s.messageId) map.set(s.messageId, s);
    }
    return map;
  }, [surfaces]);

  const geminiModels = useMemo(
    () => (geminiApiModels.length > 0 ? geminiApiModels : (settings?.models ?? []).filter((m) => m.provider === 'gemini')),
    [geminiApiModels, settings]
  );

  const fallbackOpenRouterModels = useMemo(
    () => (settings?.models ?? []).filter((m) => m.provider === 'openrouter'),
    [settings]
  );

  const hasActiveKey =
    (provider === 'gemini' && settings?.hasGeminiKey) ||
    (provider === 'openrouter' && settings?.hasOpenRouterKey);

  const isCanvasOpen = drawerOpen && drawerTab === 'canvas';
  const isNewChatView = messages.length === 0 && !isStreaming;
  // Shared composer rendered centered on new chat and docked at bottom during thread
  const renderComposer = (position: 'center' | 'docked') => (
    <div className={cn('w-full max-w-[720px] mx-auto relative')}>
      {mentionSuggestions.length > 0 && (
        <div
          className={cn(
            'absolute left-0 w-64 rounded-xl border border-border bg-popover shadow-xl p-1 z-30',
            position === 'center' ? 'top-full mt-2' : 'bottom-full mb-2'
          )}
        >
          {mentionSuggestions.map((obj) => (
            <button
              key={`${obj.schemaName}.${obj.tableName}`}
              type="button"
              onClick={() => {
                setPrompt((prev) => prev.replace(/@[a-zA-Z0-9_]*$/, `@${obj.tableName} `));
                setMentionQuery(null);
                textareaRef.current?.focus();
              }}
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
          onChange={(e) => handlePromptChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSend();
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
              hasActiveKey={Boolean(hasActiveKey)}
              position={position}
              geminiModels={geminiModels}
              openRouterModels={openRouterModels.length > 0 ? openRouterModels : fallbackOpenRouterModels}
              loadingOpenRouter={loadingOpenRouter}
              onRefreshOpenRouter={() => loadOpenRouterModels(true)}
              onOpen={() => {
                if (openRouterModels.length === 0 && !loadingOpenRouter) loadOpenRouterModels(false);
              }}
              onSelect={(nextProvider, nextModel) => {
                setProvider(nextProvider);
                setModel(nextModel);
                try {
                  localStorage.setItem(
                    'qc_selected_model',
                    JSON.stringify({ provider: nextProvider, model: nextModel })
                  );
                } catch {
                  // Ignore storage quota errors
                }
                if (activeConversationId) {
                  api.updateConversation(activeConversationId, {
                    modelProvider: nextProvider,
                    modelName: nextModel,
                  });
                }
              }}
              onManageKeys={() => setSettingsOpen(true)}
            />

            {/* Quiet privacy toggle */}
            {activeConnection && (
              <button
                type="button"
                onClick={async () => {
                  const next = activeConnection.privacyMode === 'schema_only' ? 'sample_rows' : 'schema_only';
                  await api.updateConnection(activeConnection.id, { privacyMode: next });
                  await loadConnections();
                  toast.success(
                    next === 'schema_only'
                      ? 'Schema-only mode — real rows stay local'
                      : 'Sample rows mode — up to 5 rows shared for context'
                  );
                }}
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

            {/* Whisper-quiet key shortcut if unconfigured */}
            {!hasActiveKey && (
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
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
            onClick={() => (isStreaming ? abortRef.current?.abort() : handleSend())}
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

  return (
    <div className="h-screen w-screen flex overflow-hidden bg-background text-foreground">
      {/* ── Calm Left Sidebar (assistant-ui / Claude style) ── */}
      {sidebarOpen && (
        <aside className="w-[252px] shrink-0 h-full border-r border-sidebar-border bg-sidebar flex flex-col">
          {/* Header */}
          <div className="h-12 px-3 flex items-center justify-between shrink-0">
            <button
              type="button"
              onClick={() => handleNewChat()}
              className="flex items-center gap-2 text-[13.5px] font-semibold tracking-tight text-foreground cursor-pointer"
            >
              <Database className="h-4 w-4 text-foreground/80" />
              QueryCanvas
            </button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setSidebarOpen(false)}
              aria-label="Collapse sidebar"
            >
              <PanelLeft className="h-4 w-4 text-muted-foreground" />
            </Button>
          </div>

          {/* Primary Actions */}
          <div className="px-2 space-y-1 shrink-0">
            <button
              type="button"
              onClick={() => handleNewChat()}
              className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] font-medium text-foreground/90 hover:bg-accent transition-colors cursor-pointer"
            >
              <SquarePen className="h-4 w-4 text-muted-foreground" />
              <span>New chat</span>
              <span className="ml-auto text-[10px] font-mono text-muted-foreground/70">⌘⇧O</span>
            </button>

            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer"
            >
              <Search className="h-3.5 w-3.5" />
              <span>Search</span>
              <span className="ml-auto text-[10px] font-mono text-muted-foreground/70">⌘K</span>
            </button>

            {/* Compact Database Switcher Dropdown */}
            <div className="relative pt-2">
              <div className="px-2.5 pb-1 text-[10.5px] font-medium text-muted-foreground/80">
                Database
              </div>
              <button
                type="button"
                onClick={() => (connections.length === 0 ? setWizardOpen(true) : setDbMenuOpen((o) => !o))}
                className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-[12.5px] hover:bg-accent transition-colors cursor-pointer border border-border/70 bg-background/60"
              >
                {activeConnection ? (
                  <>
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: activeConnection.color }}
                    />
                    <span className="truncate flex-1 text-left font-medium text-foreground">
                      {activeConnection.name}
                    </span>
                    <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  </>
                ) : (
                  <>
                    <Plus className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="text-muted-foreground flex-1 text-left">Connect database</span>
                  </>
                )}
              </button>

              {dbMenuOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setDbMenuOpen(false)} />
                  <div className="absolute left-0 right-0 top-full mt-1 rounded-xl border border-border bg-popover shadow-xl p-1 z-40 space-y-0.5">
                    {connections.map((conn) => (
                      <div
                        key={conn.id}
                        onClick={() => {
                          setActiveConnectionId(conn.id);
                          setDbMenuOpen(false);
                        }}
                        className={cn(
                          'group flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs cursor-pointer transition-colors',
                          activeConnectionId === conn.id ? 'bg-accent text-foreground font-medium' : 'hover:bg-accent/60 text-muted-foreground'
                        )}
                      >
                        <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: conn.color }} />
                        <span className="truncate flex-1">{conn.name}</span>
                        <span className="text-[10px] opacity-60 tabular-nums group-hover:hidden">{conn.tableCount}t</span>
                        <button
                          type="button"
                          onClick={async (e) => {
                            e.stopPropagation();
                            await api.deleteConnection(conn.id);
                            await loadConnections();
                            await loadConversations();
                            toast.success(`Removed ${conn.name}`);
                          }}
                          className="hidden group-hover:inline-flex p-0.5 hover:text-destructive cursor-pointer"
                          title="Remove"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                    <div className="my-1 border-t border-border" />
                    <button
                      type="button"
                      onClick={() => {
                        setDbMenuOpen(false);
                        setWizardOpen(true);
                      }}
                      className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-medium text-foreground hover:bg-accent cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add PostgreSQL DB
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Thread History & Pinned Artifacts */}
          <div className="flex-1 overflow-y-auto px-2 py-4 space-y-4">
            {artifacts.length > 0 && (
              <div className="space-y-0.5">
                <div className="px-2.5 pb-1 text-[10.5px] font-medium text-muted-foreground/80">
                  Pinned
                </div>
                {artifacts.map((art) => (
                  <button
                    key={art.surfaceId}
                    type="button"
                    onClick={() => {
                      setActiveDrawerSurfaceId(art.surfaceId);
                      setDrawerTab('canvas');
                      setDrawerOpen(true);
                    }}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] text-foreground/80 hover:bg-accent transition-colors cursor-pointer text-left"
                  >
                    <Pin className="h-3 w-3 text-muted-foreground shrink-0" />
                    <span className="truncate">{art.title || 'Pinned Dashboard'}</span>
                  </button>
                ))}
              </div>
            )}

            {groupedConversations.length === 0 ? (
              <div className="px-2.5 pt-2 text-[12px] text-muted-foreground/65">
                Recent chats appear here
              </div>
            ) : (
              groupedConversations.map(([group, list]) => (
                <div key={group} className="space-y-0.5">
                  <div className="px-2.5 pb-1 text-[10.5px] font-medium text-muted-foreground/80">
                    {group}
                  </div>
                  {list.map((conv) => (
                    <div
                      key={conv.id}
                      onClick={() => navigate({ to: '/t/$threadId', params: { threadId: conv.id } })}
                      className={cn(
                        'group flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] cursor-pointer transition-colors',
                        activeConversationId === conv.id
                          ? 'bg-accent text-foreground font-medium'
                          : 'text-foreground/75 hover:bg-accent/60 hover:text-foreground'
                      )}
                    >
                      <span className="truncate flex-1">{conv.title}</span>
                      <button
                        type="button"
                        onClick={async (e) => {
                          e.stopPropagation();
                          await api.deleteConversation(conv.id);
                          if (activeConversationId === conv.id) handleNewChat();
                          await loadConversations();
                        }}
                        className="opacity-0 group-hover:opacity-100 p-0.5 text-muted-foreground hover:text-destructive cursor-pointer"
                        aria-label="Delete chat"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              ))
            )}
          </div>

          {/* Footer */}
          <div className="p-2 border-t border-sidebar-border/80 flex items-center justify-between gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="flex-1 flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer"
            >
              <Settings className="h-3.5 w-3.5" />
              <span>AI Providers</span>
              <span
                className={cn(
                  'ml-auto h-1.5 w-1.5 rounded-full',
                  settings?.hasGeminiKey || settings?.hasOpenRouterKey ? 'bg-emerald-500' : 'bg-amber-500'
                )}
              />
            </button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setIsDark((d) => !d)}
              aria-label="Toggle theme"
              className="text-muted-foreground hover:text-foreground"
            >
              {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </Button>
          </div>
        </aside>
      )}

      {/* ── Main Stage ── */}
      <div className="flex-1 min-w-0 h-full flex flex-col">
        {/* Ultra-clean top bar */}
        <header className="h-12 px-4 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            {!sidebarOpen && (
              <Button variant="ghost" size="icon-sm" onClick={() => setSidebarOpen(true)} aria-label="Open sidebar">
                <PanelLeft className="h-4 w-4 text-muted-foreground" />
              </Button>
            )}
            <span className="text-[13px] font-medium text-foreground/85 truncate">
              {activeConversation?.title && activeConversation.title !== 'New chat'
                ? activeConversation.title
                : activeConnection
                  ? activeConnection.name
                  : ''}
            </span>
            {activeConnection && isNewChatView && (
              <span className="text-[12px] text-muted-foreground hidden sm:inline">
                {activeConnection.tableCount} tables
              </span>
            )}
          </div>

          <div className="flex items-center gap-0.5">
            <Button
              variant={drawerOpen && drawerTab === 'schema' ? 'secondary' : 'ghost'}
              size="xs"
              className="text-muted-foreground hover:text-foreground"
              onClick={() => {
                setDrawerTab('schema');
                setDrawerOpen((o) => (drawerTab === 'schema' ? !o : true));
              }}
            >
              <Table2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Schema</span>
            </Button>
            <Button
              variant={drawerOpen && drawerTab === 'sql' ? 'secondary' : 'ghost'}
              size="xs"
              className="text-muted-foreground hover:text-foreground"
              onClick={() => {
                setDrawerTab('sql');
                setDrawerOpen((o) => (drawerTab === 'sql' ? !o : true));
              }}
            >
              <Code2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">SQL</span>
            </Button>
            <Button
              variant={drawerOpen && drawerTab === 'canvas' ? 'secondary' : 'ghost'}
              size="xs"
              className="text-muted-foreground hover:text-foreground"
              onClick={() => {
                setDrawerTab('canvas');
                setDrawerOpen((o) => (drawerTab === 'canvas' ? !o : true));
              }}
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Canvas</span>
            </Button>
          </div>
        </header>

        {bootError && (
          <div className="mx-6 mb-2 rounded-lg bg-destructive/10 px-4 py-2 text-xs text-destructive">
            Backend unreachable: {bootError}
          </div>
        )}

        {isNewChatView ? (
          /* ── Centered Welcome View (assistant-ui / ChatGPT / Claude pattern) ── */
          <main className="flex-1 overflow-y-auto flex flex-col items-center justify-center px-6 pb-16">
            {!activeConnection ? (
              <div className="w-full max-w-lg text-center space-y-6">
                <div className="space-y-2">
                  <h1 className="text-[28px] font-semibold tracking-tight text-foreground">
                    Chat with your database
                  </h1>
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    Connect PostgreSQL locally, discover tables and relationships, and explore your data with A2UI charts and tables.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <Button size="lg" onClick={handleQuickConnectSample} disabled={connectingSample}>
                    {connectingSample ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    Load Sample Database
                  </Button>
                  <Button size="lg" variant="outline" onClick={() => setWizardOpen(true)}>
                    <Plus className="h-4 w-4" />
                    Connect Postgres
                  </Button>
                </div>
              </div>
            ) : (
              <div className="w-full max-w-[720px] space-y-6">
                <div className="text-center space-y-1">
                  <h1 className="text-[26px] font-semibold tracking-tight text-foreground">
                    What should we analyze?
                  </h1>
                </div>

                {renderComposer('center')}

                {starters.length > 0 && (
                  <Suggestions>
                    {starters.map((s, idx) => (
                      <Suggestion key={idx} onClick={() => handleSend(s.prompt)}>
                        {s.label}
                      </Suggestion>
                    ))}
                  </Suggestions>
                )}
              </div>
            )}
          </main>
        ) : (
          /* ── Active Thread View (AI Elements Conversation + Docked Composer) ── */
          <>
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
                        s.label.toLowerCase().includes('sql') ||
                        s.label.toLowerCase().includes('a2ui')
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
                                onClick={async () => {
                                  await navigator.clipboard.writeText(msg.contentMarkdown);
                                  setCopiedId(msg.id);
                                  setTimeout(() => setCopiedId(null), 1400);
                                }}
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
                                  onClick={() => stableOnInspectJson(attachedSurface)}
                                >
                                  <Braces className="h-3.5 w-3.5" />
                                </MessageAction>
                              )}
                            </MessageActions>
                          )}
                        </Message>
                      </div>

                      {attachedSurface ? (
                        isCanvasOpen ? (
                          <div className="max-w-[740px] mx-auto w-full">
                            <button
                              type="button"
                              onClick={() => setActiveDrawerSurfaceId(attachedSurface.surfaceId)}
                              className={cn(
                                'w-full text-left flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 transition-colors cursor-pointer',
                                activeDrawerSurface?.surfaceId === attachedSurface.surfaceId
                                  ? 'border-foreground/25 bg-accent text-foreground'
                                  : 'border-border bg-card hover:bg-accent/60 text-foreground/85'
                              )}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <Sparkles className="h-4 w-4 text-muted-foreground shrink-0" />
                                <div className="min-w-0">
                                  <div className="text-[13px] font-medium truncate">
                                    {attachedSurface.title || 'A2UI Dashboard'}
                                  </div>
                                  <div className="text-[11px] text-muted-foreground">
                                    {((attachedSurface.dataModel?.query as { rowCount?: number } | undefined)?.rowCount ?? 0).toLocaleString('en-US')} rows · A2UI v1.0
                                  </div>
                                </div>
                              </div>
                              <span className="text-[11.5px] font-medium text-muted-foreground shrink-0">
                                {activeDrawerSurface?.surfaceId === attachedSurface.surfaceId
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
                              onAction={stableOnAction}
                              onFollowUp={stableOnFollowUp}
                              onTogglePin={stableOnTogglePin}
                              onRefresh={stableOnRefresh}
                              isRefreshing={refreshingSurfaceId === attachedSurface.surfaceId}
                              onOpenInCanvas={stableOnOpenInCanvas}
                              onInspectJson={stableOnInspectJson}
                              onOpenSqlEditor={stableOnOpenSqlEditor}
                            />
                          </div>
                        )
                      ) : showSkeleton ? (
                        isCanvasOpen ? (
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
                        )
                      ) : null}
                    </div>
                  );
                })}
              </ConversationContent>
              <ConversationScrollButton />
            </Conversation>

            <div className="px-4 sm:px-6 pb-3 pt-2 shrink-0">
              {renderComposer('docked')}
            </div>
          </>
        )}
      </div>

      {/* ── Right Drawer ── */}
      <RightDrawer
        open={drawerOpen}
        tab={drawerTab}
        onTabChange={setDrawerTab}
        onClose={() => setDrawerOpen(false)}
        connection={activeConnection}
        schema={schema}
        onSchemaUpdated={setSchema}
        onInsertMention={(text) => {
          setPrompt((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${text}`);
          textareaRef.current?.focus();
        }}
        sqlDraft={sqlDraft}
        onSqlDraftChange={setSqlDraft}
        activeSurface={activeDrawerSurface}
        onAction={stableOnAction}
        onFollowUp={stableOnFollowUp}
        onTogglePin={stableOnTogglePin}
        onRefreshSurface={stableOnRefresh}
      />

      {/* ── Modals ── */}
      <AddDatabaseWizard
        open={wizardOpen}
        onOpenChange={setWizardOpen}
        onConnected={async (conn) => {
          await loadConnections();
          setActiveConnectionId(conn.id);
          handleNewChat();
        }}
      />

      <SettingsModal
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        settings={settings}
        openRouterModels={openRouterModels.length > 0 ? openRouterModels : fallbackOpenRouterModels}
        geminiModels={geminiModels}
        loadingOpenRouter={loadingOpenRouter}
        loadingGemini={loadingGemini}
        onRefreshOpenRouter={() => loadOpenRouterModels(true)}
        onRefreshGemini={() => loadGeminiModels(true)}
        onSaved={() => {
          loadSettings();
          loadGeminiModels(true);
        }}
      />

      <CommandPalette
        open={commandOpen}
        onOpenChange={setCommandOpen}
        connections={connections}
        conversations={conversations}
        isDark={isDark}
        onNewChat={() => handleNewChat()}
        onAddDatabase={() => setWizardOpen(true)}
        onSelectConnection={(id) => setActiveConnectionId(id)}
        onSelectConversation={(id) => navigate({ to: '/t/$threadId', params: { threadId: id } })}
        onOpenDrawer={(t) => {
          setDrawerTab(t);
          setDrawerOpen(true);
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        onToggleTheme={() => setIsDark((d) => !d)}
      />
    </div>
  );
}
