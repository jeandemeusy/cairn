import type { NextConfig } from 'next';

const production = process.env.NODE_ENV === 'production';

/**
 * Headers every response carries. The Content-Security-Policy is not among
 * them: it needs a fresh nonce per request, so `proxy.ts` sets it.
 */
const SECURITY_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  // Only once served over HTTPS for good: a browser that saw it keeps to
  // HTTPS for this host for six months.
  ...(production
    ? [
        {
          key: 'Strict-Transport-Security',
          value: 'max-age=15552000; includeSubDomains',
        },
      ]
    : []),
];

/**
 * Nothing may frame this app, except the embed route, which `proxy.ts` lets the
 * configured origins frame (`frame-ancestors`). Every route but that one is
 * sent with `X-Frame-Options: DENY`, for the browsers that read it before the
 * Content-Security-Policy.
 */
const NOT_FRAMEABLE = [{ key: 'X-Frame-Options', value: 'DENY' }];

const nextConfig: NextConfig = {
  // Emits .next/standalone with a self-contained server and only the traced
  // dependencies, which is what the container image ships.
  // The package derivation enables standalone output for the container. The
  // development shell keeps ordinary output because its dependencies are
  // symlinks into the read-only Nix store, which Next's standalone tracer
  // cannot copy safely.
  output: process.env.NEXT_STANDALONE === '1' ? 'standalone' : undefined,

  // Auto-memoises client components, so a re-render caused by one widget's state
  // does not reconcile every chart and table on the page. The repo already lints
  // `react/react-compiler` as an error, so the code was written to be eligible.
  reactCompiler: true,

  // The sidebar's controls sit in the bottom-left corner, where the dev
  // indicator would cover them.
  devIndicators: { position: 'bottom-right' },

  // Where pages used to be; old links and bookmarks still land.
  async redirects() {
    return [
      { source: '/lineage', destination: '/settings/lineage', permanent: true },
      // No longer a page: the one under it that everyone may read.
      {
        source: '/settings',
        destination: '/settings/lineage',
        permanent: false,
      },
      {
        source: '/settings/tokens',
        destination: '/connect/tokens',
        permanent: true,
      },
    ];
  },

  async headers() {
    return [
      { source: '/:path*', headers: SECURITY_HEADERS },
      { source: '/((?!embed(?:/|$)).*)', headers: NOT_FRAMEABLE },
    ];
  },
};

export default nextConfig;
