import { useCallback, type ComponentProps } from 'react';
import { ArrowDown } from 'lucide-react';
import { StickToBottom, useStickToBottomContext } from 'use-stick-to-bottom';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export type ConversationProps = ComponentProps<typeof StickToBottom>;

/** Modeled on Vercel AI Elements <Conversation> backed by use-stick-to-bottom. */
export function Conversation({ className, ...props }: ConversationProps) {
  return (
    <StickToBottom
      className={cn('relative flex-1 overflow-y-hidden', className)}
      initial="smooth"
      resize="smooth"
      role="log"
      {...props}
    />
  );
}

export type ConversationContentProps = ComponentProps<typeof StickToBottom.Content>;

export function ConversationContent({ className, ...props }: ConversationContentProps) {
  return (
    <StickToBottom.Content
      className={cn('flex flex-col gap-7 px-4 sm:px-6 py-6', className)}
      {...props}
    />
  );
}

export function ConversationScrollButton({ className, ...props }: ComponentProps<typeof Button>) {
  const { isAtBottom, scrollToBottom } = useStickToBottomContext();
  const handleScroll = useCallback(() => {
    scrollToBottom();
  }, [scrollToBottom]);

  if (isAtBottom) return null;

  return (
    <Button
      type="button"
      variant="outline"
      size="icon-sm"
      onClick={handleScroll}
      aria-label="Scroll to bottom"
      className={cn(
        'absolute bottom-4 right-5 rounded-full bg-background/95 backdrop-blur-sm shadow-md border-border z-20',
        className,
      )}
      {...props}
    >
      <ArrowDown className="h-3.5 w-3.5" />
    </Button>
  );
}
