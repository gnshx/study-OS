'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  KeyRound,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useState, type FormEvent } from 'react';
import {
  ApiStatusBadge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ErrorPanel,
  ScopePill,
  ThemeToggle,
} from '@/components/ui';
import { ApiError } from '@/lib/api-client';
import {
  CURRENT_TERMS_VERSION,
  SESSION_QUERY_KEYS,
  bootstrapSession,
  exchangeOidcCode,
  getAuthMode,
  requestDevToken,
  startOidcAuth,
} from '@/lib/session';

interface FieldErrors {
  email?: string;
  displayName?: string;
  identityToken?: string;
  adultAttested?: string;
  termsAccepted?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function AuthClient() {
  const router = useRouter();
  const queryClient = useQueryClient();

  const emailId = useId();
  const emailHelpId = useId();
  const emailErrorId = useId();
  const nameId = useId();
  const nameErrorId = useId();
  const tokenId = useId();
  const tokenHelpId = useId();
  const tokenErrorId = useId();
  const adultId = useId();
  const adultErrorId = useId();
  const termsId = useId();
  const termsErrorId = useId();
  const errorSummaryId = useId();

  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [identityToken, setIdentityToken] = useState('');
  const [oidcCallback, setOidcCallback] = useState<{ code: string; state: string } | null>(null);
  const [oidcStarting, setOidcStarting] = useState(false);
  const [oidcConfigMessage, setOidcConfigMessage] = useState<string | null>(null);
  const [adultAttested, setAdultAttested] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<{
    message: string;
    requestId?: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const authModeQuery = useQuery({
    queryKey: SESSION_QUERY_KEYS.authMode,
    queryFn: ({ signal }) => getAuthMode(signal),
    retry: false,
  });

  const authMode = authModeQuery.data?.authMode;

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code')?.trim();
    const state = params.get('state')?.trim();
    const oauthError = params.get('error')?.trim();

    if (oauthError) {
      setSubmitError({
        message: 'Identity provider returned an error during sign-in. Please try again.',
      });
      return;
    }

    if (code && state) {
      setOidcCallback({ code, state });
      // Remove one-time authorization code from the URL bar right away.
      window.history.replaceState(null, '', '/auth');
    }
  }, []);

  async function handleStartOidc(): Promise<void> {
    setSubmitError(null);
    setOidcConfigMessage(null);
    setOidcStarting(true);
    try {
      const start = await startOidcAuth('web');
      window.location.assign(start.authorizationUrl);
    } catch (error) {
      if (error instanceof ApiError && error.status === 501) {
        setOidcConfigMessage(
          'Single Sign-On is not configured in this environment yet. Set OIDC_ISSUER, OIDC_AUDIENCE, OIDC_JWKS_URI, OIDC_CLIENT_ID, and OIDC_REDIRECT_URI on the API server.',
        );
      } else if (error instanceof ApiError) {
        setSubmitError({
          message: error.message,
          requestId: error.requestId !== 'client' ? error.requestId : undefined,
        });
      } else {
        setSubmitError({
          message:
            error instanceof Error
              ? error.message
              : 'Could not start Single Sign-On right now.',
        });
      }
    } finally {
      setOidcStarting(false);
    }
  }

  function validateField(field: keyof FieldErrors): string | undefined {
    if (field === 'email' && authMode === 'dev_fixture') {
      const trimmed = email.trim();
      if (trimmed.length === 0) {
        return 'Email address is required.';
      }
      if (!EMAIL_RE.test(trimmed)) {
        return 'Enter a valid email address.';
      }
    }
    if (field === 'displayName' && authMode === 'dev_fixture') {
      if (displayName.trim().length > 80) {
        return 'Display name must be 80 characters or fewer.';
      }
    }
    if (field === 'identityToken' && authMode === 'oidc' && !oidcCallback) {
      if (identityToken.trim().length === 0) {
        return 'Use SSO above, or paste an OIDC identity token in the advanced section.';
      }
    }
    if (field === 'adultAttested' && !adultAttested) {
      return 'You must confirm that you are 18 years of age or older.';
    }
    if (field === 'termsAccepted' && !termsAccepted) {
      return `You must accept the StudyOS Terms of Service (${CURRENT_TERMS_VERSION}).`;
    }
    return undefined;
  }

  function validateAll(): FieldErrors {
    const next: FieldErrors = {};
    const fields: Array<keyof FieldErrors> =
      authMode === 'dev_fixture'
        ? ['email', 'displayName', 'adultAttested', 'termsAccepted']
        : oidcCallback
          ? ['adultAttested', 'termsAccepted']
          : ['identityToken', 'adultAttested', 'termsAccepted'];

    for (const field of fields) {
      const message = validateField(field);
      if (message) {
        next[field] = message;
      }
    }
    return next;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!authMode) {
      return;
    }

    setSubmitError(null);
    const nextErrors = validateAll();
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      return;
    }

    setSubmitting(true);
    try {
      let bootstrap;
      if (authMode === 'oidc' && oidcCallback) {
        bootstrap = await exchangeOidcCode({
          code: oidcCallback.code,
          state: oidcCallback.state,
          adultAttested: true,
          termsAccepted: true,
          termsVersion: CURRENT_TERMS_VERSION,
        });
        setOidcCallback(null);
      } else {
        let tokenToBootstrap: string;
        if (authMode === 'dev_fixture') {
          const trimmedName = displayName.trim();
          const devToken = await requestDevToken({
            email: email.trim(),
            displayName: trimmedName.length > 0 ? trimmedName : undefined,
          });
          tokenToBootstrap = devToken.identityToken;
        } else {
          tokenToBootstrap = identityToken.trim();
        }

        bootstrap = await bootstrapSession({
          identityToken: tokenToBootstrap,
          adultAttested: true,
          termsVersion: CURRENT_TERMS_VERSION,
        });
      }

      await queryClient.cancelQueries();
      queryClient.clear();
      router.push(bootstrap.onboardingRequired ? '/onboarding' : '/home');
    } catch (error) {
      if (error instanceof ApiError) {
        setSubmitError({
          message: error.message,
          requestId: error.requestId !== 'client' ? error.requestId : undefined,
        });
      } else {
        setSubmitError({
          message:
            error instanceof Error
              ? error.message
              : 'Unable to complete sign-in. Please try again.',
        });
      }
    } finally {
      setIdentityToken('');
      setSubmitting(false);
    }
  }

  const errorEntries = Object.entries(errors).filter(
    (entry): entry is [keyof FieldErrors, string] => typeof entry[1] === 'string',
  );

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      <header className="border-b border-line bg-canvas">
        <div className="mx-auto flex w-full max-w-[1280px] items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-4">
            <Link
              href="/"
              className="text-[16px] leading-[24px] font-semibold tracking-tight text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              StudyOS
            </Link>
            <Link
              href="/"
              className="hidden items-center gap-1.5 text-[14px] leading-[20px] text-ink-muted hover:text-ink sm:inline-flex"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Overview</span>
            </Link>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <ApiStatusBadge className="hidden sm:inline-flex" />
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main
        id="main-content"
        className="mx-auto flex w-full max-w-[560px] flex-1 flex-col justify-center px-4 py-12 sm:px-6"
      >
        <div className="mb-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-[28px] leading-[36px] font-semibold tracking-tight text-ink">
              Sign in to StudyOS
            </h1>
            <ScopePill scope="personal" />
          </div>
          <p className="mt-2 text-[14px] leading-[22px] text-ink-muted">
            StudyOS is for adults (18+). Your notes, goals, and profile start
            private and stay visible only to you unless you opt in to sharing.
          </p>
        </div>

        {authModeQuery.isPending && (
          <Card aria-busy="true" aria-label="Loading sign-in configuration">
            <CardHeader>
              <div className="h-5 w-40 animate-pulse rounded bg-panel-alt" />
              <div className="mt-2 h-4 w-full animate-pulse rounded bg-panel-alt" />
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="h-10 w-full animate-pulse rounded bg-panel-alt" />
              <div className="h-10 w-full animate-pulse rounded bg-panel-alt" />
              <div className="h-11 w-full animate-pulse rounded bg-panel-alt" />
            </CardContent>
          </Card>
        )}

        {authModeQuery.isError && (
          <ErrorPanel
            title="Could not reach authentication service"
            message={
              authModeQuery.error instanceof ApiError
                ? authModeQuery.error.message
                : 'Unable to determine authentication mode right now.'
            }
            requestId={
              authModeQuery.error instanceof ApiError
                ? authModeQuery.error.requestId
                : undefined
            }
            onRetry={() => {
              void authModeQuery.refetch();
            }}
            retryLabel="Retry connection"
          />
        )}

        {authModeQuery.isSuccess && authMode && (
          <Card>
            <CardHeader>
              {authMode === 'dev_fixture' ? (
                <div
                  role="note"
                  className="rounded-[var(--radius-sm)] border border-warn/50 bg-panel-alt p-3.5 text-ink"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle
                      className="mt-0.5 h-4 w-4 shrink-0 text-warn"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 text-[13px] leading-[19px]">
                      <p className="font-semibold text-warn">
                        LOCAL DEV ONLY — Fixture sign-in
                      </p>
                      <p className="mt-0.5 text-ink-muted">
                        This environment uses local fixture authentication via{' '}
                        <span className="font-code text-ink">
                          /api/v1/auth/dev-token
                        </span>
                        . It is strictly for development and testing and must not
                        be used in production.
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-[var(--radius-sm)] border border-line bg-panel-alt p-3.5 text-ink">
                  <div className="flex items-start gap-2.5">
                    <KeyRound
                      className="mt-0.5 h-4 w-4 shrink-0 text-accent"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 text-[13px] leading-[19px]">
                      <p className="font-semibold text-ink">
                        Managed OIDC authentication
                      </p>
                      <p className="mt-0.5 text-ink-muted">
                        StudyOS does not collect or store passwords. Sign in via
                        your configured OIDC provider using Authorization Code +
                        PKCE.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              <CardTitle className="mt-4 text-[20px] leading-[28px]">
                {authMode === 'dev_fixture'
                  ? 'Continue with a local test account'
                  : 'Bootstrap session with identity token'}
              </CardTitle>
              <CardDescription>
                Both adult-only attestation and terms acceptance are required
                before creating a session cookie.
              </CardDescription>
            </CardHeader>

            <CardContent>
              <form onSubmit={handleSubmit} noValidate className="space-y-5">
                {errorEntries.length > 0 && (
                  <div
                    id={errorSummaryId}
                    role="alert"
                    className="rounded-[var(--radius-sm)] border border-err/50 bg-panel-alt p-3.5 text-[14px] leading-[20px] text-ink"
                  >
                    <p className="font-semibold text-err">
                      Please fix the following before continuing:
                    </p>
                    <ul className="mt-1.5 list-disc space-y-1 pl-5 text-ink-muted">
                      {errorEntries.map(([field, message]) => (
                        <li key={field}>{message}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {authMode === 'dev_fixture' ? (
                  <>
                    <div>
                      <label
                        htmlFor={emailId}
                        className="block text-[14px] leading-[20px] font-medium text-ink"
                      >
                        Email address <span className="text-err">*</span>
                      </label>
                      <p
                        id={emailHelpId}
                        className="mt-1 text-[12px] leading-[16px] text-ink-muted"
                      >
                        Local fixture example: dev@studyos.local
                      </p>
                      <input
                        id={emailId}
                        name="email"
                        type="email"
                        autoComplete="email"
                        maxLength={254}
                        required
                        value={email}
                        onChange={(event) => {
                          setEmail(event.target.value);
                          if (errors.email) {
                            setErrors((prev) => ({ ...prev, email: undefined }));
                          }
                        }}
                        onBlur={() => {
                          const msg = validateField('email');
                          setErrors((prev) => ({ ...prev, email: msg }));
                        }}
                        aria-invalid={Boolean(errors.email)}
                        aria-describedby={
                          errors.email ? `${emailHelpId} ${emailErrorId}` : emailHelpId
                        }
                        placeholder="dev@studyos.local"
                        className="mt-1.5 min-h-11 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      />
                      {errors.email && (
                        <p
                          id={emailErrorId}
                          className="mt-1.5 text-[12px] leading-[16px] font-medium text-err"
                        >
                          {errors.email}
                        </p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor={nameId}
                        className="block text-[14px] leading-[20px] font-medium text-ink"
                      >
                        Display name (optional)
                      </label>
                      <input
                        id={nameId}
                        name="displayName"
                        type="text"
                        autoComplete="name"
                        maxLength={80}
                        value={displayName}
                        onChange={(event) => {
                          setDisplayName(event.target.value);
                          if (errors.displayName) {
                            setErrors((prev) => ({
                              ...prev,
                              displayName: undefined,
                            }));
                          }
                        }}
                        onBlur={() => {
                          const msg = validateField('displayName');
                          setErrors((prev) => ({ ...prev, displayName: msg }));
                        }}
                        aria-invalid={Boolean(errors.displayName)}
                        aria-describedby={errors.displayName ? nameErrorId : undefined}
                        className="mt-1.5 min-h-11 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 text-[14px] leading-[20px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      />
                      {errors.displayName && (
                        <p
                          id={nameErrorId}
                          className="mt-1.5 text-[12px] leading-[16px] font-medium text-err"
                        >
                          {errors.displayName}
                        </p>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="space-y-4">
                    {oidcCallback ? (
                      <div
                        role="status"
                        className="rounded-[var(--radius-sm)] border border-ok/45 bg-panel-alt p-3.5 text-[13px] leading-[19px] text-ink"
                      >
                        <p className="font-semibold text-ok">
                          Identity provider verification complete
                        </p>
                        <p className="mt-1 text-ink-muted">
                          Confirm you are 18+ and accept the Terms below to
                          finish signing in and create your session cookie.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <Button
                          type="button"
                          variant="primary"
                          size="lg"
                          loading={oidcStarting}
                          onClick={() => {
                            void handleStartOidc();
                          }}
                          className="w-full"
                        >
                          <KeyRound className="h-4 w-4" aria-hidden="true" />
                          <span>Continue with SSO / Google / University</span>
                        </Button>
                        {oidcConfigMessage && (
                          <div
                            role="alert"
                            className="rounded-[var(--radius-sm)] border border-warn/50 bg-panel-alt p-3.5 text-[13px] leading-[19px] text-ink"
                          >
                            <p className="font-semibold text-warn">
                              OIDC provider not configured
                            </p>
                            <p className="mt-1 text-ink-muted">
                              {oidcConfigMessage}
                            </p>
                          </div>
                        )}
                        <Button
                          type="button"
                          variant="tertiary"
                          size="sm"
                          onClick={() => {
                            void authModeQuery.refetch();
                          }}
                        >
                          Re-check provider availability
                        </Button>
                      </div>
                    )}

                    {!oidcCallback && (
                      <details className="rounded-[var(--radius-sm)] border border-line bg-panel-alt p-3.5">
                        <summary className="cursor-pointer text-[13px] font-medium text-ink">
                          Advanced: paste ID token (testing only)
                        </summary>
                        <div className="mt-3">
                          <label
                            htmlFor={tokenId}
                            className="block text-[13px] leading-[18px] font-medium text-ink"
                          >
                            OIDC identity token
                          </label>
                          <p
                            id={tokenHelpId}
                            className="mt-1 text-[12px] leading-[16px] text-ink-muted"
                          >
                            Submitted directly over HTTPS to{' '}
                            <span className="font-code text-ink">
                              /api/v1/auth/bootstrap
                            </span>{' '}
                            and exchanged for an HTTP-only session cookie. Never
                            stored in browser storage.
                          </p>
                          <textarea
                            id={tokenId}
                            name="identityToken"
                            rows={4}
                            autoComplete="off"
                            spellCheck={false}
                            autoCorrect="off"
                            autoCapitalize="off"
                            value={identityToken}
                            onChange={(event) => {
                              setIdentityToken(event.target.value);
                              if (errors.identityToken) {
                                setErrors((prev) => ({
                                  ...prev,
                                  identityToken: undefined,
                                }));
                              }
                            }}
                            onBlur={() => {
                              const msg = validateField('identityToken');
                              setErrors((prev) => ({ ...prev, identityToken: msg }));
                            }}
                            aria-invalid={Boolean(errors.identityToken)}
                            aria-describedby={
                              errors.identityToken
                                ? `${tokenHelpId} ${tokenErrorId}`
                                : tokenHelpId
                            }
                            className="mt-1.5 w-full rounded-[var(--radius-sm)] border border-line bg-canvas px-3 py-2 font-code text-[12px] leading-[18px] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                          />
                          {errors.identityToken && (
                            <p
                              id={tokenErrorId}
                              className="mt-1.5 text-[12px] leading-[16px] font-medium text-err"
                            >
                              {errors.identityToken}
                            </p>
                          )}
                        </div>
                      </details>
                    )}
                  </div>
                )}

                <fieldset className="space-y-3 rounded-[var(--radius-sm)] border border-line bg-panel-alt p-4">
                  <legend className="px-1 text-[13px] leading-[18px] font-semibold text-ink">
                    Required attestations
                  </legend>

                  <div>
                    <label
                      htmlFor={adultId}
                      className="flex min-h-[28px] cursor-pointer items-start gap-3 text-[14px] leading-[20px] text-ink"
                    >
                      <input
                        id={adultId}
                        type="checkbox"
                        checked={adultAttested}
                        onChange={(event) => {
                          setAdultAttested(event.target.checked);
                          if (event.target.checked) {
                            setErrors((prev) => ({
                              ...prev,
                              adultAttested: undefined,
                            }));
                          }
                        }}
                        aria-invalid={Boolean(errors.adultAttested)}
                        aria-describedby={
                          errors.adultAttested ? adultErrorId : undefined
                        }
                        className="mt-0.5 h-4 w-4 shrink-0 rounded border-line accent-[var(--color-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      />
                      <span>I confirm that I am 18 years of age or older.</span>
                    </label>
                    {errors.adultAttested && (
                      <p
                        id={adultErrorId}
                        className="mt-1.5 pl-7 text-[12px] leading-[16px] font-medium text-err"
                      >
                        {errors.adultAttested}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor={termsId}
                      className="flex min-h-[28px] cursor-pointer items-start gap-3 text-[14px] leading-[20px] text-ink"
                    >
                      <input
                        id={termsId}
                        type="checkbox"
                        checked={termsAccepted}
                        onChange={(event) => {
                          setTermsAccepted(event.target.checked);
                          if (event.target.checked) {
                            setErrors((prev) => ({
                              ...prev,
                              termsAccepted: undefined,
                            }));
                          }
                        }}
                        aria-invalid={Boolean(errors.termsAccepted)}
                        aria-describedby={
                          errors.termsAccepted ? termsErrorId : undefined
                        }
                        className="mt-0.5 h-4 w-4 shrink-0 rounded border-line accent-[var(--color-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      />
                      <span>
                        I accept the StudyOS Terms of Service (version{' '}
                        <span className="font-code text-[12px]">
                          {CURRENT_TERMS_VERSION}
                        </span>
                        ) and privacy baseline.
                      </span>
                    </label>
                    {errors.termsAccepted && (
                      <p
                        id={termsErrorId}
                        className="mt-1.5 pl-7 text-[12px] leading-[16px] font-medium text-err"
                      >
                        {errors.termsAccepted}
                      </p>
                    )}

                    <details className="mt-2.5 pl-7 text-[12px] leading-[18px] text-ink-muted">
                      <summary className="cursor-pointer font-medium text-ink hover:underline">
                        Summary of Terms ({CURRENT_TERMS_VERSION})
                      </summary>
                      <ul className="mt-1.5 list-disc space-y-1 pl-4">
                        <li>Adult learners only (18+).</li>
                        <li>
                          Profiles, goals, notes, and uploaded files are private
                          until you explicitly opt in or share them.
                        </li>
                        <li>
                          No advertising placements, no dark patterns, and full
                          export or immediate-disable deletion controls in
                          Settings.
                        </li>
                      </ul>
                    </details>
                  </div>
                </fieldset>

                {submitError && (
                  <ErrorPanel
                    title="Sign-in failed"
                    message={submitError.message}
                    requestId={submitError.requestId}
                  />
                )}

                <Button
                  type="submit"
                  variant={authMode === 'oidc' && !oidcCallback ? 'secondary' : 'primary'}
                  size="lg"
                  loading={submitting}
                  className="w-full"
                >
                  <span>
                    {authMode === 'dev_fixture'
                      ? 'Continue to StudyOS'
                      : oidcCallback
                        ? 'Complete SSO sign-in'
                        : 'Verify pasted token and continue'}
                  </span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>

                <p className="flex items-center gap-1.5 text-[12px] leading-[16px] text-ink-muted">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-ok" aria-hidden="true" />
                  <span>
                    Protected by HTTP-only session cookies and{' '}
                    <span className="font-code text-ink">X-CSRF-Token</span>{' '}
                    verification.
                  </span>
                </p>
              </form>
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  );
}
