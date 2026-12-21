import { useState, type ReactNode } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

interface SettingRowProps {
  label: string;
  description?: string;
  control: ReactNode;
  borderless?: boolean;
}

export function SettingRow({ label, description, control, borderless = false }: SettingRowProps) {
  return (
    <div
      className={cn(
        'flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-6 py-4',
        !borderless && 'border-b border-border/50',
      )}
    >
      <div className="min-w-0 space-y-0.5">
        <div className="text-[13px] font-normal text-foreground">{label}</div>
        {description && (
          <div className="text-[11.5px] text-muted-foreground leading-relaxed">{description}</div>
        )}
      </div>
      <div className="shrink-0 sm:max-w-[320px] w-full sm:w-auto flex sm:justify-end">
        {control}
      </div>
    </div>
  );
}

export interface CleanSelectOption {
  value: string;
  label: string;
}

interface CleanSelectProps {
  value: string;
  onChange: (val: string) => void;
  options: CleanSelectOption[];
  ariaLabel?: string;
  className?: string;
}

export function CleanSelect({ value, onChange, options, ariaLabel, className }: CleanSelectProps) {
  const [open, setOpen] = useState(false);
  const selected = options.find((opt) => opt.value === value);

  return (
    <div className={cn('relative', className)}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/40 px-3 text-xs text-foreground outline-none hover:bg-muted/70 focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/40 cursor-pointer"
      >
        <span className="truncate text-left">{selected?.label ?? value}</span>
        <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-[60]" onClick={() => setOpen(false)} />
          <div
            role="listbox"
            className="absolute right-0 top-full mt-1 z-[70] min-w-full max-w-[340px] max-h-60 overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-xl space-y-0.5"
          >
            {options.map((opt) => {
              const active = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer',
                    active
                      ? 'bg-accent text-foreground font-medium'
                      : 'text-foreground/80 hover:bg-accent/60',
                  )}
                >
                  <span className="truncate">{opt.label}</span>
                  {active && <Check className="h-3.5 w-3.5 shrink-0 text-foreground" />}
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
