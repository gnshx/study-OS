import React, { useEffect, useState } from 'react';
import { Link } from 'expo-router';
import { Button, ScrollView } from 'react-native';
import { Card, Screen, StatusBanner } from '../../src/components/ui';
import {
  type FocusSession,
  type MissionSummary,
  type ResourceDetail,
  mobileApi,
} from '../../src/lib/endpoints';

function missionProgressLabel(mission: MissionSummary): string {
  if (mission.totalRequiredTasks <= 0) {
    return `${mission.scope} · ${mission.status}`;
  }
  const pct = Math.round((mission.completedRequiredTasks / mission.totalRequiredTasks) * 100);
  return `${mission.scope} · ${pct}% (${mission.completedRequiredTasks}/${mission.totalRequiredTasks})`;
}

export default function HomeScreen(): React.ReactElement {
  const [missions, setMissions] = useState<MissionSummary[]>([]);
  const [resources, setResources] = useState<ResourceDetail[]>([]);
  const [activeSession, setActiveSession] = useState<FocusSession | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      mobileApi.listMissions(),
      mobileApi.listResources(),
      mobileApi.listSessions(),
    ])
      .then(([m, r, s]) => {
        if (!active) return;
        setMissions(m.data.slice(0, 3));
        setResources(r.data.slice(0, 4));
        const current =
          s.data.find((item) => item.state === 'running' || item.state === 'paused') ?? null;
        setActiveSession(current);
        setError(null);
      })
      .catch((err: Error) => {
        if (!active) return;
        setError(err.message);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ gap: 12 }}>
        {error ? <StatusBanner tone="warn" text={`Offline or signed out: ${error}`} /> : null}
        <Card
          title={activeSession ? `Resume: ${activeSession.title}` : 'Start focused study'}
          subtitle={
            activeSession
              ? `${activeSession.state} · ${Math.round(activeSession.durationSeconds / 60)} min`
              : 'Jump into a synchronized 25-minute FocusOS session with an always-visible exit.'
          }
        >
          <Link href={activeSession ? `/focus/${activeSession.id}` : '/focus/new'} asChild>
            <Button title={activeSession ? 'Return to FocusOS' : 'Open FocusOS'} />
          </Link>
        </Card>
        <Card title="Active missions" subtitle={`${missions.length} loaded`}>
          {missions.length === 0 ? (
            <StatusBanner text="No active missions yet. Explore Missions to join or create one." />
          ) : (
            missions.map((m) => (
              <Card key={m.id} title={m.title} subtitle={missionProgressLabel(m)} />
            ))
          )}
        </Card>
        <Card title="Recent library items" subtitle={`${resources.length} loaded`}>
          <Link href="/library" asChild>
            <Button title="View library" />
          </Link>
        </Card>
        <Card title="StudyBuddy" subtitle="Ask your companion for a grounded study plan.">
          <Link href="/buddy" asChild>
            <Button title="Open StudyBuddy" />
          </Link>
        </Card>
      </ScrollView>
    </Screen>
  );
}
