/**
 * Where the user is, from the browser's Geolocation API.
 *
 * A fix is taken when JARVIS is powered on, and taken again — fresh, not from
 * the cache — whenever a question is about the weather or somewhere nearby,
 * because those are the answers a stale position gets wrong. Every turn then
 * carries the last known coordinates to the model as a short context line, so
 * "is it going to rain" or "a pharmacy near me" needs no follow-up question.
 *
 * Geolocation only works in a secure context: http://localhost is fine, a LAN
 * address over plain http is not. A refusal or a timeout is never an error the
 * user has to see — the turn simply goes out without a location.
 */

export type Fix = {
  lat: number
  lon: number
  /** Radius of uncertainty, in metres. */
  accuracy: number
  /** When the fix was taken (ms since epoch). */
  at: number
}

/** Questions where a fresh position changes the answer. Portuguese and English. */
const NEEDS_LOCATION =
  /\b(?:clima|tempo|temperatura|previs[aã]o|chuva|chover|chovendo|frio|calor|umidade|vento|sol|nublado|perto|pr[oó]xim[oa]s?|redondeza|arredores|ao redor|por aqui|onde (?:eu )?estou|minha localiza[cç][aã]o|meu endere[cç]o|como (?:eu )?chego|rota|dist[aâ]ncia|restaurantes?|farm[aá]cias?|mercados?|supermercados?|padarias?|postos?|hospita(?:l|is)|caf[eé]s?|bares?|lojas?|weather|forecast|rain|temperature|near|nearby|nearest|closest|around here|where am i)\b/i

/** How long a cached fix is good for when nothing about the question needs a fresh one. */
const CACHE_MS = 10 * 60_000
/** Longest a turn will wait for a fix before going out without one. */
const WAIT_MS = 4000

let last: Fix | null = null
let pending: Promise<Fix | null> | null = null
let denied = false

const supported = () => typeof navigator !== 'undefined' && 'geolocation' in navigator

function locate(maxAge: number): Promise<Fix | null> {
  if (!supported() || denied) return Promise.resolve(last)
  if (pending) return pending
  pending = new Promise<Fix | null>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        last = {
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          at: pos.timestamp || Date.now(),
        }
        resolve(last)
      },
      (err) => {
        // PERMISSION_DENIED is final for this page; asking again on every
        // turn would only repeat the refusal.
        if (err.code === err.PERMISSION_DENIED) denied = true
        console.warn('[jarvis] geolocation unavailable:', err.message)
        resolve(last)
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: maxAge },
    )
  }).finally(() => {
    pending = null
  })
  return pending
}

/** Called at power-on. Fire and forget: it also triggers the permission prompt. */
export function primeLocation(): void {
  void locate(CACHE_MS)
}

/** Resolves to `null` after `ms`, so a slow GPS never holds a turn up. */
const within = <T,>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))])

/**
 * The location to send with this turn: refreshed if the question is about the
 * weather or somewhere nearby, otherwise whatever is known.
 */
export async function locationFor(said: string): Promise<Fix | null> {
  const fresh = NEEDS_LOCATION.test(said)
  const old = !last || Date.now() - last.at > CACHE_MS
  if (fresh || old) {
    const fix = await within(locate(fresh ? 60_000 : CACHE_MS), WAIT_MS)
    return fix ?? last
  }
  return last
}

/** The context line appended to the user's message. Never shown on the HUD. */
export function describe(fix: Fix): string {
  const time = new Date(fix.at).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  })
  return (
    `[Contexto do sistema, não dito pelo usuário: localização atual do usuário pelo GPS do navegador — ` +
    `latitude ${fix.lat.toFixed(6)}, longitude ${fix.lon.toFixed(6)}, ` +
    `precisão de ±${Math.round(fix.accuracy)} m, obtida às ${time}.]`
  )
}
