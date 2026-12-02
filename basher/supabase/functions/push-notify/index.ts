import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// ── Helpers ───────────────────────────────────────────────────────────────────

function b64ToUint8(b64: string): Uint8Array {
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - b64.length % 4)
  const b = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + pad)
  return Uint8Array.from(b, c => c.charCodeAt(0))
}

function encodeB64Url(data: ArrayBuffer | Uint8Array): string {
  return btoa(String.fromCharCode(...new Uint8Array(data instanceof ArrayBuffer ? data : data.buffer)))
    .replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
}

function encodeJSON(obj: object): string {
  return encodeB64Url(new TextEncoder().encode(JSON.stringify(obj)))
}

// ── VAPID JWT (Web Push) ──────────────────────────────────────────────────────

async function vapidJWT(audience: string): Promise<string> {
  const privKeyB64 = Deno.env.get('VAPID_PRIVATE_KEY')!
  const email      = Deno.env.get('VAPID_EMAIL') ?? 'mailto:contato@basher.com.br'

  const header  = { alg: 'ES256', typ: 'JWT' }
  const payload = { aud: audience, exp: Math.floor(Date.now() / 1000) + 43200, sub: email }
  const toSign  = `${encodeJSON(header)}.${encodeJSON(payload)}`

  const key = await crypto.subtle.importKey(
    'pkcs8', b64ToUint8(privKeyB64),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false, ['sign']
  )
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key, new TextEncoder().encode(toSign)
  )
  return `${toSign}.${encodeB64Url(sig)}`
}

// ── APNs JWT (iOS Push) ───────────────────────────────────────────────────────

async function apnsJWT(): Promise<string> {
  const p8Raw  = Deno.env.get('APNS_KEY_P8')!
  const keyId  = Deno.env.get('APNS_KEY_ID')!
  const teamId = Deno.env.get('APNS_KEY_TEAM_ID')!

  // Remove PEM headers/footers e espaços
  const p8b64 = p8Raw
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '')

  const header  = { alg: 'ES256', kid: keyId }
  const payload = { iss: teamId, iat: Math.floor(Date.now() / 1000) }
  const toSign  = `${encodeJSON(header)}.${encodeJSON(payload)}`

  const key = await crypto.subtle.importKey(
    'pkcs8', b64ToUint8(p8b64),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false, ['sign']
  )
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key, new TextEncoder().encode(toSign)
  )
  return `${toSign}.${encodeB64Url(sig)}`
}

// ── Envio APNs ────────────────────────────────────────────────────────────────

async function sendAPNs(
  token: string,
  title: string,
  body: string,
  url?: string,
  data?: Record<string, unknown>
): Promise<{ ok: boolean; status: number }> {
  const bundleId = Deno.env.get('APNS_BUNDLE_ID')!
  const jwt = await apnsJWT()

  const apnsPayload = {
    aps: {
      alert: { title, body: body ?? '' },
      badge: 1,
      sound: 'default',
    },
    url: url ?? '/',
    ...data,
  }

  const res = await fetch(`https://api.push.apple.com/3/device/${token}`, {
    method: 'POST',
    headers: {
      'authorization': `bearer ${jwt}`,
      'apns-topic': bundleId,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'content-type': 'application/json',
    },
    body: JSON.stringify(apnsPayload),
  })

  return { ok: res.ok, status: res.status }
}

// ── Handler principal ─────────────────────────────────────────────────────────

serve(async (req) => {
  try {
    const { user_id, title, body, icon, data, url } = await req.json()

    if (!user_id || !title) {
      return new Response(JSON.stringify({ error: 'user_id e title obrigatórios' }), { status: 400 })
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    )

    let sent = 0

    // ── 1. Web Push (VAPID) ──────────────────────────────────────────────────
    const { data: webRows } = await supabase
      .from('push_subscriptions')
      .select('subscription')
      .eq('user_id', user_id)

    if (webRows && webRows.length > 0) {
      const webPayload = JSON.stringify({
        title, body: body ?? '', icon: icon ?? '/icon.svg', badge: '/icon.svg',
        data: { url: url ?? '/', ...data },
      })

      for (const row of webRows) {
        const sub = row.subscription
        const pushUrl = new URL(sub.endpoint)
        const audience = `${pushUrl.protocol}//${pushUrl.host}`
        const jwt = await vapidJWT(audience)
        const pubKey = Deno.env.get('VAPID_PUBLIC_KEY')!

        const res = await fetch(sub.endpoint, {
          method: 'POST',
          headers: {
            'Authorization': `vapid t=${jwt},k=${pubKey}`,
            'Content-Type': 'application/json',
            'TTL': '86400',
          },
          body: webPayload,
        })

        if (res.ok) sent++
        else if (res.status === 410) {
          await supabase.from('push_subscriptions')
            .delete().eq('user_id', user_id).eq('subscription->>endpoint', sub.endpoint)
        }
      }
    }

    // ── 2. APNs nativo (iOS) ─────────────────────────────────────────────────
    const { data: iosRows } = await supabase
      .from('push_tokens')
      .select('token, id')
      .eq('user_id', user_id)
      .eq('platform', 'ios')

    if (iosRows && iosRows.length > 0) {
      for (const row of iosRows) {
        const { ok, status } = await sendAPNs(row.token, title, body ?? '', url, data)
        if (ok) {
          sent++
        } else if (status === 410 || status === 400) {
          // Token expirado ou inválido — remove
          await supabase.from('push_tokens').delete().eq('id', row.id)
        }
      }
    }

    return new Response(JSON.stringify({ ok: true, sent }), { status: 200 })
  } catch (e) {
    console.error('[push-notify]', e)
    return new Response(JSON.stringify({ error: String(e) }), { status: 500 })
  }
})