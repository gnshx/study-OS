import { useState } from "react";
import { Button, TextInput } from "react-native";
import { router } from "expo-router";
import { Screen, Card, StatusBanner } from "../src/components/ui";
import { mobileApi } from "../src/lib/api";
import { setStoredToken } from "../src/lib/api-client";

export default function AuthScreen() {
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSignIn() {
    setError(null);
    setLoading(true);
    try {
      await setStoredToken(token.trim());
      await mobileApi.bootstrapAuth();
      router.replace("/");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <Screen>
      <Card
        title="Sign in to StudyOS"
        subtitle="Paste an OIDC access token (or local dev fixture token) to bootstrap your 18+ account."
      >
        <TextInput
          value={token}
          onChangeText={setToken}
          placeholder="Bearer token"
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          style={{ borderWidth: 1, borderRadius: 8, padding: 12 }}
        />
        {error ? <StatusBanner tone="danger" text={error} /> : null}
        <Button
          title={loading ? "Signing in..." : "Continue"}
          disabled={loading || !token.trim()}
          onPress={handleSignIn}
        />
      </Card>
    </Screen>
  );
}
