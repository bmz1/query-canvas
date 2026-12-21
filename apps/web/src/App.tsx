import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useMatch, useNavigate } from '@tanstack/react-router';
import { Code2, Maximize2, PanelLeft, Table2 } from 'lucide-react';
import type { A2uiClientAction, A2uiServerMessage } from '@chat-with-db/a2ui-catalog';
import {
  deletionWarning,
  resolveChatContext,
  type Thread,
  type Deletion,
} from '@/lib/chat-context';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { api, consumeSsePost, sendA2uiActionStream } from '@/lib/api';
import type {
  AgentStep,
  ChatMessage,
  ConnectionSummary,
  ConversationSummary,
  DiscoveredSchema,
  GalleryLayout,
  LlmModelOption,
  LlmProviderId,
  SettingsResponse,
  SurfaceRecord,
} from '@/lib/types';
import { groupConversationsByDate } from '@/lib/utils';
import { toast } from 'sonner';
import type { EditableChartType } from './components/a2ui/ChartControls';
import { applyA2uiMessage } from './components/a2ui/data-model';
import { Composer } from './components/app/Composer';
import { Sidebar } from './components/app/Sidebar';
import { WelcomeView } from './components/app/WelcomeView';
import type { DrawerTab } from './components/RightDrawer';

const AddDatabaseWizard = lazy(() =>
  import('./components/AddDatabaseWizard').then((module) => ({
    default: module.AddDatabaseWizard,
  })),
);
const ChartGalleryView = lazy(() =>
  import('./components/app/ChartGalleryView').then((module) => ({
    default: module.ChartGalleryView,
  })),
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((module) => ({ default: module.SettingsModal })),
);
const ThreadMessageList = lazy(() =>
  import('./components/app/ThreadMessageList').then((module) => ({
    default: module.ThreadMessageList,
  })),
);
const RightDrawer = lazy(() =>
  import('./components/RightDrawer').then((module) => ({ default: module.RightDrawer })),
);
const CommandPalette = lazy(() =>
  import('./components/CommandPalette').then((module) => ({ default: module.CommandPalette })),
);

const SELECTED_MODEL_KEY = 'qc_selected_model';
const DEFAULT_OPENROUTER_MODEL = 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free';

function readStoredModel(): { provider?: LlmProviderId; model?: string } | null {
  try {
    return JSON.parse(localStorage.getItem(SELECTED_MODEL_KEY) || 'null');
  } catch {
    return null;
  }
}

export function App() {
  const navigate = useNavigate();
  const threadMatch = useMatch({ from: '/t/$threadId', shouldThrow: false });
  const galleryMatch = useMatch({ from: '/gallery', shouldThrow: false });
  const routeThreadId = threadMatch?.params.threadId ?? null;
  const isGalleryView = Boolean(galleryMatch);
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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [schema, setSchema] = useState<DiscoveredSchema | null>(null);
  const [starters, setStarters] = useState<Array<{ label: string; prompt: string }>>([]);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [thread, setThread] = useState<Thread | null>(null);
  const { activeConnectionId, activeConversationId, pendingNavigation } = resolveChatContext(
    thread,
    selectedId,
    routeThreadId,
  );
  const [deletion, setDeletion] = useState<Deletion | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [surfaces, setSurfaces] = useState<SurfaceRecord[]>([]);
  const [artifacts, setArtifacts] = useState<SurfaceRecord[]>([]);
  const [galleryLayout, setGalleryLayout] = useState<GalleryLayout>({
    viewMode: 'grid',
    order: [],
    spans: {},
    dateRange: 'all',
  });

  // Streaming state
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingMsgKey, setStreamingMsgKey] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Composer state
  const [prompt, setPrompt] = useState('');
  const [provider, setProvider] = useState<LlmProviderId>(() => {
    const saved = readStoredModel();
    return saved?.provider === 'gemini' ||
      saved?.provider === 'openrouter' ||
      saved?.provider === 'openai' ||
      saved?.provider === 'anthropic'
      ? saved.provider
      : 'openrouter';
  });
  const [model, setModel] = useState<string>(() => {
    const saved = readStoredModel();
    return typeof saved?.model === 'string' && saved.model.trim()
      ? saved.model
      : DEFAULT_OPENROUTER_MODEL;
  });
  const [openRouterModels, setOpenRouterModels] = useState<LlmModelOption[]>([]);
  const [geminiApiModels, setGeminiApiModels] = useState<LlmModelOption[]>([]);
  const [openaiApiModels, setOpenaiApiModels] = useState<LlmModelOption[]>([]);
  const [anthropicApiModels, setAnthropicApiModels] = useState<LlmModelOption[]>([]);
  const [loadingOpenRouter, setLoadingOpenRouter] = useState(false);
  const [loadingGemini, setLoadingGemini] = useState(false);
  const [loadingOpenai, setLoadingOpenai] = useState(false);
  const [loadingAnthropic, setLoadingAnthropic] = useState(false);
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
  const [refreshingSurfaceIds, setRefreshingSurfaceIds] = useState<Set<string>>(() => new Set());
  const [isRefreshingAll, setIsRefreshingAll] = useState(false);
  const [connectingSample, setConnectingSample] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  const activeConnection = useMemo(
    () => connections.find((c) => c.id === activeConnectionId) ?? null,
    [connections, activeConnectionId],
  );
  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) ?? null,
    [conversations, activeConversationId],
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
    const hasKeyMap: Record<LlmProviderId, boolean> = {
      openrouter: s.hasOpenRouterKey,
      gemini: s.hasGeminiKey,
      openai: s.hasOpenaiKey,
      anthropic: s.hasAnthropicKey,
    };
    const defaultModelMap: Record<LlmProviderId, string> = {
      openrouter: s.defaultOpenRouterModel,
      gemini: s.defaultGeminiModel,
      openai: s.defaultOpenaiModel,
      anthropic: s.defaultAnthropicModel,
    };
    const anyKey = Object.values(hasKeyMap).some(Boolean);
    let chosenProvider: LlmProviderId = s.defaultProvider;
    if (!hasKeyMap[chosenProvider]) {
      const firstConfigured = (
        ['openrouter', 'openai', 'anthropic', 'gemini'] as LlmProviderId[]
      ).find((p) => hasKeyMap[p]);
      if (firstConfigured) chosenProvider = firstConfigured;
    }
    if (!initialRouteHasThreadRef.current) {
      const savedChoice = readStoredModel();
      const savedUsable =
        savedChoice?.provider && savedChoice?.model && (hasKeyMap[savedChoice.provider] || !anyKey);
      if (savedUsable && savedChoice?.provider && savedChoice?.model) {
        setProvider(savedChoice.provider);
        setModel(savedChoice.model);
      } else {
        setProvider(chosenProvider);
        setModel(defaultModelMap[chosenProvider]);
      }
    }
  }, []);

  const loadConnections = useCallback(async () => {
    const res = await api.listConnections();
    setConnections(res.connections);
    setSelectedId((prev) => {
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

  const loadGalleryLayout = useCallback(async () => {
    try {
      const res = await api.getGalleryLayout();
      setGalleryLayout(res.layout);
    } catch {
      // Keep default layout cleanly
    }
  }, []);

  const loadOpenRouterModels = useCallback(async (refresh = false) => {
    setLoadingOpenRouter(true);
    try {
      const res = await api.listOpenRouterModels(refresh);
      setOpenRouterModels(res.models);
    } catch (err) {
      if (refresh)
        toast.error(err instanceof Error ? err.message : 'Failed to load OpenRouter models');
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

  const loadOpenaiModels = useCallback(async (refresh = false) => {
    setLoadingOpenai(true);
    try {
      const res = await api.listOpenaiModels(refresh);
      setOpenaiApiModels(res.models);
    } catch (err) {
      if (refresh) toast.error(err instanceof Error ? err.message : 'Failed to load OpenAI models');
    } finally {
      setLoadingOpenai(false);
    }
  }, []);

  const loadAnthropicModels = useCallback(async (refresh = false) => {
    setLoadingAnthropic(true);
    try {
      const res = await api.listAnthropicModels(refresh);
      setAnthropicApiModels(res.models);
    } catch (err) {
      if (refresh)
        toast.error(err instanceof Error ? err.message : 'Failed to load Anthropic models');
    } finally {
      setLoadingAnthropic(false);
    }
  }, []);

  useEffect(() => {
    Promise.all([
      loadSettings(),
      loadConnections(),
      loadConversations(),
      loadArtifacts(),
      loadGalleryLayout(),
      loadOpenRouterModels(false),
      loadGeminiModels(false),
      loadOpenaiModels(false),
      loadAnthropicModels(false),
    ]).catch((err) => {
      setBootError(err instanceof Error ? err.message : 'Unable to reach backend server on :4100');
    });
  }, [
    loadSettings,
    loadConnections,
    loadConversations,
    loadArtifacts,
    loadGalleryLayout,
    loadOpenRouterModels,
    loadGeminiModels,
    loadOpenaiModels,
    loadAnthropicModels,
  ]);

  useLayoutEffect(() => {
    setSchema(null);
    setStarters([]);
    if (!activeConnectionId) return;
    let current = true;
    void api
      .getSchema(activeConnectionId)
      .then((value) => {
        if (current) setSchema(value);
      })
      .catch(() => {});
    void api
      .getStarters(activeConnectionId)
      .then((result) => {
        if (current) setStarters(result.starters);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [activeConnectionId]);

  const resetChat = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    justCreatedConvIdRef.current = null;
    setIsStreaming(false);
    setStreamingMsgKey(null);
    setThread(null);
    setMessages([]);
    setSurfaces([]);
    setPrompt('');
    setMentionQuery(null);
    setActiveDrawerSurfaceId(null);
    setDrawerOpen(false);
    setSqlDraft('');
  }, []);

  const handleNewChat = useCallback(() => {
    resetChat();
    if (routeThreadId || isGalleryView) void navigate({ to: '/' });
    setTimeout(() => textareaRef.current?.focus(), 40);
  }, [resetChat, navigate, routeThreadId, isGalleryView]);

  const selectConnection = (id: string) => {
    if (id === activeConnectionId && !pendingNavigation) return;
    handleNewChat();
    setSelectedId(id);
  };

  useLayoutEffect(() => {
    // The initial send has already created the thread and started its stream.
    if (routeThreadId && justCreatedConvIdRef.current === routeThreadId) {
      justCreatedConvIdRef.current = null;
      return;
    }
    resetChat();
    if (isGalleryView || !routeThreadId) return;
    const controller = new AbortController();
    abortRef.current = controller;
    void api
      .getConversation(routeThreadId, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setThread(res.conversation);
        setSelectedId(res.conversation.connectionId);
        setProvider(res.conversation.modelProvider);
        setModel(res.conversation.modelName);
        setMessages(res.messages);
        setSurfaces(res.surfaces);
        setActiveDrawerSurfaceId(res.surfaces[res.surfaces.length - 1]?.surfaceId ?? null);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        toast.error(err instanceof Error ? err.message : 'Conversation not found');
        void navigate({ to: '/', replace: true });
      })
      .finally(() => {
        if (abortRef.current === controller) abortRef.current = null;
      });
    return () => controller.abort();
  }, [routeThreadId, isGalleryView, resetChat, navigate]);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (isGalleryView) {
      document.title = 'Chart Gallery — QueryCanvas';
      return;
    }
    const title = activeConversation?.title;
    document.title =
      title && title !== 'New chat'
        ? `${title} — QueryCanvas`
        : 'QueryCanvas — Local-First Chat with Your Database';
  }, [isGalleryView, activeConversation?.title]);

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
    if (abortRef.current) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setConnectingSample(true);
    try {
      const res = await api.connectSample();
      await loadConnections();
      if (controller.signal.aborted) return;
      setSelectedId(res.connection.id);

      toast.success('Connected to Northstar Cloud (Sample)');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to connect sample DB');
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setConnectingSample(false);
    }
  };

  const runStreamTurn = async (
    convId: string,
    controller: AbortController,
    mode: { kind: 'prompt'; text: string } | { kind: 'action'; action: A2uiClientAction },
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
      if (controller.signal.aborted) return;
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
          }),
        );
      } else if (event === 'a2ui') {
        const a2uiMsg = data as A2uiServerMessage;
        draftSurface = applyA2uiMessage(draftSurface, a2uiMsg);
        if (draftSurface) {
          draftSurface = { ...draftSurface, messageId: reconciledAssistantId ?? tempAssistantKey };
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
                : m,
            ),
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
            if (tempUserKey && done.userMessageId && m.clientKey === tempUserKey)
              return { ...m, id: done.userMessageId };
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
          }),
        );
        const targetSurfId = done.surfaceId ?? flushedSurfaceId;
        if (targetSurfId && done.messageId) {
          setSurfaces((prev) =>
            prev.map((s) =>
              s.surfaceId === targetSurfId ? { ...s, messageId: done.messageId! } : s,
            ),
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
          { onEvent, signal: controller.signal },
        );
      } else {
        await sendA2uiActionStream(convId, mode.action, { onEvent, signal: controller.signal });
      }
      if (controller.signal.aborted) return;
      flushPendingSurface();
      if (!receivedDone) {
        const refreshed = await api.getConversation(convId, controller.signal);
        if (controller.signal.aborted) return;
        setMessages(refreshed.messages);
        setSurfaces(refreshed.surfaces);
      }
      await loadConversations();
    } catch (err) {
      if (!controller.signal.aborted)
        toast.error(err instanceof Error ? err.message : 'Chat stream failed');
    } finally {
      if (abortRef.current === controller) {
        setMessages((prev) =>
          prev.filter(
            (m) =>
              m.clientKey !== tempAssistantKey ||
              m.contentMarkdown.length > 0 ||
              m.agentSteps.length > 0 ||
              flushedSurfaceId !== null,
          ),
        );
        setIsStreaming(false);
        setStreamingMsgKey(null);
        abortRef.current = null;
      }
    }
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? prompt).trim();
    if (!text || isStreaming || abortRef.current || pendingNavigation || isGalleryView) return;
    if (!activeConnection) {
      setWizardOpen(true);
      return;
    }
    const missingKey =
      (provider === 'gemini' && !settings?.hasGeminiKey) ||
      (provider === 'openrouter' && !settings?.hasOpenRouterKey) ||
      (provider === 'openai' && !settings?.hasOpenaiKey) ||
      (provider === 'anthropic' && !settings?.hasAnthropicKey);
    if (missingKey) {
      const providerNames: Record<LlmProviderId, string> = {
        gemini: 'Gemini',
        openrouter: 'OpenRouter',
        openai: 'OpenAI',
        anthropic: 'Anthropic',
      };
      toast.error(`Add your ${providerNames[provider]} API key to start querying.`);
      setSettingsOpen(true);
      return;
    }

    setPrompt('');
    setMentionQuery(null);
    if (textareaRef.current) textareaRef.current.style.height = 'auto';

    const controller = new AbortController();
    abortRef.current = controller;
    let convId = activeConversationId;
    if (!convId) {
      try {
        setIsStreaming(true);
        const created = await api.createConversation(
          {
            connectionId: activeConnection.id,
            modelProvider: provider,
            modelName: model,
          },
          controller.signal,
        );
        controller.signal.throwIfAborted();
        convId = created.conversation.id;
        justCreatedConvIdRef.current = convId;
        setThread(created.conversation);
        navigate({ to: '/t/$threadId', params: { threadId: convId }, replace: true });
      } catch (err) {
        if (abortRef.current !== controller) return;
        abortRef.current = null;
        setIsStreaming(false);
        setPrompt(text);
        if (!controller.signal.aborted)
          toast.error(err instanceof Error ? err.message : 'Failed to create conversation');
        return;
      }
    }

    await runStreamTurn(convId, controller, { kind: 'prompt', text });
  };

  const handleA2uiAction = async (action: A2uiClientAction) => {
    if (
      !activeConversationId ||
      isStreaming ||
      abortRef.current ||
      pendingNavigation ||
      isGalleryView
    )
      return;
    const controller = new AbortController();
    abortRef.current = controller;
    await runStreamTurn(activeConversationId, controller, { kind: 'action', action });
  };

  const handleTogglePin = async (surface: SurfaceRecord) => {
    if (surface.messageId?.startsWith('temp_asst_')) {
      toast.message('Saving dashboard…');
      return;
    }
    const nextPinned = !surface.isPinned;
    try {
      await api.pinSurface(surface.surfaceId, nextPinned);
      setSurfaces((prev) =>
        prev.map((s) => (s.surfaceId === surface.surfaceId ? { ...s, isPinned: nextPinned } : s)),
      );
      if (!nextPinned) {
        setArtifacts((prev) => prev.filter((a) => a.surfaceId !== surface.surfaceId));
      }
      await loadArtifacts();
      toast.success(nextPinned ? 'Saved to Chart Gallery' : 'Removed from Chart Gallery');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update saved chart');
    }
  };

  const refreshSingleSurface = async (surface: SurfaceRecord): Promise<boolean> => {
    setRefreshingSurfaceIds((prev) => {
      const next = new Set(prev);
      next.add(surface.surfaceId);
      return next;
    });
    try {
      const res = await api.refreshSurface(surface.surfaceId);
      const nextUpdatedAt = res.updatedAt ?? new Date().toISOString();
      const applyRefresh = (records: SurfaceRecord[]) =>
        records.map((s) =>
          s.surfaceId === surface.surfaceId
            ? {
                ...s,
                dataModel: res.dataModel,
                components: res.components ?? s.components,
                messages: res.messages ?? s.messages,
                updatedAt: nextUpdatedAt,
              }
            : s,
        );
      setSurfaces(applyRefresh);
      setArtifacts(applyRefresh);
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Refresh failed');
      return false;
    } finally {
      setRefreshingSurfaceIds((prev) => {
        const next = new Set(prev);
        next.delete(surface.surfaceId);
        return next;
      });
    }
  };

  const handleRefreshSurface = async (surface: SurfaceRecord) => {
    if (surface.messageId?.startsWith('temp_asst_')) {
      toast.message('Saving dashboard…');
      return;
    }
    const ok = await refreshSingleSurface(surface);
    if (ok) toast.success('Refreshed live from database');
  };

  const handleRefreshAll = async (targets: SurfaceRecord[]) => {
    if (targets.length === 0 || isRefreshingAll) return;
    setIsRefreshingAll(true);
    try {
      const results = await Promise.all(targets.map((t) => refreshSingleSurface(t)));
      const refreshedCount = results.filter(Boolean).length;
      if (refreshedCount === targets.length) {
        toast.success(`Refreshed ${refreshedCount} chart${refreshedCount === 1 ? '' : 's'} live`);
      } else if (refreshedCount > 0) {
        toast.warning(`Refreshed ${refreshedCount} of ${targets.length} charts`);
      }
    } finally {
      setIsRefreshingAll(false);
    }
  };

  // Stable callback wrappers so memoized A2uiSurfaceView skips unrelated stream ticks
  const handleSendRef = useRef(handleSend);
  handleSendRef.current = handleSend;
  const handleA2uiActionRef = useRef(handleA2uiAction);
  handleA2uiActionRef.current = handleA2uiAction;
  const handleTogglePinRef = useRef(handleTogglePin);
  handleTogglePinRef.current = handleTogglePin;
  const handleRefreshSurfaceRef = useRef(handleRefreshSurface);
  handleRefreshSurfaceRef.current = handleRefreshSurface;

  const stableOnFollowUp = useCallback((p: string) => void handleSendRef.current(p), []);
  const stableOnAction = useCallback(
    (a: A2uiClientAction) => void handleA2uiActionRef.current(a),
    [],
  );
  const stableOnTogglePin = useCallback(
    (s: SurfaceRecord) => void handleTogglePinRef.current(s),
    [],
  );
  const stableOnRefresh = useCallback(
    (s: SurfaceRecord) => void handleRefreshSurfaceRef.current(s),
    [],
  );
  const stableOnOpenInCanvas = useCallback((s: SurfaceRecord) => {
    if (s.connectionId) {
      setSelectedId(s.connectionId);
      setSqlDraft('');
    }
    setActiveDrawerSurfaceId(s.surfaceId);
    setDrawerTab('canvas');
    setDrawerOpen(true);
  }, []);
  const stableOnInspectJson = useCallback((s: SurfaceRecord) => {
    if (s.connectionId) {
      setSelectedId(s.connectionId);
      setSqlDraft('');
    }
    setActiveDrawerSurfaceId(s.surfaceId);
    setDrawerTab('protocol');
    setDrawerOpen(true);
  }, []);
  const stableOnOpenSqlEditor = useCallback((sql: string, connectionId?: string) => {
    if (connectionId) {
      setSelectedId(connectionId);
      setActiveDrawerSurfaceId(null);
    }
    setSqlDraft(sql);
    setDrawerTab('sql');
    setDrawerOpen(true);
  }, []);

  const stableOnUpdateChartSpec = useCallback(
    (
      surfaceId: string,
      componentId: string,
      patch: {
        chartType?: EditableChartType;
        title?: string;
        showLegend?: boolean;
        topN?: number | null;
        asTable?: boolean;
      },
    ) => {
      void api
        .callSurfaceRpc(surfaceId, 'update_chart_spec', { componentId, ...patch })
        .then((res) => {
          const applyPatch = (s: SurfaceRecord): SurfaceRecord =>
            s.surfaceId === surfaceId
              ? {
                  ...s,
                  title: res.title ?? s.title,
                  components: res.components ?? s.components,
                  dataModel: res.dataModel ?? s.dataModel,
                  updatedAt: res.updatedAt ?? s.updatedAt,
                }
              : s;
          setSurfaces((prev) => prev.map(applyPatch));
          setArtifacts((prev) => prev.map(applyPatch));
        })
        .catch((err) => {
          toast.error(err instanceof Error ? err.message : 'Failed to update chart');
        });
    },
    [],
  );

  const handleGalleryLayoutChange = useCallback((next: GalleryLayout) => {
    setGalleryLayout(next);
    void api.saveGalleryLayout(next).catch(() => {});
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

  const groupedConversations = useMemo(
    () => groupConversationsByDate(conversations),
    [conversations],
  );
  const surfaceByMessageId = useMemo(() => {
    const map = new Map<string, SurfaceRecord>();
    for (const s of surfaces) if (s.messageId) map.set(s.messageId, s);
    return map;
  }, [surfaces]);

  const geminiModels = useMemo(
    () =>
      geminiApiModels.length > 0
        ? geminiApiModels
        : (settings?.models ?? []).filter((m) => m.provider === 'gemini'),
    [geminiApiModels, settings],
  );
  const openaiModels = useMemo(
    () =>
      openaiApiModels.length > 0
        ? openaiApiModels
        : (settings?.models ?? []).filter((m) => m.provider === 'openai'),
    [openaiApiModels, settings],
  );
  const anthropicModels = useMemo(
    () =>
      anthropicApiModels.length > 0
        ? anthropicApiModels
        : (settings?.models ?? []).filter((m) => m.provider === 'anthropic'),
    [anthropicApiModels, settings],
  );
  const fallbackOpenRouterModels = useMemo(
    () => (settings?.models ?? []).filter((m) => m.provider === 'openrouter'),
    [settings],
  );
  const activeOpenRouterModels =
    openRouterModels.length > 0 ? openRouterModels : fallbackOpenRouterModels;
  const hasActiveKey = Boolean(
    (provider === 'gemini' && settings?.hasGeminiKey) ||
    (provider === 'openrouter' && settings?.hasOpenRouterKey) ||
    (provider === 'openai' && settings?.hasOpenaiKey) ||
    (provider === 'anthropic' && settings?.hasAnthropicKey),
  );
  const isCanvasOpen = drawerOpen && drawerTab === 'canvas';
  const isNewChatView = messages.length === 0 && !isStreaming;

  const composerElement = (position: 'center' | 'docked') => (
    <Composer
      position={position}
      textareaRef={textareaRef}
      prompt={prompt}
      onPromptChange={handlePromptChange}
      onSend={() => void handleSend()}
      onAbort={() => abortRef.current?.abort()}
      isStreaming={isStreaming}
      activeConnection={activeConnection}
      mentionSuggestions={mentionSuggestions}
      onInsertMention={(tableName) => {
        setPrompt((prev) => prev.replace(/@[a-zA-Z0-9_]*$/, `@${tableName} `));
        setMentionQuery(null);
        textareaRef.current?.focus();
      }}
      provider={provider}
      model={model}
      hasActiveKey={hasActiveKey}
      geminiModels={geminiModels}
      openaiModels={openaiModels}
      anthropicModels={anthropicModels}
      openRouterModels={activeOpenRouterModels}
      loadingOpenRouter={loadingOpenRouter}
      onRefreshOpenRouter={() => void loadOpenRouterModels(true)}
      onOpenModels={() => {
        if (openRouterModels.length === 0 && !loadingOpenRouter) void loadOpenRouterModels(false);
      }}
      onSelectModel={(nextProvider, nextModel) => {
        setProvider(nextProvider);
        setModel(nextModel);
        try {
          localStorage.setItem(
            SELECTED_MODEL_KEY,
            JSON.stringify({ provider: nextProvider, model: nextModel }),
          );
        } catch {
          // Ignore storage quota errors
        }
        if (activeConversationId) {
          void api.updateConversation(activeConversationId, {
            modelProvider: nextProvider,
            modelName: nextModel,
          });
        }
      }}
      onTogglePrivacy={async () => {
        if (!activeConnection) return;
        const next = activeConnection.privacyMode === 'schema_only' ? 'sample_rows' : 'schema_only';
        await api.updateConnection(activeConnection.id, { privacyMode: next });
        await loadConnections();
        toast.success(
          next === 'schema_only'
            ? 'Schema-only mode — real rows stay local'
            : 'Sample rows mode — up to 5 rows shared for context',
        );
      }}
      onOpenSettings={() => setSettingsOpen(true)}
    />
  );

  return (
    <div className="h-screen w-screen flex overflow-hidden bg-background text-foreground">
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        connections={connections}
        activeConnection={activeConnection}
        activeConnectionId={activeConnectionId}
        onSelectConnection={selectConnection}
        onDeleteConnection={(conn) =>
          setDeletion({ kind: 'connection', id: conn.id, name: conn.name })
        }
        onOpenWizard={() => setWizardOpen(true)}
        groupedConversations={groupedConversations}
        activeConversationId={activeConversationId}
        onSelectConversation={(id) => navigate({ to: '/t/$threadId', params: { threadId: id } })}
        onDeleteConversation={(id) =>
          setDeletion({
            kind: 'chat',
            id,
            name: conversations.find((c) => c.id === id)?.title ?? 'Chat',
          })
        }
        savedCount={artifacts.length}
        isGalleryActive={isGalleryView}
        onOpenGallery={() => navigate({ to: '/gallery' })}
        onNewChat={() => handleNewChat()}
        onOpenCommand={() => setCommandOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        settings={settings}
        isDark={isDark}
        onToggleTheme={() => setIsDark((d) => !d)}
      />

      <div className="flex-1 min-w-0 h-full flex flex-col">
        <header className="h-12 px-4 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            {!sidebarOpen && (
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => setSidebarOpen(true)}
                aria-label="Open sidebar"
              >
                <PanelLeft className="h-4 w-4 text-muted-foreground" />
              </Button>
            )}
            <span className="text-[13px] font-medium text-foreground/85 truncate">
              {isGalleryView
                ? 'Chart Gallery'
                : activeConversation?.title && activeConversation.title !== 'New chat'
                  ? activeConversation.title
                  : (activeConnection?.name ?? '')}
            </span>
            {activeConnection && isNewChatView && !isGalleryView && (
              <span className="text-[12px] text-muted-foreground hidden sm:inline">
                {activeConnection.tableCount} tables
              </span>
            )}
          </div>

          <div className="flex items-center gap-0.5">
            {[
              { tab: 'schema' as const, label: 'Schema', Icon: Table2 },
              { tab: 'sql' as const, label: 'SQL', Icon: Code2 },
              { tab: 'canvas' as const, label: 'Canvas', Icon: Maximize2 },
            ].map(({ tab, label, Icon }) => (
              <Button
                key={tab}
                variant={drawerOpen && drawerTab === tab ? 'secondary' : 'ghost'}
                size="xs"
                className="text-muted-foreground hover:text-foreground"
                onClick={() => {
                  setDrawerTab(tab);
                  setDrawerOpen((o) => (drawerTab === tab ? !o : true));
                }}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{label}</span>
              </Button>
            ))}
          </div>
        </header>

        {bootError && (
          <div className="mx-6 mb-2 rounded-lg bg-destructive/10 px-4 py-2 text-xs text-destructive">
            Backend unreachable: {bootError}
          </div>
        )}

        {isGalleryView ? (
          <Suspense
            fallback={
              <div className="m-auto text-sm text-muted-foreground" role="status">
                Loading gallery…
              </div>
            }
          >
            <ChartGalleryView
              artifacts={artifacts}
              layout={galleryLayout}
              onLayoutChange={handleGalleryLayoutChange}
              refreshingSurfaceIds={refreshingSurfaceIds}
              isRefreshingAll={isRefreshingAll}
              onRefresh={stableOnRefresh}
              onRefreshAll={(targets) => void handleRefreshAll(targets)}
              onTogglePin={stableOnTogglePin}
              onOpenThread={(convId) =>
                navigate({ to: '/t/$threadId', params: { threadId: convId } })
              }
              onOpenSqlEditor={stableOnOpenSqlEditor}
              onInspectJson={stableOnInspectJson}
              onOpenInCanvas={stableOnOpenInCanvas}
              onUpdateChartSpec={stableOnUpdateChartSpec}
              onBackToChat={() => handleNewChat()}
            />
          </Suspense>
        ) : pendingNavigation ? (
          <div className="m-auto text-sm text-muted-foreground" role="status">
            Loading chat…
          </div>
        ) : isNewChatView ? (
          <WelcomeView
            activeConnection={activeConnection}
            connectingSample={connectingSample}
            onQuickConnectSample={() => void handleQuickConnectSample()}
            onOpenWizard={() => setWizardOpen(true)}
            starters={starters}
            onSelectStarter={(p) => void handleSend(p)}
            composer={composerElement('center')}
          />
        ) : (
          <>
            <Suspense
              fallback={
                <div className="m-auto text-sm text-muted-foreground" role="status">
                  Loading chat…
                </div>
              }
            >
              <ThreadMessageList
                messages={messages}
                surfaceByMessageId={surfaceByMessageId}
                isStreaming={isStreaming}
                streamingMsgKey={streamingMsgKey}
                isCanvasOpen={isCanvasOpen}
                activeDrawerSurfaceId={activeDrawerSurface?.surfaceId}
                refreshingSurfaceIds={refreshingSurfaceIds}
                copiedId={copiedId}
                onCopyMessage={(id, text) => {
                  void navigator.clipboard.writeText(text).then(() => {
                    setCopiedId(id);
                    setTimeout(() => setCopiedId(null), 1400);
                  });
                }}
                onSelectDrawerSurface={setActiveDrawerSurfaceId}
                onAction={stableOnAction}
                onFollowUp={stableOnFollowUp}
                onTogglePin={stableOnTogglePin}
                onRefresh={stableOnRefresh}
                onOpenInCanvas={stableOnOpenInCanvas}
                onInspectJson={stableOnInspectJson}
                onOpenSqlEditor={stableOnOpenSqlEditor}
                onUpdateChartSpec={stableOnUpdateChartSpec}
              />
            </Suspense>
            <div className="px-4 sm:px-6 pb-3 pt-2 shrink-0">{composerElement('docked')}</div>
          </>
        )}
      </div>

      {drawerOpen && (
        <Suspense
          fallback={
            <div className="m-auto text-sm text-muted-foreground" role="status">
              Loading panel…
            </div>
          }
        >
          <RightDrawer
            key={activeConnectionId}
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
            onAction={isGalleryView ? undefined : stableOnAction}
            onFollowUp={isGalleryView ? undefined : stableOnFollowUp}
            onTogglePin={stableOnTogglePin}
            onRefreshSurface={stableOnRefresh}
            isRefreshingSurface={Boolean(
              activeDrawerSurface && refreshingSurfaceIds.has(activeDrawerSurface.surfaceId),
            )}
            onUpdateChartSpec={stableOnUpdateChartSpec}
          />
        </Suspense>
      )}

      <Dialog
        open={Boolean(deletion)}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeletion(null);
        }}
      >
        {deletion && (
          <DialogContent className="max-w-md" hideClose>
            <DialogHeader>
              <DialogTitle className="break-words">
                {deletion.kind === 'connection' ? 'Remove connection' : 'Delete chat'} “
                {deletion.name}”?
              </DialogTitle>
              <DialogDescription>{deletionWarning(deletion, artifacts)}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" disabled={deleting} onClick={() => setDeletion(null)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                disabled={deleting}
                onClick={async () => {
                  setDeleting(true);
                  try {
                    if (deletion.kind === 'connection') {
                      await api.deleteConnection(deletion.id);
                      if (activeConnectionId === deletion.id) handleNewChat();
                    } else {
                      await api.deleteConversation(deletion.id);
                      if (routeThreadId === deletion.id) handleNewChat();
                    }
                    setDeletion(null);
                    await Promise.all([loadConnections(), loadConversations(), loadArtifacts()]);
                  } catch (error) {
                    toast.error(
                      error instanceof Error ? error.message : 'Unable to update workspace',
                    );
                  } finally {
                    setDeleting(false);
                  }
                }}
              >
                {deletion.kind === 'connection' ? 'Remove connection' : 'Delete chat'}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      {wizardOpen && (
        <Suspense
          fallback={
            <div
              className="fixed z-50 top-4 right-4 rounded-md bg-popover shadow px-4 py-2 text-sm text-muted-foreground"
              role="status"
            >
              Loading database setup…
            </div>
          }
        >
          <AddDatabaseWizard
            open={wizardOpen}
            onOpenChange={setWizardOpen}
            onConnected={async (conn) => {
              await loadConnections();
              setSelectedId(conn.id);
              handleNewChat();
            }}
          />
        </Suspense>
      )}

      {settingsOpen && (
        <Suspense
          fallback={
            <div
              className="fixed z-50 top-4 right-4 rounded-md bg-popover shadow px-4 py-2 text-sm text-muted-foreground"
              role="status"
            >
              Loading settings…
            </div>
          }
        >
          <SettingsModal
            open={settingsOpen}
            onOpenChange={setSettingsOpen}
            settings={settings}
            openRouterModels={activeOpenRouterModels}
            geminiModels={geminiModels}
            openaiModels={openaiModels}
            anthropicModels={anthropicModels}
            loadingOpenRouter={loadingOpenRouter}
            loadingGemini={loadingGemini}
            loadingOpenai={loadingOpenai}
            loadingAnthropic={loadingAnthropic}
            isDark={isDark}
            onToggleTheme={() => setIsDark((d) => !d)}
            onRefreshOpenRouter={() => void loadOpenRouterModels(true)}
            onRefreshGemini={() => void loadGeminiModels(true)}
            onRefreshOpenai={() => void loadOpenaiModels(true)}
            onRefreshAnthropic={() => void loadAnthropicModels(true)}
            onSaved={() => {
              void loadSettings();
              void loadGeminiModels(true);
              void loadOpenaiModels(true);
              void loadAnthropicModels(true);
            }}
          />
        </Suspense>
      )}

      {commandOpen && (
        <Suspense
          fallback={
            <div
              className="fixed z-50 top-4 right-4 rounded-md bg-popover shadow px-4 py-2 text-sm text-muted-foreground"
              role="status"
            >
              Loading commands…
            </div>
          }
        >
          <CommandPalette
            open={commandOpen}
            onOpenChange={setCommandOpen}
            connections={connections}
            conversations={conversations}
            isDark={isDark}
            onNewChat={() => handleNewChat()}
            onOpenGallery={() => navigate({ to: '/gallery' })}
            onAddDatabase={() => setWizardOpen(true)}
            onSelectConnection={selectConnection}
            onSelectConversation={(id) =>
              navigate({ to: '/t/$threadId', params: { threadId: id } })
            }
            onOpenDrawer={(t) => {
              setDrawerTab(t);
              setDrawerOpen(true);
            }}
            onOpenSettings={() => setSettingsOpen(true)}
            onToggleTheme={() => setIsDark((d) => !d)}
          />
        </Suspense>
      )}
    </div>
  );
}
