// Implementação real (Supabase + servidor no Render).
// O mockApi.js implementa exatamente a mesma interface para o modo demonstração.
import { Capacitor } from '@capacitor/core';
import { supabase } from '../lib/supabase';
import { env } from '../lib/env';
import { AppError, toAppError } from '../lib/errors';
import { compressImage, uid as newId } from '../lib/image';
import { sendPushToUser, unregisterAPNs } from '../services/notifications';

const unwrap = ({ data, error }) => {
  if (error) throw toAppError(error);
  return data;
};

async function session() {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new AppError('AUTH_REQUIRED');
  return data.session;
}
const myId = async () => (await session()).user.id;

// Nome de quem envia, usado como título do push (estilo WhatsApp).
let myNameCache = null;
async function myDisplayName() {
  if (myNameCache) return myNameCache;
  try {
    const id = await myId();
    const { data } = await supabase.from('profiles').select('display_name').eq('id', id).single();
    myNameCache = data?.display_name || 'Alguém';
  } catch {
    myNameCache = 'Alguém';
  }
  return myNameCache;
}

const TAP_PUSH_TEXT = {
  fire: 'mandou uma faísca 🔥',
  wave: 'mandou um oi 👋',
  wink: 'mandou uma piscadinha 😏',
};

async function notifyTap(to, kind) {
  await sendPushToUser(to, {
    title: await myDisplayName(),
    body: TAP_PUSH_TEXT[kind] || 'mandou um toque pra você',
    url: '/chats',
    kind: 'tap',
  });
}

async function notifyOthers(convId, me, message) {
  const members = unwrap(
    await supabase.from('conversation_members')
      .select('user_id')
      .eq('conversation_id', convId),
  );
  const others = (members || []).filter((m) => m.user_id !== me);
  if (!others.length) return;

  const preview = message.kind === 'image'
    ? '📷 Foto'
    : (message.kind === 'audio' ? '🎤 Áudio' : (message.body || 'Nova mensagem'));

  const from = await myDisplayName();

  await Promise.all(
    others.map((o) => sendPushToUser(o.user_id, {
      title: from,
      body: preview,
      url: `/chat/${convId}`,
      conversation_id: convId,
      kind: 'message',
    })),
  );
}

async function server(path, body) {
  const s = await session();
  const res = await fetch(env.API_URL + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.access_token}` },
    body: JSON.stringify(body || {}),
  }).catch((e) => {
    throw new AppError('NETWORK', `Sem conexão com o servidor (${env.API_URL || 'endereço não configurado'}): ${e?.message || e}`);
  });
  const json = await res.json().catch(() => null);
  if (!json) throw new AppError('SERVER', `Resposta inválida do servidor (${env.API_URL || 'endereço não configurado'}, HTTP ${res.status}).`);
  if (!res.ok) {
    const known = toAppError(json.error || '');
    if (known.code !== 'UNKNOWN') throw known;
    throw new AppError('SERVER', `Servidor recusou: ${json.error || 'HTTP ' + res.status}`);
  }
  return json;
}

// selo de verificado (consulta separada para não mexer nas funções de busca)
async function withVerified(rows) {
  if (!rows?.length) return rows;
  const { data } = await supabase.rpc('verified_ids', { p_ids: rows.map((r) => r.id) });
  const set = new Set(data || []);
  const { data: amb } = await supabase.rpc('ambassador_ids', { p_ids: rows.map((r) => r.id) });
  const ambSet = new Set(amb || []);
  return rows.map((r) => ({ ...r, verified: set.has(r.id), ambassador: ambSet.has(r.id) }));
}

async function uploadTo(bucket, path, file, opts) {
  const blob = file.type?.startsWith('image/') ? await compressImage(file, opts) : file;
  unwrap(await supabase.storage.from(bucket).upload(path, blob, { contentType: blob.type || 'image/jpeg', upsert: false, cacheControl: '31536000' }));
  return bucket === 'photos' || bucket === 'posts' ? supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl : null;
}

const signedCache = new Map();
async function signed(bucket, paths, ttl = 3600) {
  const missing = paths.filter((p) => !signedCache.has(bucket + p) || signedCache.get(bucket + p).exp < Date.now());
  if (missing.length) {
    const data = unwrap(await supabase.storage.from(bucket).createSignedUrls(missing, ttl));
    data.forEach((d) => d.signedUrl && signedCache.set(bucket + d.path, { url: d.signedUrl, exp: Date.now() + (ttl - 60) * 1000 }));
  }
  return paths.map((p) => signedCache.get(bucket + p)?.url || null);
}

// ===================================================================
export const api = {
  demo: false,

  // ---------------- Autenticação ----------------
  auth: {
    async getSession() {
      const { data } = await supabase.auth.getSession();
      return data.session;
    },
    onChange(cb) {
      const { data } = supabase.auth.onAuthStateChange((_e, s) => cb(s));
      return () => data.subscription.unsubscribe();
    },
    async signIn(provider) {
      const native = Capacitor.isNativePlatform();

      // ── Apple nativo (iOS) ──────────────────────────────────────────────
      if (provider === 'apple' && native) {
        const { SignInWithApple } = await import('@capacitor-community/apple-sign-in');

        // Apple exige o nonce em SHA-256; Supabase precisa do raw pra verificar
        const rawNonce = Math.random().toString(36).slice(2);
        const hashBuffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawNonce));
        const hashedNonce = Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');

        const result = await SignInWithApple.authorize({
          clientId: 'br.com.basher.app',
          redirectURI: 'https://x/',
          scopes: 'email name',
          state: Math.random().toString(36).slice(2),
          nonce: hashedNonce,  // Apple recebe o hash
        });
        const { identityToken } = result.response;
        const { error } = await supabase.auth.signInWithIdToken({
          provider: 'apple',
          token: identityToken,
          nonce: rawNonce,     // Supabase recebe o raw
        });
        if (error) throw toAppError(error);
        const fn = result.response || {};
        const full = [fn.givenName, fn.familyName].filter(Boolean).join(' ').trim();
        if (full) {
          await supabase.auth.updateUser({ data: { full_name: full, name: full } }).catch(() => {});
          try { localStorage.setItem('basher_apple_name', fn.givenName || full); } catch {}
        }
        return;
      }

      // ── Google / Apple web (PWA / fallback) ────────────────────────────
      const redirectTo = native ? env.DEEP_LINK : `${window.location.origin}/auth/callback`;
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider,
        options: { redirectTo, skipBrowserRedirect: native, scopes: provider === 'apple' ? 'name email' : undefined },
      });
      if (error) throw toAppError(error);
      if (native) {
        const { Browser } = await import('@capacitor/browser');
        await Browser.open({ url: data.url, presentationStyle: 'popover' });
      }
    },
    // ── E-mail e senha (sem confirmação de e-mail e sem recuperação de senha) ──
    async signInWithEmail(email, password) {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw toAppError(error);
    },
    async signUpWithEmail(email, password) {
      const { data, error } = await supabase.auth.signUp({ email, password });
      if (error) throw toAppError(error);
      // Se o e-mail já existe, o Supabase devolve um usuário sem identidades.
      if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        throw new AppError('EMAIL_TAKEN');
      }
      if (!data?.session) {
        const r = await supabase.auth.signInWithPassword({ email, password });
        if (r.error) throw toAppError(r.error);
      }
    },
    // iOS: o OAuth volta por deep link basher://auth/callback?code=...
    async handleDeepLink(url) {
      if (!url?.startsWith(env.DEEP_LINK)) return false;
      const code = new URL(url.replace('basher://', 'https://x/')).searchParams.get('code');
      if (code) unwrap(await supabase.auth.exchangeCodeForSession(code));
      try {
        const { Browser } = await import('@capacitor/browser');
        await Browser.close();
      } catch { /* já fechado */ }
      return true;
    },
    async signOut() {
      try {
        const uid = await myId();
        await unregisterAPNs(uid);
      } catch { /* sem sessão/token, segue o sign-out normalmente */ }
      await supabase.auth.signOut();
    },
    async deleteAccount() {
      try {
        const uid = await myId();
        await unregisterAPNs(uid);
      } catch { /* noop */ }
      await server('/account/delete');
      await supabase.auth.signOut();
    },
  },

  // ---------------- Eu ----------------
  async getMe() {
    const s = await session();
    const id = s.user.id;
    const [profile, priv, status, photos] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', id).single().then(unwrap),
      supabase.from('profile_private').select('birthdate,age_verified_at,incognito,hide_read_receipts,hide_distance,hide_age,on_prep,last_tested,show_health,accepted_terms_at,sensitive_consent_at').eq('id', id).single().then(unwrap),
      supabase.rpc('my_status').then(unwrap),
      supabase.from('photos').select('id,url,path,sort').eq('user_id', id).order('sort').then(unwrap),
    ]);
    return {
      id,
      email: s.user.email,
      provider: s.user.app_metadata?.provider,
      profile,
      private: priv,
      photos,
      status,
    };
  },
  async myStatus() {
    return unwrap(await supabase.rpc('my_status'));
  },
  async updateProfile(patch) {
    const id = await myId();
    return unwrap(await supabase.from('profiles').update(patch).eq('id', id).select('*').single());
  },
  async updatePrivate(patch) {
    const id = await myId();
    return unwrap(await supabase.from('profile_private').update(patch).eq('id', id).select('birthdate,age_verified_at,incognito,hide_read_receipts,hide_distance,hide_age,on_prep,last_tested,show_health,accepted_terms_at,sensitive_consent_at').single());
  },
  async recordAgeSignal(lower, source) {
    return unwrap(await supabase.rpc('record_age_signal', { p_lower: lower, p_source: source }));
  },
  async completeOnboarding() {
    return unwrap(await supabase.rpc('complete_onboarding'));
  },
  async updateLocation(lat, lng) {
    unwrap(await supabase.rpc('update_my_location', { p_lat: lat, p_lng: lng }));
  },

  // ---------------- Fotos do perfil ----------------
  async uploadPhoto(file, sort = 0) {
    const id = await myId();
    const path = `${id}/${newId()}.jpg`;
    const url = await uploadTo('photos', path, file);
    return unwrap(await supabase.from('photos').insert({ user_id: id, path, url, sort }).select('id,url,path,sort').single());
  },
  async deletePhoto(photo) {
    unwrap(await supabase.from('photos').delete().eq('id', photo.id));
    await supabase.storage.from('photos').remove([photo.path]);
  },
  async reorderPhotos(photos) {
    await Promise.all(photos.map((p, i) => supabase.from('photos').update({ sort: i }).eq('id', p.id)));
  },

  // ---------------- Descoberta ----------------
  async nearby({ filters = {}, offset = 0, limit = 60, explore = null } = {}) {
    const rows = unwrap(
      await supabase.rpc('nearby_profiles', {
        p_lat: explore?.lat ?? null,
        p_lng: explore?.lng ?? null,
        p_filters: filters,
        p_limit: limit,
        p_offset: offset,
      }),
    ) || [];
    return withVerified(rows);
  },
  async getProfile(id) {
    const p = unwrap(await supabase.rpc('get_profile', { p_id: id }));
    if (!p) throw new AppError('NOT_FOUND');
    return (await withVerified([p]))[0];
  },
  async myViewers() {
    return unwrap(await supabase.rpc('my_viewers'));
  },
  async sendTap(to, kind) {
    unwrap(await supabase.rpc('send_tap', { p_to: to, p_kind: kind }));
    notifyTap(to, kind).catch((e) => console.warn('[push] notifyTap falhou', e));
  },
  async myTaps() {
    return unwrap(await supabase.rpc('my_taps'));
  },
  async markTapsSeen() {
    await supabase.rpc('mark_taps_seen');
  },

  // ---------------- Álbuns privados ----------------
  async myAlbums() {
    const id = await myId();
    const rows = unwrap(
      await supabase.from('albums').select('id,title,created_at,album_items(id,path)').eq('owner_id', id).order('created_at'),
    );
    return Promise.all(
      rows.map(async (a) => {
        const cover = a.album_items?.[0]?.path;
        return { id: a.id, title: a.title, created_at: a.created_at, count: a.album_items?.length || 0, cover: cover ? (await signed('albums', [cover]))[0] : null };
      }),
    );
  },
  async createAlbum(title) {
    const id = await myId();
    return unwrap(await supabase.from('albums').insert({ owner_id: id, title }).select('id,title,created_at').single());
  },
  async renameAlbum(albumId, title) {
    unwrap(await supabase.from('albums').update({ title }).eq('id', albumId));
  },
  async deleteAlbum(albumId) {
    const id = await myId();
    const items = unwrap(await supabase.from('album_items').select('path').eq('album_id', albumId));
    if (items.length) await supabase.storage.from('albums').remove(items.map((i) => i.path));
    unwrap(await supabase.from('albums').delete().eq('id', albumId).eq('owner_id', id));
  },
  async albumItems(albumId) {
    const items = unwrap(await supabase.from('album_items').select('id,path,media_type,created_at').eq('album_id', albumId).order('created_at'));
    const urls = await signed('albums', items.map((i) => i.path));
    return items.map((i, k) => ({ ...i, url: urls[k] }));
  },
  async albumMeta(albumId) {
    return unwrap(await supabase.from('albums').select('id,title,owner_id').eq('id', albumId).single());
  },
  async addAlbumItem(albumId, file) {
    const id = await myId();
    const isVideo = file.type?.startsWith('video/');
    const path = `${id}/${albumId}/${newId()}.${isVideo ? 'mp4' : 'jpg'}`;
    await uploadTo('albums', path, file);
    return unwrap(await supabase.from('album_items').insert({ album_id: albumId, owner_id: id, path, media_type: isVideo ? 'video' : 'image' }).select('id,path,media_type').single());
  },
  async deleteAlbumItem(item) {
    unwrap(await supabase.from('album_items').delete().eq('id', item.id));
    await supabase.storage.from('albums').remove([item.path]);
  },
  async albumShares(albumId) {
    const rows = unwrap(
      await supabase.from('album_shares')
        .select('id,created_at,expires_at,revoked_at,recipient:profiles!album_shares_recipient_id_fkey(id,display_name,avatar_url)')
        .eq('album_id', albumId).is('revoked_at', null).order('created_at', { ascending: false }),
    );
    return rows.filter((r) => !r.expires_at || new Date(r.expires_at) > new Date());
  },
  async shareAlbum(albumId, to, hours) {
    return unwrap(await supabase.rpc('share_album', { p_album: albumId, p_recipient: to, p_expires_hours: hours }));
  },
  async revokeShare(shareId) {
    unwrap(await supabase.rpc('revoke_album_share', { p_share: shareId }));
  },
  async requestAlbum(owner) {
    return unwrap(await supabase.rpc('request_album', { p_owner: owner }));
  },
  async myAlbumRequests() {
    return unwrap(await supabase.rpc('my_album_requests'));
  },
  async declineAlbumRequest(id) {
    unwrap(await supabase.rpc('decline_album_request', { p_request: id }));
  },

  // ---------------- Conversas ----------------
  async conversations() {
    return unwrap(await supabase.rpc('my_conversations'));
  },
  async openDirect(userId) {
    return unwrap(await supabase.rpc('get_or_create_direct', { p_other: userId }));
  },
  async conversation(convId) {
    const me = await myId();
    const conv = unwrap(await supabase.from('conversations').select('*').eq('id', convId).single());
    const members = unwrap(
      await supabase.from('conversation_members')
        .select('role,user_id,muted,muted_until,calls_enabled,profile:profiles(id,display_name,avatar_url,last_active)')
        .eq('conversation_id', convId),
    );
    const other = conv.is_group ? null : members.find((m) => m.user_id !== me)?.profile;
    const mine = members.find((m) => m.user_id === me);
    return { ...conv, members, other, myRole: mine?.role, muted: !!mine?.muted, calls_enabled: mine?.calls_enabled !== false };
  },
  async messages(convId, before = null) {
    let q = supabase.from('messages').select('*').eq('conversation_id', convId).order('created_at', { ascending: false }).limit(50);
    if (before) q = q.lt('created_at', before);
    const rows = unwrap(await q).reverse();
    return hydrateImages(rows);
  },
  async send(convId, { kind = 'text', body = '', meta = {} }) {
    const me = await myId();
    const row = unwrap(await supabase.from('messages').insert({ conversation_id: convId, sender_id: me, kind, body, meta }).select('*').single());
    const message = (await hydrateImages([row]))[0];
    notifyOthers(convId, me, message).catch((e) => console.warn('[push] notifyOthers falhou', e));
    return message;
  },
  async sendImage(convId, file, extraMeta = {}) {
    const path = `${convId}/${newId()}.jpg`;
    await uploadTo('chat', path, file, { max: 1280 });
    return api.send(convId, { kind: 'image', meta: { path, ...extraMeta } });
  },
  async sendAudio(convId, blob, durationSec) {
    const mime = blob.type || 'audio/mp4';
    const ext = /mp4|aac|m4a/i.test(mime) ? 'm4a' : /ogg/i.test(mime) ? 'ogg' : /mpeg|mp3/i.test(mime) ? 'mp3' : 'webm';
    const path = `${convId}/${newId()}.${ext}`;
    unwrap(await supabase.storage.from('chat').upload(path, blob, { contentType: mime, upsert: false, cacheControl: '31536000' }));
    return api.send(convId, { kind: 'audio', meta: { path, dur: Math.round(durationSec || 0), mime } });
  },
  async unsend(messageId) {
    unwrap(await supabase.rpc('unsend_message', { p_message: messageId }));
  },
  async markRead(convId) {
    await supabase.rpc('mark_read', { p_conv: convId });
  },
  subscribeConversation(convId, { onMessage, onUpdate, onTyping }) {
    // mensagens: canal próprio desta tela (nome único evita colisão ao reabrir a conversa)
    const db = supabase
      .channel(`msgs:${convId}:${newId()}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${convId}` },
        async (p) => onMessage?.((await hydrateImages([p.new]))[0]))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages', filter: `conversation_id=eq.${convId}` },
        (p) => onUpdate?.(p.new))
      .subscribe();
    // "digitando…": canal broadcast compartilhado pelos dois lados da conversa
    const live = supabase
      .channel(`typing:${convId}`, { config: { broadcast: { self: false } } })
      .on('broadcast', { event: 'typing' }, (p) => onTyping?.(p.payload))
      .subscribe();
    return {
      typing: (payload) => live.send({ type: 'broadcast', event: 'typing', payload }).catch(() => {}),
      close: () => {
        supabase.removeChannel(db);
        supabase.removeChannel(live);
      },
    };
  },
  subscribeInbox(onEvent) {
    const ch = supabase
      .channel(`inbox:${newId()}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (p) => onEvent({ type: 'message', row: p.new }))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'taps' }, (p) => onEvent({ type: 'tap', row: p.new }))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'album_requests' }, (p) => onEvent({ type: 'album_request', row: p.new }))
      .subscribe();
    return () => supabase.removeChannel(ch);
  },
  async createGroup(title, memberIds, description) {
    return unwrap(await supabase.rpc('create_group', { p_title: title, p_members: memberIds, p_description: description || null }));
  },
  async updateGroup(convId, patch) {
    unwrap(await supabase.from('conversations').update(patch).eq('id', convId).select('id').single());
  },
  async setGroupPhoto(convId, file) {
    const path = `groups/${convId}/${newId()}.jpg`;
    const url = await uploadTo('photos', path, file, { max: 512 });
    unwrap(await supabase.from('conversations').update({ avatar_url: url }).eq('id', convId));
    return url;
  },
  async addGroupMembers(convId, ids) {
    return unwrap(await supabase.rpc('add_group_members', { p_conv: convId, p_members: ids }));
  },
  async muteGroupMember(convId, userId, minutes) {
    unwrap(await supabase.rpc('mute_group_member', { p_conv: convId, p_user: userId, p_minutes: minutes }));
  },
  async modDeleteMessage(messageId) {
    unwrap(await supabase.rpc('mod_delete_message', { p_message: messageId }));
  },
  async setGroupRole(convId, userId, role) {
    unwrap(await supabase.rpc('set_group_role', { p_conv: convId, p_user: userId, p_role: role }));
  },
  async removeGroupMember(convId, userId) {
    unwrap(await supabase.rpc('remove_group_member', { p_conv: convId, p_user: userId }));
  },
  async joinGroup(code) {
    return unwrap(await supabase.rpc('join_group', { p_code: code.trim() }));
  },
  // grupos globais (descoberta por nome + aprovação do admin)
  async createPublicGroup(title, description, limit) {
    return unwrap(await supabase.rpc('create_public_group', { p_title: title, p_description: description || null, p_limit: limit || null }));
  },
  async searchPublicGroups(q) {
    return unwrap(await supabase.rpc('search_public_groups', { p_q: q || null })) || [];
  },
  async requestJoinGroup(convId) {
    return unwrap(await supabase.rpc('request_join_group', { p_conv: convId }));
  },
  async groupRequests(convId) {
    return unwrap(await supabase.rpc('group_requests', { p_conv: convId })) || [];
  },
  async reviewJoinRequest(convId, userId, approve) {
    unwrap(await supabase.rpc('review_join_request', { p_conv: convId, p_user: userId, p_approve: approve }));
  },
  async leaveConversation(convId) {
    const me = await myId();
    unwrap(await supabase.from('conversation_members').delete().eq('conversation_id', convId).eq('user_id', me));
  },
  async setCallsEnabled(convId, calls_enabled) {
    const me = await myId();
    unwrap(await supabase.from('conversation_members').update({ calls_enabled }).eq('conversation_id', convId).eq('user_id', me));
  },
  // "visto": até quando cada pessoa leu (null = escondido)
  async conversationSeen(convId) {
    return unwrap(await supabase.rpc('conversation_seen', { p_conv: convId })) || [];
  },
  subscribeSeen(convId, onChange) {
    const ch = supabase
      .channel(`seen:${convId}:${newId()}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'conversation_members', filter: `conversation_id=eq.${convId}` }, () => onChange())
      .subscribe();
    return () => supabase.removeChannel(ch);
  },

  // ---------------- Ligações ----------------
  async canCall(convId) {
    return unwrap(await supabase.rpc('can_call', { p_conv: convId }));
  },
  async startCall(convId, kind) {
    return unwrap(await supabase.rpc('start_call', { p_conv: convId, p_kind: kind }));
  },
  async updateCall(callId, status) {
    unwrap(await supabase.rpc('update_call', { p_call: callId, p_status: status }));
  },
  async pendingCalls() {
    const me = await myId();
    const since = new Date(Date.now() - 45000).toISOString();
    return unwrap(await supabase.from('calls').select('*').eq('status', 'ringing').gt('created_at', since).contains('targets', [me]));
  },
  async callStatus(callId) {
    return unwrap(await supabase.from('calls').select('*').eq('id', callId).maybeSingle());
  },
  subscribeCalls(onEvent) {
    const ch = supabase
      .channel(`calls:${newId()}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'calls' }, (p) => onEvent({ type: 'insert', row: p.new }))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'calls' }, (p) => onEvent({ type: 'update', row: p.new }))
      .subscribe();
    return () => supabase.removeChannel(ch);
  },
  callChannel(callId, onSignal) {
    let resolve;
    const ready = new Promise((r) => (resolve = r));
    const ch = supabase
      .channel(`call:${callId}`, { config: { broadcast: { self: false, ack: false } } })
      .on('broadcast', { event: 'sig' }, (p) => onSignal(p.payload))
      .subscribe((st) => st === 'SUBSCRIBED' && resolve());
    setTimeout(resolve, 4000);
    return {
      ready,
      send: (payload) => ch.send({ type: 'broadcast', event: 'sig', payload }).catch(() => {}),
      close: () => supabase.removeChannel(ch),
    };
  },

  // ---------------- Avaliação anônima de lugares ----------------
  async placeSummary(key) { return unwrap(await supabase.rpc('place_summary', { p_key: key })); },
  async placeReview(key, r) { unwrap(await supabase.rpc('place_review', { p_key: key, p_rating: r.rating, p_has_test: r.has_test, p_has_prep: r.has_prep, p_comment: r.comment || '' })); },

  // ---------------- Guia de profissionais ----------------
  async guideList(uf = null, city = null) { return unwrap(await supabase.rpc('guide_list', { p_uf: uf, p_city: city })) || []; },
  async guideRegister(d) { return unwrap(await supabase.rpc('guide_register', { p_name: d.name, p_specialty: d.specialty, p_registration: d.registration, p_city: d.city, p_uf: d.uf, p_contact: d.contact || null, p_about: d.about || null })); },
  async adminGuideList(status = 'pending') { return unwrap(await supabase.rpc('admin_guide_list', { p_status: status })) || []; },
  async adminGuideReview(id, approve) { unwrap(await supabase.rpc('admin_guide_review', { p_id: id, p_approve: approve })); },
  async adminGuideToggle(on) { unwrap(await supabase.rpc('admin_guide_toggle', { p_on: on })); },

  // ---------------- Moderação (/admin) ----------------
  async adminIsAdmin() { return !!unwrap(await supabase.rpc('is_app_admin')); },
  async adminStats() { return unwrap(await supabase.rpc('admin_stats')); },
  async adminReports(status = 'open') { return unwrap(await supabase.rpc('admin_reports', { p_status: status })) || []; },
  async adminUser(id) { return unwrap(await supabase.rpc('admin_user', { p_id: id })); },
  async adminSearch(q) { return unwrap(await supabase.rpc('admin_search', { p_q: q })) || []; },
  async adminRecentUsers(limit = 50) { return unwrap(await supabase.rpc('admin_recent_users', { p_limit: limit })) || []; },
  async adminModerate(id, action, note = '') { return unwrap(await supabase.rpc('admin_moderate', { p_user: id, p_action: action, p_note: note })); },
  // Verificação por selfie
  async myVerification() { return unwrap(await supabase.rpc('my_verification')); },
  async submitVerification(file, gesture) {
    const id = await myId();
    const path = `${id}/${Date.now()}.jpg`;
    await uploadTo('verifications', path, file, { max: 1280, quality: 0.85 });
    const r = unwrap(await supabase.rpc('verification_submit', { p_path: path, p_gesture: gesture }));
    (r?.notify || []).forEach((uid) => sendPushToUser(uid, { title: '🛡️ Nova verificação', body: 'Uma selfie aguarda revisão', url: '/admin', kind: 'verification' }));
    return r;
  },
  async adminVerifications(status = 'pending') {
    const rows = unwrap(await supabase.rpc('admin_verifications', { p_status: status })) || [];
    if (!rows.length) return rows;
    const urls = await signed('verifications', rows.map((r) => r.selfie_path), 600);
    return rows.map((r, i) => ({ ...r, selfie_url: urls[i] }));
  },
  async adminVerify(id, approve, reason = '') { unwrap(await supabase.rpc('admin_verify', { p_request: id, p_approve: approve, p_reason: reason })); },

  // Fale com a equipe
  async supportMyTicket() { return unwrap(await supabase.rpc('support_my_ticket')); },
  async supportSend(body) {
    const r = unwrap(await supabase.rpc('support_send', { p_body: body }));
    const name = (await this.getMe().catch(() => null))?.profile?.display_name || 'Usuário';
    (r?.notify || []).forEach((uid) => sendPushToUser(uid, { title: '🛟 Suporte Basher', body: `${name}: ${body.slice(0, 120)}`, url: '/admin', kind: 'support' }));
    return r;
  },
  subscribeSupport(onChange) {
    const ch = supabase.channel(`support:${newId()}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'support_messages' }, () => onChange())
      .subscribe();
    return () => supabase.removeChannel(ch);
  },
  async adminSupportList(status = 'open') { return unwrap(await supabase.rpc('admin_support_list', { p_status: status })) || []; },
  async adminSupportThread(id) { return unwrap(await supabase.rpc('admin_support_thread', { p_ticket: id })); },
  async adminSupportReply(id, body, userId) {
    const r = unwrap(await supabase.rpc('admin_support_reply', { p_ticket: id, p_body: body }));
    if (userId) sendPushToUser(userId, { title: 'Equipe Basher', body: body.slice(0, 140), url: '/suporte', kind: 'support' });
    return r;
  },
  async adminSupportClose(id) { unwrap(await supabase.rpc('admin_support_close', { p_ticket: id })); },
  async ambassadorStatus() { return unwrap(await supabase.rpc('my_ambassador_status')); },
  async ambassadorApply(instagram, contact, about) { return unwrap(await supabase.rpc('apply_ambassador', { p_instagram: instagram, p_contact: contact, p_about: about })); },
  async adminAmbassadorList(status = 'pending') { return unwrap(await supabase.rpc('admin_ambassador_list', { p_status: status })) || []; },
  async adminAmbassadorReview(userId, approve, code = null, note = null) { return unwrap(await supabase.rpc('admin_ambassador_review', { p_user: userId, p_approve: approve, p_code: code, p_note: note })); },
  async adminPromoterReport(from, to) { return unwrap(await supabase.rpc('admin_promoter_report', { p_from: from, p_to: to })) || []; },
  async adminPromoterSave(code, name, active = true, email = null) { return unwrap(await supabase.rpc('admin_promoter_save', { p_code: code, p_name: name, p_active: active, p_email: email })); },
  async myPromoter() { const { data, error } = await supabase.rpc('my_promoter'); return error ? null : data; },
  async adminRemovePhoto(photoId) { unwrap(await supabase.rpc('admin_remove_photo', { p_photo: photoId })); },
  async adminUserAlbums(userId) {
    const albums = unwrap(await supabase.rpc('admin_user_albums', { p_user: userId })) || [];
    for (const a of albums) {
      const urls = await signed('albums', (a.items || []).map((i) => i.path));
      a.items = (a.items || []).map((i, ix) => ({ ...i, url: urls[ix] }));
    }
    return albums;
  },
  async adminDeleteAlbumItem(item) {
    const path = unwrap(await supabase.rpc('admin_delete_album_item', { p_item: item.id }));
    if (path) await supabase.storage.from('albums').remove([path]).catch?.(() => {});
  },
  async adminDeleteAlbum(albumId) {
    const paths = unwrap(await supabase.rpc('admin_delete_album', { p_album: albumId })) || [];
    if (paths.length) await supabase.storage.from('albums').remove(paths).catch?.(() => {});
  },

  // ---------------- Indicação Pro ----------------
  async myReferralCode() {
    return unwrap(await supabase.rpc('my_referral_code'));
  },
  async redeemReferral(code) {
    return unwrap(await supabase.rpc('redeem_referral', { p_code: code }));
  },

  async setMuted(convId, muted) {
    const me = await myId();
    unwrap(await supabase.from('conversation_members').update({ muted }).eq('conversation_id', convId).eq('user_id', me));
  },

  // ---------------- Feed, Agora e Stories ----------------
  async posts(kind) {
    const rows = unwrap(await supabase.rpc('nearby_posts', { p_kind: kind, p_limit: 40 }));
    return rows;
  },
  async createPost({ kind, body, file }) {
    const me = await myId();
    let media_url = null;
    let media_path = null;
    if (file) {
      media_path = `${me}/${newId()}.jpg`;
      media_url = await uploadTo('posts', media_path, file);
    }
    return unwrap(await supabase.from('posts').insert({ author_id: me, kind, body, media_url, media_path }).select('id').single());
  },
  async deletePost(post) {
    unwrap(await supabase.from('posts').delete().eq('id', post.id));
  },
  async like(postId, on) {
    const me = await myId();
    if (on) unwrap(await supabase.from('post_likes').upsert({ post_id: postId, user_id: me }, { ignoreDuplicates: true }));
    else unwrap(await supabase.from('post_likes').delete().eq('post_id', postId).eq('user_id', me));
  },
  async comments(postId) {
    return unwrap(await supabase.rpc('post_comments_list', { p_post: postId }));
  },
  async addComment(postId, body) {
    const me = await myId();
    unwrap(await supabase.from('post_comments').insert({ post_id: postId, author_id: me, body }));
  },
  async storiesTray() {
    return unwrap(await supabase.rpc('stories_tray'));
  },
  async storiesOf(authorId) {
    const rows = unwrap(
      await supabase.from('stories').select('id,author_id,media_url,caption,created_at,expires_at')
        .eq('author_id', authorId).gt('expires_at', new Date().toISOString()).order('created_at'),
    );
    const author = unwrap(await supabase.from('profiles').select('id,display_name,avatar_url').eq('id', authorId).single());
    return { author, stories: rows };
  },
  // destaque: story que não expira; só o administrador consegue criar (ver migração 20261218235000)
  async highlightsOf(authorId) {
    return unwrap(
      await supabase.from('stories').select('id,author_id,media_url,caption,created_at,expires_at')
        .eq('author_id', authorId).eq('highlight', true).order('created_at'),
    ) || [];
  },
  async createHighlight(file, caption = '') {
    const me = await myId();
    const media_path = `${me}/highlight-${newId()}.jpg`;
    const media_url = await uploadTo('posts', media_path, file, { max: 1280, quality: 0.8 });
    unwrap(await supabase.from('stories').insert({ author_id: me, media_url, media_path, caption, highlight: true, expires_at: 'infinity' }));
  },
  async createStory(file, caption = '') {
    const me = await myId();
    const media_path = `${me}/story-${newId()}.jpg`;
    const media_url = await uploadTo('posts', media_path, file, { max: 1280, quality: 0.8 }); // menor = abre mais rápido
    unwrap(await supabase.from('stories').insert({ author_id: me, media_url, media_path, caption }));
  },
  async viewStory(storyId) {
    const me = await myId();
    await supabase.from('story_views').upsert({ story_id: storyId, viewer_id: me }, { ignoreDuplicates: true });
  },
  async deleteStory(storyId) {
    unwrap(await supabase.from('stories').delete().eq('id', storyId));
  },

  // ---------------- Segurança ----------------
  async block(userId) {
    const me = await myId();
    unwrap(await supabase.from('blocks').upsert({ blocker_id: me, blocked_id: userId }, { ignoreDuplicates: true }));
  },
  async unblock(userId) {
    const me = await myId();
    unwrap(await supabase.from('blocks').delete().eq('blocker_id', me).eq('blocked_id', userId));
  },
  async blocked() {
    return unwrap(await supabase.rpc('my_blocked'));
  },
  async report(userId, reason, details, block = true) {
    unwrap(await supabase.rpc('report_user', { p_user: userId, p_reason: reason, p_details: details, p_block: block }));
    // avisa os administradores (push no iPhone deles); se falhar, a denúncia já foi registrada
    supabase.functions.invoke('push-notify', { body: { kind: 'admin_report', title: 'Nova denúncia', body: 'Toque para revisar no painel.', url: '/admin' } }).catch(() => {});
  },

  // ---------------- Compras (validação no servidor) ----------------
  async verifyAppleTransaction(payload) {
    return server('/iap/apple/verify', payload);
  },
  async verifyGooglePurchase(payload) {
    return server('/iap/google/verify', payload);
  },
};

async function hydrateImages(rows) {
  const paths = rows.filter((r) => (r.kind === 'image' || r.kind === 'audio') && r.meta?.path && !r.deleted_at).map((r) => r.meta.path);
  if (!paths.length) return rows;
  const urls = await signed('chat', paths);
  const map = Object.fromEntries(paths.map((p, i) => [p, urls[i]]));
  return rows.map((r) => ((r.kind === 'image' || r.kind === 'audio') && r.meta?.path ? { ...r, meta: { ...r.meta, url: map[r.meta.path] } } : r));
}