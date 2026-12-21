import {
  Bookmark,
  BookmarkCheck,
  Braces,
  Code2,
  Maximize2,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { SurfaceRecord } from '@/lib/types';

export function A2uiSurfaceSkeleton() {
  return (
    <div className="space-y-3 rounded-2xl border border-border bg-card/60 p-4">
      <div className="h-8 w-56 rounded-lg shimmer" />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="h-20 rounded-xl shimmer" />
        <div className="h-20 rounded-xl shimmer" />
        <div className="h-20 rounded-xl shimmer" />
        <div className="h-20 rounded-xl shimmer" />
      </div>
      <div className="h-64 w-full rounded-xl shimmer" />
    </div>
  );
}

interface SurfaceToolbarProps {
  surface: SurfaceRecord;
  privacyMode?: string;
  isRefreshing?: boolean;
  onOpenSqlEditor?: (sql: string) => void;
  onRefresh?: (surface: SurfaceRecord) => void;
  onTogglePin?: (surface: SurfaceRecord) => void;
  onInspectJson?: (surface: SurfaceRecord) => void;
  onOpenInCanvas?: (surface: SurfaceRecord) => void;
}

export function SurfaceToolbar({
  surface,
  privacyMode,
  isRefreshing,
  onOpenSqlEditor,
  onRefresh,
  onTogglePin,
  onInspectJson,
  onOpenInCanvas,
}: SurfaceToolbarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-1">
      <div className="flex items-center gap-2 min-w-0">
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
          <Sparkles className="h-3 w-3" />
          A2UI v1.0
        </span>
        {surface.title && (
          <span className="text-xs font-medium text-foreground truncate">{surface.title}</span>
        )}
        {privacyMode === 'schema_only' && (
          <Badge variant="success" className="text-[10px] py-0 hidden sm:inline-flex">
            Rows kept local
          </Badge>
        )}
      </div>
      <div className="flex items-center gap-1">
        {onOpenSqlEditor && surface.sqlText && (
          <Button
            variant="ghost"
            size="xs"
            className="h-6 px-2 text-[11px]"
            onClick={() => onOpenSqlEditor(surface.sqlText!)}
            title="View or edit the SQL behind this component"
          >
            <Code2 className="h-3 w-3" />
            SQL
          </Button>
        )}
        {onRefresh && surface.sqlText && (
          <Button
            variant="ghost"
            size="xs"
            className="h-6 px-2 text-[11px]"
            onClick={() => onRefresh(surface)}
            disabled={isRefreshing}
            title="Re-run SQL live (zero LLM tokens)"
          >
            <RefreshCw className={cn('h-3 w-3', isRefreshing && 'animate-spin')} />
            Refresh
          </Button>
        )}
        {onTogglePin && (
          <Button
            variant="ghost"
            size="xs"
            className="h-6 px-2 text-[11px]"
            onClick={() => onTogglePin(surface)}
            title={surface.isPinned ? 'Remove from Chart Gallery' : 'Save to Chart Gallery'}
          >
            {surface.isPinned ? (
              <BookmarkCheck className="h-3 w-3 text-indigo-500" />
            ) : (
              <Bookmark className="h-3 w-3" />
            )}
            {surface.isPinned ? 'Saved' : 'Save'}
          </Button>
        )}
        {onInspectJson && (
          <Button
            variant="ghost"
            size="xs"
            className="h-6 px-2 text-[11px]"
            onClick={() => onInspectJson(surface)}
            title="Inspect A2UI JSONL protocol messages"
          >
            <Braces className="h-3 w-3" />
            Protocol
          </Button>
        )}
        {onOpenInCanvas && (
          <Button
            variant="ghost"
            size="xs"
            className="h-6 px-2 text-[11px]"
            onClick={() => onOpenInCanvas(surface)}
            title="Open in side-by-side Canvas"
          >
            <Maximize2 className="h-3 w-3" />
            Canvas
          </Button>
        )}
      </div>
    </div>
  );
}
