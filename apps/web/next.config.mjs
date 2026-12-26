import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Fixed at build time. The browser only ever talks to this app; /api is passed on to the API server.
const api = process.env.API_INTERNAL_URL || 'http://127.0.0.1:4000';
const dev = process.env.NODE_ENV === 'development';
const csp = ["default-src 'self'", `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`, "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self' data:", `connect-src 'self'${dev ? ' ws:' : ''}`, "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'"].join('; ');

export default {
  poweredByHeader: false,
  // Self-contained output is only needed for the Docker image.
  output: process.env.BUILD_STANDALONE ? 'standalone' : undefined,
  outputFileTracingRoot: join(dirname(fileURLToPath(import.meta.url)), '../..'),
  async rewrites() { return [{ source: '/api/:path*', destination: `${api}/api/:path*` }]; },
  async headers() {
    return [{ source: '/:path*', headers: [
      { key: 'Content-Security-Policy', value: csp }, { key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'same-origin' },
      // The Docker setup is always served over HTTPS, so browsers are told never to use anything else.
      ...(process.env.BUILD_STANDALONE ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }] : []),
      { key: 'Permissions-Policy', value: 'geolocation=(self), camera=(), microphone=()' },
    ] }];
  },
};
