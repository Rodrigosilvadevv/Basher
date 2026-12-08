// Compras pela App Store (StoreKit 2) e Google Play Billing, com validação no servidor do Render.
// Fluxo: compra no iPhone → JWS assinado pela Apple → servidor verifica → libera no Supabase → finaliza.
import { Capacitor } from '@capacitor/core';
import { api } from '../api';
import { env } from '../lib/env';
import { AppError } from '../lib/errors';
import { PRODUCTS } from '../config/plans';

const native = () => Capacitor.isNativePlatform();
export const isAndroid = () => Capacitor.getPlatform() === 'android';
export const storeName = () => (isAndroid() ? 'Google Play' : 'Apple');
let plugin = null;
let configured = false;

async function getPlugin() {
  if (!plugin) plugin = await import('@capgo/native-purchases');
  if (!configured) {
    // finalizamos manualmente só depois que o servidor confirmar
    await plugin.NativePurchases.configure({ autoFinishTransactions: false });
    configured = true;
  }
  return plugin;
}

// Converte o período de teste vindo da loja em texto ("7 dias", "1 mês").
const UNITS = [['dia', 'dias'], ['semana', 'semanas'], ['mês', 'meses'], ['ano', 'anos']];
const UNIT_NAMES = { day: 0, week: 1, month: 2, year: 3 };
function trialFromStore(p) {
  const intro = p?.introductoryPrice || p?.introPrice || p?.freeTrial;
  if (!intro) return null;
  const mode = intro.paymentMode;
  const free = mode === 2 || mode === 'FREE_TRIAL' || mode === 'freeTrial' || Number(intro.price) === 0;
  if (!free) return null;
  const period = intro.subscriptionPeriod || intro.period || {};
  let n = Number(period.numberOfUnits ?? intro.numberOfUnits ?? 0);
  let u = period.unit ?? intro.unit;
  if (typeof u === 'string') u = UNIT_NAMES[u.toLowerCase()];
  // Google Play devolve ISO 8601 (P7D, P1W, P1M)
  const iso = /^P(\d+)([DWMY])$/.exec(intro.billingPeriod || intro.periodIso || '');
  if (iso) { n = Number(iso[1]); u = 'DWMY'.indexOf(iso[2]); }
  if (!n || u == null || !UNITS[u]) return null;
  return `${n} ${UNITS[u][n === 1 ? 0 : 1]}`;
}

// Preços + período de teste grátis (quando configurado na loja).
export async function loadOffers() {
  const prices = Object.fromEntries(Object.entries(PRODUCTS).map(([k, p]) => [k, p.fallbackPrice]));
  const trials = Object.fromEntries(Object.entries(PRODUCTS).map(([k, p]) => [k, p.fallbackTrial || null]));
  if (env.DEMO || !native()) return { prices, trials };
  try {
    const { NativePurchases, PURCHASE_TYPE } = await getPlugin();
    const byId = {};
    for (const type of ['subs', 'inapp']) {
      const ids = Object.values(PRODUCTS).filter((p) => p.type === type).map((p) => p.id);
      const { products } = await NativePurchases.getProducts({
        productIdentifiers: ids,
        productType: type === 'subs' ? PURCHASE_TYPE.SUBS : PURCHASE_TYPE.INAPP,
      });
      products.forEach((p) => (byId[p.identifier] = p));
    }
    Object.entries(PRODUCTS).forEach(([k, p]) => {
      const sp = byId[p.id];
      if (!sp) return;
      if (sp.priceString) prices[k] = sp.priceString;
      if (p.type === 'subs') trials[k] = trialFromStore(sp);
    });
  } catch (e) {
    console.warn('[iap] preços indisponíveis', e);
  }
  return { prices, trials };
}

export async function loadPrices() {
  return (await loadOffers()).prices;
}

// Abre Termos/Privacidade: no app nativo usa o navegador do sistema (target=_blank pode não abrir no WebView).
export async function openExternal(url) {
  if (native()) {
    try {
      const { Browser } = await import('@capacitor/browser');
      await Browser.open({ url });
      return;
    } catch { /* cai no window.open */ }
  }
  window.open(url, '_blank', 'noopener');
}

async function verifyAndFinish(tx) {
  if (isAndroid()) {
    const product = Object.values(PRODUCTS).find((p) => p.id === tx.productIdentifier);
    // o servidor valida no Google, confirma (acknowledge) e consome os avulsos
    await api.verifyGooglePurchase({
      productId: tx.productIdentifier,
      purchaseToken: tx.purchaseToken,
      type: product?.type || (tx.productType === 'subs' ? 'subs' : 'inapp'),
    });
    return api.myStatus();
  }
  await api.verifyAppleTransaction({
    jws: tx.jwsRepresentation,
    transactionId: tx.transactionId,
    productId: tx.productIdentifier,
  });
  const { NativePurchases } = await getPlugin();
  await NativePurchases.finishTransaction({ transactionId: tx.transactionId });
  return api.myStatus();
}

export async function buy(productKey, userId) {
  if (env.DEMO) return api.demoPurchase(productKey);
  if (!native()) throw new AppError('IAP_NATIVE_ONLY');
  const product = PRODUCTS[productKey];
  const { NativePurchases, PURCHASE_TYPE } = await getPlugin();
  let tx;
  try {
    tx = await NativePurchases.purchaseProduct({
      productIdentifier: product.id,
      productType: product.type === 'subs' ? PURCHASE_TYPE.SUBS : PURCHASE_TYPE.INAPP,
      ...(isAndroid() && product.androidPlan ? { planIdentifier: product.androidPlan } : {}),
      quantity: 1,
      appAccountToken: userId, // UUID do Supabase → a Apple devolve nas notificações
      isConsumable: !!product.consumable,
      autoAcknowledgePurchases: false,
    });
  } catch (e) {
    if (/cancel/i.test(String(e?.message || e))) throw new AppError('IAP_CANCELLED');
    throw e;
  }
  return verifyAndFinish(tx);
}

export async function restore(userId) {
  if (env.DEMO) return api.myStatus();
  if (!native()) throw new AppError('IAP_NATIVE_ONLY');
  const { NativePurchases } = await getPlugin();
  // Etapas separadas: se algo falhar, a mensagem diz em qual etapa foi.
  try { await NativePurchases.restorePurchases(); }
  catch (e) { throw new AppError('IAP_RESTORE', `Falha ao consultar a loja (restaurar): ${e?.message || e}`); }
  let purchases = [];
  try { ({ purchases = [] } = await NativePurchases.getPurchases({})); }
  catch (e) { throw new AppError('IAP_RESTORE', `Falha ao listar compras: ${e?.message || e}`); }
  let lastError = null;
  for (const tx of purchases) {
    if (!tx.jwsRepresentation && !tx.purchaseToken) continue;
    try { await verifyAndFinish(tx); } catch (e) { lastError = e; }
  }
  const status = await api.myStatus();
  if (!status?.is_pro && lastError) throw lastError;
  if (!status?.is_pro && !purchases.length) throw new AppError('IAP_NOTHING', 'Nenhuma compra encontrada neste Apple ID.');
  return status;
}

// Código de oferta da Apple (ex.: VERDANT1): resgatado na própria App Store, que é o caminho que a Apple permite.
export const APPLE_APP_ID = '6839867792';
export const offerRedeemUrl = (code = '') =>
  `https://apps.apple.com/redeem?ctx=offercodes&id=${APPLE_APP_ID}${code ? `&code=${encodeURIComponent(code)}` : ''}`;

// Sincroniza em silêncio as compras do Apple ID (ex.: assinatura feita com código de oferta fora do app).
export async function syncPurchases() {
  if (env.DEMO || !native()) return null;
  try {
    const { NativePurchases } = await getPlugin();
    const { purchases = [] } = await NativePurchases.getPurchases({});
    for (const tx of purchases) {
      if (tx.jwsRepresentation || tx.purchaseToken) await verifyAndFinish(tx).catch(() => null);
    }
    return purchases.length ? await api.myStatus() : null;
  } catch { return null; }
}

// Renovações e compras pendentes que chegam com o app aberto
export async function listenTransactions(onStatus) {
  if (env.DEMO || !native()) return () => {};
  const { NativePurchases } = await getPlugin();
  const h = await NativePurchases.addListener('transactionUpdated', async (tx) => {
    try {
      onStatus(await verifyAndFinish(tx));
    } catch (e) {
      console.warn('[iap] falha ao validar transação', e);
    }
  });
  return () => h.remove();
}

export const manageSubscriptionsUrl = Capacitor.getPlatform() === 'android'
  ? 'https://play.google.com/store/account/subscriptions?package=br.com.basher.app'
  : 'https://apps.apple.com/account/subscriptions';
