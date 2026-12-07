/**
 * Keeps a phone's screen on while JARVIS is running.
 *
 * A phone that locks its screen suspends the page, and a suspended page has no
 * microphone — "Jarvis" stops working the moment the display dims. The Screen
 * Wake Lock API prevents that. The lock is dropped by the browser whenever the
 * tab is hidden, so it is taken again each time the page comes back.
 *
 * Only on touch devices: on a desktop, keeping the monitor awake is not
 * something anyone asked for.
 */

type Sentinel = { released: boolean; release(): Promise<void> }

let sentinel: Sentinel | null = null
let wanted = false

const touch = () =>
  typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches

async function take(): Promise<void> {
  const api = (navigator as Navigator & {
    wakeLock?: { request(type: 'screen'): Promise<Sentinel> }
  }).wakeLock
  if (!api || document.visibilityState !== 'visible') return
  if (sentinel && !sentinel.released) return
  try {
    sentinel = await api.request('screen')
  } catch (err) {
    console.warn('[jarvis] screen wake lock refused:', err)
  }
}

/** Call from the power-on click: some browsers want a user gesture. */
export function keepScreenOn(): void {
  if (wanted || !touch()) return
  wanted = true
  void take()
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void take()
  })
}
