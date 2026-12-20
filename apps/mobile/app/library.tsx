import { useEffect, useState } from "react";
import { ScrollView } from "react-native";
import { Screen, Card, StatusBanner } from "../src/components/ui";
import { mobileApi, ResourceSummary } from "../src/lib/api";

export default function LibraryScreen() {
  const [items, setItems] = useState<ResourceSummary[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    mobileApi
      .listResources()
      .then((res) => setItems(res.items))
      .catch((err: Error) => setError(err.message));
  }, []);

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ gap: 12 }}>
        {error ? <StatusBanner tone="warn" text={error} /> : null}
        {items.map((r) => (
          <Card key={r.id} title={r.title} subtitle={`${r.scope} · ${r.lifecycle}`} />
        ))}
        {items.length === 0 ? (
          <StatusBanner text="Upload PDFs on the web app to read and cite them across devices." />
        ) : null}
      </ScrollView>
    </Screen>
  );
}
