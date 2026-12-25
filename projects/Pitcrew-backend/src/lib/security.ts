import crypto from 'node:crypto';
import algosdk from 'algosdk';

export const MAX_MICRO = 1_000_000_000_000_000n;
export const TESTNET_ID = 'testnet-v1.0';
export const CHALLENGE_PREFIX = 'PITCREW_AUTH_V2|';
export function parseAmount(value: unknown): bigint {
  if (typeof value !== 'string' && typeof value !== 'number') throw new Error('Invalid amount');
  const text = String(value);
  if (!/^\d+(?:\.\d{1,6})?$/.test(text)) throw new Error('Enter an ALGO amount with up to 6 decimal places');
  const [whole, fraction = ''] = text.split('.');
  const micro = BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6,'0'));
  if (micro <= 0n || micro > MAX_MICRO) throw new Error('Amount outside supported range');
  return micro;
}
export function address(value: unknown): string {
  if (typeof value !== 'string' || !algosdk.isValidAddress(value.trim().toUpperCase())) throw new Error('Valid wallet address required');
  return value.trim().toUpperCase();
}
export function finite(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(label + ' must be a finite number');
  return value;
}
export function integer(value: unknown, min: number, max: number, label: string): number {
  const n = finite(value, label);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(label + ' outside allowed range');
  return n;
}
export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}
export function evaluateTarget(condition: string, initial: number, amount: number, mode: string) {
  if (!['price_drop_pct','price_breakout_pct'].includes(condition) || !['percent','price'].includes(mode)) throw new Error('Unsupported trigger rule');
  if (!Number.isFinite(initial) || initial <= 0 || !Number.isFinite(amount) || amount <= 0) throw new Error('A valid market price and target are required');
  const down = condition === 'price_drop_pct';
  if (mode === 'percent' && (amount > 100 || (down && amount >= 100))) throw new Error('Percentage target outside allowed range');
  const targetPrice = mode === 'price' ? amount : initial * (1 + (down ? -1 : 1) * amount / 100);
  if (!Number.isFinite(targetPrice) || targetPrice <= 0 || (down ? targetPrice >= initial : targetPrice <= initial)) throw new Error('Target price must be on the selected side of the current market price');
  const targetValue = mode === 'percent' ? amount : Math.abs(targetPrice - initial) / initial * 100;
  if (!Number.isFinite(targetValue) || targetValue > 100) throw new Error('Target change cannot exceed 100%');
  return { targetPrice, targetValue };
}
export function isTriggered(condition: string, target: number, price: number): boolean {
  return Number.isFinite(price) && price > 0 && (condition === 'price_drop_pct' ? price <= target : condition === 'price_breakout_pct' && price >= target);
}
export function isFresh(price: number | null, observedAt: number | null, now = Date.now(), maxAgeMs = 300_000): boolean {
  return price !== null && Number.isFinite(price) && price > 0 && observedAt !== null && observedAt <= now + 10_000 && now - observedAt <= maxAgeMs;
}
export function decodeBase64(value: unknown, max = 8192): Uint8Array {
  if (typeof value !== 'string' || value.length > max || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error('Invalid encoded transaction');
  const raw = Buffer.from(value, 'base64');
  if (raw.toString('base64') !== value) throw new Error('Non-canonical transaction encoding');
  return raw;
}
export function verifyExactSignedTxn(encoded: unknown, unsigned: string, owner: string) {
  const blob = decodeBase64(encoded);
  const signed = algosdk.decodeSignedTransaction(blob);
  const expected = algosdk.decodeUnsignedTransaction(decodeBase64(unsigned));
  if (!Buffer.from(signed.txn.toByte()).equals(Buffer.from(expected.toByte()))) throw new Error('Signed transaction differs from the approved request');
  // Only standard Ed25519 accounts are supported. Never accept delegated, multisig or logic signatures here.
  if (!signed.sig || signed.sig.length !== 64 || signed.msig || signed.lsig || signed.sgnr || signed.txn.sender.toString() !== owner) throw new Error('Unsupported signing account');
  const raw = algosdk.decodeAddress(owner).publicKey;
  const key = crypto.createPublicKey({key: Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),Buffer.from(raw)]), format: 'der', type: 'spki'});
  if (!crypto.verify(null, signed.txn.bytesToSign(), key, signed.sig)) throw new Error('Invalid wallet signature');
  return { blob, txn: expected, txId: expected.txID() };
}
