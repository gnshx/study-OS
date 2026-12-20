import { useEffect, useState } from "react";
import { Button } from "react-native";
import { useLocalSearchParams, router } from "expo-router";
import { Screen, Card, StatusBanner } from "../../src/components/ui";
import { mobileApi, FocusSessionSummary } from "../../src/lib/api";

export default function FocusSessionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [session, setSession] = useState<FocusSessionSummary | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!id || id === "new") return;
    mobileApi
      .getSession(id)
      .then(setSession)
      .catch((err: Error) => setNotice(err.message));
  }, [id]);

  async function handleStart() {
    try {
      const created = await mobileApi.createSession({
        title: "Focused Study Session",
        targetMinutes: 25,
      });
      setSession(created);
      setNotice("Focus session started.");
    } catch (err) {
      setNotice((err as Error).message);
    }
  }

  async function handleTransition(action: "pause" | "resume" | "end") {
    if (!session) return;
    try {
      const updated = await mobileApi.transitionSession(session.id, action);
      setSession(updated);
      setNotice(`Session ${action}d.`);
    } catch (err) {
      setNotice((err as Error).message);
    }
  }

  return (
    <Screen>
      {notice ? <StatusBanner text={notice} /> : null}
      <Card
        title={session?.title ?? "New FocusOS session"}
        subtitle={
          session
            ? `Status: ${session.status} · Target: ${session.targetMinutes} min`
            : "Always-exitable, server-calibrated study timer."
        }
      >
        {!session ? (
          <Button title="Start 25 min session" onPress={handleStart} />
        ) : (
          <>
            {session.status === "active" ? (
              <Button title="Pause" onPress={() => handleTransition("pause")} />
            ) : null}
            {session.status === "paused" ? (
              <Button title="Resume" onPress={() => handleTransition("resume")} />
            ) : null}
            {session.status !== "ended" ? (
              <Button title="End session" onPress={() => handleTransition("end")} />
            ) : null}
          </>
        )}
        <Button title="Exit Focus" onPress={() => router.back()} />
      </Card>
    </Screen>
  );
}
