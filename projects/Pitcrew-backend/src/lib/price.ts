import axios from 'axios';
import { isFresh } from './security';

let price: number | null = null;
let observedAt: number | null = null;
let fetchedAt = 0;
let inFlight: Promise<void> | null = null;
let feedError = false;
export function snapshot() {
  const fresh = !feedError && isFresh(price, observedAt);
  return { price: fresh ? price : null, observedAt: observedAt === null ? null : new Date(observedAt).toISOString(), priceStatus: fresh ? 'fresh' : 'unavailable' };
}
export async function refreshPrice() {
  if (inFlight) { await inFlight; return snapshot(); }
  if (Date.now() - fetchedAt < 30_000) return snapshot();
  fetchedAt = Date.now();
  inFlight = (async()=>{
    try {
      const key = process.env.COINGECKO_API_KEY;
      const response = await axios.get<{ algorand?: { usd?: number; last_updated_at?: number } }>(process.env.NODE_ENV==='test' && process.env.TEST_PRICE_URL ? process.env.TEST_PRICE_URL : 'https://api.coingecko.com/api/v3/simple/price', {
        params: { ids: 'algorand', vs_currencies: 'usd', include_last_updated_at: true },
        headers: key ? { 'x-cg-demo-api-key': key } : {},
        timeout: 8000,
      });
      const p = response.data?.algorand?.usd;
      const updated = response.data?.algorand?.last_updated_at;
      if (typeof p !== 'number' || typeof updated !== 'number' || !isFresh(p, updated * 1000)) throw new Error('Price feed stale or invalid');
      price = p; observedAt = updated * 1000; feedError = false;
    } catch { feedError = true; }
  })();
  try { await inFlight; } finally { inFlight = null; }
  return snapshot();
}
