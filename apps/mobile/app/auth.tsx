import React, { useCallback, useEffect, useState } from 'react';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useColorScheme,
} from 'react-native';
import {
  MobileApiError,
  clearSessionTokens,
  getStoredToken,
  setStoredCsrfToken,
  setStoredToken,
} from '../src/lib/api-client';
import {
  DEFAULT_TERMS_VERSION,
  type AuthMode,
  mobileApi,
} from '../src/lib/endpoints';
import { colors, radius, spacing } from '../src/theme';

function extractCallbackParams(url: string | null): { code: string; state: string } | null {
  if (!url) return null;
  try {
    const parsed = Linking.parse(url);
    const code = parsed.queryParams?.code;
    const state = parsed.queryParams?.state;
    if (typeof code === 'string' && code.length > 0 && typeof state === 'string' && state.length > 0) {
      return { code, state };
    }
  } catch {
    return null;
  }
  return null;
}

export default function AuthScreen(): React.ReactElement {
  const palette = useColorScheme() === 'dark' ? colors.dark : colors.light;
  const incomingUrl = Linking.useURL();

  const [authMode, setAuthMode] = useState<AuthMode | null>(null);
  const [loadingMode, setLoadingMode] = useState(true);
  const [hasSession, setHasSession] = useState(false);

  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [adultAttested, setAdultAttested] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [handledCode, setHandledCode] = useState<string | null>(null);

  const loadMode = useCallback(async () => {
    setLoadingMode(true);
    setError(null);
    try {
      const [modeRes, stored] = await Promise.all([
        mobileApi.getAuthMode(),
        getStoredToken(),
      ]);
      setAuthMode(modeRes.authMode);
      setHasSession(Boolean(stored));
    } catch (err) {
      setError(
        err instanceof Error
          ? `Could not reach auth server: ${err.message}`
          : 'Could not reach auth server.',
      );
      setAuthMode(null);
    } finally {
      setLoadingMode(false);
    }
  }, []);

  useEffect(() => {
    void loadMode();
  }, [loadMode]);

  useEffect(() => {
    const params = extractCallbackParams(incomingUrl);
    if (!params || handledCode === params.code) return;
    if (!adultAttested || !termsAccepted) {
      setNotice('Confirm 18+ eligibility and Terms acceptance, then finish OIDC sign-in.');
      return;
    }

    setHandledCode(params.code);
    setBusy(true);
    setError(null);
    setNotice('Completing OIDC sign-in...');

    mobileApi
      .oidcExchange({
        code: params.code,
        state: params.state,
        adultAttested: true,
        termsAccepted: true,
        termsVersion: DEFAULT_TERMS_VERSION,
      })
      .then(async (res) => {
        if (res.csrfToken) {
          await setStoredCsrfToken(res.csrfToken);
        }
        setNotice(null);
        router.replace('/(tabs)');
      })
      .catch((err) => {
        setNotice(null);
        if (err instanceof MobileApiError && (err.status === 501 || err.status === 404)) {
          setError('OIDC token exchange is not configured on this server yet.');
        } else {
          setError(err instanceof Error ? err.message : 'OIDC sign-in failed.');
        }
      })
      .finally(() => {
        setBusy(false);
      });
  }, [incomingUrl, handledCode, adultAttested, termsAccepted]);

  const handleDevSignIn = async () => {
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError('Enter a valid email address.');
      return;
    }
    if (!adultAttested || !termsAccepted) {
      setError('Confirm you are 18+ and accept the Terms of Service.');
      return;
    }

    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const tokenRes = await mobileApi.devToken({
        email: trimmedEmail,
        displayName: displayName.trim().length > 0 ? displayName.trim() : undefined,
      });
      await setStoredToken(tokenRes.identityToken);

      const bootRes = await mobileApi.bootstrap({
        identityToken: tokenRes.identityToken,
        adultAttested: true,
        termsVersion: DEFAULT_TERMS_VERSION,
      });
      if (bootRes.csrfToken) {
        await setStoredCsrfToken(bootRes.csrfToken);
      }
      setHasSession(true);
      router.replace('/(tabs)');
    } catch (err) {
      await clearSessionTokens();
      setError(err instanceof Error ? err.message : 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  };

  const handleOidcStart = async () => {
    if (!adultAttested || !termsAccepted) {
      setError('Confirm you are 18+ and accept the Terms of Service before continuing.');
      return;
    }

    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const startRes = await mobileApi.oidcStart('mobile');
      await Linking.openURL(startRes.authorizationUrl);
      setNotice('Complete sign-in in your browser to return to StudyOS.');
    } catch (err) {
      if (err instanceof MobileApiError && (err.status === 501 || err.status === 404)) {
        setError('OIDC sign-in is not configured on this server (missing issuer/client ID).');
      } else {
        setError(err instanceof Error ? err.message : 'Could not start OIDC sign-in.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    setError(null);
    try {
      await mobileApi.logout();
    } catch {
      // Clear local session even if the server is unreachable.
    } finally {
      await clearSessionTokens();
      setHasSession(false);
      setBusy(false);
      setNotice('Signed out.');
    }
  };

  return (
    <ScrollView contentContainerStyle={[styles.container, { backgroundColor: palette.bg }]}>
      <Text style={[styles.heading, { color: palette.text }]}>Sign in to StudyOS</Text>
      <Text style={[styles.sub, { color: palette.textMuted }]}>
        Adults 18+ only. Mode: {loadingMode ? 'checking...' : authMode ?? 'unavailable'}
      </Text>

      {error ? (
        <View style={[styles.alertBox, { backgroundColor: palette.surfaceMuted, borderColor: palette.danger }]}>
          <Text style={{ color: palette.danger, fontSize: 13 }}>{error}</Text>
        </View>
      ) : null}

      {notice ? (
        <View style={[styles.alertBox, { backgroundColor: palette.surfaceMuted, borderColor: palette.accent }]}>
          <Text style={{ color: palette.text, fontSize: 13 }}>{notice}</Text>
        </View>
      ) : null}

      {loadingMode ? (
        <View style={styles.centerRow}>
          <ActivityIndicator color={palette.accent} />
          <Text style={{ color: palette.textMuted, fontSize: 13 }}>Loading auth configuration...</Text>
        </View>
      ) : null}

      {!loadingMode && authMode === null ? (
        <Pressable
          style={[styles.secondaryBtn, { borderColor: palette.border, backgroundColor: palette.surface }]}
          onPress={() => void loadMode()}
        >
          <Text style={{ color: palette.accent, fontWeight: '600' }}>Retry connection</Text>
        </Pressable>
      ) : null}

      {!loadingMode && authMode !== null ? (
        <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          {authMode === 'dev_fixture' ? (
            <>
              <Text style={[styles.label, { color: palette.text }]}>Email</Text>
              <TextInput
                value={email}
                onChangeText={setEmail}
                placeholder="you@university.edu"
                placeholderTextColor={palette.textMuted}
                autoCapitalize="none"
                keyboardType="email-address"
                style={[styles.input, { borderColor: palette.border, color: palette.text, backgroundColor: palette.bg }]}
              />

              <Text style={[styles.label, { color: palette.text }]}>Display name (optional)</Text>
              <TextInput
                value={displayName}
                onChangeText={setDisplayName}
                placeholder="Your study name"
                placeholderTextColor={palette.textMuted}
                style={[styles.input, { borderColor: palette.border, color: palette.text, backgroundColor: palette.bg }]}
              />
            </>
          ) : (
            <Text style={{ color: palette.textMuted, fontSize: 13, lineHeight: 19 }}>
              Sign in securely with your university or personal OIDC provider. You will return
              automatically via studyos://auth/callback.
            </Text>
          )}

          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: adultAttested }}
            onPress={() => setAdultAttested((v) => !v)}
            style={[styles.checkRow, { borderColor: adultAttested ? palette.accent : palette.border }]}
          >
            <View
              style={[
                styles.checkBox,
                {
                  borderColor: adultAttested ? palette.accent : palette.textMuted,
                  backgroundColor: adultAttested ? palette.accent : 'transparent',
                },
              ]}
            >
              {adultAttested ? (
                <Text style={{ color: palette.accentText, fontSize: 11, fontWeight: '700' }}>✓</Text>
              ) : null}
            </View>
            <Text style={{ color: palette.text, fontSize: 13, flex: 1 }}>
              I confirm that I am 18 years or older.
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: termsAccepted }}
            onPress={() => setTermsAccepted((v) => !v)}
            style={[styles.checkRow, { borderColor: termsAccepted ? palette.accent : palette.border }]}
          >
            <View
              style={[
                styles.checkBox,
                {
                  borderColor: termsAccepted ? palette.accent : palette.textMuted,
                  backgroundColor: termsAccepted ? palette.accent : 'transparent',
                },
              ]}
            >
              {termsAccepted ? (
                <Text style={{ color: palette.accentText, fontSize: 11, fontWeight: '700' }}>✓</Text>
              ) : null}
            </View>
            <Text style={{ color: palette.text, fontSize: 13, flex: 1 }}>
              I accept the StudyOS Terms of Service ({DEFAULT_TERMS_VERSION}).
            </Text>
          </Pressable>

          {authMode === 'dev_fixture' ? (
            <Pressable
              disabled={busy}
              style={[styles.button, { backgroundColor: palette.accent, opacity: busy ? 0.6 : 1 }]}
              onPress={() => void handleDevSignIn()}
            >
              <Text style={{ color: palette.accentText, fontWeight: '600' }}>
                {busy ? 'Signing in...' : 'Sign in (dev fixture)'}
              </Text>
            </Pressable>
          ) : (
            <Pressable
              disabled={busy}
              style={[styles.button, { backgroundColor: palette.accent, opacity: busy ? 0.6 : 1 }]}
              onPress={() => void handleOidcStart()}
            >
              <Text style={{ color: palette.accentText, fontWeight: '600' }}>
                {busy ? 'Opening browser...' : 'Continue with SSO / OIDC'}
              </Text>
            </Pressable>
          )}
        </View>
      ) : null}

      <Pressable
        disabled={busy}
        style={[styles.secondaryBtn, { borderColor: palette.border, backgroundColor: palette.surface }]}
        onPress={() => void handleSignOut()}
      >
        <Text style={{ color: hasSession ? palette.danger : palette.text, fontWeight: '600' }}>
          {hasSession ? 'Sign out' : 'Clear local session'}
        </Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, padding: spacing.md, gap: spacing.md },
  heading: { fontSize: 22, fontWeight: '700' },
  sub: { fontSize: 13 },
  card: { borderWidth: 1, borderRadius: radius.md, padding: spacing.md, gap: spacing.sm },
  label: { fontSize: 13, fontWeight: '600' },
  input: { borderWidth: 1, borderRadius: radius.sm, padding: spacing.md, fontSize: 15 },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: radius.sm,
    padding: spacing.sm + 2,
  },
  checkBox: {
    width: 20,
    height: 20,
    borderWidth: 1.5,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  button: { borderRadius: radius.sm, padding: spacing.md, alignItems: 'center', marginTop: spacing.xs },
  secondaryBtn: { borderWidth: 1, borderRadius: radius.sm, padding: spacing.md, alignItems: 'center' },
  alertBox: { borderWidth: 1, borderRadius: radius.sm, padding: spacing.md },
  centerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
});
