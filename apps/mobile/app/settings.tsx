import { useState } from "react";
import { Button, TextInput } from "react-native";
import { Screen, Card, StatusBanner } from "../src/components/ui";
import { mobileApi } from "../src/lib/api";

export default function SettingsScreen() {
  const [pushToken, setPushToken] = useState("");
  const [status, setStatus] = useState<string | null>(null);

  async function handleRegisterPush() {
    try {
      await mobileApi.registerPushDevice(pushToken.trim(), "android");
      setStatus("Android push device registered (encrypted at rest on API).");
      setPushToken("");
    } catch (err) {
      setStatus((err as Error).message);
    }
  }

  return (
    <Screen>
      <Card
        title="Push notifications"
        subtitle="Quiet hours and category toggles configured in web Settings are enforced server-side."
      >
        <TextInput
          value={pushToken}
          onChangeText={setPushToken}
          placeholder="FCM / Expo push token"
          autoCapitalize="none"
          autoCorrect={false}
          style={{ borderWidth: 1, borderRadius: 8, padding: 12 }}
        />
        <Button
          title="Register Android device"
          disabled={!pushToken.trim()}
          onPress={handleRegisterPush}
        />
      </Card>
      {status ? <StatusBanner text={status} /> : null}
      <Card
        title="Privacy & data rights"
        subtitle="Manage account export, deletion requests, blocked users, and moderation appeals in web Settings."
      />
    </Screen>
  );
}
