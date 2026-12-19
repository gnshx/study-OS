import type {
  ConnectionStatus,
  MemberRole,
  MemberStatus,
  SpaceJoinPolicy,
  SpaceStatus,
  SpaceVisibility,
} from '@studyos/contracts';
import { Globe, Lock, Shield, UserCheck } from 'lucide-react';
import { cn } from '@/components/ui';
import {
  CONNECTION_STATUS_LABELS,
  MEMBER_ROLE_LABELS,
  MEMBER_STATUS_LABELS,
  SPACE_JOIN_POLICY_LABELS,
  SPACE_STATUS_LABELS,
  SPACE_VISIBILITY_LABELS,
} from '@/lib/social';

export function SpaceVisibilityBadge({
  visibility,
  className,
}: {
  visibility: SpaceVisibility;
  className?: string;
}) {
  const isPublic = visibility === 'public';
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[12px] leading-[16px] font-medium whitespace-nowrap',
        isPublic
          ? 'border-accent/40 bg-accent/10 text-ink'
          : 'border-line bg-panel-alt text-ink',
        className,
      )}
    >
      {isPublic ? (
        <Globe className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
      ) : (
        <Lock className="h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
      )}
      <span>{SPACE_VISIBILITY_LABELS[visibility]}</span>
    </span>
  );
}

export function SpaceJoinPolicyBadge({
  policy,
  className,
}: {
  policy: SpaceJoinPolicy;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border border-line bg-canvas px-2.5 py-0.5 text-[12px] leading-[16px] font-medium text-ink-muted whitespace-nowrap',
        className,
      )}
    >
      <UserCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{SPACE_JOIN_POLICY_LABELS[policy]}</span>
    </span>
  );
}

export function SpaceStatusBadge({
  status,
  className,
}: {
  status: SpaceStatus;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2.5 py-0.5 text-[12px] leading-[16px] font-medium whitespace-nowrap',
        status === 'active'
          ? 'border-ok/45 bg-ok/10 text-ink'
          : 'border-warn/45 bg-warn/10 text-ink',
        className,
      )}
    >
      {SPACE_STATUS_LABELS[status]}
    </span>
  );
}

export function MemberRoleBadge({
  role,
  className,
}: {
  role: MemberRole;
  className?: string;
}) {
  const isStaff = role === 'owner' || role === 'admin' || role === 'moderator';
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[12px] leading-[16px] font-medium whitespace-nowrap',
        role === 'owner'
          ? 'border-accent/50 bg-accent/15 text-ink'
          : isStaff
            ? 'border-accent/35 bg-panel-alt text-ink'
            : 'border-line bg-canvas text-ink-muted',
        className,
      )}
    >
      {isStaff && (
        <Shield className="h-3 w-3 shrink-0 text-accent" aria-hidden="true" />
      )}
      <span>{MEMBER_ROLE_LABELS[role]}</span>
    </span>
  );
}

export function MemberStatusBadge({
  status,
  className,
}: {
  status: MemberStatus;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2 py-0.5 text-[12px] leading-[16px] font-medium whitespace-nowrap',
        status === 'active'
          ? 'border-ok/40 bg-ok/10 text-ink'
          : status === 'banned' || status === 'removed'
            ? 'border-err/45 bg-err/10 text-ink'
            : 'border-line bg-panel-alt text-ink-muted',
        className,
      )}
    >
      {MEMBER_STATUS_LABELS[status]}
    </span>
  );
}

export function ConnectionStatusBadge({
  status,
  className,
}: {
  status: ConnectionStatus;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2.5 py-0.5 text-[12px] leading-[16px] font-medium whitespace-nowrap',
        status === 'accepted'
          ? 'border-ok/45 bg-ok/10 text-ink'
          : status === 'pending'
            ? 'border-accent/40 bg-accent/10 text-ink'
            : 'border-line bg-panel-alt text-ink-muted',
        className,
      )}
    >
      {CONNECTION_STATUS_LABELS[status]}
    </span>
  );
}
