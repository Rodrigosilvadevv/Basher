// push-notify · envia notificação para iPhone (APNs), Android (FCM) e Web Push.
//
// Segredos (Supabase → Edge Functions → Secrets):
//   iOS:     APNS_KEY_P8, APNS_KEY_ID, APNS_KEY_TEAM_ID, APNS_BUNDLE_ID (br.com.basher.app)
//            APNS_ENV = production (padrão) | sandbox   — App Store e TestFlight = production
//   Android: FCM_SERVICE_ACCOUNT = JSON inteiro da conta de serviço do Firebase
//   Web:     VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_EMAIL
//
// Corpo: { user_id, title, body, url, conversation_id?, kind? ('message'|'call'|'tap'|...) }
// - Exige usuário logado. Se vier conversation_id, quem chama e quem recebe precisam
//   ser membros, e quem silenciou a conversa NÃO recebe (exceto ligação).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const enc = new TextEncoder();
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization,content-type,apikey,x-client-info",
};

function b64url(input: Uint8Array | ArrayBuffer): string {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromB64url(s: string): Uint8Array {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  return Uint8Array.from(atob((s + pad).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}
function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
function pemToDer(pem: string): ArrayBuffer {
  const b = pem.replace(/-----[^-]+-----/g, "").replace(/\\n/g, "").replace(/\s+/g, "");
  return Uint8Array.from(atob(b), (c) => c.charCodeAt(0)).buffer;
}

// ── APNs (iOS) ────────────────────────────────────────────────────────────────
let apnsCache: { token: string; at: number } | null = null;
async function apnsJwt(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (apnsCache && now - apnsCache.at < 45 * 60) return apnsCache.token;
  const key = await crypto.subtle.importKey("pkcs8", pemToDer(Deno.env.get("APNS_KEY_P8")!),
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const h = b64url(enc.encode(JSON.stringify({ alg: "ES256", kid: Deno.env.get("APNS_KEY_ID")! })));
  const p = b64url(enc.encode(JSON.stringify({ iss: Deno.env.get("APNS_KEY_TEAM_ID")!, iat: now })));
  const s = b64url(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${h}.${p}`)));
  apnsCache = { token: `${h}.${p}.${s}`, at: now };
  return apnsCache.token;
}

async function apnsPost(host: string, token: string, payload: unknown, kind: string, voip = false) {
  const bundle = Deno.env.get("APNS_BUNDLE_ID") || "br.com.basher.app";
  return fetch(`https://${host}/3/device/${token}`, {
    method: "POST",
    headers: {
      authorization: `bearer ${await apnsJwt()}`,
      "apns-topic": voip ? `${bundle}.voip` : bundle,
      "apns-push-type": voip ? "voip" : "alert",
      "apns-priority": "10",
      "apns-expiration": kind === "call" ? String(Math.floor(Date.now() / 1000) + 45) : "0",
      ...(kind === "call" ? { "apns-collapse-id": "call" } : {}),
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
  });
}

async function sendApns(token: string, m: Msg, voip = false): Promise<"ok" | "gone" | "fail"> {
  try {
    // VoIP (CallKit): o app mostra a tela de chamada nativa com estes dados
    const payload = voip ? {
      call_id: m.call_id, caller: m.title, kind: m.call_kind || "audio", conversation_id: m.conversation_id,
    } : {
      aps: {
        alert: { title: m.title, body: m.body },
        sound: "default",
        "thread-id": m.conversation_id || m.kind,
        "interruption-level": m.kind === "call" ? "time-sensitive" : "active",
      },
      url: m.url,
      kind: m.kind,
    };
    const prod = (Deno.env.get("APNS_ENV") || "production") !== "sandbox";
    let r = await apnsPost(prod ? "api.push.apple.com" : "api.sandbox.push.apple.com", token, payload, m.kind, voip);
    let txt = r.ok ? "" : await r.text();
    // token de build de desenvolvimento (Xcode) → tenta o outro ambiente
    if (!r.ok && txt.includes("BadDeviceToken")) {
      r = await apnsPost(prod ? "api.sandbox.push.apple.com" : "api.push.apple.com", token, payload, m.kind, voip);
      txt = r.ok ? "" : await r.text();
    }
    if (r.ok) return "ok";
    console.error("[apns]", r.status, txt);
    return r.status === 410 || txt.includes("Unregistered") || txt.includes("BadDeviceToken") ? "gone" : "fail";
  } catch (e) {
    console.error("[apns] fail:", e);
    return "fail";
  }
}

// ── FCM HTTP v1 (Android) ─────────────────────────────────────────────────────
let fcmCache: { token: string; exp: number; project: string } | null = null;
async function fcmAccess() {
  if (fcmCache && Date.now() < fcmCache.exp) return fcmCache;
  const sa = JSON.parse(Deno.env.get("FCM_SERVICE_ACCOUNT")!);
  const now = Math.floor(Date.now() / 1000);
  const key = await crypto.subtle.importKey("pkcs8", pemToDer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const h = b64url(enc.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const p = b64url(enc.encode(JSON.stringify({
    iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600,
  })));
  const s = b64url(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(`${h}.${p}`)));
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${h}.${p}.${s}`,
  });
  const j = await r.json();
  if (!r.ok) throw new Error(JSON.stringify(j));
  fcmCache = { token: j.access_token, exp: Date.now() + 50 * 60 * 1000, project: sa.project_id };
  return fcmCache;
}

async function sendFcm(token: string, m: Msg): Promise<"ok" | "gone" | "fail"> {
  try {
    const a = await fcmAccess();
    const r = await fetch(`https://fcm.googleapis.com/v1/projects/${a.project}/messages:send`, {
      method: "POST",
      headers: { authorization: `Bearer ${a.token}`, "content-type": "application/json" },
      body: JSON.stringify({
        message: {
          token,
          notification: { title: m.title, body: m.body },
          data: { url: m.url, kind: m.kind },
          android: {
            priority: "HIGH",
            ttl: m.kind === "call" ? "45s" : "86400s",
            notification: {
              channel_id: m.kind === "call" ? "calls" : "messages",
              sound: "default",
              tag: m.conversation_id || m.kind,
            },
          },
        },
      }),
    });
    if (r.ok) return "ok";
    const txt = await r.text();
    console.error("[fcm]", r.status, txt);
    return r.status === 404 || txt.includes("UNREGISTERED") ? "gone" : "fail";
  } catch (e) {
    console.error("[fcm] fail:", e);
    return "fail";
  }
}

// ── Web Push (VAPID + criptografia aes128gcm, RFC 8291) ──────────────────────
async function vapidJwt(audience: string): Promise<string> {
  const pubRaw = fromB64url(Deno.env.get("VAPID_PUBLIC_KEY")!);
  const key = await crypto.subtle.importKey("jwk", {
    kty: "EC", crv: "P-256", x: b64url(pubRaw.slice(1, 33)), y: b64url(pubRaw.slice(33, 65)),
    d: Deno.env.get("VAPID_PRIVATE_KEY")!, key_ops: ["sign"],
  }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const h = b64url(enc.encode(JSON.stringify({ alg: "ES256", typ: "JWT" })));
  const p = b64url(enc.encode(JSON.stringify({ aud: audience, exp: now + 12 * 3600, sub: `mailto:${Deno.env.get("VAPID_EMAIL")}` })));
  const s = b64url(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${h}.${p}`)));
  return `${h}.${p}.${s}`;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8));
}

async function encryptPayload(p256dh: string, auth: string, plaintext: Uint8Array) {
  const uaPub = fromB64url(p256dh);
  const authSecret = fromB64url(auth);
  const local = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", local.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, local.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(enc.encode("WebPush: info\0"), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, concat(plaintext, new Uint8Array([2]))));
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = 65;
  return concat(header, asPub, cipher);
}

async function sendWebPush(sub: { endpoint: string; keys: { p256dh: string; auth: string } }, m: Msg) {
  try {
    const jwt = await vapidJwt(new URL(sub.endpoint).origin);
    const body = await encryptPayload(sub.keys.p256dh, sub.keys.auth,
      enc.encode(JSON.stringify({ title: m.title, body: m.body, icon: "/icon.svg", data: { url: m.url } })));
    const r = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        "content-encoding": "aes128gcm",
        "content-type": "application/octet-stream",
        ttl: m.kind === "call" ? "45" : "86400",
        urgency: "high",
        authorization: `vapid t=${jwt}, k=${Deno.env.get("VAPID_PUBLIC_KEY")}`,
      },
      body,
    });
    if (r.status === 404 || r.status === 410) {
      await sb.from("push_subscriptions").delete().filter("subscription->>endpoint", "eq", sub.endpoint);
    }
    return r.ok;
  } catch (e) {
    console.error("[webpush] fail:", e);
    return false;
  }
}

// ── Handler ───────────────────────────────────────────────────────────────────
type Msg = { title: string; body: string; url: string; kind: string; conversation_id?: string; call_id?: string; call_kind?: string };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const json = (o: unknown, status = 200) =>
    new Response(JSON.stringify(o), { status, headers: { ...CORS, "content-type": "application/json" } });

  // quem está chamando precisa estar logado
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: auth, error: authErr } = await sb.auth.getUser(jwt);
  const caller = auth?.user?.id;
  if (!caller) {
    console.warn("[push] AUTH_REQUIRED", authErr?.message || "sem usuário", jwt ? "com token" : "sem token");
    return json({ error: "AUTH_REQUIRED", detail: authErr?.message || null }, 401);
  }

  const { user_id, title = "Basher", body = "Nova mensagem", url = "/", conversation_id, kind = "message", call_id, call_kind } =
    await req.json().catch(() => ({}));

  const m: Msg = { title: String(title).slice(0, 80), body: String(body).slice(0, 180), url, kind, conversation_id, call_id, call_kind };

  // envia para um usuário específico (todos os aparelhos/inscrições dele)
  async function sendToUser(uid: string): Promise<number> {
    let s = 0;
    const { data: allTokens } = await sb.from("push_tokens").select("token,platform").eq("user_id", uid);
    const hasVoip = kind === "call" && !!call_id && (allTokens ?? []).some((t) => t.platform === "ios_voip");
    const tokens = (allTokens ?? []).filter((t) =>
      t.platform === "ios_voip" ? hasVoip : t.platform === "ios" ? !hasVoip : true);
    await Promise.all(tokens.map(async ({ token, platform }) => {
      const res = platform === "android" ? await sendFcm(token, m) : await sendApns(token, m, platform === "ios_voip");
      if (res === "ok") s++;
      if (res === "gone") await sb.from("push_tokens").delete().eq("user_id", uid).eq("token", token);
    }));
    const { data: subs } = await sb.from("push_subscriptions").select("subscription").eq("user_id", uid);
    await Promise.all((subs ?? []).map(async ({ subscription }) => { if (await sendWebPush(subscription, m)) s++; }));
    return s;
  }

  // aviso para administradores (ex.: nova denúncia). Qualquer usuário logado pode disparar,
  // mas o texto é fixo e só vai para os admins — nenhum dado sensível é exposto a quem chama.
  if (kind === "admin_report" || kind === "admin") {
    const { data: admins } = await sb.from("app_admins").select("user_id");
    let sent = 0;
    for (const a of admins ?? []) { if (a.user_id !== caller) sent += await sendToUser(a.user_id); }
    console.log("[push] admin_report", { admins: admins?.length ?? 0, sent });
    return json({ sent, admins: admins?.length ?? 0 });
  }

  if (!user_id) return json({ error: "user_id required" }, 400);
  if (user_id === caller) return json({ sent: 0 });

  if (conversation_id) {
    const { data: rows, error: qErr } = await sb.from("conversation_members")
      .select("user_id,muted,calls_enabled").eq("conversation_id", conversation_id).in("user_id", [caller, user_id]);
    if (qErr) {
      console.error("[push] membros:", qErr.message);
      return json({ error: "DB_ERROR", detail: qErr.message }, 500);
    }
    const target = rows?.find((r) => r.user_id === user_id);
    if (!target || !rows?.some((r) => r.user_id === caller)) {
      console.warn("[push] NOT_MEMBER", { conversation_id, caller, user_id, found: rows?.length });
      return json({ error: "NOT_MEMBER" }, 403);
    }
    if (kind === "call" ? !target.calls_enabled : target.muted) return json({ sent: 0, skipped: "muted" });
  }

  const sent = await sendToUser(user_id);
  console.log("[push]", { kind, user_id, sent });
  return json({ sent });
});

