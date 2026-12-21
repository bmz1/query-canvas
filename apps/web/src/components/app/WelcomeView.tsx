import type { ReactNode } from 'react';
import { Loader2, Plus, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ConnectionSummary } from '@/lib/types';
import { Suggestion, Suggestions } from '../ai-elements/suggestion';

interface WelcomeViewProps {
  activeConnection: ConnectionSummary | null;
  connectingSample: boolean;
  onQuickConnectSample: () => void;
  onOpenWizard: () => void;
  starters: Array<{ label: string; prompt: string }>;
  onSelectStarter: (prompt: string) => void;
  composer: ReactNode;
}

export function WelcomeView({
  activeConnection,
  connectingSample,
  onQuickConnectSample,
  onOpenWizard,
  starters,
  onSelectStarter,
  composer,
}: WelcomeViewProps) {
  return (
    <main className="flex-1 overflow-y-auto flex flex-col items-center justify-center px-6 pb-16">
      {!activeConnection ? (
        <div className="w-full max-w-lg text-center space-y-6">
          <div className="space-y-2">
            <h1 className="text-[28px] font-semibold tracking-tight text-foreground">
              Chat with your database
            </h1>
            <p className="text-sm text-muted-foreground leading-relaxed">
              Connect PostgreSQL or ClickHouse locally, discover tables and columns, and explore
              your data with A2UI charts and tables.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <Button size="lg" onClick={onQuickConnectSample} disabled={connectingSample}>
              {connectingSample ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              Load Sample Database
            </Button>
            <Button size="lg" variant="outline" onClick={onOpenWizard}>
              <Plus className="h-4 w-4" />
              Connect database
            </Button>
          </div>
        </div>
      ) : (
        <div className="w-full max-w-[720px] space-y-6">
          <div className="text-center space-y-1">
            <h1 className="text-[26px] font-semibold tracking-tight text-foreground">
              What should we analyze?
            </h1>
          </div>

          {composer}

          {starters.length > 0 && (
            <Suggestions>
              {starters.map((s, idx) => (
                <Suggestion key={idx} onClick={() => onSelectStarter(s.prompt)}>
                  {s.label}
                </Suggestion>
              ))}
            </Suggestions>
          )}
        </div>
      )}
    </main>
  );
}
