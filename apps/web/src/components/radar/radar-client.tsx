'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Radio, Repeat2, Trash2 } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { AppShell } from '@/components/shell/app-shell';
import { AuthRequiredCard } from '@/components/shell/auth-required-card';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorPanel,
  cn,
} from '@/components/ui';
import { ApiError } from '@/lib/api-client';
import {
  RADAR_MODE_LABELS,
  RADAR_QUERY_KEYS,
  RadarModeSchema,
  SkillLevelSchema,
  clearRadarPresence,
  deleteSkill,
  listRadar,
  listSkills,
  upsertRadarPresence,
  upsertSkill,
  type RadarMode,
  type SkillKind,
  type SkillLevel,
} from '@/lib/radar';
import { SESSION_QUERY_KEYS, getMe } from '@/lib/session';

export function RadarClient() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'radar' | 'skills'>('radar');

  const topicId = useId();
  const modeId = useId();
  const durationId = useId();
  const noteId = useId();
  const skillKindId = useId();
  const skillTopicId = useId();
  const skillLevelId = useId();
  const skillNoteId = useId();

  // Radar beacon form
  const [topicLabel, setTopicLabel] = useState('');
  const [mode, setMode] = useState<RadarMode>('quiet_focus');
  const [durationMinutes, setDurationMinutes] = useState('60');
  const [note, setNote] = useState('');
  const [beaconBusy, setBeaconBusy] = useState(false);
  const [beaconMsg, setBeaconMsg] = useState<string | null>(null);
  const [beaconErr, setBeaconErr] = useState<string | null>(null);

  // Skill Exchange state
  const [skillFilter, setSkillFilter] = useState<SkillKind | ''>('');
  const [skillKind, setSkillKind] = useState<SkillKind>('teach');
  const [skillTopic, setSkillTopic] = useState('');
  const [skillLevel, setSkillLevel] = useState<SkillLevel>('intermediate');
  const [skillNote, setSkillNote] = useState('');
  const [skillBusy, setSkillBusy] = useState(false);
  const [skillMsg, setSkillMsg] = useState<string | null>(null);
  const [skillErr, setSkillErr] = useState<string | null>(null);

  const meQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.me,
    queryFn: ({ signal }) => getMe(signal),
    retry: false,
  });

  const radarQuery = useQuery({
    queryKey: RADAR_QUERY_KEYS.presence,
    queryFn: ({ signal }) => listRadar(signal),
    enabled: Boolean(meQuery.data && tab === 'radar'),
    retry: false,
  });

  const skillsQuery = useQuery({
    queryKey: RADAR_QUERY_KEYS.skills(skillFilter),
    queryFn: ({ signal }) =>
      listSkills(skillFilter ? { kind: skillFilter } : {}, signal),
    enabled: Boolean(meQuery.data && tab === 'skills'),
    retry: false,
  });

  const currentUserId = meQuery.data?.user.id ?? null;

  async function handleSaveBeacon(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedTopic = topicLabel.trim();
    if (!trimmedTopic) {
      setBeaconErr('Enter a study topic before broadcasting.');
      return;
    }
    const parsedDuration = Math.min(240, Math.max(15, Number(durationMinutes) || 60));
    setBeaconErr(null);
    setBeaconMsg(null);
    setBeaconBusy(true);
    try {
      await upsertRadarPresence({
        topicLabel: trimmedTopic,
        mode,
        durationMinutes: parsedDuration,
        note: note.trim() || undefined,
      });
      setBeaconMsg('Your opt-in study beacon is live.');
      await queryClient.invalidateQueries({ queryKey: RADAR_QUERY_KEYS.presence });
    } catch (err) {
      setBeaconErr(err instanceof ApiError ? err.message : 'Unable to update beacon.');
    } finally {
      setBeaconBusy(false);
    }
  }

  async function handleClearBeacon() {
    setBeaconErr(null);
    setBeaconMsg(null);
    setBeaconBusy(true);
    try {
      await clearRadarPresence();
      setBeaconMsg('Your study beacon has been cleared.');
      await queryClient.invalidateQueries({ queryKey: RADAR_QUERY_KEYS.presence });
    } catch (err) {
      setBeaconErr(err instanceof ApiError ? err.message : 'Unable to clear beacon.');
    } finally {
      setBeaconBusy(false);
    }
  }

  async function handleAddSkill(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = skillTopic.trim();
    if (!trimmed) {
      setSkillErr('Enter a topic for your skill exchange entry.');
      return;
    }
    setSkillErr(null);
    setSkillMsg(null);
    setSkillBusy(true);
    try {
      await upsertSkill({
        kind: skillKind,
        topicLabel: trimmed,
        level: skillLevel,
        note: skillNote.trim() || undefined,
      });
      setSkillTopic('');
      setSkillNote('');
      setSkillMsg('Skill exchange entry saved.');
      await queryClient.invalidateQueries({ queryKey: ['radar', 'skills'] });
    } catch (err) {
      setSkillErr(err instanceof ApiError ? err.message : 'Unable to save skill entry.');
    } finally {
      setSkillBusy(false);
    }
  }

  async function handleDeleteSkill(id: string) {
    setSkillErr(null);
    try {
      await deleteSkill(id);
      await queryClient.invalidateQueries({ queryKey: ['radar', 'skills'] });
    } catch (err) {
      setSkillErr(err instanceof ApiError ? err.message : 'Unable to delete entry.');
    }
  }

  if (meQuery.error instanceof ApiError && meQuery.error.status === 401) {
    return (
      <AppShell activeNavKey="radar">
        <AuthRequiredCard />
      </AppShell>
    );
  }

  const beacons = radarQuery.data?.data ?? [];
  const skills = skillsQuery.data?.data ?? [];

  return (
    <AppShell
      activeNavKey="radar"
      user={meQuery.data?.user ?? null}
      displayName={meQuery.data?.profile.displayName ?? null}
    >
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <div>
          <h1 className="text-[28px] leading-[36px] font-semibold tracking-tight text-ink">
            Study Radar &amp; Skill Exchange
          </h1>
          <p className="mt-1 text-[14px] text-ink-muted">
            Broadcast an opt-in, expiring study beacon to find learners working right now,
            or list topics you can teach and want to learn. Blocked accounts are always filtered out.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-line pb-2">
          <button
            type="button"
            onClick={() => setTab('radar')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] px-3 py-1.5 text-[14px] font-medium',
              tab === 'radar' ? 'bg-accent text-on-accent' : 'text-ink-muted hover:bg-panel-alt',
            )}
          >
            <Radio className="h-4 w-4" aria-hidden="true" />
            Study Radar
          </button>
          <button
            type="button"
            onClick={() => setTab('skills')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] px-3 py-1.5 text-[14px] font-medium',
              tab === 'skills' ? 'bg-accent text-on-accent' : 'text-ink-muted hover:bg-panel-alt',
            )}
          >
            <Repeat2 className="h-4 w-4" aria-hidden="true" />
            Skill Exchange
          </button>
        </div>

        {tab === 'radar' ? (
          <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
            <Card>
              <CardHeader>
                <CardTitle>Your study beacon</CardTitle>
                <CardDescription>
                  Explicitly opt in for 15–240 minutes. Clear anytime.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={(e) => {
                    void handleSaveBeacon(e);
                  }}
                  className="space-y-3"
                >
                  <div>
                    <label htmlFor={topicId} className="block text-[13px] font-medium text-ink">
                      Topic
                    </label>
                    <input
                      id={topicId}
                      type="text"
                      maxLength={100}
                      value={topicLabel}
                      onChange={(e) => setTopicLabel(e.target.value)}
                      placeholder="e.g. Graph Algorithms"
                      className="mt-1 h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[14px] text-ink"
                    />
                  </div>
                  <div>
                    <label htmlFor={modeId} className="block text-[13px] font-medium text-ink">
                      Study mode
                    </label>
                    <select
                      id={modeId}
                      value={mode}
                      onChange={(e) => {
                        const parsed = RadarModeSchema.safeParse(e.target.value);
                        if (parsed.success) setMode(parsed.data);
                      }}
                      className="mt-1 h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[14px] text-ink"
                    >
                      {RadarModeSchema.options.map((option) => (
                        <option key={option} value={option}>
                          {RADAR_MODE_LABELS[option]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor={durationId} className="block text-[13px] font-medium text-ink">
                      Duration (minutes)
                    </label>
                    <input
                      id={durationId}
                      type="number"
                      min={15}
                      max={240}
                      value={durationMinutes}
                      onChange={(e) => setDurationMinutes(e.target.value)}
                      className="mt-1 h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[14px] text-ink tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor={noteId} className="block text-[13px] font-medium text-ink">
                      Short note (optional)
                    </label>
                    <textarea
                      id={noteId}
                      rows={2}
                      maxLength={240}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="What are you working on?"
                      className="mt-1 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] text-ink"
                    />
                  </div>
                  {beaconMsg && <p role="status" className="text-[13px] text-ok">{beaconMsg}</p>}
                  {beaconErr && <p role="alert" className="text-[13px] text-err">{beaconErr}</p>}
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button type="submit" loading={beaconBusy}>
                      Go live
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={beaconBusy}
                      onClick={() => {
                        void handleClearBeacon();
                      }}
                    >
                      Clear beacon
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>

            <section className="space-y-3" aria-label="Active study beacons">
              {radarQuery.isLoading ? (
                <p className="text-[14px] text-ink-muted">Loading active beacons…</p>
              ) : radarQuery.isError ? (
                <ErrorPanel
                  message="Could not load Study Radar right now."
                  onRetry={() => {
                    void radarQuery.refetch();
                  }}
                />
              ) : beacons.length === 0 ? (
                <EmptyState
                  icon={<Radio className="h-5 w-5" aria-hidden="true" />}
                  title="No active beacons right now"
                  description="Beacons only appear when learners explicitly opt in and expire automatically."
                />
              ) : (
                beacons.map((beacon) => (
                  <Card key={beacon.userId}>
                    <CardContent className="flex flex-wrap items-start justify-between gap-3 p-4">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[15px] font-semibold text-ink">
                            {beacon.displayName}
                          </span>
                          <span className="rounded-full border border-accent/40 bg-accent/10 px-2.5 py-0.5 text-[11px] font-medium text-ink">
                            {beacon.topicLabel}
                          </span>
                          <span className="rounded-full border border-line bg-panel-alt px-2.5 py-0.5 text-[11px] text-ink-muted">
                            {beacon.mode}
                          </span>
                        </div>
                        {beacon.note && (
                          <p className="text-[14px] text-ink-muted">{beacon.note}</p>
                        )}
                      </div>
                      <span className="text-[12px] text-ink-muted tabular-nums">
                        Until {new Date(beacon.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </CardContent>
                  </Card>
                ))
              )}
            </section>
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
            <Card>
              <CardHeader>
                <CardTitle>Add skill exchange entry</CardTitle>
                <CardDescription>Share topics you can teach or want to learn.</CardDescription>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={(e) => {
                    void handleAddSkill(e);
                  }}
                  className="space-y-3"
                >
                  <div>
                    <label htmlFor={skillKindId} className="block text-[13px] font-medium text-ink">
                      Listing type
                    </label>
                    <select
                      id={skillKindId}
                      value={skillKind}
                      onChange={(e) => setSkillKind(e.target.value as SkillKind)}
                      className="mt-1 h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[14px] text-ink"
                    >
                      <option value="teach">I can teach</option>
                      <option value="learn">I want to learn</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor={skillTopicId} className="block text-[13px] font-medium text-ink">
                      Topic
                    </label>
                    <input
                      id={skillTopicId}
                      type="text"
                      maxLength={100}
                      value={skillTopic}
                      onChange={(e) => setSkillTopic(e.target.value)}
                      placeholder="e.g. Linear Algebra"
                      className="mt-1 h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[14px] text-ink"
                    />
                  </div>
                  <div>
                    <label htmlFor={skillLevelId} className="block text-[13px] font-medium text-ink">
                      Level
                    </label>
                    <select
                      id={skillLevelId}
                      value={skillLevel}
                      onChange={(e) => {
                        const parsed = SkillLevelSchema.safeParse(e.target.value);
                        if (parsed.success) setSkillLevel(parsed.data);
                      }}
                      className="mt-1 h-10 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 text-[14px] text-ink"
                    >
                      <option value="beginner">Beginner</option>
                      <option value="intermediate">Intermediate</option>
                      <option value="advanced">Advanced</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor={skillNoteId} className="block text-[13px] font-medium text-ink">
                      Note (optional)
                    </label>
                    <textarea
                      id={skillNoteId}
                      rows={2}
                      maxLength={240}
                      value={skillNote}
                      onChange={(e) => setSkillNote(e.target.value)}
                      className="mt-1 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] text-ink"
                    />
                  </div>
                  {skillMsg && <p role="status" className="text-[13px] text-ok">{skillMsg}</p>}
                  {skillErr && <p role="alert" className="text-[13px] text-err">{skillErr}</p>}
                  <Button type="submit" loading={skillBusy}>
                    Save entry
                  </Button>
                </form>
              </CardContent>
            </Card>

            <section className="space-y-4" aria-label="Skill exchange directory">
              <div className="flex flex-wrap gap-2">
                {(['', 'teach', 'learn'] as const).map((choice) => (
                  <button
                    key={choice || 'all'}
                    type="button"
                    onClick={() => setSkillFilter(choice)}
                    className={cn(
                      'rounded-full border px-3 py-1 text-[12px] font-medium',
                      skillFilter === choice
                        ? 'border-accent bg-accent text-on-accent'
                        : 'border-line bg-panel text-ink-muted hover:text-ink',
                    )}
                  >
                    {choice === ''
                      ? 'All'
                      : choice === 'teach'
                        ? 'I can teach'
                        : 'I want to learn'}
                  </button>
                ))}
              </div>

              {skillsQuery.isLoading ? (
                <p className="text-[14px] text-ink-muted">Loading skill listings…</p>
              ) : skillsQuery.isError ? (
                <ErrorPanel
                  message="Could not load skill exchange entries."
                  onRetry={() => {
                    void skillsQuery.refetch();
                  }}
                />
              ) : skills.length === 0 ? (
                <EmptyState
                  icon={<Repeat2 className="h-5 w-5" aria-hidden="true" />}
                  title="No skill listings yet"
                  description="Add a topic you can teach or want to practice with peers."
                />
              ) : (
                <div className="space-y-2.5">
                  {skills.map((entry) => (
                    <Card key={entry.id}>
                      <CardContent className="flex flex-wrap items-start justify-between gap-3 p-4">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-full border border-accent/40 bg-accent/10 px-2.5 py-0.5 text-[11px] font-medium text-ink">
                              {entry.kind === 'teach' ? 'Can teach' : 'Wants to learn'}
                            </span>
                            <span className="text-[15px] font-semibold text-ink">
                              {entry.topicLabel}
                            </span>
                            <span className="rounded-full border border-line bg-panel-alt px-2 py-0.5 text-[11px] capitalize text-ink-muted">
                              {entry.level}
                            </span>
                          </div>
                          {entry.displayName && (
                            <p className="text-[12px] text-ink-muted">
                              By {entry.displayName}
                            </p>
                          )}
                          {entry.note && (
                            <p className="text-[13px] text-ink-muted">{entry.note}</p>
                          )}
                        </div>
                        {currentUserId && entry.userId === currentUserId && (
                          <Button
                            type="button"
                            variant="tertiary"
                            size="sm"
                            aria-label={`Delete ${entry.topicLabel} entry`}
                            onClick={() => {
                              void handleDeleteSkill(entry.id);
                            }}
                            className="text-err hover:text-err"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        )}
                      </CardContent>
                    </Card>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </AppShell>
  );
}
