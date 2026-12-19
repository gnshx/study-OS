import { describe, expect, it } from 'vitest';
import { createLogger, REDACTION_MASK, sanitizeString } from '../logger.js';

describe('createLogger', () => {
  it('emits structured JSON and deeply redacts sensitive keys case-insensitively', () => {
    const lines: string[] = [];
    const logger = createLogger('studyos-api', {
      level: 'debug',
      now: () => new Date('2026-12-19T09:00:00.000Z'),
      write: (line) => {
        lines.push(line);
      },
    });

    logger.info('request completed', {
      requestId: 'req_123',
      inputTokens: 120,
      promptVersion: 'v1',
      Authorization: 'Bearer super-secret',
      Cookie: 'session=abc',
      'Set-Cookie': 'studyos_session=xyz; HttpOnly',
      nested: {
        token: 'tok_1',
        SECRET: 'sec_1',
        Password: 'pw_1',
        signedUrl: 'https://s3.local/file.pdf?X-Amz-Signature=sig123',
        presignedUrl: 'https://s3.local/upload.pdf?X-Amz-Signature=sig456',
        uploadUrl: 'https://s3.local/upload.pdf?token=secret',
        readUrl: 'https://s3.local/read.pdf?token=secret',
        email: 'learner@example.edu',
        internalServiceToken: 'internal-secret',
        csrfToken: 'csrf-secret',
        identityToken: 'id-token-secret',
        body_text: 'private dm message',
        bodyText: 'another private message',
        rawPrompt: 'system prompt leak',
        prompt: 'user question leak',
        content: 'document text leak',
        excerpt: 'chunk excerpt leak',
        provider_token: 'push_tok',
        'X-Amz-Signature': 'raw-sig',
      },
      items: [{ Token: 'nested-array-token', safe: 'ok' }],
    });

    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(parsed.timestamp).toBe('2026-12-19T09:00:00.000Z');
    expect(parsed.level).toBe('info');
    expect(parsed.service).toBe('studyos-api');
    expect(parsed.requestId).toBe('req_123');
    expect(parsed.inputTokens).toBe(120);
    expect(parsed.promptVersion).toBe('v1');
    expect(parsed.Authorization).toBe(REDACTION_MASK);
    expect(parsed.Cookie).toBe(REDACTION_MASK);
    expect(parsed['Set-Cookie']).toBe(REDACTION_MASK);

    const nested = parsed.nested as Record<string, unknown>;
    for (const key of [
      'token',
      'SECRET',
      'Password',
      'signedUrl',
      'presignedUrl',
      'uploadUrl',
      'readUrl',
      'email',
      'internalServiceToken',
      'csrfToken',
      'identityToken',
      'body_text',
      'bodyText',
      'rawPrompt',
      'prompt',
      'content',
      'excerpt',
      'provider_token',
      'X-Amz-Signature',
    ]) {
      expect(nested[key]).toBe(REDACTION_MASK);
    }

    const items = parsed.items as Array<Record<string, unknown>>;
    expect(items[0]?.Token).toBe(REDACTION_MASK);
    expect(items[0]?.safe).toBe('ok');
  });

  it('strips query strings from URLs containing X-Amz-Signature', () => {
    const raw =
      'Fetch failed for https://minio.local/bucket/paper.pdf?X-Amz-Algorithm=AWS4&X-Amz-Signature=deadbeef&X-Amz-Expires=60';
    expect(sanitizeString(raw)).toBe(
      'Fetch failed for https://minio.local/bucket/paper.pdf',
    );

    const nonSigned = 'Docs at https://example.com/guide?page=2';
    expect(sanitizeString(nonSigned)).toBe(nonSigned);

    for (const urlWithSecret of [
      'https://example.com/cb?access_token=tok123',
      'https://example.com/api?api_key=key123',
      'https://example.com/hook?clientSecret=sec123',
      'https://s3.example.com/file.pdf?X-Amz-Credential=AKIA/2026',
    ]) {
      const stripped = urlWithSecret.slice(0, urlWithSecret.indexOf('?'));
      expect(sanitizeString(`Failed: ${urlWithSecret}`)).toBe(`Failed: ${stripped}`);
    }

    const lines: string[] = [];
    const logger = createLogger('worker', {
      write: (line) => lines.push(line),
    });
    logger.error('storage error', {
      downloadLocation:
        'https://s3.example.com/a/b.pdf?foo=bar&x-amz-signature=abc123#frag',
    });
    const parsed = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(parsed.downloadLocation).toBe('https://s3.example.com/a/b.pdf');
  });

  it('respects log level thresholds, child bindings, and circular references', () => {
    const lines: string[] = [];
    const logger = createLogger('api', {
      level: 'warn',
      write: (line) => lines.push(line),
    });

    const circular: Record<string, unknown> = { ok: true };
    circular.self = circular;

    logger.debug('ignored debug');
    logger.info('ignored info');
    logger.child({ requestId: 'r1', token: 'secret' }).warn('visible warn', { circular });

    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(parsed.level).toBe('warn');
    expect(parsed.requestId).toBe('r1');
    expect(parsed.token).toBe(REDACTION_MASK);
    expect((parsed.circular as Record<string, unknown>).self).toBe('[Circular]');
  });
});
