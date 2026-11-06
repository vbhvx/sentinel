/** @type {import('next').NextConfig} */
const prod = process.env.NODE_ENV === 'production'
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ')

const config = {
  reactStrictMode: true,
  poweredByHeader: false,
  eslint: { ignoreDuringBuilds: true }, // linted separately with `npm run lint`
  serverExternalPackages: ['pg', '@node-rs/argon2', 'otpauth'],
  experimental: { serverActions: { bodySizeLimit: '2mb' } },
  async redirects() {
    return [
      { source: '/dashboard', destination: '/app', permanent: false },
      { source: '/settings', destination: '/app/settings', permanent: false },
      { source: '/settings/:path*', destination: '/app/settings/:path*', permanent: false },
    ]
  },
  async rewrites() {
    // POST /v1/portfolios/{id}/snapshots:csv (the colon is a custom-method suffix; the route folder cannot hold it portably)
    return [{ source: '/v1/portfolios/:id/snapshots\\:csv', destination: '/v1/portfolios/:id/snapshots-csv' }]
  },
  async headers() {
    const base = [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
      { key: 'X-Frame-Options', value: 'DENY' },
    ]
    if (prod) {
      base.push({ key: 'Content-Security-Policy', value: csp })
      base.push({ key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' })
    }
    return [{ source: '/(.*)', headers: base }]
  },
}
export default config
