import axios from 'axios';
import { isFresh } from './security';

const COINGECKO_PRICE_URL = 'https://api.coingecko.com/api/v3/simple/price';
const DEFAULT_REFRESH_MS = 30_000;
const MAX_BACKOFF_MS = 15 * 60_000;

type PriceResponse = {
  algorand?: {
    usd?: number;
    last_updated_at?: number;
  };
};

let price: number | null = null;
let observedAt: number | null = null;
let nextFetchAt = 0;
let inFlight: Promise<void> | null = null;
let feedError = false;
let consecutiveFailures = 0;
let warnedKeyless = false;

function refreshInterval(): number {
  // Preserve the existing poll interval unless an operator explicitly sets one.
  // Keep the independent isFresh() safety check unchanged.
  const value = Number(process.env.COINGECKO_REFRESH_MS || DEFAULT_REFRESH_MS);
  return Number.isSafeInteger(value) && value >= 30_000 && value <= MAX_BACKOFF_MS
    ? value
    : DEFAULT_REFRESH_MS;
}

function retryAfterMs(value: unknown): number {
  if (typeof value !== 'string' && typeof value !== 'number') return 0;
  const text = String(value).trim();
  if (!text) return 0;
  if (/^\d+(\.\d+)?$/.test(text)) {
    const millis = Number(text) * 1000;
    return Number.isFinite(millis) && millis >= 0 ? millis : 0;
  }
  const timestamp = Date.parse(text);
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - Date.now()) : 0;
}

class PriceFeedError extends Error {
  constructor(
    public readonly reason: 'invalid-payload' | 'stale-price',
    public readonly ageMs?: number
  ) {
    super(reason);
    this.name = 'PriceFeedError';
  }
}

function recordFailure(error: unknown): void {
  feedError = true;
  consecutiveFailures = Math.min(consecutiveFailures + 1, 10);

  const status = axios.isAxiosError(error) ? error.response?.status : undefined;
  const code = axios.isAxiosError(error) &&
    typeof error.code === 'string' && /^[A-Z][A-Z0-9_]{0,31}$/.test(error.code)
      ? error.code
      : undefined;
  const retryAfter = axios.isAxiosError(error)
    ? retryAfterMs(error.response?.headers?.['retry-after'])
    : 0;

  // Back off on failures and honor a provider-supplied Retry-After header.
  // Missing/invalid credentials and forbidden requests are not retried rapidly.
  const base = status === 401 || status === 403
    ? 300_000
    : status === 429 ? 60_000 : refreshInterval();
  const delay = Math.max(
    refreshInterval(),
    Math.min(MAX_BACKOFF_MS, base * 2 ** (consecutiveFailures - 1)),
    retryAfter
  );
  nextFetchAt = Date.now() + delay;

  // Log only controlled diagnostics. Never log the API key, axios config,
  // or the complete response body.
  console.error('CoinGecko price request failed', {
    reason: error instanceof PriceFeedError
      ? error.reason
      : status === 401 ? 'api-key-unauthorized'
      : status === 403 ? 'access-forbidden'
      : status === 429 ? 'rate-limit-or-quota'
      : status ? 'provider-http-error' : 'network-or-request-error',
    ...(status !== undefined ? { httpStatus: status } : {}),
    ...(code ? { code } : {}),
    ...(error instanceof PriceFeedError && error.ageMs !== undefined
      ? { priceAgeMs: error.ageMs } : {}),
    retryInSeconds: Math.ceil(delay / 1000),
  });
}

export function snapshot() {
  const fresh = !feedError && isFresh(price, observedAt);
  return {
    price: fresh ? price : null,
    observedAt: observedAt === null ? null : new Date(observedAt).toISOString(),
    priceStatus: fresh ? 'fresh' : 'unavailable',
  };
}

export async function refreshPrice() {
  if (inFlight) {
    await inFlight;
    return snapshot();
  }
  if (Date.now() < nextFetchAt) return snapshot();

  inFlight = (async () => {
    try {
      const testUrl = process.env.NODE_ENV === 'test'
        ? process.env.TEST_PRICE_URL
        : undefined;
      const key = process.env.COINGECKO_API_KEY?.trim() || '';

      if (!testUrl && !key && !warnedKeyless) {
        warnedKeyless = true;
        console.warn('COINGECKO_API_KEY is not configured; using shared keyless API limits');
      }

      const headers: Record<string, string> = { Accept: 'application/json' };
      // Do not send a real CoinGecko secret to the test fixture server.
      if (key && !testUrl) headers['x-cg-demo-api-key'] = key;

      const response = await axios.get<PriceResponse>(
        testUrl || COINGECKO_PRICE_URL,
        {
          params: {
            ids: 'algorand',
            vs_currencies: 'usd',
            include_last_updated_at: true,
          },
          headers,
          timeout: 8000,
          // Never forward an API key to an unexpected redirect destination.
          maxRedirects: 0,
        }
      );

      const p = response.data?.algorand?.usd;
      const updated = response.data?.algorand?.last_updated_at;
      if (typeof p !== 'number' || !Number.isFinite(p) || p <= 0 ||
          typeof updated !== 'number' || !Number.isSafeInteger(updated) || updated <= 0) {
        throw new PriceFeedError('invalid-payload');
      }

      const timestamp = updated * 1000;
      if (!Number.isSafeInteger(timestamp) || !isFresh(p, timestamp)) {
        throw new PriceFeedError('stale-price', Date.now() - timestamp);
      }

      price = p;
      observedAt = timestamp; // Actual provider observation time, not fetch time.
      feedError = false;
      consecutiveFailures = 0;
      nextFetchAt = Date.now() + refreshInterval();
    } catch (error) {
      // Fail closed: stale, invalid or failed quotes cannot trigger intents.
      recordFailure(error);
    }
  })();

  try {
    await inFlight;
  } finally {
    inFlight = null;
  }
  return snapshot();
}
