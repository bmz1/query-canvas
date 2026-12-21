import {
  forwardRef,
  type HTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';
import { ArrowUp, Square } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Compound PromptInput modeled on Vercel AI Elements + assistant-ui Composer. */
export function PromptInput({ className, children, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'relative rounded-3xl border border-input bg-card shadow-[0_2px_16px_rgba(0,0,0,0.04)] dark:shadow-[0_2px_20px_rgba(0,0,0,0.32)] transition-colors focus-within:border-foreground/25',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export const PromptInputTextarea = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    rows={1}
    className={cn(
      'w-full bg-transparent px-4 pt-3.5 pb-1.5 text-[14.5px] leading-relaxed resize-none outline-none placeholder:text-muted-foreground/80 max-h-[200px]',
      className,
    )}
    {...props}
  />
));
PromptInputTextarea.displayName = 'PromptInputTextarea';

export function PromptInputFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-2 px-2.5 pb-2.5 pt-1 flex-nowrap',
        className,
      )}
      {...props}
    />
  );
}

export function PromptInputTools({
  className,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('flex items-center gap-1 min-w-0', className)} {...props}>
      {children}
    </div>
  );
}

export function PromptInputSubmit({
  isStreaming,
  disabled,
  onClick,
  icon,
}: {
  isStreaming: boolean;
  disabled?: boolean;
  onClick: () => void;
  icon?: ReactNode;
}) {
  if (isStreaming) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label="Stop generating"
        title="Stop generating"
        className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-foreground text-background hover:opacity-90 transition-opacity cursor-pointer shrink-0"
      >
        <Square className="h-3 w-3 fill-current" />
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label="Send message"
      title="Send message"
      className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-foreground text-background hover:opacity-90 disabled:opacity-25 disabled:cursor-not-allowed transition-opacity cursor-pointer shrink-0"
    >
      {icon ?? <ArrowUp className="h-4 w-4 stroke-[2.25]" />}
    </button>
  );
}
