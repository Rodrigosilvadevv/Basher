import { Capacitor } from '@capacitor/core';
import { supabase } from '../lib/supabase.js';
import { env } from '../lib/env.js';

// ── APNs nativo (iOS) ─────────────────────────────────────────────────────────
// O token do APNs é por APARELHO, não por usuário. Se o app troca de conta
// sem fechar (logout/login dentro da mesma sessão), o React só montava este
// listener UMA vez (useEffect com deps []), então a conta nova nunca ganhava
// uma linha em push_tokens e ficava sem notificação nenhuma. Agora o estado de
// "qual usuário é o dono do token agora" fica numa variável de módulo, os
// listeners são presos uma única vez (evita duplicar handler), e cada troca de
// conta chama registerAPNs(novoId) de novo, que re-dispara 'registration' com
// o MESMO device token e faz o upsert pro usuário certo.
let apnsListenersBound = false;
let currentUserId = null;
let currentApnsToken = null;

// Funciona para iPhone (APNs) e Android (FCM): o plugin devolve o token certo de cada um.
export async function registerAPNs(userId) {
  if (!Capacitor.isNativePlatform()) return;
  currentUserId = userId;
  const platform = Capacitor.getPlatform() === 'android' ? 'android' : 'ios';
  // Sem o Firebase configurado, PushNotifications.register() derruba o app no Android.
  if (platform === 'android' && !env.ANDROID_PUSH) return;
  try {
    const { PushNotifications } = await import('@capacitor/push-notifications');
    if (platform === 'android') {
      // canais do Android 8+: mensagens e ligações (ligação toca com prioridade alta)
      await PushNotifications.createChannel({ id: 'messages', name: 'Mensagens', importance: 4, sound: 'default', vibration: true }).catch(() => {});
      await PushNotifications.createChannel({ id: 'calls', name: 'Ligações', importance: 5, sound: 'default', vibration: true }).catch(() => {});
    }

    if (!apnsListenersBound) {
      apnsListenersBound = true;

      // Listeners ANTES do register() para não perder o evento de token
      PushNotifications.addListener('registration', async ({ value: token }) => {
        currentApnsToken = token;
        let uid = currentUserId;
        if (!uid) {
          const { data: { session } } = await supabase.auth.getSession();
          uid = session?.user?.id;
        }
        if (!uid) return;
        const { error } = await supabase.from('push_tokens').upsert(
          { user_id: uid, token, platform, updated_at: new Date().toISOString() },
          { onConflict: 'user_id,token' }
        );
        if (error) {
          console.error('[push] erro upsert:', error.message);
          window.dispatchEvent(new CustomEvent('basher:toast', { detail: `Notificações: não salvou o aparelho (${error.message})` }));
        }
      });

      PushNotifications.addListener('registrationError', (err) => {
        console.error('[push] ERRO registro:', err);
        window.dispatchEvent(new CustomEvent('basher:toast', { detail: `Notificações: o registro do aparelho falhou (${err?.error || err?.message || 'erro'})` }));
      });

      // Abre a tela certa quando o usuário toca na notificação
      PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => {
        const url = notification?.data?.url;
        if (url) window.dispatchEvent(new CustomEvent('basher:navigate', { detail: url }));
      });
    }

    const perm = await PushNotifications.requestPermissions();
    if (perm.receive !== 'granted') return;
    // Re-chamar register() é seguro: dispara 'registration' de novo com o
    // mesmo token do aparelho, o que refaz o upsert pro usuário atual.
    await PushNotifications.register();
  } catch (e) {
    console.error('[push] exception', e);
  }
}

// Chamar no logout: tira o token deste aparelho da conta que está saindo,
// pra essa conta não continuar recebendo push num aparelho que não é mais
// dela (e pra não ficar com token "ocupado" quando outra conta entrar).
export async function unregisterAPNs(userId) {
  if (!userId) return;
  // ao sair da conta, este iPhone para de receber ligações (CallKit) dessa conta
  try { await supabase.from('push_tokens').delete().eq('user_id', userId).eq('platform', 'ios_voip'); } catch { /* */ }
  if (!currentApnsToken) return;
  try {
    await supabase.from('push_tokens')
      .delete()
      .eq('user_id', userId)
      .eq('token', currentApnsToken);
  } catch (e) {
    console.warn('[push] erro ao remover token', e);
  }
  if (currentUserId === userId) currentUserId = null;
}

// ── Web Push (PWA) ────────────────────────────────────────────────────────────
function urlB64ToUint8(base64String) {
  const pad = '='.repeat((4 - base64String.length % 4) % 4)
  const base64 = (base64String + pad).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)))
}

export async function registerWebPush(userId) {
  if (Capacitor.isNativePlatform()) return   // iOS usa APNs
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return
  try {
    const reg = await navigator.serviceWorker.register('/sw.js')
    const perm = await Notification.requestPermission()
    if (perm !== 'granted') return

    const vapidKey = import.meta.env.VITE_VAPID_PUBLIC_KEY
    if (!vapidKey) return

    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlB64ToUint8(vapidKey)
    })

    // Salva no banco (troca a inscrição antiga deste navegador pela nova)
    const json = sub.toJSON()
    await supabase.from('push_subscriptions').delete().eq('user_id', userId).filter('subscription->>endpoint', 'eq', json.endpoint)
    await supabase.from('push_subscriptions').insert({ user_id: userId, subscription: json })

    console.log('[push] subscription registrada')
  } catch (e) {
    console.warn('[push]', e)
  }
}

// conversation_id faz o servidor respeitar "silenciar" e "não receber ligações".
export async function sendPushToUser(userId, { title, body, url, conversation_id, kind = 'message', call_id, call_kind } = {}) {
  try {
    const { data, error } = await supabase.functions.invoke('push-notify', {
      body: { user_id: userId, title, body, url, conversation_id, kind, call_id, call_kind }
    })
    if (error) console.warn('[push] recusado', error.message || error)
    else if (data && !data.sent) console.info('[push] nenhum aparelho recebeu', data)
  } catch (e) {
    console.warn('[push] erro ao enviar', e)
  }
}

// ── Notificação local (Encontro Seguro) ───────────────────────────────────────
export async function scheduleLocal({ id, title, body, at }) {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    const p = await LocalNotifications.requestPermissions();
    if (p.display !== 'granted') return;
    await LocalNotifications.schedule({ notifications: [{ id, title, body, schedule: { at: new Date(at) } }] });
  } catch (e) {
    console.warn('[notif]', e);
  }
}

export async function cancelLocal(id) {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    await LocalNotifications.cancel({ notifications: [{ id }] });
  } catch { /* noop */ }
}