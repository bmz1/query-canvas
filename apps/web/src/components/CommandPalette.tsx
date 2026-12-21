import { Command } from 'cmdk';
import {
  Code2,
  Database,
  LayoutGrid,
  MessageSquare,
  Moon,
  Plus,
  Search,
  Settings,
  Sun,
  Table2,
} from 'lucide-react';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import type { ConnectionSummary, ConversationSummary } from '@/lib/types';

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  connections: ConnectionSummary[];
  conversations: ConversationSummary[];
  isDark: boolean;
  onNewChat: () => void;
  onOpenGallery: () => void;
  onAddDatabase: () => void;
  onSelectConnection: (id: string) => void;
  onSelectConversation: (id: string) => void;
  onOpenDrawer: (tab: 'schema' | 'sql') => void;
  onOpenSettings: () => void;
  onToggleTheme: () => void;
}

export function CommandPalette({
  open,
  onOpenChange,
  connections,
  conversations,
  isDark,
  onNewChat,
  onOpenGallery,
  onAddDatabase,
  onSelectConnection,
  onSelectConversation,
  onOpenDrawer,
  onOpenSettings,
  onToggleTheme,
}: CommandPaletteProps) {
  const run = (fn: () => void) => {
    fn();
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent hideClose className="max-w-[520px] p-0 overflow-hidden gap-0">
        <Command className="w-full bg-popover text-popover-foreground">
          <div className="flex items-center gap-2.5 px-4 border-b border-border/80">
            <Search className="h-4 w-4 text-muted-foreground shrink-0" />
            <Command.Input
              autoFocus
              placeholder="Type a command or search…"
              className="w-full h-12 text-sm bg-transparent outline-none placeholder:text-muted-foreground"
            />
            <kbd className="text-[10px] font-mono text-muted-foreground bg-muted px-1.5 py-0.5 rounded shrink-0">
              ESC
            </kbd>
          </div>
          <Command.List className="max-h-[340px] overflow-y-auto p-1.5 space-y-2">
            <Command.Empty className="py-10 text-center text-xs text-muted-foreground">
              No matching commands.
            </Command.Empty>

            <Command.Group
              heading="Actions"
              className="text-[10.5px] font-medium text-muted-foreground px-2 pt-1"
            >
              <Command.Item
                onSelect={() => run(onNewChat)}
                className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] text-foreground aria-selected:bg-accent cursor-pointer mt-1"
              >
                <Plus className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="flex-1">New chat</span>
                <span className="text-[10.5px] font-mono text-muted-foreground">⌘⇧O</span>
              </Command.Item>
              <Command.Item
                onSelect={() => run(onOpenGallery)}
                className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] text-foreground aria-selected:bg-accent cursor-pointer"
              >
                <LayoutGrid className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="flex-1">Open Chart Gallery</span>
              </Command.Item>
              <Command.Item
                onSelect={() => run(onAddDatabase)}
                className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] text-foreground aria-selected:bg-accent cursor-pointer"
              >
                <Database className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="flex-1">Connect database (PostgreSQL / ClickHouse)</span>
              </Command.Item>
              <Command.Item
                onSelect={() => run(() => onOpenDrawer('schema'))}
                className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] text-foreground aria-selected:bg-accent cursor-pointer"
              >
                <Table2 className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="flex-1">Open Schema Explorer</span>
              </Command.Item>
              <Command.Item
                onSelect={() => run(() => onOpenDrawer('sql'))}
                className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] text-foreground aria-selected:bg-accent cursor-pointer"
              >
                <Code2 className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="flex-1">Open SQL Editor</span>
              </Command.Item>
              <Command.Item
                onSelect={() => run(onOpenSettings)}
                className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] text-foreground aria-selected:bg-accent cursor-pointer"
              >
                <Settings className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="flex-1">AI Providers</span>
              </Command.Item>
              <Command.Item
                onSelect={() => run(onToggleTheme)}
                className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] text-foreground aria-selected:bg-accent cursor-pointer"
              >
                {isDark ? (
                  <Sun className="h-3.5 w-3.5 text-muted-foreground" />
                ) : (
                  <Moon className="h-3.5 w-3.5 text-muted-foreground" />
                )}
                <span className="flex-1">Switch to {isDark ? 'light' : 'dark'} mode</span>
              </Command.Item>
            </Command.Group>

            {connections.length > 0 && (
              <Command.Group
                heading="Databases"
                className="text-[10.5px] font-medium text-muted-foreground px-2 pt-1"
              >
                {connections.map((c) => (
                  <Command.Item
                    key={c.id}
                    onSelect={() => run(() => onSelectConnection(c.id))}
                    className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] text-foreground aria-selected:bg-accent cursor-pointer mt-1"
                  >
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: c.color }}
                    />
                    <span className="flex-1 truncate">{c.name}</span>
                    <span className="text-[11px] text-muted-foreground tabular-nums">
                      {c.tableCount} tables
                    </span>
                  </Command.Item>
                ))}
              </Command.Group>
            )}

            {conversations.length > 0 && (
              <Command.Group
                heading="Recent chats"
                className="text-[10.5px] font-medium text-muted-foreground px-2 pt-1"
              >
                {conversations.slice(0, 8).map((c) => (
                  <Command.Item
                    key={c.id}
                    onSelect={() => run(() => onSelectConversation(c.id))}
                    className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] text-foreground aria-selected:bg-accent cursor-pointer mt-1"
                  >
                    <MessageSquare className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="truncate">{c.title}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            )}
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
