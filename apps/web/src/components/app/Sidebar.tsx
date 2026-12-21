import { useState } from 'react';
import {
  ChevronDown,
  Database,
  LayoutGrid,
  Moon,
  PanelLeft,
  Plus,
  Search,
  Settings,
  SquarePen,
  Sun,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ConnectionSummary, ConversationSummary, SettingsResponse } from '@/lib/types';
import { cn } from '@/lib/utils';

interface SidebarProps {
  open: boolean;
  onClose: () => void;
  connections: ConnectionSummary[];
  activeConnection: ConnectionSummary | null;
  activeConnectionId: string | null;
  onSelectConnection: (id: string) => void;
  onDeleteConnection: (conn: ConnectionSummary) => Promise<void>;
  onOpenWizard: () => void;
  groupedConversations: Array<[string, ConversationSummary[]]>;
  activeConversationId: string | null;
  onSelectConversation: (id: string) => void;
  onDeleteConversation: (id: string) => Promise<void>;
  savedCount: number;
  isGalleryActive: boolean;
  onOpenGallery: () => void;
  onNewChat: () => void;
  onOpenCommand: () => void;
  onOpenSettings: () => void;
  settings: SettingsResponse | null;
  isDark: boolean;
  onToggleTheme: () => void;
}

export function Sidebar({
  open,
  onClose,
  connections,
  activeConnection,
  activeConnectionId,
  onSelectConnection,
  onDeleteConnection,
  onOpenWizard,
  groupedConversations,
  activeConversationId,
  onSelectConversation,
  onDeleteConversation,
  savedCount,
  isGalleryActive,
  onOpenGallery,
  onNewChat,
  onOpenCommand,
  onOpenSettings,
  settings,
  isDark,
  onToggleTheme,
}: SidebarProps) {
  const [dbMenuOpen, setDbMenuOpen] = useState(false);

  if (!open) return null;

  return (
    <aside className="w-[252px] shrink-0 h-full border-r border-sidebar-border bg-sidebar flex flex-col">
      {/* Header */}
      <div className="h-12 px-3 flex items-center justify-between shrink-0">
        <button
          type="button"
          onClick={onNewChat}
          className="flex items-center gap-2 text-[13.5px] font-semibold tracking-tight text-foreground cursor-pointer"
        >
          <Database className="h-4 w-4 text-foreground/80" />
          QueryCanvas
        </button>
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Collapse sidebar">
          <PanelLeft className="h-4 w-4 text-muted-foreground" />
        </Button>
      </div>

      {/* Primary Actions */}
      <div className="px-2 space-y-1 shrink-0">
        <button
          type="button"
          onClick={onNewChat}
          className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] font-medium text-foreground/90 hover:bg-accent transition-colors cursor-pointer"
        >
          <SquarePen className="h-4 w-4 text-muted-foreground" />
          <span>New chat</span>
          <span className="ml-auto text-[10px] font-mono text-muted-foreground/70">⌘⇧O</span>
        </button>

        <button
          type="button"
          onClick={onOpenCommand}
          className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer"
        >
          <Search className="h-3.5 w-3.5" />
          <span>Search</span>
          <span className="ml-auto text-[10px] font-mono text-muted-foreground/70">⌘K</span>
        </button>

        <button
          type="button"
          onClick={onOpenGallery}
          className={cn(
            'w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] transition-colors cursor-pointer',
            isGalleryActive
              ? 'bg-accent text-foreground font-medium'
              : 'text-muted-foreground hover:bg-accent hover:text-foreground',
          )}
        >
          <LayoutGrid className="h-3.5 w-3.5" />
          <span>Gallery</span>
          {savedCount > 0 && (
            <span className="ml-auto rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-foreground/80">
              {savedCount}
            </span>
          )}
        </button>

        {/* Compact Database Switcher Dropdown */}
        <div className="relative pt-2">
          <div className="px-2.5 pb-1 text-[10.5px] font-medium text-muted-foreground/80">
            Database
          </div>
          <button
            type="button"
            onClick={() => (connections.length === 0 ? onOpenWizard() : setDbMenuOpen((o) => !o))}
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
                {activeConnection.engine === 'clickhouse' && (
                  <span className="text-[9.5px] font-mono px-1 rounded bg-muted text-muted-foreground shrink-0">
                    CH
                  </span>
                )}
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
                      onSelectConnection(conn.id);
                      setDbMenuOpen(false);
                    }}
                    className={cn(
                      'group flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs cursor-pointer transition-colors',
                      activeConnectionId === conn.id
                        ? 'bg-accent text-foreground font-medium'
                        : 'hover:bg-accent/60 text-muted-foreground',
                    )}
                  >
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: conn.color }}
                    />
                    <span className="truncate flex-1">{conn.name}</span>
                    {conn.engine === 'clickhouse' && (
                      <span className="text-[9.5px] font-mono px-1 rounded bg-muted text-muted-foreground group-hover:hidden">
                        CH
                      </span>
                    )}
                    <span className="text-[10px] opacity-60 tabular-nums group-hover:hidden">
                      {conn.tableCount}t
                    </span>
                    <button
                      type="button"
                      onClick={async (e) => {
                        e.stopPropagation();
                        await onDeleteConnection(conn);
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
                    onOpenWizard();
                  }}
                  className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-medium text-foreground hover:bg-accent cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add database
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Thread History */}
      <div className="flex-1 overflow-y-auto px-2 py-4 space-y-4">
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
                  onClick={() => onSelectConversation(conv.id)}
                  className={cn(
                    'group flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] cursor-pointer transition-colors',
                    !isGalleryActive && activeConversationId === conv.id
                      ? 'bg-accent text-foreground font-medium'
                      : 'text-foreground/75 hover:bg-accent/60 hover:text-foreground',
                  )}
                >
                  <span className="truncate flex-1">{conv.title}</span>
                  <button
                    type="button"
                    onClick={async (e) => {
                      e.stopPropagation();
                      await onDeleteConversation(conv.id);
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
          onClick={onOpenSettings}
          className="flex-1 flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer"
        >
          <Settings className="h-3.5 w-3.5" />
          <span>AI Providers</span>
          <span
            className={cn(
              'ml-auto h-1.5 w-1.5 rounded-full',
              settings?.hasGeminiKey ||
                settings?.hasOpenRouterKey ||
                settings?.hasOpenaiKey ||
                settings?.hasAnthropicKey
                ? 'bg-emerald-500'
                : 'bg-amber-500',
            )}
          />
        </button>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onToggleTheme}
          aria-label="Toggle theme"
          className="text-muted-foreground hover:text-foreground"
        >
          {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
        </Button>
      </div>
    </aside>
  );
}
