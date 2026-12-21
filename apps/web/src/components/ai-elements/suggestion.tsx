import type { ButtonHTMLAttributes, HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export function Suggestions({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('flex flex-wrap items-center justify-center gap-2', className)} {...props} />
  );
}

export function Suggestion({
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border border-border bg-transparent hover:bg-accent hover:text-foreground px-3.5 py-1.5 text-[12.5px] text-muted-foreground transition-colors cursor-pointer whitespace-nowrap',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}
