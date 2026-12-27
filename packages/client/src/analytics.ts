/**
 * Privacy-conscious, cookie-free event telemetry for Waterful.
 * - Never sends playerId, nickname, roomCode, IP, or personal identifiers.
 * - Completely no-ops unless VITE_ANALYTICS_ENDPOINT is configured at build time.
 */
export type AnalyticsEventName =
  | 'landing_view'
  | 'play_solo'
  | 'online_hub_open'
  | 'room_created'
  | 'room_joined'
  | 'quick_match_join'
  | 'match_completed'
  | 'rematch_requested';

const ENDPOINT = (import.meta.env.VITE_ANALYTICS_ENDPOINT as string | undefined)?.trim() || '';

export function trackEvent(name: AnalyticsEventName, meta?: Record<string, string | number | boolean>): void {
  if (!ENDPOINT || typeof navigator === 'undefined') return;
  try {
    const payload = JSON.stringify({
      event: name,
      ts: Date.now(),
      path: typeof window !== 'undefined' && window.location.pathname.startsWith('/play/') ? '/play/' : '/',
      meta: meta ?? {},
    });
    if (typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([payload], { type: 'application/json' });
      navigator.sendBeacon(ENDPOINT, blob);
    }
  } catch {
    // Analytics must never interrupt gameplay
  }
}
