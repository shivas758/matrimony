// PhonePe Payment Gateway, Standard Checkout v2 (SPEC §9.27) — plain REST, no SDK.
//
//   token   POST {authUrl}  form: client_id, client_version, client_secret,
//           grant_type=client_credentials → {access_token, expires_at (epoch s), token_type O-Bearer}
//   order   POST {apiBase}/checkout/v2/pay  {merchantOrderId, amount (paise), expireAfter (s),
//           metaInfo {udf1..}, paymentFlow {type PG_CHECKOUT, message, merchantUrls {redirectUrl}}}
//           → {orderId, state PENDING, expireAt (epoch ms), redirectUrl (the checkout page)}
//   status  GET  {apiBase}/checkout/v2/order/{merchantOrderId}/status?details=false&errorContext=true
//           → {orderId, state PENDING | COMPLETED | FAILED, amount, paymentDetails [{transactionId,
//           paymentMode, state, amount, errorCode}], errorCode?}
//   webhook Authorization: SHA256("username:password") (hex) — events checkout.order.completed /
//           checkout.order.failed with payload.merchantOrderId.
//
// Every call is authorised with "Authorization: O-Bearer <access_token>"; the token is
// cached until a minute before it expires and fetched again once on a 401.
import { createHash, timingSafeEqual } from 'node:crypto';
import { config } from './config.js';
import { ApiError } from './errors.js';

const cfg = () => config.payments.phonepe;

export const phonepeReady = () => Boolean(cfg().clientId && cfg().clientSecret);

/** PhonePe's test system: no real money moves (admins see these payments as TEST). */
export const phonepeSandbox = () => cfg().env !== 'production';

const unavailable = (msg = 'Could not start the payment — try again in a minute') =>
  new ApiError(503, 'payment_provider_error', msg);

let cached = null; // {token, expiresAtMs}
let inflight = null;

/** Test hook: forget the cached token (backend/test/providers.mjs). */
export function resetPhonepeToken() {
  cached = null;
  inflight = null;
}

async function fetchToken() {
  const { authUrl, clientId, clientSecret, clientVersion } = cfg();
  const body = new URLSearchParams({
    client_id: clientId,
    client_version: clientVersion,
    client_secret: clientSecret,
    grant_type: 'client_credentials',
  });
  let res;
  try {
    res = await fetch(authUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    console.error('[phonepe] token endpoint unreachable:', e.message);
    throw unavailable();
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.access_token) {
    console.error('[phonepe] token refused:', res.status, JSON.stringify(json)?.slice(0, 200));
    throw unavailable();
  }
  const expiresAtMs = Number(json.expires_at) > 0 ? Number(json.expires_at) * 1000 : Date.now() + 10 * 60_000;
  cached = { token: json.access_token, expiresAtMs };
  return cached.token;
}

async function accessToken({ fresh = false } = {}) {
  if (!phonepeReady()) throw unavailable('Online payment is not configured yet');
  if (!fresh && cached && cached.expiresAtMs - Date.now() > 60_000) return cached.token;
  if (!inflight) inflight = fetchToken().finally(() => (inflight = null));
  return inflight;
}

/**
 * One PhonePe API call → {ok, status, body}. Throws 503 payment_provider_error only
 * when PhonePe cannot be reached at all or will not issue a token.
 */
async function api(method, path, body) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await accessToken({ fresh: attempt > 0 });
    let res;
    try {
      res = await fetch(`${cfg().apiBase}${path}`, {
        method,
        headers: {
          Authorization: `O-Bearer ${token}`,
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      console.error('[phonepe] unreachable:', method, path, e.message);
      throw unavailable();
    }
    if (res.status === 401 && attempt === 0) {
      cached = null; // token revoked / expired early: fetch a new one once
      continue;
    }
    const json = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, body: json };
  }
  throw unavailable();
}

/**
 * Creates a Standard Checkout order → {gatewayOrderId, checkoutUrl, expiresAt (Date)}.
 * `merchantOrderId` is ours (≤ 63 chars, letters / digits / _ / -), `redirectUrl` is
 * where PhonePe sends the payer when they finish.
 */
export async function createCheckoutOrder({ merchantOrderId, amountPaise, redirectUrl, message, udf = {} }) {
  const minutes = cfg().orderMinutes;
  const metaInfo = Object.fromEntries(
    Object.entries(udf)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => [k, String(v).slice(0, 256)]),
  );
  const res = await api('POST', '/checkout/v2/pay', {
    merchantOrderId,
    amount: amountPaise,
    expireAfter: minutes * 60,
    ...(Object.keys(metaInfo).length ? { metaInfo } : {}),
    paymentFlow: {
      type: 'PG_CHECKOUT',
      ...(message ? { message: String(message).slice(0, 100) } : {}),
      merchantUrls: { redirectUrl },
    },
  });
  if (!res.ok || !res.body?.redirectUrl) {
    console.error('[phonepe] order refused:', res.status, JSON.stringify(res.body)?.slice(0, 300));
    throw unavailable();
  }
  // Our own clock decides reuse: never later than PhonePe's expiry, never later than asked.
  const ours = Date.now() + minutes * 60_000;
  const theirs = Number(res.body.expireAt) > 0 ? Number(res.body.expireAt) : ours;
  return {
    gatewayOrderId: res.body.orderId ?? null,
    checkoutUrl: res.body.redirectUrl,
    expiresAt: new Date(Math.min(ours, theirs)),
  };
}

/**
 * Where an order stands → {state: 'COMPLETED' | 'FAILED' | 'PENDING' | 'UNKNOWN',
 * transactionId, amount, errorCode}. UNKNOWN = PhonePe does not know the order (never
 * created / mapping not found). Throws 503 only when PhonePe cannot be reached.
 */
export async function orderStatus(merchantOrderId) {
  const res = await api(
    'GET',
    `/checkout/v2/order/${encodeURIComponent(merchantOrderId)}/status?details=false&errorContext=true`,
  );
  if (!res.ok) {
    if (res.status === 404 || res.body?.code === 'MERCHANT_ORDER_MAPPING_NOT_FOUND' || res.status === 400) {
      return { state: 'UNKNOWN', transactionId: null, amount: null, errorCode: res.body?.code ?? null };
    }
    console.error('[phonepe] status failed:', merchantOrderId, res.status, JSON.stringify(res.body)?.slice(0, 200));
    throw unavailable('Could not check the payment — try again in a minute');
  }
  const b = res.body ?? {};
  const details = Array.isArray(b.paymentDetails) ? b.paymentDetails : [];
  const done = details.find((d) => d?.state === 'COMPLETED') ?? details[0] ?? null;
  const state = ['COMPLETED', 'FAILED', 'PENDING'].includes(b.state) ? b.state : 'PENDING';
  return {
    state,
    transactionId: done?.transactionId ?? null,
    amount: Number.isFinite(Number(b.amount)) ? Number(b.amount) : null,
    errorCode: b.errorCode ?? b.errorContext?.errorCode ?? done?.errorCode ?? null,
  };
}

/** Whether the webhook's Authorization header is SHA256("username:password") (SPEC §9.27). */
export function webhookAuthorized(header) {
  const { webhookUsername: user, webhookPassword: pass } = cfg();
  if (!user || !pass) return false;
  const expected = createHash('sha256').update(`${user}:${pass}`).digest('hex');
  // Tolerate a scheme word in front ("SHA256 <hash>") and either letter case.
  const given = String(header || '').trim().split(/\s+/).pop().toLowerCase();
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const webhookConfigured = () => Boolean(cfg().webhookUsername && cfg().webhookPassword);
