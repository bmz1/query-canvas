import { useCallback } from 'react';
import { X } from 'lucide-react';
import type { A2uiClientAction } from '@chat-with-db/a2ui-catalog';
import { Button } from '@/components/ui/button';
import type { ConnectionSummary, DiscoveredSchema, SurfaceRecord } from '@/lib/types';
import { cn } from '@/lib/utils';
import { A2uiSurfaceView } from './a2ui/LazySurface';
import type { EditableChartType } from './a2ui/ChartControls';
import { MetricsTab } from './drawer/MetricsTab';
import { ProtocolTab } from './drawer/ProtocolTab';
import { SchemaTab } from './drawer/SchemaTab';
import { SqlTab } from './drawer/SqlTab';

export type DrawerTab = 'schema' | 'metrics' | 'sql' | 'protocol' | 'canvas';

interface RightDrawerProps {
  open: boolean;
  tab: DrawerTab;
  onTabChange: (tab: DrawerTab) => void;
  onClose: () => void;
  connection: ConnectionSummary | null;
  schema: DiscoveredSchema | null;
  onSchemaUpdated: (schema: DiscoveredSchema) => void;
  onInsertMention: (text: string) => void;
  sqlDraft: string;
  onSqlDraftChange: (sql: string) => void;
  activeSurface: SurfaceRecord | null;
  onAction?: (action: A2uiClientAction) => void;
  onFollowUp?: (prompt: string) => void;
  onTogglePin?: (surface: SurfaceRecord) => void;
  onRefreshSurface?: (surface: SurfaceRecord) => void;
  isRefreshingSurface?: boolean;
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

export function RightDrawer({
  open,
  tab,
  onTabChange,
  onClose,
  connection,
  schema,
  onSchemaUpdated,
  onInsertMention,
  sqlDraft,
  onSqlDraftChange,
  activeSurface,
  onAction,
  onFollowUp,
  onTogglePin,
  onRefreshSurface,
  isRefreshingSurface,
  onUpdateChartSpec,
}: RightDrawerProps) {
  const handleInspectJson = useCallback(() => onTabChange('protocol'), [onTabChange]);
  const handleOpenSqlEditor = useCallback(
    (sql: string) => {
      onSqlDraftChange(sql);
      onTabChange('sql');
    },
    [onSqlDraftChange, onTabChange],
  );

  if (!open) return null;

  const isWide = tab === 'canvas';

  return (
    <aside
      className={cn(
        'h-full border-l border-border bg-background flex flex-col shrink-0 transition-all',
        'fixed inset-y-0 right-0 z-40 shadow-2xl lg:static lg:z-auto lg:shadow-none',
        isWide
          ? 'w-[min(92vw,760px)] lg:w-[48vw] lg:min-w-[420px] lg:max-w-[780px]'
          : 'w-[min(92vw,340px)]',
      )}
    >
      <div className="h-12 px-3 border-b border-border flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-0.5">
          {(['schema', 'metrics', 'sql', 'protocol', 'canvas'] as DrawerTab[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => onTabChange(t)}
              className={cn(
                'px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer capitalize',
                tab === t
                  ? 'bg-accent text-foreground'
                  : 'text-muted-foreground hover:text-foreground hover:bg-accent/50',
              )}
            >
              {(() => {
                switch (t) {
                  case 'sql':
                    return 'SQL';
                  case 'protocol':
                    return 'A2UI';
                  default:
                    return t;
                }
              })()}
            </button>
          ))}
        </div>
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close panel">
          <X className="h-4 w-4 text-muted-foreground" />
        </Button>
      </div>

      <div
        className={cn(
          'flex-1 min-h-0',
          tab === 'schema' ? 'overflow-hidden flex flex-col' : 'overflow-y-auto',
        )}
      >
        {tab === 'schema' && (
          <SchemaTab
            connection={connection}
            schema={schema}
            onSchemaUpdated={onSchemaUpdated}
            onInsertMention={onInsertMention}
          />
        )}

        {tab === 'metrics' && <MetricsTab connection={connection} />}

        {tab === 'sql' && (
          <SqlTab connection={connection} sqlDraft={sqlDraft} onSqlDraftChange={onSqlDraftChange} />
        )}

        {tab === 'protocol' && <ProtocolTab activeSurface={activeSurface} />}

        {tab === 'canvas' && (
          <div className="p-4">
            {!activeSurface ? (
              <div className="text-xs text-muted-foreground text-center py-14 px-4">
                Open any A2UI response in <strong className="text-foreground">Canvas</strong> to
                keep it pinned beside your chat.
              </div>
            ) : (
              <A2uiSurfaceView
                surface={activeSurface}
                compact
                onAction={onAction}
                onFollowUp={onFollowUp}
                onTogglePin={onTogglePin}
                onRefresh={onRefreshSurface}
                isRefreshing={isRefreshingSurface}
                onInspectJson={handleInspectJson}
                onOpenSqlEditor={handleOpenSqlEditor}
                onUpdateChartSpec={onUpdateChartSpec}
              />
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
