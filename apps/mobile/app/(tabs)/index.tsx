import { useEffect, useState } from "react";
import { ScrollView, Button } from "react-native";
import { Link } from "expo-router";
import { Screen, Card, StatusBanner } from "../../src/components/ui";
import { mobileApi, MissionSummary, ResourceSummary } from "../../src/lib/api";

export default function HomeScreen() {
  const [missions, setMissions] = useState<MissionSummary[]>([]);
  const [resources, setResources] = useState<ResourceSummary[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([mobileApi.listMissions(), mobileApi.listResources()])
      .then(([m, r]) => {
        if (!active) return;
        setMissions(m.items.slice(0, 3));
        setResources(r.items.slice(0, 4));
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
          title="Start focused study"
          subtitle="Jump into a synchronized 25-minute FocusOS session with an always-visible exit."
        >
          <Link href="/focus/new" asChild>
            <Button title="Open FocusOS" />
          </Link>
        </Card>
        <Card title="Active missions" subtitle={`${missions.length} loaded`}>
          {missions.length === 0 ? (
            <StatusBanner text="No active missions yet. Explore Missions to join or create one." />
          ) : (
            missions.map((m) => (
              <Card key={m.id} title={m.title} subtitle={`${m.scope} · ${m.progressPct}%`} />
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
