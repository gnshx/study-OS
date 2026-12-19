import { createHash } from 'node:crypto';
import type { NextConfig } from 'next';
import { THEME_INIT_SCRIPT } from './src/lib/theme-script';

const isProduction = process.env.NODE_ENV === 'production';

function extractOrigin(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (parsed.username !== '' || parsed.password !== '') {
      return null;
    }
    if (isProduction && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function toWsOrigin(httpOrigin: string): string {
  const parsed = new URL(httpOrigin);
  parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  return parsed.origin;
}

const themeScriptHash = createHash('sha256')
  .update(THEME_INIT_SCRIPT, 'utf8')
  .digest('base64');

const connectSources = new Set<string>(["'self'"]);
const frameSources = new Set<string>(["'self'"]);

const configuredApiOrigin = extractOrigin(process.env.NEXT_PUBLIC_API_URL);
if (configuredApiOrigin) {
  connectSources.add(configuredApiOrigin);
  connectSources.add(toWsOrigin(configuredApiOrigin));
}

const configuredStorageOrigin = extractOrigin(process.env.NEXT_PUBLIC_STORAGE_ORIGIN);
if (configuredStorageOrigin) {
  connectSources.add(configuredStorageOrigin);
  frameSources.add(configuredStorageOrigin);
}

if (!isProduction) {
  for (const devOrigin of [
    'http://localhost:4000',
    'ws://localhost:4000',
    'http://127.0.0.1:4000',
    'ws://127.0.0.1:4000',
    'http://localhost:9000',
    'http://127.0.0.1:9000',
  ]) {
    connectSources.add(devOrigin);
  }
  frameSources.add('http://localhost:9000');
  frameSources.add('http://127.0.0.1:9000');
}

const scriptSrc = isProduction
  ? `'self' 'sha256-${themeScriptHash}'`
  : `'self' 'sha256-${themeScriptHash}' 'unsafe-eval'`;

const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src ${scriptSrc}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src ${Array.from(connectSources).join(' ')}`,
  `frame-src ${Array.from(frameSources).join(' ')}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: contentSecurityPolicy },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
  ...(isProduction
    ? [
        {
          key: 'Strict-Transport-Security',
          value: 'max-age=63072000; includeSubDomains',
        },
      ]
    : []),
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@studyos/contracts', '@studyos/design'],
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
