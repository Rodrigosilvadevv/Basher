// iPhone: liga o CallKit (tela de chamada nativa do iOS) com as ligações do app.
// O lado nativo fica em ios/App/App/AppDelegate.swift (classe BasherCalls).
import { Capacitor } from '@capacitor/core';
import { api } from '../api';
import { supabase } from './supabase';
import { useApp } from '../store/useApp';
import { useCall, ringIncoming, acceptCall, declineCall, endCall } from './calls';

let savedToken = null;

async function saveVoipToken(token) {
  const uid = useApp.getState().me?.id;
  if (!uid || !supabase || savedToken === `${uid}:${token}`) return;
  const { error } = await supabase.from('push_tokens')
    .upsert({ user_id: uid, token, platform: 'ios_voip', updated_at: new Date().toISOString() }, { onConflict: 'user_id,token' });
  if (!error) savedToken = `${uid}:${token}`;
  else console.warn('[callkit] token', error.message);
}

async function loadCall(callId) {
  const row = await api.callStatus(callId);
  if (!row) return null;
  const c = await api.conversation(row.conversation_id);
  return { row, conv: { is_group: c.is_group, title: c.is_group ? c.title : c.other?.display_name, avatar_url: c.is_group ? null : c.other?.avatar_url } };
}

export function startCallKitBridge() {
  if (Capacitor.getPlatform() !== 'ios') return () => {};
  let lastToken = null;
  const onEvent = async (ev) => {
    const e = ev;
    try {
      if (e.type === 'token') {
        lastToken = e.token;
        await saveVoipToken(e.token);
      } else if (e.type === 'incoming' || e.type === 'answer') {
        if (useCall.getState().call?.id !== e.callId) {
          const r = await loadCall(e.callId);
          if (!r || r.row.status !== 'ringing') return;
          ringIncoming(r.row, r.conv);
        }
        if (e.type === 'answer' && useCall.getState().call?.id === e.callId) {
          await acceptCall(useApp.getState().me?.id, { fromCallKit: true });
        }
      } else if (e.type === 'end') {
        const cur = useCall.getState().call;
        if (cur?.id === e.callId) (cur.status === 'ringing' ? declineCall() : endCall('ended'));
      }
    } catch (err) {
      console.warn('[callkit]', err);
    }
  };
  // o nativo dispara window "basher:callkit"; o Capacitor copia os campos para o próprio evento
  // (por isso o campo se chama "evt": "type" é reservado do Event)
  const handler = (ev) => onEvent({ type: ev.evt, callId: ev.callId, token: ev.token, kind: ev.kind, conversationId: ev.conversationId });
  window.addEventListener('basher:callkit', handler);
  const sync = () => { try { window.webkit?.messageHandlers?.basherCall?.postMessage({ action: 'sync' }); } catch { /* */ } };
  sync();
  const unsub = useApp.subscribe((s, prev) => { if (s.me?.id && s.me?.id !== prev.me?.id && lastToken) saveVoipToken(lastToken); });
  const t = setTimeout(sync, 1500);
  return () => { window.removeEventListener('basher:callkit', handler); unsub(); clearTimeout(t); };
}
