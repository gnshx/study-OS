import { useEffect, useState } from "react";
import { ScrollView, Button, TextInput } from "react-native";
import { Screen, Card, StatusBanner } from "../src/components/ui";
import { mobileApi, BuddyProposal } from "../src/lib/api";

export default function BuddyScreen() {
  const [proposals, setProposals] = useState<BuddyProposal[]>([]);
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    mobileApi
      .listBuddyProposals()
      .then((res) => setProposals(res.items))
      .catch((err: Error) => setNotice(err.message));
  }, []);

  async function handleConfirm(id: string) {
    try {
      await mobileApi.confirmBuddyProposal(id);
      setNotice("Proposal confirmed.");
      setProposals((prev) => prev.filter((p) => p.id !== id));
    } catch (err) {
      setNotice((err as Error).message);
    }
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ gap: 12 }}>
        {notice ? <StatusBanner text={notice} /> : null}
        <Card
          title="StudyBuddy"
          subtitle="Permission-based companion. Every memory and scheduled action requires confirmation."
        >
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder="Quick study goal or question (ask full cited Q&A on web)"
            style={{ borderWidth: 1, borderRadius: 8, padding: 12 }}
          />
        </Card>
        {proposals.map((p) => (
          <Card key={p.id} title={p.kind} subtitle={p.summary}>
            <Button title="Confirm" onPress={() => handleConfirm(p.id)} />
          </Card>
        ))}
        {proposals.length === 0 ? (
          <StatusBanner text="No pending StudyBuddy proposals right now." />
        ) : null}
      </ScrollView>
    </Screen>
  );
}
