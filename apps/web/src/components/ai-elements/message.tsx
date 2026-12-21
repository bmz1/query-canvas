import { memo, type HTMLAttributes, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Button, type ButtonProps } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export function Message({
  from,
  className,
  ...props
}: HTMLAttributes<HTMLDivElement> & { from: 'user' | 'assistant' }) {
  return (
    <div
      className={cn(
        'group flex w-full flex-col gap-2',
        from === 'user' ? 'is-user items-end' : 'is-assistant items-start',
        className,
      )}
      {...props}
    />
  );
}

export function MessageContent({ className, children, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'min-w-0 max-w-full text-[14.5px] leading-relaxed',
        'group-[.is-user]:max-w-[78%] group-[.is-user]:rounded-2xl group-[.is-user]:bg-secondary group-[.is-user]:px-4 group-[.is-user]:py-2.5 group-[.is-user]:text-foreground',
        'group-[.is-assistant]:w-full group-[.is-assistant]:text-foreground',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

/** Safety net: if a saved or streamed reply accidentally wrapped prose in an A2UI JSON envelope, display only the narrative. */
function unwrapNarrative(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('```')) return raw;
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  if (!unfenced.startsWith('{') || !unfenced.includes('"narrative"')) return raw;
  try {
    const parsed = JSON.parse(unfenced) as { narrative?: unknown };
    if (typeof parsed.narrative === 'string' && parsed.narrative.trim()) {
      return parsed.narrative.trim();
    }
  } catch {
    // Wait until complete or fall back to raw markdown
  }
  return raw;
}

export const MessageResponse = memo(function MessageResponse({
  children,
  className,
}: {
  children: string;
  className?: string;
}) {
  return (
    <div className={cn('prose-chat', className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{unwrapNarrative(children)}</ReactMarkdown>
    </div>
  );
});

export function MessageActions({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'flex items-center gap-0.5 text-muted-foreground opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity',
        className,
      )}
      {...props}
    />
  );
}

export function MessageAction({
  label,
  className,
  children,
  ...props
}: ButtonProps & { label: string; children: ReactNode }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      className={cn('h-7 w-7 text-muted-foreground hover:text-foreground', className)}
      {...props}
    >
      {children}
    </Button>
  );
}
