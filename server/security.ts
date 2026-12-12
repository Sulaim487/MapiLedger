import crypto from 'node:crypto';
import type { Request } from 'express';

const FALLBACK_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

export function getSessionSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  return envSecret && envSecret.length >= 16 ? envSecret : FALLBACK_SESSION_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derivedBuf = crypto.scryptSync(password, salt, 64);
    if (keyBuf.length !== derivedBuf.length) return false;
    return crypto.timingSafeEqual(keyBuf, derivedBuf);
  } catch {
    return false;
  }
}

export function signToken(rawToken: string): string {
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(rawToken)
    .digest('hex');
  return `${rawToken}.${sig}`;
}

export function verifySignedToken(signedToken: string): string | null {
  const dotIdx = signedToken.indexOf('.');
  if (dotIdx <= 0) return null;
  const rawToken = signedToken.slice(0, dotIdx);
  const sig = signedToken.slice(dotIdx + 1);
  if (!rawToken || !sig || sig.length !== 64) return null;
  const expected = crypto
    .createHmac('sha256', getSessionSecret())
    .update(rawToken)
    .digest('hex');
  try {
    const sigBuf = Buffer.from(sig, 'hex');
    const expBuf = Buffer.from(expected, 'hex');
    if (sigBuf.length !== expBuf.length) return null;
    return crypto.timingSafeEqual(sigBuf, expBuf) ? rawToken : null;
  } catch {
    return null;
  }
}

export function hashTokenForStorage(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function verifyHmacSha256Hex(
  payload: Buffer | string,
  providedHexSignature: string | undefined,
  secret: string | undefined
): boolean {
  if (!secret || !providedHexSignature) return false;
  const normalized = providedHexSignature.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalized)) return false;

  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('hex');

  try {
    const providedBuf = Buffer.from(normalized, 'hex');
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (providedBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(providedBuf, expectedBuf);
  } catch {
    return false;
  }
}

export function verifyRazorpayWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  webhookSecret: string | undefined
): boolean {
  if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) return false;
  return verifyHmacSha256Hex(rawBody, signatureHeader, webhookSecret);
}

export function verifyRazorpayCheckoutSignature(
  orderId: string,
  paymentId: string,
  signature: string | undefined,
  keySecret: string | undefined
): boolean {
  if (!orderId || !paymentId) return false;
  return verifyHmacSha256Hex(`${orderId}|${paymentId}`, signature, keySecret);
}

export type OrderLifecycleStatus = 'created' | 'authorized' | 'captured' | 'failed';

const STATUS_RANK: Record<OrderLifecycleStatus, number> = {
  created: 1,
  authorized: 2,
  failed: 3,
  captured: 4,
};

/**
 * Prevents out-of-order webhook events (e.g. a delayed payment.authorized or payment.failed
 * arriving after payment.captured) from regressing an already-captured order.
 */
export function resolveNextOrderStatus(
  current: OrderLifecycleStatus,
  incomingEvent: string
): OrderLifecycleStatus {
  let target: OrderLifecycleStatus | null = null;
  if (incomingEvent === 'payment.captured' || incomingEvent === 'order.paid') {
    target = 'captured';
  } else if (incomingEvent === 'payment.authorized') {
    target = 'authorized';
  } else if (incomingEvent === 'payment.failed') {
    target = 'failed';
  }
  if (!target) return current;
  return STATUS_RANK[target] > STATUS_RANK[current] ? target : current;
}

export function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string') {
    return proto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = pair.slice(0, eqIdx).trim();
    const val = pair.slice(eqIdx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

export function isValidCsrfForCookieAuth(req: Request): boolean {
  const requestedWith = req.headers['x-requested-with'];
  if (requestedWith === 'MapiLedger') return true;
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      return originHost === host;
    } catch {
      return false;
    }
  }
  return false;
}
