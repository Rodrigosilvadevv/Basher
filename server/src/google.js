// Google Play Billing: valida compras no servidor (Google Play Developer API v3).
// Env: GOOGLE_PLAY_SERVICE_ACCOUNT (JSON da conta de serviço com acesso ao app no Play Console)
//      GOOGLE_PLAY_PACKAGE (padrão br.com.basher.app)
import crypto from 'node:crypto';

const PKG = process.env.GOOGLE_PLAY_PACKAGE || 'br.com.basher.app';
let tokenCache = null;

async function accessToken() {
  if (tokenCache && Date.now() < tokenCache.exp) return tokenCache.token;
  const raw = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT;
  if (!raw) throw new Error('GOOGLE_PLAY_NOT_CONFIGURED');
  const sa = JSON.parse(raw);
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  })}`;
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${unsigned}.${sig}`,
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`GOOGLE_AUTH ${j.error || r.status}`);
  tokenCache = { token: j.access_token, exp: Date.now() + 50 * 60000 };
  return tokenCache.token;
}

async function gp(path, method = 'GET', body) {
  const r = await fetch(`https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PKG}/${path}`, {
    method,
    headers: { authorization: `Bearer ${await accessToken()}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const txt = await r.text();
  if (!r.ok) throw new Error(`GOOGLE_API ${r.status} ${txt.slice(0, 200)}`);
  return txt ? JSON.parse(txt) : {};
}

const ms = (iso) => (iso ? new Date(iso).getTime() : null);

// Devolve uma "transação" no mesmo formato que o applyTransaction usa para a Apple.
export async function verifyGooglePurchase({ productId, purchaseToken, type }) {
  if (!productId || !purchaseToken) throw new Error('TOKEN_REQUIRED');
  if (type === 'subs') {
    const s = await gp(`purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`);
    const item = (s.lineItems || []).find((l) => l.productId === productId) || s.lineItems?.[0];
    if (!item) throw new Error('NOT_FOUND');
    const revoked = s.subscriptionState === 'SUBSCRIPTION_STATE_EXPIRED' && !!s.canceledStateContext?.systemInitiatedCancellation;
    if (s.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_PENDING' && s.subscriptionState === 'SUBSCRIPTION_STATE_ACTIVE') {
      await gp(`purchases/subscriptions/${encodeURIComponent(item.productId)}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`, 'POST', {}).catch((e) => console.warn('[google] ack', e.message));
    }
    return {
      store: 'google',
      productId: item.productId,
      transactionId: s.latestOrderId || purchaseToken.slice(0, 120),
      originalTransactionId: s.linkedPurchaseToken || purchaseToken,
      appAccountToken: s.externalAccountIdentifiers?.obfuscatedExternalAccountId || null,
      purchaseDate: ms(s.startTime),
      expiresDate: ms(item.expiryTime),
      quantity: 1,
      revocationDate: revoked ? Date.now() : null,
      state: s.subscriptionState,
      environment: s.testPurchase ? 'google_test' : 'google',
      raw: s,
    };
  }
  const p = await gp(`purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}`);
  if (p.purchaseState !== 0) throw new Error(p.purchaseState === 2 ? 'PURCHASE_PENDING' : 'PURCHASE_CANCELLED');
  // consumível: consome para poder comprar de novo
  if (p.consumptionState === 0) {
    await gp(`purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}:consume`, 'POST', {}).catch((e) => console.warn('[google] consume', e.message));
  }
  return {
    store: 'google',
    productId,
    transactionId: p.orderId || purchaseToken.slice(0, 120),
    originalTransactionId: null,
    appAccountToken: p.obfuscatedExternalAccountId || null,
    purchaseDate: Number(p.purchaseTimeMillis) || Date.now(),
    expiresDate: null,
    quantity: p.quantity || 1,
    revocationDate: null,
    environment: p.purchaseType === 0 ? 'google_test' : 'google',
    raw: p,
  };
}

// Real-time developer notifications (Pub/Sub push)
export function decodeGoogleNotification(body) {
  const data = body?.message?.data;
  if (!data) throw new Error('PAYLOAD_REQUIRED');
  return JSON.parse(Buffer.from(data, 'base64').toString('utf8'));
}
