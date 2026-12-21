import { Search, Sparkles } from 'lucide-react';
import {
  formatValue,
  resolveDynamic,
  resolvePointer,
  type A2uiComponent,
} from '@chat-with-db/a2ui-catalog';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox, RadioGroup, RadioGroupItem, Slider } from '@/components/ui/extended';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { NodeRenderContext } from './render-display-nodes';

export function renderInteractiveNode(
  node: A2uiComponent,
  ctx: NodeRenderContext,
): React.ReactNode | undefined {
  const { dataModel, depth, renderNode, dispatchAction, updateLocalPath, onFollowUp } = ctx;

  switch (node.component) {
    case 'FilterBar':
      return (
        <div
          key={node.id}
          className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted/30 px-3 py-2"
        >
          {node.children.map((cid) => renderNode(cid, depth + 1))}
        </div>
      );

    case 'SelectFilter': {
      const value = String(resolvePointer(dataModel, node.valuePath) ?? '');
      return (
        <label key={node.id} className="inline-flex items-center gap-1.5 text-xs">
          {node.label && <span className="text-muted-foreground">{node.label}</span>}
          <select
            value={value}
            onChange={(e) => {
              updateLocalPath(node.valuePath, e.target.value);
              if (node.action) dispatchAction(node.id, node.action, { value: e.target.value });
            }}
            className="h-7 rounded-md border border-border bg-background px-2 text-xs outline-none focus:ring-2 focus:ring-ring/40"
          >
            {node.options.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      );
    }

    case 'SegmentedToggle': {
      const value = String(
        resolvePointer(dataModel, node.valuePath) ?? node.options[0]?.value ?? '',
      );
      return (
        <div key={node.id} className="inline-flex items-center rounded-lg bg-muted p-0.5">
          {node.options.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => {
                updateLocalPath(node.valuePath, opt.value);
                if (node.action) dispatchAction(node.id, node.action, { value: opt.value });
              }}
              className={cn(
                'rounded-md px-2.5 py-1 text-xs font-medium transition-all cursor-pointer',
                value === opt.value
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      );
    }

    case 'SearchInput': {
      const value = String(resolvePointer(dataModel, node.valuePath) ?? '');
      return (
        <div key={node.id} className="relative">
          <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
          <Input
            value={value}
            placeholder={node.placeholder ?? 'Search…'}
            onChange={(e) => {
              updateLocalPath(node.valuePath, e.target.value);
              if (node.action) dispatchAction(node.id, node.action, { value: e.target.value });
            }}
            className="h-7 pl-7 text-xs w-44"
          />
        </div>
      );
    }

    case 'Button':
      return (
        <Button
          key={node.id}
          variant={node.variant ?? 'outline'}
          size="sm"
          onClick={() => dispatchAction(node.id, node.action)}
        >
          {resolveDynamic(node.label, dataModel) ?? 'Action'}
        </Button>
      );

    case 'FollowUpChips':
      return (
        <div key={node.id} className="space-y-1.5 pt-1">
          {node.title && (
            <div className="text-[11px] font-medium text-muted-foreground flex items-center gap-1">
              <Sparkles className="h-3 w-3 text-indigo-500" />
              {node.title}
            </div>
          )}
          <div className="flex flex-wrap gap-1.5">
            {node.items.map((item, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  if (onFollowUp) onFollowUp(item.prompt);
                  else
                    dispatchAction(
                      node.id,
                      { name: 'follow_up', prompt: item.prompt },
                      { prompt: item.prompt },
                    );
                }}
                className="rounded-full border border-border bg-card hover:bg-accent hover:border-indigo-500/35 px-3 py-1 text-xs text-foreground/90 transition-colors cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      );

    case 'Slider': {
      const current = Number(resolvePointer(dataModel, node.valuePath) ?? node.min);
      const display = node.format
        ? formatValue(current, node.format)
        : `${current}${node.unit ?? ''}`;
      return (
        <Card key={node.id}>
          <CardContent className="p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-foreground">
                {resolveDynamic(node.label, dataModel)}
              </span>
              <span className="font-mono font-semibold tabular-nums text-foreground">
                {display}
              </span>
            </div>
            <Slider
              value={[Number.isFinite(current) ? current : node.min]}
              min={node.min}
              max={node.max}
              step={node.step ?? 1}
              onValueChange={([v]) => {
                if (v !== undefined) updateLocalPath(node.valuePath, v);
              }}
              onValueCommit={([v]) => {
                if (v !== undefined && node.action)
                  dispatchAction(node.id, node.action, { value: v });
              }}
            />
            <div className="flex items-center justify-between text-[10.5px] font-mono text-muted-foreground">
              <span>
                {node.format ? formatValue(node.min, node.format) : `${node.min}${node.unit ?? ''}`}
              </span>
              {node.description && (
                <span className="font-sans text-[11px]">
                  {resolveDynamic(node.description, dataModel)}
                </span>
              )}
              <span>
                {node.format ? formatValue(node.max, node.format) : `${node.max}${node.unit ?? ''}`}
              </span>
            </div>
          </CardContent>
        </Card>
      );
    }

    case 'Checkbox': {
      const checked = Boolean(resolvePointer(dataModel, node.valuePath));
      return (
        <label key={node.id} className="flex items-start gap-2.5 cursor-pointer py-1">
          <Checkbox
            checked={checked}
            onCheckedChange={(val) => {
              const next = val === true;
              updateLocalPath(node.valuePath, next);
              if (node.action) dispatchAction(node.id, node.action, { checked: next });
            }}
            className="mt-0.5"
          />
          <div className="space-y-0.5">
            <div className="text-xs font-medium text-foreground leading-none">
              {resolveDynamic(node.label, dataModel)}
            </div>
            {node.description && (
              <div className="text-[11px] text-muted-foreground">
                {resolveDynamic(node.description, dataModel)}
              </div>
            )}
          </div>
        </label>
      );
    }

    case 'RadioGroup': {
      const val = String(resolvePointer(dataModel, node.valuePath) ?? node.options[0]?.value ?? '');
      return (
        <div key={node.id} className="space-y-2">
          {node.label && (
            <div className="text-xs font-medium text-foreground">
              {resolveDynamic(node.label, dataModel)}
            </div>
          )}
          <RadioGroup
            value={val}
            onValueChange={(next) => {
              updateLocalPath(node.valuePath, next);
              if (node.action) dispatchAction(node.id, node.action, { value: next });
            }}
          >
            {node.options.map((opt) => (
              <label key={opt.value} className="flex items-start gap-2.5 cursor-pointer py-0.5">
                <RadioGroupItem value={opt.value} className="mt-0.5" />
                <div>
                  <div className="text-xs font-medium text-foreground leading-none">
                    {opt.label}
                  </div>
                  {opt.description && (
                    <div className="text-[11px] text-muted-foreground mt-0.5">
                      {opt.description}
                    </div>
                  )}
                </div>
              </label>
            ))}
          </RadioGroup>
        </div>
      );
    }

    default:
      return undefined;
  }
}
