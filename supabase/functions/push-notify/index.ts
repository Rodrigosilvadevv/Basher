import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const sb = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
);

const enc = new TextEncoder();

function b64url(input: Uint8Array | ArrayBuffer): string {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string): Uint8Array {
  const pad = "=".repeat((4 - s.length % 4) % 4);
  return Uint8Array.from(
    atob((s + pad).replace(/-/g, "+").replace(/_/g, "/")),
    c => c.charCodeAt(0)
  );
}

// ── APNs (iOS) ────────────────────────────────────────────────────────────────
// A Apple limita a frequência de geração de novo token de provider (erro
// "TooManyProviderTokenUpdates" se gerar um novo a cada envio). Por isso o JWT
// é cacheado em memória do módulo e reaproveitado por até ~45 minutos.
let cachedApnsJwt: { token: string; createdAt: number } | null = null;
const APNS_JWT_TTL_SECONDS = 45 * 60;

async function apnsJwt(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedApnsJwt && now - cachedApnsJwt.createdAt < APNS_JWT_TTL_SECONDS) {
    return cachedApnsJwt.token;
  }

  const p8 = Deno.env.get("APNS_KEY_P8")!
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/[\r\n\s]+/g, "");

  const der = Uint8Array.from(atob(p8), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    "pkcs8", der.buffer,
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]
  );

  const kid = Deno.env.get("APNS_KEY_ID")!;
  const iss = Deno.env.get("APNS_KEY_TEAM_ID")!;
  const iat = now;

  const h = b64url(enc.encode(JSON.stringify({ alg: "ES256", kid })));
  const p = b64url(enc.encode(JSON.stringify({ iss, iat })));
  const s = b64url(await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${h}.${p}`)
  ));
  const token = `${h}.${p}.${s}`;

  cachedApnsJwt = { token, createdAt: now };
  return token;
}

async function sendApns(
  token: string, title: string, body: string, url: string
): Promise<boolean> {
  try {
    const jwt = await apnsJwt();
    const r = await fetch(`https://api.push.apple.com/3/device/${token}`, {
      method: "POST",
      headers: {
        authorization: `bearer ${jwt}`,
        "apns-topic": Deno.env.get("APNS_BUNDLE_ID")!,
        "apns-push-type": "alert",
        "apns-priority": "10",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        aps: { alert: { title, body }, sound: "default", badge: 1 },
        url,
      }),
    });
    if (!r.ok) console.error("[apns]", r.status, await r.text());
    return r.ok;
  } catch (e) {
    console.error("[apns] fail:", e);
    return false;
  }
}

// ── Web Push (VAPID) ──────────────────────────────────────────────────────────
async function vapidJwt(audience: string): Promise<string> {
  const pubRaw  = fromB64url(Deno.env.get("VAPID_PUBLIC_KEY")!);
  const privRaw = fromB64url(Deno.env.get("VAPID_PRIVATE_KEY")!);
  const email   = Deno.env.get("VAPID_EMAIL")!;

  // Uncompressed P-256 public key: 0x04 || x (32 bytes) || y (32 bytes)
  const x = b64url(pubRaw.slice(1, 33));
  const y = b64url(pubRaw.slice(33, 65));
  const d = b64url(privRaw);

  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x, y, d, key_ops: ["sign"] },
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]
  );

  const now = Math.floor(Date.now() / 1000);
  const h = b64url(enc.encode(JSON.stringify({ alg: "ES256", typ: "JWT" })));
  const p = b64url(enc.encode(JSON.stringify({ aud: audience, exp: now + 86400, sub: `mailto:${email}` })));
  const s = b64url(await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${h}.${p}`)
  ));
  return `${h}.${p}.${s}`;
}

async function sendWebPush(
  sub: { endpoint: string; keys: { p256dh: string; auth: string } },
  title: string, body: string, url: string
): Promise<boolean> {
  try {
    const pub      = Deno.env.get("VAPID_PUBLIC_KEY")!;
    const audience = new URL(sub.endpoint).origin;
    const jwt      = await vapidJwt(audience);

    const r = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ttl: "86400",
        authorization: `vapid t=${jwt},k=${pub}`,
      },
      body: JSON.stringify({ title, body, icon: "/icon.png", data: { url } }),
    });
    if (r.status === 410) {
      await sb.from("push_subscriptions")
        .delete().filter("subscription->>endpoint", "eq", sub.endpoint);
    }
    return r.ok;
  } catch (e) {
    console.error("[vapid] fail:", e);
    return false;
  }
}

// ── Handler ───────────────────────────────────────────────────────────────────
Deno.serve(async (req) => {
  if (req.method === "OPTIONS")
    return new Response("ok", {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "authorization,content-type",
      },
    });

  const {
    user_id,
    title = "Basher",
    body  = "Nova mensagem",
    url   = "/",
  } = await req.json();

  if (!user_id)
    return new Response(JSON.stringify({ error: "user_id required" }), { status: 400 });

  let sent = 0;

  // iOS — APNs
  const { data: iosRows, error: iosErr } = await sb
    .from("push_tokens")
    .select("token")
    .eq("user_id", user_id)
    .eq("platform", "ios");

  if (iosErr) console.error("[push_tokens] query error:", iosErr.message);

  for (const { token } of iosRows ?? [])
    if (await sendApns(token, title, body, url)) sent++;

  // Web — VAPID
  const { data: webRows, error: webErr } = await sb
    .from("push_subscriptions")
    .select("subscription")
    .eq("user_id", user_id);

  if (webErr) console.error("[push_subscriptions] query error:", webErr.message);

  for (const { subscription } of webRows ?? [])
    if (await sendWebPush(subscription, title, body, url)) sent++;

  return new Response(JSON.stringify({ sent }), {
    headers: {
      "content-type": "application/json",
      "Access-Control-Allow-Origin": "*",
    },
  });
});
