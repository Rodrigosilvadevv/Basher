// Ligações de voz e vídeo (WebRTC).
// - Conversa direta: 1 para 1. Grupo: malha (cada um conecta com cada um) — bom até ~6 pessoas.
// - A sinalização (oferta/resposta/ICE) passa por um canal do Supabase Realtime da própria chamada.
// - Áudio/vídeo vão direto entre os aparelhos (criptografados pelo WebRTC); com TURN quando a rede bloqueia.
import { create } from 'zustand';
import { api } from '../api';
import { env } from './env';
import { toast } from '../store/useApp';
import { errorMessage } from './errors';
import { sendPushToUser } from '../services/notifications';

const RING_MS = 45000;

// iPhone: avisa o CallKit (tela de chamada nativa) que a chamada acabou ou foi atendida no app
export function nativeCallEnd(callId) {
  try { window.webkit?.messageHandlers?.basherCall?.postMessage({ action: 'end', callId: callId || null }); } catch { /* web */ }
}

// Tom de chamada ("tuuu... tuuu") para quem está ligando — padrão brasileiro 425 Hz, 1 s tocando / 4 s pausa
let ringback = null;
function startRingback() {
  stopRingback();
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    ctx.resume?.().catch?.(() => {});
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(ctx.destination);
    const osc = ctx.createOscillator();
    osc.frequency.value = 425;
    osc.connect(gain);
    osc.start();
    const beep = () => {
      const t = ctx.currentTime;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.12, t + 0.03);
      gain.gain.setValueAtTime(0.12, t + 1);
      gain.gain.linearRampToValueAtTime(0, t + 1.03);
    };
    beep();
    const timer = setInterval(beep, 5000);
    ringback = { ctx, timer };
  } catch { /* sem áudio */ }
}
function stopRingback() {
  if (!ringback) return;
  clearInterval(ringback.timer);
  ringback.ctx.close().catch(() => {});
  ringback = null;
}

function iceServers() {
  const list = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (env.TURN_URLS) {
    list.push({ urls: env.TURN_URLS.split(',').map((x) => x.trim()), username: env.TURN_USERNAME, credential: env.TURN_CREDENTIAL });
  }
  return list;
}

export const useCall = create((set) => ({
  call: null, // { id, conversation_id, kind, title, avatar, incoming, status, startedAt }
  local: null,
  remotes: {}, // userId -> MediaStream
  muted: false,
  cameraOff: false,
  set: (patch) => set(patch),
}));

let engine = null;

class CallEngine {
  constructor(call, myId) {
    this.call = call;
    this.myId = myId;
    this.peers = new Map(); // userId -> RTCPeerConnection
    this.pendingIce = new Map();
    this.closed = false;
  }

  async media() {
    const video = this.call.kind === 'video';
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: video ? { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 1280 } } : false,
    });
    this.facing = 'user';
    useCall.getState().set({ local: this.stream });
  }

  async join() {
    this.sig = api.callChannel(this.call.id, (msg) => this.onSignal(msg));
    await this.sig.ready;
    this.sig.send({ type: 'join', from: this.myId });
  }

  peer(userId) {
    let pc = this.peers.get(userId);
    if (pc) return pc;
    pc = new RTCPeerConnection({ iceServers: iceServers() });
    this.stream?.getTracks().forEach((t) => pc.addTrack(t, this.stream));
    pc.onicecandidate = (e) => e.candidate && this.sig.send({ type: 'ice', from: this.myId, to: userId, candidate: e.candidate.toJSON() });
    pc.ontrack = (e) => {
      // junta as faixas num stream novo (o React só reage a objeto novo; e.streams pode vir vazio)
      const prev = useCall.getState().remotes[userId];
      const tracks = [...(prev?.getTracks() || []).filter((t) => t.kind !== e.track.kind), e.track];
      const remotes = { ...useCall.getState().remotes, [userId]: new MediaStream(tracks) };
      useCall.getState().set({ remotes });
    };
    pc.onconnectionstatechange = () => {
      console.log('[call] conexão', userId, pc.connectionState);
      // só considera a ligação conectada quando o áudio realmente passa (antes contava ao receber a faixa)
      if (pc.connectionState === 'connected') this.markActive();
      if (pc.connectionState === 'failed') {
        // tenta reiniciar o ICE uma vez antes de desistir
        if (!pc._restarted && this.myId < userId) {
          pc._restarted = true;
          pc.createOffer({ iceRestart: true })
            .then((o) => pc.setLocalDescription(o))
            .then(() => this.sig.send({ type: 'offer', from: this.myId, to: userId, sdp: pc.localDescription }))
            .catch(() => {});
          return;
        }
        toast(env.TURN_URLS ? 'A conexão de áudio caiu.' : 'Não foi possível conectar o áudio: a rede bloqueou a ligação (servidor TURN não configurado).', 'error');
      }
      if (['failed', 'closed'].includes(pc.connectionState)) this.dropPeer(userId);
      if (pc.connectionState === 'disconnected') setTimeout(() => pc.connectionState === 'disconnected' && this.dropPeer(userId), 8000);
    };
    this.peers.set(userId, pc);
    return pc;
  }

  async flushIce(userId) {
    const pc = this.peers.get(userId);
    for (const c of this.pendingIce.get(userId) || []) await pc.addIceCandidate(c).catch(() => {});
    this.pendingIce.delete(userId);
  }

  async onSignal(m) {
    if (this.closed || m.from === this.myId || (m.to && m.to !== this.myId)) return;
    try {
      if (m.type === 'join') {
        // quem já está na chamada oferece para quem chegou
        const pc = this.peer(m.from);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        this.sig.send({ type: 'offer', from: this.myId, to: m.from, sdp: pc.localDescription });
      } else if (m.type === 'offer') {
        const pc = this.peer(m.from);
        await pc.setRemoteDescription(m.sdp);
        await this.flushIce(m.from);
        const ans = await pc.createAnswer();
        await pc.setLocalDescription(ans);
        this.sig.send({ type: 'answer', from: this.myId, to: m.from, sdp: pc.localDescription });
      } else if (m.type === 'answer') {
        const pc = this.peers.get(m.from);
        if (pc && pc.signalingState === 'have-local-offer') {
          await pc.setRemoteDescription(m.sdp);
          await this.flushIce(m.from);
        }
      } else if (m.type === 'ice') {
        const pc = this.peers.get(m.from);
        if (pc?.remoteDescription) await pc.addIceCandidate(m.candidate).catch(() => {});
        else this.pendingIce.set(m.from, [...(this.pendingIce.get(m.from) || []), m.candidate]);
      } else if (m.type === 'leave') {
        this.dropPeer(m.from);
      }
    } catch (e) {
      console.warn('[call] sinal', e);
    }
  }

  markActive() {
    const { call } = useCall.getState();
    stopRingback();
    if (call && call.status !== 'active') {
      useCall.getState().set({ call: { ...call, status: 'active', startedAt: Date.now() } });
      clearTimeout(this.ringTimer);
      if (!call.incoming) api.updateCall(call.id, 'active').catch(() => {});
    }
  }

  dropPeer(userId) {
    this.peers.get(userId)?.close();
    this.peers.delete(userId);
    const remotes = { ...useCall.getState().remotes };
    delete remotes[userId];
    useCall.getState().set({ remotes });
    // conversa direta: o outro saiu → encerra
    if (!this.call.is_group && !this.peers.size && useCall.getState().call?.status === 'active') endCall('ended');
  }

  close() {
    this.closed = true;
    clearTimeout(this.ringTimer);
    clearInterval(this.statusPoll);
    try { this.sig?.send({ type: 'leave', from: this.myId }); } catch { /* noop */ }
    this.peers.forEach((pc) => pc.close());
    this.peers.clear();
    this.stream?.getTracks().forEach((t) => t.stop());
    setTimeout(() => this.sig?.close(), 300);
  }
}

const reasonText = {
  CALL_NEEDS_CHAT: 'Vocês precisam trocar mensagens antes de ligar.',
  CALLS_DISABLED: 'Essa pessoa não está recebendo ligações nesta conversa.',
  NO_TARGETS: 'Ninguém do grupo está recebendo ligações agora.',
  BLOCKED: 'Não é possível ligar para este perfil.',
  NOT_MEMBER: 'Você não participa desta conversa.',
};
export const callErrorText = (code) => reasonText[code] || 'Não foi possível ligar agora.';

function mediaError(e) {
  if (e?.name === 'NotAllowedError') return 'Permita o acesso ao microfone (e à câmera) nos ajustes do aparelho.';
  if (e?.name === 'NotFoundError') return 'Microfone ou câmera não encontrados.';
  return errorMessage(e);
}

// ── API usada pelas telas ────────────────────────────────────────────────────
export async function startCall({ conv, kind, me, myName }) {
  if (useCall.getState().call) return toast('Você já está numa ligação', 'error');
  if (!navigator.mediaDevices?.getUserMedia) return toast('Este aparelho não suporta ligações pelo app', 'error');
  const check = await api.canCall(conv.id).catch(() => ({ ok: false }));
  if (!check?.ok) return toast(callErrorText(check?.reason), 'error');

  const base = {
    conversation_id: conv.id, kind, incoming: false, status: 'calling', is_group: conv.is_group,
    title: conv.is_group ? conv.title : conv.other?.display_name, avatar: conv.is_group ? null : conv.other?.avatar_url,
  };
  useCall.getState().set({ call: { ...base, id: null }, remotes: {}, muted: false, cameraOff: false });
  try {
    const row = await api.startCall(conv.id, kind);
    const call = { ...base, id: row.id };
    useCall.getState().set({ call });
    engine = new CallEngine(call, me);
    await engine.media();
    await engine.join();
    startRingback();
    (row.targets || []).forEach((uid) => sendPushToUser(uid, {
      title: conv.is_group ? `${conv.title}` : myName,
      body: conv.is_group ? `📞 ${myName} começou uma ligação ${kind === 'video' ? 'de vídeo' : 'de voz'}` : `📞 Ligação ${kind === 'video' ? 'de vídeo' : 'de voz'}`,
      url: `/chat/${conv.id}`, conversation_id: conv.id, kind: 'call', call_id: row.id, call_kind: kind,
    }));
    engine.statusPoll = setInterval(async () => {
      const r = await api.callStatus?.(call.id).catch(() => null);
      if (r) onCallRowUpdate(r);
    }, 3000);
    engine.ringTimer = setTimeout(() => {
      if (useCall.getState().call?.status === 'calling') { toast('Ninguém atendeu'); endCall('missed'); }
    }, RING_MS);
  } catch (e) {
    toast(e?.name ? mediaError(e) : callErrorText(e?.message) || errorMessage(e), 'error');
    endCall('ended');
  }
}

// chamada recebida (vinda do tempo real ou ao abrir pela notificação)
const dismissed = new Set(); // chamadas ignoradas/recusadas/atendidas: não tocam de novo
export function ringIncoming(row, conv) {
  const cur = useCall.getState().call;
  if (cur || dismissed.has(row.id)) return; // já ocupado ou já tratada
  if (Date.now() - new Date(row.created_at).getTime() > RING_MS) return;
  useCall.getState().set({
    call: {
      id: row.id, conversation_id: row.conversation_id, kind: row.kind, incoming: true, status: 'ringing',
      is_group: conv?.is_group, caller_id: row.caller_id,
      title: conv?.title || 'Ligação', avatar: conv?.avatar_url || null,
    },
    remotes: {}, muted: false, cameraOff: false,
  });
  vibrate(true);
  clearTimeout(ringTimeout);
  ringTimeout = setTimeout(() => { if (useCall.getState().call?.status === 'ringing') endCall('missed', true); }, RING_MS);
}
let ringTimeout = null;
let vibTimer = null;
// chamada recebida com o app aberto: toque + vibração (antes só vibrava, e o iPhone ignora navigator.vibrate)
let ringtone = null;
function startRingtone() {
  stopRingtone();
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    ctx.resume?.().catch?.(() => {});
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(ctx.destination);
    const a = ctx.createOscillator(); a.frequency.value = 480; a.connect(gain); a.start();
    const b = ctx.createOscillator(); b.frequency.value = 620; b.connect(gain); b.start();
    const ring = () => {
      const t = ctx.currentTime;
      [0, 0.5].forEach((o) => {
        gain.gain.setValueAtTime(0, t + o);
        gain.gain.linearRampToValueAtTime(0.18, t + o + 0.02);
        gain.gain.setValueAtTime(0.18, t + o + 0.35);
        gain.gain.linearRampToValueAtTime(0, t + o + 0.37);
      });
    };
    ring();
    ringtone = { ctx, timer: setInterval(ring, 2000) };
  } catch { /* sem áudio */ }
}
function stopRingtone() {
  if (!ringtone) return;
  clearInterval(ringtone.timer);
  ringtone.ctx.close().catch(() => {});
  ringtone = null;
}
function vibrate(on) {
  clearInterval(vibTimer);
  if (!on) { stopRingtone(); return; }
  startRingtone();
  const buzz = () => {
    if (navigator.vibrate) navigator.vibrate([400, 200, 400]);
    import('@capacitor/haptics').then(({ Haptics }) => Haptics.vibrate({ duration: 400 })).catch(() => {});
  };
  buzz();
  vibTimer = setInterval(buzz, 2000);
}

export async function acceptCall(me, { fromCallKit = false } = {}) {
  const { call } = useCall.getState();
  if (!call) return;
  dismissed.add(call.id);
  if (!fromCallKit) nativeCallEnd(call.id); // atendeu no app: some a tela do CallKit
  vibrate(false);
  clearTimeout(ringTimeout);
  useCall.getState().set({ call: { ...call, status: 'connecting' } });
  try {
    engine = new CallEngine(call, me);
    await engine.media();
    await engine.join();
    api.updateCall(call.id, 'active').catch(() => {});
  } catch (e) {
    toast(mediaError(e), 'error');
    endCall('ended');
  }
}

// Ignorar: tira a tela da frente sem recusar (quem ligou continua chamando até desistir)
export function ignoreCall() {
  dismissed.add(useCall.getState().call?.id);
  nativeCallEnd(useCall.getState().call?.id);
  vibrate(false);
  clearTimeout(ringTimeout);
  useCall.getState().set({ call: null, local: null, remotes: {} });
}

export function declineCall() {
  const { call } = useCall.getState();
  dismissed.add(call?.id);
  nativeCallEnd(call?.id);
  vibrate(false);
  clearTimeout(ringTimeout);
  // em grupo recusar só para de tocar para mim
  if (call && !call.is_group) api.updateCall(call.id, 'declined').catch(() => {});
  useCall.getState().set({ call: null, local: null, remotes: {} });
}

export function endCall(status = 'ended', localOnly = false) {
  const { call } = useCall.getState();
  if (call?.id) { dismissed.add(call.id); nativeCallEnd(call.id); }
  stopRingback();
  vibrate(false);
  clearTimeout(ringTimeout);
  engine?.close();
  engine = null;
  // direto: avisa o outro lado; grupo: só quem começou encerra quando ninguém atendeu
  if (call?.id && !localOnly && (!call.is_group || status === 'missed')) api.updateCall(call.id, status).catch(() => {});
  useCall.getState().set({ call: null, local: null, remotes: {} });
}

// mudanças vindas do banco (o outro recusou/desligou)
export function onCallRowUpdate(row) {
  const { call } = useCall.getState();
  if (!call || call.id !== row.id) return;
  if (['ended', 'declined', 'missed'].includes(row.status)) {
    if (!call.is_group || call.status === 'ringing') {
      if (row.status === 'declined' && !call.incoming) toast('Ligação recusada');
      endCall(row.status, true);
    }
  }
}

export function toggleMute() {
  const s = useCall.getState();
  s.local?.getAudioTracks().forEach((t) => (t.enabled = s.muted));
  s.set({ muted: !s.muted });
}
export function toggleCamera() {
  const s = useCall.getState();
  s.local?.getVideoTracks().forEach((t) => (t.enabled = s.cameraOff));
  s.set({ cameraOff: !s.cameraOff });
}
export async function flipCamera() {
  if (!engine?.stream) return;
  const facing = engine.facing === 'user' ? 'environment' : 'user';
  try {
    const ns = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing } });
    const track = ns.getVideoTracks()[0];
    const old = engine.stream.getVideoTracks()[0];
    engine.peers.forEach((pc) => pc.getSenders().find((x) => x.track?.kind === 'video')?.replaceTrack(track));
    engine.stream.removeTrack(old);
    old.stop();
    engine.stream.addTrack(track);
    engine.facing = facing;
    useCall.getState().set({ local: new MediaStream(engine.stream.getTracks()) });
  } catch (e) {
    toast(mediaError(e), 'error');
  }
}
