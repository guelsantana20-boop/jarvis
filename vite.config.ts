import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'
import { bridgeRelay, mobileAccess } from './vite.mobile.ts'

const port = Number(process.env.PORT) || 5173

/**
 * Mobile mode (`npm run mobile`): HTTPS on the local network, gated by an
 * access key, with the bridge relayed through this server. See vite.mobile.ts.
 */
const mobileKey = process.env.JARVIS_MOBILE === '1' ? process.env.JARVIS_MOBILE_KEY?.trim() : ''
if (process.env.JARVIS_MOBILE === '1' && !mobileKey) {
  throw new Error('[jarvis] mobile mode needs JARVIS_MOBILE_KEY — start it with `npm run mobile`.')
}
const bridgePort = Number(process.env.JARVIS_BRIDGE_PORT ?? 8787)

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), ...(mobileKey ? [mobileAccess(mobileKey), basicSsl()] : [])],
  define: {
    // Tells config.ts to reach the bridge through this server's /bridge relay.
    'import.meta.env.VITE_BRIDGE_PROXY': JSON.stringify(mobileKey ? '1' : ''),
  },
  server: {
    // Honour PORT so a second instance can run alongside the first. The bridge
    // only accepts sockets from localhost:5173-5199, so stay inside that range
    // or set JARVIS_ALLOWED_ORIGINS to match.
    port,
    ...(mobileKey
      ? {
          // Every interface, so the phone can reach it. Safe only because the
          // access plugin refuses anything from the network without the key.
          host: true,
          allowedHosts: true,
          proxy: bridgeRelay(bridgePort, port),
        }
      : {}),
  },
  optimizeDeps: {
    // kokoro-js pulls in `phonemizer`, which carries espeak-ng as inline WASM.
    // Vite's dependency pre-bundler rewrites that initialisation and the
    // language table ends up empty — the symptom is
    // `Invalid language identifier: "en". Should be one of: .` at generate()
    // time, long after the model has loaded successfully. Serving these
    // untouched fixes it.
    exclude: ['kokoro-js', 'phonemizer', '@huggingface/transformers'],
  },
})
