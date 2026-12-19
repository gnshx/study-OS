import type { Scope } from '@studyos/contracts';
import { Lock, Users } from 'lucide-react';
import { cn } from './cn';

export interface ScopePillProps {
  scope: Scope;
  spaceName?: string;
  className?: string;
}

export function ScopePill({ scope, spaceName, className }: ScopePillProps) {
  const isPersonal = scope === 'personal';
  const label = isPersonal
    ? 'Only me'
    : spaceName && spaceName.trim().length > 0
      ? `Space: ${spaceName.trim()}`
      : 'Shared space';

  return (
    <span
      data-scope={scope}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[12px] leading-[16px] font-medium whitespace-nowrap',
        isPersonal
          ? 'border-line bg-panel-alt text-ink'
          : 'border-accent/40 bg-accent/10 text-ink',
        className,
      )}
    >
      {isPersonal ? (
        <Lock className="h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
      ) : (
        <Users className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
      )}
      <span>{label}</span>
    </span>
  );
}
