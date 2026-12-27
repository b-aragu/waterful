/**
 * Simple per-client sliding window rate limiter to prevent message floods.
 */
export class RateLimiter {
  private buckets = new Map<string, number[]>();

  allow(key: string, maxRequests: number, windowMs = 1000): boolean {
    const now = Date.now();
    const cutoff = now - windowMs;
    let timestamps = this.buckets.get(key);
    if (!timestamps) {
      timestamps = [];
      this.buckets.set(key, timestamps);
    }
    // Prune expired entries
    while (timestamps.length > 0 && timestamps[0] <= cutoff) {
      timestamps.shift();
    }
    if (timestamps.length >= maxRequests) {
      return false;
    }
    timestamps.push(now);
    return true;
  }

  clearPrefix(prefix: string): void {
    for (const k of this.buckets.keys()) {
      if (k.startsWith(prefix)) {
        this.buckets.delete(k);
      }
    }
  }
}
