import { memo, useState } from 'react';
import { Check, ChevronRight, CircleAlert, Loader2 } from 'lucide-react';
import type { AgentStep } from '@/lib/types';
import { cn } from '@/lib/utils';

/**
 * Quiet ghost collapsible modeled on Vercel AI Elements <ChainOfThought>
 * and assistant-ui's <ToolGroupRoot variant="ghost">.
 */
export const ChainOfThought = memo(function ChainOfThought({
  steps,
  defaultOpen = false,
}: {
  steps: AgentStep[];
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  if (!steps || steps.length === 0) return null;

  const running = steps.find((s) => s.status === 'running');
  const hasError = steps.some((s) => s.status === 'error');
  const completedCount = steps.filter((s) => s.status === 'done').length;

  const totalMs = steps.reduce((acc, s) => acc + (s.durationMs ?? 0), 0);
  const summaryLabel = running
    ? running.label
    : hasError
      ? `Finished with errors · ${completedCount}/${steps.length} steps`
      : totalMs > 0
        ? `Ran ${steps.length} step${steps.length === 1 ? '' : 's'} in ${totalMs >= 1000 ? `${(totalMs / 1000).toFixed(1)}s` : `${totalMs}ms`}`
        : `Ran ${steps.length} step${steps.length === 1 ? '' : 's'}`;

  return (
    <div className="w-full">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="group/cot inline-flex items-center gap-1.5 py-0.5 text-[12.5px] text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
      >
        {running ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground shrink-0" />
        ) : hasError ? (
          <CircleAlert className="h-3.5 w-3.5 text-destructive shrink-0" />
        ) : (
          <Check className="h-3.5 w-3.5 text-muted-foreground/75 shrink-0" />
        )}
        <span className={cn(running ? 'text-shimmer font-medium' : 'font-normal')}>
          {summaryLabel}
        </span>
        <ChevronRight
          className={cn(
            'h-3.5 w-3.5 opacity-50 transition-transform duration-150',
            open && 'rotate-90'
          )}
        />
      </button>

      {open && (
        <div className="mt-2 mb-1 ml-1.5 border-l border-border pl-3.5 space-y-2 py-0.5">
          {steps.map((step) => (
            <div key={step.id} className="flex items-start gap-2 text-xs">
              <div className="mt-0.5 shrink-0">
                {step.status === 'running' ? (
                  <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
                ) : step.status === 'error' ? (
                  <CircleAlert className="h-3 w-3 text-destructive" />
                ) : (
                  <Check className="h-3 w-3 text-emerald-500/80" />
                )}
              </div>
              <div className="min-w-0 flex-1 flex items-baseline justify-between gap-3">
                <div className="min-w-0">
                  <span className={cn('text-foreground/85', step.status === 'running' && 'text-shimmer')}>
                    {step.label}
                  </span>
                  {step.detail && (
                    <span className="ml-1.5 text-muted-foreground truncate">{step.detail}</span>
                  )}
                </div>
                {step.durationMs !== undefined && (
                  <span className="font-mono text-[10.5px] text-muted-foreground/70 tabular-nums shrink-0">
                    {step.durationMs}ms
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
});
