/**
 * Mobile access: the interface on a phone, the brain still on this computer.
 *
 * `npm run mobile` turns this on. A phone browser will only open the microphone,
 * the camera and the location API on an HTTPS page, and "localhost" on a phone
 * is the phone — so three things change:
 *
 *   1. The dev server speaks HTTPS (a self-signed certificate) and listens on
 *      the local network, not only on loopback.
 *
 *   2. The bridge is NOT exposed. It stays on 127.0.0.1, and the dev server
 *      relays `/bridge/*` and the `/bridge` WebSocket to it. The page talks to
 *      its own origin, so there is one address to reach and one certificate to
 *      accept.
 *
 *   3. Everything from a non-loopback address needs the access key. The bridge
 *      drives the agent, the browser and every MCP server on this machine, so
 *      "anyone on the café Wi-Fi who finds the port" is not an acceptable
 *      audience. The phone opens `https://<ip>:5173/?chave=<key>` once; the
 *      key is swapped for an HttpOnly cookie and the address bar is cleaned.
 *      Requests and socket upgrades without it are refused before they reach
 *      the dev server's files or the relay.
 *
 * Requests from this computer itself (loopback) need no key, so the desktop
 * browser keeps working exactly as before.
 */

import { timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import type { Plugin, ProxyOptions } from 'vite'

const COOKIE = 'jarvis_chave'
const QUERY = 'chave'
const YEAR = 60 * 60 * 24 * 365

const isLoopback = (addr: string | undefined) =>
  !!addr && (addr === '::1' || addr.startsWith('127.') || addr.startsWith('::ffff:127.'))

function same(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

function cookieOf(req: IncomingMessage): string | null {
  const raw = req.headers.cookie ?? ''
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === COOKIE) return decodeURIComponent(v.join('='))
  }
  return null
}

function authorised(req: IncomingMessage, key: string): boolean {
  if (isLoopback(req.socket.remoteAddress)) return true
  const c = cookieOf(req)
  return c !== null && same(c, key)
}

const DENIED = `<!doctype html><html lang="pt-BR"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>J.A.R.V.I.S.</title>
<body style="background:#02060b;color:#8fe9ff;font:16px/1.5 system-ui;padding:2rem">
<h1 style="font-weight:300;letter-spacing:.2em">ACESSO NEGADO</h1>
<p>Abra o endereço completo que aparece no terminal do computador, com
<code>?chave=…</code> no final. Depois disso este celular fica autorizado.</p>
</body></html>`

/** Gatekeeper for every HTTP request and WebSocket upgrade from the network. */
export function mobileAccess(key: string): Plugin {
  return {
    name: 'jarvis-mobile-access',
    configureServer(server) {
      // Added here, ahead of Vite's own middlewares — so a request without the
      // key never reaches the file server, the transform pipeline or the relay.
      server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
        const url = new URL(req.url ?? '/', 'https://x')
        const offered = url.searchParams.get(QUERY)
        if (offered !== null && same(offered, key)) {
          url.searchParams.delete(QUERY)
          res.writeHead(302, {
            'set-cookie': `${COOKIE}=${encodeURIComponent(key)}; Max-Age=${YEAR}; Path=/; HttpOnly; Secure; SameSite=Strict`,
            location: url.pathname + url.search,
            'cache-control': 'no-store',
          })
          return res.end()
        }
        if (authorised(req, key)) return next()
        res.writeHead(401, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
        res.end(DENIED)
      })

      // Upgrades bypass the middleware stack entirely, so they get their own
      // check — prepended, so it runs before the relay and HMR listeners. A
      // refused socket is destroyed and its URL blanked so neither of those
      // listeners recognises it either.
      server.httpServer?.prependListener('upgrade', (req: IncomingMessage, socket: Duplex) => {
        if (authorised(req, key)) return
        req.url = '/__jarvis_recusado'
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
        socket.destroy()
      })
    },
    transformIndexHtml(html) {
      // Blades frame the bridge's rendered pages. On the phone those come from
      // this origin (/bridge/page), so the frame policy has to admit it. The
      // frames stay sandboxed without allow-same-origin, so they still run as
      // an opaque origin and cannot reach the app.
      return html.replace('frame-src ', "frame-src 'self' ")
    },
  }
}

/**
 * The relay to the bridge. The bridge only trusts its local dev origins, so the
 * Origin header is rewritten to the one this dev server would have on the
 * desktop — which is safe only because the request was authorised above. The
 * public base tells the bridge which URL the phone must use to reach it, for
 * the image links inside pages it renders.
 */
export function bridgeRelay(bridgePort: number, devPort: number): Record<string, ProxyOptions> {
  const trusted = `http://localhost:${devPort}`
  const stamp = (proxyReq: { setHeader(k: string, v: string): void }, req: IncomingMessage) => {
    proxyReq.setHeader('origin', trusted)
    const host = req.headers.host ?? ''
    if (/^[a-z0-9.\-[\]:]+$/i.test(host)) {
      proxyReq.setHeader('x-jarvis-public-base', `https://${host}/bridge`)
    }
  }
  return {
    '/bridge': {
      target: `http://127.0.0.1:${bridgePort}`,
      changeOrigin: true,
      ws: true,
      rewrite: (p) => p.replace(/^\/bridge/, '') || '/',
      configure: (proxy) => {
        proxy.on('proxyReq', stamp)
        proxy.on('proxyReqWs', stamp)
      },
    },
  }
}
