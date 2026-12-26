import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  LockKeyhole, ShieldCheck, Ellipsis, ImagePlus, Send, MapPin, KeyRound, UserRound, BellOff, Ban, Flag,
  Copy, LogOut, UsersRound, Trash2, X, Phone, Video, Check, CheckCheck, Pencil, Clock, Mic,
} from 'lucide-react';
import { api } from '../api';
import { useApp, toast } from '../store/useApp';
import { errorMessage } from '../lib/errors';
import { clockTime, expiresLabel, lastSeen } from '../lib/format';
import { QUICK_REPLIES } from '../config/options';
import TopBar from '../components/TopBar';
import Avatar from '../components/Avatar';
import Sheet from '../components/Sheet';
import FilePick from '../components/FilePick';
import ShareAlbumSheet from '../components/ShareAlbumSheet';
import AlbumViewer from '../components/AlbumViewer';
import ReportSheet from '../components/ReportSheet';
import { SafeDateSheet } from '../components/SafeDate';
import { tap } from '../lib/haptics';
import { SwitchRow } from '../components/Switch';
import { startCall, useCall } from '../lib/calls';
import '../styles/chatReply.css';

const dayLabel = (d) => {
  const x = new Date(d);
  const t = new Date();
  const y = new Date(Date.now() - 86400000);
  if (x.toDateString() === t.toDateString()) return 'Hoje';
  if (x.toDateString() === y.toDateString()) return 'Ontem';
  return x.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long' });
};

export default function ChatRoom() {
  const { id } = useParams();
  const nav = useNavigate();
  const me = useApp((s) => s.me);
  const coords = useApp((s) => s.coords);
  const draft = useApp((s) => s.drafts[id] || '');
  const setDraft = useApp((s) => s.setDraft);
  const [conv, setConv] = useState(null);
  const [msgs, setMsgs] = useState(null);
  const [typing, setTyping] = useState(false);
  const [sheet, setSheet] = useState(null);
  const [viewer, setViewer] = useState(null);
  const [zoomImg, setZoomImg] = useState(null);
  const [actionMsg, setActionMsg] = useState(null);
  const [sending, setSending] = useState(false);
  const [seen, setSeen] = useState([]); // [{ user_id, seen_at }]
  const [memberReport, setMemberReport] = useState(null); // { id, name } de um membro do grupo a denunciar
  const inCall = useCall((s) => !!s.call);
  const list = useRef(null);
  const sub = useRef(null);
  const lastTyping = useRef(0);
  const press = useRef(null);
  const rec = useRef(null); const chunks = useRef([]); const recStart = useRef(0); const cancelRec = useRef(false);
  const [recording, setRecording] = useState(false);
  const swipe = useRef(null);
  const [replyTo, setReplyTo] = useState(null); // mensagem sendo respondida
  const [groupReqs, setGroupReqs] = useState([]); // pedidos pendentes (grupo global)
  const [gEdit, setGEdit] = useState(false);
  const [gTitle, setGTitle] = useState('');
  const [gDesc, setGDesc] = useState('');

  const myId = me?.id;
  const other = conv?.other;
  const members = useMemo(() => Object.fromEntries((conv?.members || []).map((m) => [m.user_id, m.profile])), [conv]);
  const rolesById = useMemo(() => Object.fromEntries((conv?.members || []).map((m) => [m.user_id, m.role])), [conv]);
  const roleTag = (r) => (r === 'owner' ? 'Criador' : r === 'admin' ? 'Admin' : r === 'moderator' ? 'Moderador' : null);
  const canModerate = conv && ['owner', 'admin', 'moderator'].includes(conv.myRole);

  useEffect(() => {
    let alive = true;
    setMsgs(null);
    Promise.all([api.conversation(id), api.messages(id)])
      .then(([c, m]) => {
        if (!alive) return;
        setConv(c);
        setMsgs(m);
        api.markRead(id);
      })
      .catch((e) => {
        toast(errorMessage(e), 'error');
        nav('/chats', { replace: true });
      });
    sub.current = api.subscribeConversation(id, {
      onMessage: (m) => {
        setMsgs((prev) => (prev && !prev.some((x) => x.id === m.id) ? [...prev, m] : prev));
        if (m.sender_id !== myId) { setTyping(false); api.markRead(id); tap(); }
      },
      onUpdate: (m) => setMsgs((prev) => prev?.map((x) => (x.id === m.id ? { ...x, ...m } : x))),
      onTyping: (p) => {
        if (p.user_id === myId) return;
        setTyping(p.typing);
        if (p.typing) setTimeout(() => setTyping(false), 5000);
      },
    });
    // "visto" do outro lado
    const loadSeen = () => api.conversationSeen(id).then(setSeen).catch(() => {});
    loadSeen();
    const offSeen = api.subscribeSeen(id, loadSeen);
    return () => { alive = false; sub.current?.close(); offSeen(); };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  // teclado abriu: mantém a última mensagem visível acima do campo
  useEffect(() => {
    const toBottom = () => { const el = list.current; if (el) requestAnimationFrame(() => (el.scrollTop = el.scrollHeight)); };
    window.addEventListener('basher:keyboard', toBottom);
    window.visualViewport?.addEventListener('resize', toBottom);
    return () => { window.removeEventListener('basher:keyboard', toBottom); window.visualViewport?.removeEventListener('resize', toBottom); };
  }, []);

  useEffect(() => {
    const el = list.current;
    if (el) requestAnimationFrame(() => (el.scrollTop = el.scrollHeight));
  }, [msgs?.length, typing]);

  useEffect(() => { if (sheet === 'group') loadReqs(); }, [sheet]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async (text = draft) => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setDraft(id, '');
    const r = replyTo; setReplyTo(null);
    try {
      const m = await api.send(id, { kind: 'text', body, meta: r ? { reply: replyDataOf(r) } : {} });
      setMsgs((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
      sub.current?.typing({ user_id: myId, typing: false });
    } catch (e) {
      setDraft(id, body);
      toast(errorMessage(e), 'error');
    } finally {
      setSending(false);
    }
  };
  const sendImage = async (file) => {
    setSending(true);
    const r = replyTo; setReplyTo(null);
    try {
      const m = await api.sendImage(id, file, r ? { reply: replyDataOf(r) } : {});
      setMsgs((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setSending(false);
    }
  };
  const sendLocation = async () => {
    if (!coords) return toast('Ative a localização primeiro', 'error');
    // só a posição arredondada (~100 m), nunca a exata
    const m = await api.send(id, { kind: 'location', body: 'Localização aproximada', meta: { lat: +coords.lat.toFixed(3), lng: +coords.lng.toFixed(3) } }).catch((e) => toast(errorMessage(e), 'error'));
    if (m) setMsgs((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
  };
  const startRec = async () => {
    if (recording) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const prefer = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'];
      const picked = (window.MediaRecorder && MediaRecorder.isTypeSupported) ? prefer.find((t) => MediaRecorder.isTypeSupported(t)) : null;
      const mr = picked ? new MediaRecorder(stream, { mimeType: picked }) : new MediaRecorder(stream);
      chunks.current = [];
      mr.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks.current, { type: mr.mimeType || 'audio/mp4' });
        const dur = (Date.now() - recStart.current) / 1000;
        if (cancelRec.current || dur < 1) { cancelRec.current = false; return; }
        setSending(true);
        try { const m = await api.sendAudio(id, blob, dur); setMsgs((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m])); }
        catch (e) { toast(errorMessage(e), 'error'); }
        finally { setSending(false); }
      };
      recStart.current = Date.now(); cancelRec.current = false; mr.start(); rec.current = mr; setRecording(true); tap('Light');
    } catch { toast('Não consegui acessar o microfone', 'error'); }
  };
  const stopRec = (cancel) => { cancelRec.current = cancel; try { rec.current?.stop(); } catch { /* já parou */ } setRecording(false); };
  const onInput = (v) => {
    setDraft(id, v);
    if (Date.now() - lastTyping.current > 2000) {
      lastTyping.current = Date.now();
      sub.current?.typing({ user_id: myId, typing: true });
    }
  };
  const unsend = async (m) => {
    setActionMsg(null);
    try {
      await api.unsend(m.id);
      setMsgs((prev) => prev.map((x) => (x.id === m.id ? { ...x, deleted_at: new Date().toISOString(), body: '', meta: {} } : x)));
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  const startPress = (m) => {
    const canOpen = m.sender_id === myId || (conv?.is_group && ['owner', 'admin', 'moderator'].includes(conv?.myRole));
    if (!canOpen || m.deleted_at || m.kind === 'system') return;
    press.current = setTimeout(() => { tap('Medium'); setActionMsg(m); }, 450);
  };
  const endPress = () => clearTimeout(press.current);

  // --- arrastar para responder ---
  const replyNameOf = (m) => (m.sender_id === myId ? 'você' : (members[m.sender_id]?.display_name || other?.display_name || 'mensagem'));
  const previewOf = (m) => (m.kind === 'image' ? 'Foto' : m.kind === 'album' ? 'Álbum privado' : m.kind === 'location' ? 'Localização aproximada' : m.kind === 'tap' ? 'Faísca' : (m.body || 'Mensagem'));
  const replyDataOf = (m) => ({ id: m.id, name: replyNameOf(m), text: previewOf(m).slice(0, 140) });
  const onRowTouchStart = (e, m) => {
    startPress(m);
    const t = e.touches[0];
    swipe.current = { x: t.clientX, y: t.clientY, m, el: e.currentTarget, active: false, hit: false };
  };
  const onRowTouchMove = (e) => {
    const sw = swipe.current;
    if (!sw) { endPress(); return; }
    const t = e.touches[0];
    const dx = t.clientX - sw.x, dy = t.clientY - sw.y;
    if (!sw.active) {
      if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 8) { sw.active = true; endPress(); }
      else if (Math.abs(dy) > 10) { endPress(); swipe.current = null; return; }
      else return;
    }
    const mine = sw.m.sender_id === myId;
    const d = Math.max(0, Math.min(72, mine ? -dx : dx)); // responde arrastando pro lado do centro
    sw.el.style.transform = `translateX(${mine ? -d : d}px)`;
    if (d >= 56 && !sw.hit) { sw.hit = true; tap('Light'); }
    if (d < 56) sw.hit = false;
  };
  const onRowTouchEnd = () => {
    endPress();
    const sw = swipe.current; swipe.current = null;
    if (!sw) return;
    if (sw.el) sw.el.style.transform = '';
    if (sw.hit && !sw.m.deleted_at && sw.m.kind !== 'system') setReplyTo(sw.m);
  };

  const block = async () => {
    await api.block(other.id).catch(() => {});
    toast(`${other.display_name} foi bloqueado`, 'success');
    nav('/chats', { replace: true });
  };
  const toggleMute = async () => {
    try {
      await api.setMuted(id, !conv.muted);
      setConv((c) => ({ ...c, muted: !c.muted }));
      toast(conv.muted ? 'Notificações reativadas' : 'Conversa silenciada', 'success');
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  const toggleCalls = async () => {
    try {
      await api.setCallsEnabled(id, !conv.calls_enabled);
      setConv((c) => ({ ...c, calls_enabled: !c.calls_enabled }));
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  const call = (kind) => {
    if (inCall) return;
    tap('Medium');
    startCall({ conv, kind, me: myId, myName: me?.profile?.display_name || 'Alguém' });
  };
  const leave = async () => {
    await api.leaveConversation(id);
    nav('/chats', { replace: true });
  };

  const isGroupAdmin = conv && ['owner', 'admin'].includes(conv.myRole);
  const loadReqs = async () => {
    if (!conv?.is_public || !isGroupAdmin) return;
    try { setGroupReqs(await api.groupRequests(id)); } catch { /* sem permissão */ }
  };
  const reviewReq = async (userId, approve) => {
    try {
      await api.reviewJoinRequest(id, userId, approve);
      setGroupReqs((r) => r.filter((x) => x.user_id !== userId));
      if (approve) { setConv(await api.conversation(id)); toast('Aprovado', 'success'); }
    } catch (e) { toast(errorMessage(e), 'error'); }
  };
  const openGroupEdit = () => { setGTitle(conv.title || ''); setGDesc(conv.description || ''); setGEdit(true); };
  const saveGroup = async () => {
    try { await api.updateGroup(id, { title: gTitle.trim(), description: gDesc.trim() }); setConv(await api.conversation(id)); setGEdit(false); toast('Grupo atualizado', 'success'); }
    catch (e) { toast(errorMessage(e), 'error'); }
  };
  const changeGroupPhoto = async (file) => {
    try { await api.setGroupPhoto(id, file); setConv(await api.conversation(id)); toast('Foto do grupo atualizada', 'success'); }
    catch (e) { toast(errorMessage(e), 'error'); }
  };
  const setMemberRole = async (userId, role) => {
    try { await api.setGroupRole(id, userId, role); setConv(await api.conversation(id)); toast(role === 'moderator' ? 'Agora é moderador' : 'Moderador removido', 'success'); }
    catch (e) { toast(errorMessage(e), 'error'); }
  };
  const muteMember = async (m) => {
    const muted = m.muted_until && new Date(m.muted_until) > new Date();
    try {
      await api.muteGroupMember(id, m.user_id, muted ? 0 : 60); // 60 min; tocar de novo libera
      setConv(await api.conversation(id));
      toast(muted ? 'Liberado' : 'Silenciado por 1 hora', 'success');
    } catch (e) { toast(errorMessage(e), 'error'); }
  };
  const modDelete = async (m) => {
    setActionMsg(null);
    try { await api.modDeleteMessage(m.id); setMsgs((prev) => prev.map((x) => (x.id === m.id ? { ...x, deleted_at: new Date().toISOString(), body: '', meta: {} } : x))); }
    catch (e) { toast(errorMessage(e), 'error'); }
  };

  if (!conv) {
    return (
      <div className="screen">
        <TopBar title="" />
        <div className="center grow"><span className="spinner" /></div>
      </div>
    );
  }

  const otherOnline = other && Date.now() - new Date(other.last_active).getTime() < 600000;
  // "visto": conversa direta → o outro leu; grupo → todos leram
  const seenTimes = seen.map((x) => x.seen_at).filter(Boolean);
  const receiptsOn = seen.length > 0 && seenTimes.length === seen.length;
  const minSeen = receiptsOn ? Math.min(...seenTimes.map((t) => new Date(t).getTime())) : 0;
  const lastMine = msgs ? [...msgs].reverse().find((m) => m.sender_id === myId && m.kind !== 'system' && !m.deleted_at) : null;
  const subtitle = conv.is_group ? `${conv.members.length} pessoas` : typing ? 'digitando…' : lastSeen(other?.last_active, otherOnline);

  return (
    <div className="screen chat">
      <TopBar
        right={
          <>
            <button className="icon-btn" onClick={() => call('audio')} aria-label="Ligação de voz"><Phone size={21} /></button>
            <button className="icon-btn" onClick={() => call('video')} aria-label="Ligação de vídeo"><Video size={22} /></button>
            {!conv.is_group && <button className="icon-btn" onClick={() => setSheet('safe')} aria-label="Encontro seguro"><ShieldCheck size={21} /></button>}
            <button className="icon-btn" onClick={() => setSheet('menu')} aria-label="Mais opções"><Ellipsis size={22} /></button>
          </>
        }
      >
        <button className="row grow chat-who" onClick={() => (conv.is_group ? setSheet('group') : nav(`/u/${other.id}`))}>
          {conv.is_group ? <div className="group-avatar sm"><UsersRound size={18} /></div> : <Avatar src={other?.avatar_url} name={other?.display_name} size={38} online={otherOnline} />}
          <span className="grow" style={{ textAlign: 'left', minWidth: 0 }}>
            <b className="ellipsis" style={{ display: 'block' }}>{conv.is_group ? conv.title : other?.display_name}</b>
            <small className={typing ? 'typing-text' : 'faint'}>{conv.muted && <BellOff size={11} style={{ verticalAlign: -1, marginRight: 4 }} />}{subtitle}</small>
          </span>
        </button>
      </TopBar>

      <div className="scroll msgs" ref={list}>
        {msgs === null ? (
          <div className="center" style={{ padding: 40 }}><span className="spinner" /></div>
        ) : (
          <>
            {!conv.is_group && (
              <div className="chat-intro">
                <ShieldCheck size={16} />
                <span>Dica: marque o primeiro encontro em lugar público e ative o <b>Encontro seguro</b> no escudo acima.</span>
              </div>
            )}
            {msgs.map((m, i) => {
              const prev = msgs[i - 1];
              const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
              const mine = m.sender_id === myId;
              const sender = members[m.sender_id];
              const showName = conv.is_group && !mine && prev?.sender_id !== m.sender_id;
              return (
                <Fragment key={m.id}>
                  {newDay && <div className="day-sep"><span>{dayLabel(m.created_at)}</span></div>}
                  {m.kind === 'system' ? (
                    <div className="sys-msg">{m.body}</div>
                  ) : (
                    <div className={`msg-row ${mine ? 'mine' : ''}`}
                      onTouchStart={(e) => onRowTouchStart(e, m)} onTouchEnd={onRowTouchEnd} onTouchMove={onRowTouchMove}
                      onContextMenu={(e) => { if (!m.deleted_at && (mine || canModerate)) { e.preventDefault(); setActionMsg(m); } }}>
                      {conv.is_group && !mine && (
                        <div style={{ width: 28 }}>{showName && <Avatar src={sender?.avatar_url} name={sender?.display_name} size={28} />}</div>
                      )}
                      <div className="msg-col">
                        {showName && <span className="msg-name">{sender?.display_name}{roleTag(rolesById[m.sender_id]) && <small className="role-chip">{roleTag(rolesById[m.sender_id])}</small>}</span>}
                        {m.meta?.reply && (
                          <div className="msg-quote"><b>{m.meta.reply.name}</b><span className="ellipsis">{m.meta.reply.text}</span></div>
                        )}
                        <MessageBody m={m} mine={mine} myId={myId} other={other}
                          onOpenAlbum={(x) => setViewer(x)} onZoom={setZoomImg} onShareAlbum={() => setSheet('album')} />
                        <span className="msg-time">
                          {clockTime(m.created_at)}
                          {mine && !m.deleted_at && (
                            receiptsOn && new Date(m.created_at).getTime() <= minSeen
                              ? <span className="ticks seen" aria-label="Visto"><CheckCheck size={14} /></span>
                              : <span className="ticks" aria-label="Enviada"><Check size={14} /></span>
                          )}
                        </span>
                        {mine && lastMine?.id === m.id && receiptsOn && new Date(m.created_at).getTime() <= minSeen && (
                          <span className="seen-label">{conv.is_group ? 'Visto por todos' : 'Visto'}</span>
                        )}
                      </div>
                    </div>
                  )}
                </Fragment>
              );
            })}
            {typing && <div className="msg-row"><div className="bubble typing"><i /><i /><i /></div></div>}
          </>
        )}
      </div>

      <footer className="composer">
        {!draft && !conv.is_group && (
          <div className="quick hscroll">
            {QUICK_REPLIES.map((q) => <button key={q} className="chip static" onClick={() => send(q)}>{q}</button>)}
          </div>
        )}
        {replyTo && (
          <div className="reply-preview">
            <div className="grow" style={{ minWidth: 0 }}>
              <small>Respondendo {replyNameOf(replyTo)}</small>
              <span className="ellipsis">{previewOf(replyTo)}</span>
            </div>
            <button className="icon-btn" onClick={() => setReplyTo(null)} aria-label="Cancelar resposta"><X size={18} /></button>
          </div>
        )}
        {recording ? (
          <div className="composer-row recording">
            <button className="icon-btn" onClick={() => stopRec(true)} aria-label="Cancelar áudio"><Trash2 size={21} color="#f87171" /></button>
            <span className="rec-dot" /> <span className="grow small">Gravando áudio…</span>
            <button className="send-btn" onClick={() => stopRec(false)} aria-label="Enviar áudio"><Send size={19} /></button>
          </div>
        ) : (
          <div className="composer-row">
            <FilePick className="icon-btn" onFiles={sendImage} ariaLabel="Enviar foto"><ImagePlus size={22} /></FilePick>
            {!conv.is_group && <button className="icon-btn" onClick={() => setSheet('album')} aria-label="Enviar álbum privado"><LockKeyhole size={21} /></button>}
            {!conv.is_group && <button className="icon-btn" onClick={sendLocation} aria-label="Enviar localização aproximada"><MapPin size={21} /></button>}
            <textarea
              className="composer-input"
              rows={1}
              value={draft}
              placeholder="Mensagem"
              onChange={(e) => onInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
              maxLength={4000}
            />
            {draft.trim()
              ? <button className="send-btn" onClick={() => send()} disabled={sending} aria-label="Enviar"><Send size={19} /></button>
              : <button className="send-btn" onClick={startRec} aria-label="Gravar áudio"><Mic size={19} /></button>}
          </div>
        )}
      </footer>

      {!conv.is_group && (
        <>
          <ShareAlbumSheet open={sheet === 'album'} onClose={() => setSheet(null)} toId={other?.id} toName={other?.display_name} />
          <SafeDateSheet open={sheet === 'safe'} onClose={() => setSheet(null)} withId={other?.id} withName={other?.display_name} />
          <ReportSheet open={sheet === 'report'} onClose={() => setSheet(null)} userId={other?.id} name={other?.display_name} onDone={(b) => b && nav('/chats', { replace: true })} />
        </>
      )}

      <Sheet open={sheet === 'menu'} onClose={() => setSheet(null)}>
        <div className="list">
          {!conv.is_group && <button className="list-item" onClick={() => nav(`/u/${other.id}`)}><UserRound /><span className="txt">Ver perfil</span></button>}
          {conv.is_group && <button className="list-item" onClick={() => setSheet('group')}><UsersRound /><span className="txt">Info do grupo</span></button>}
          <SwitchRow icon={<BellOff size={20} color="#c4a6ff" />} title={conv.is_group ? 'Silenciar grupo' : 'Silenciar conversa'} text="Sem notificação de mensagens daqui." on={conv.muted} onChange={toggleMute} />
          <SwitchRow icon={<Phone size={20} color="#c4a6ff" />} title="Receber ligações" text={conv.is_group ? 'Desligado: chamadas do grupo não tocam para você.' : 'Desligado: essa pessoa não consegue te ligar por aqui.'} on={conv.calls_enabled} onChange={toggleCalls} />
          {!conv.is_group && <button className="list-item" onClick={() => setSheet('album')}><LockKeyhole /><span className="txt">Enviar álbum privado</span></button>}
          {!conv.is_group && <button className="list-item danger" onClick={block}><Ban /><span className="txt">Bloquear</span></button>}
          {!conv.is_group && <button className="list-item danger" onClick={() => setSheet('report')}><Flag /><span className="txt">Denunciar</span></button>}
          {conv.is_group && <button className="list-item danger" onClick={leave}><LogOut /><span className="txt">Sair do grupo</span></button>}
        </div>
      </Sheet>

      {conv.is_group && (
        <Sheet open={sheet === 'group'} onClose={() => setSheet(null)} title={conv.title} tall>
          {conv.description && <p className="muted" style={{ marginBottom: 16 }}>{conv.description}</p>}
          {isGroupAdmin && (
            <div className="list" style={{ marginBottom: 12 }}>
              <FilePick className="list-item" onFiles={changeGroupPhoto} ariaLabel="Trocar foto do grupo"><ImagePlus /><span className="txt">Trocar foto do grupo</span></FilePick>
              {!gEdit ? (
                <button className="list-item" onClick={openGroupEdit}><Pencil /><span className="txt">Editar nome e descrição</span></button>
              ) : (
                <div className="col" style={{ gap: 8, padding: '8px 2px' }}>
                  <input className="input" value={gTitle} maxLength={60} onChange={(e) => setGTitle(e.target.value)} placeholder="Nome do grupo" />
                  <textarea className="input" value={gDesc} maxLength={300} onChange={(e) => setGDesc(e.target.value)} placeholder="Descrição (opcional)" />
                  <div className="row" style={{ gap: 8 }}>
                    <button className="btn btn-glass grow" onClick={() => setGEdit(false)}>Cancelar</button>
                    <button className="btn btn-primary grow" disabled={!gTitle.trim()} onClick={saveGroup}>Salvar</button>
                  </div>
                </div>
              )}
            </div>
          )}
          {conv.invite_code && (
            <div className="invite card">
              <div className="grow"><small className="faint">Código de convite</small><b className="num">{conv.invite_code}</b></div>
              <button className="btn btn-glass btn-sm" onClick={() => navigator.clipboard?.writeText(conv.invite_code).then(() => toast('Código copiado', 'success')).catch(() => toast(conv.invite_code))}><Copy size={15} /> Copiar</button>
            </div>
          )}
          <div className="list" style={{ marginTop: 16 }}>
            <SwitchRow icon={<BellOff size={20} color="#c4a6ff" />} title="Silenciar grupo" on={conv.muted} onChange={toggleMute} />
            <SwitchRow icon={<Phone size={20} color="#c4a6ff" />} title="Receber ligações do grupo" on={conv.calls_enabled} onChange={toggleCalls} />
          </div>
          {conv.is_public && isGroupAdmin && groupReqs.length > 0 && (
            <>
              <div className="section-title" style={{ marginTop: 20 }}>Pedidos para entrar <span className="badge vibe" style={{ marginLeft: 4 }}>{groupReqs.length}</span></div>
              <div className="list">
                {groupReqs.map((r) => (
                  <div key={r.user_id} className="list-item">
                    <Avatar src={r.avatar_url} name={r.display_name} size={36} />
                    <span className="txt grow">{r.display_name}</span>
                    <button className="btn btn-sm btn-glass" onClick={() => reviewReq(r.user_id, false)}>Recusar</button>
                    <button className="btn btn-sm btn-primary" onClick={() => reviewReq(r.user_id, true)}>Aprovar</button>
                  </div>
                ))}
              </div>
            </>
          )}
          <div className="section-title" style={{ marginTop: 20 }}>{conv.members.length} membros <span className="faint small" style={{ fontWeight: 500 }}>· sem limite</span></div>
          <div className="list">
            {conv.members.map((m) => (
              <div key={m.user_id} className="list-item">
                <Avatar src={m.profile?.avatar_url} name={m.profile?.display_name} size={36} />
                <span className="txt">{m.user_id === myId ? 'Você' : m.profile?.display_name}{roleTag(m.role) && <small>{roleTag(m.role)}</small>}</span>
                {m.user_id !== myId && (
                  <button className="icon-btn" aria-label={`Denunciar ${m.profile?.display_name || 'membro'}`} onClick={() => setMemberReport({ id: m.user_id, name: m.profile?.display_name })}><Flag size={17} /></button>
                )}
                {['owner', 'admin'].includes(conv.myRole) && m.user_id !== myId && !['owner', 'admin'].includes(m.role) && (
                  <button className="icon-btn" aria-label={m.role === 'moderator' ? 'Tirar moderador' : 'Tornar moderador'} title={m.role === 'moderator' ? 'Tirar moderador' : 'Tornar moderador'} onClick={() => setMemberRole(m.user_id, m.role === 'moderator' ? 'member' : 'moderator')}><ShieldCheck size={17} color={m.role === 'moderator' ? '#5cffb0' : undefined} /></button>
                )}
                {['owner', 'admin', 'moderator'].includes(conv.myRole) && m.user_id !== myId && m.role !== 'owner' && !(conv.myRole === 'moderator' && ['admin', 'moderator'].includes(m.role)) && (
                  <button className="icon-btn" aria-label="Silenciar" title={m.muted_until && new Date(m.muted_until) > new Date() ? 'Liberar' : 'Silenciar 1h'} onClick={() => muteMember(m)}><Clock size={17} color={m.muted_until && new Date(m.muted_until) > new Date() ? '#f87171' : undefined} /></button>
                )}
                {['owner', 'admin', 'moderator'].includes(conv.myRole) && m.user_id !== myId && m.role !== 'owner' && !(conv.myRole === 'moderator' && ['admin', 'moderator'].includes(m.role)) && (
                  <button className="icon-btn" aria-label="Remover" onClick={async () => { try { await api.removeGroupMember(id, m.user_id); setConv(await api.conversation(id)); } catch (e) { toast(errorMessage(e), 'error'); } }}><X size={18} /></button>
                )}
              </div>
            ))}
          </div>
          <button className="btn btn-glass btn-block" style={{ marginTop: 18, color: 'var(--danger)' }} onClick={leave}><LogOut size={17} /> Sair do grupo</button>
        </Sheet>
      )}

      {conv.is_group && (
        <ReportSheet
          open={!!memberReport}
          onClose={() => setMemberReport(null)}
          userId={memberReport?.id}
          name={memberReport?.name}
          onDone={() => setMemberReport(null)}
        />
      )}

      <Sheet open={!!actionMsg} onClose={() => setActionMsg(null)}>
        <div className="list">
          {actionMsg?.kind === 'text' && <button className="list-item" onClick={() => { navigator.clipboard?.writeText(actionMsg.body).catch(() => {}); setActionMsg(null); toast('Copiado'); }}><Copy /><span className="txt">Copiar</span></button>}
          {actionMsg?.sender_id === myId
            ? <button className="list-item danger" onClick={() => unsend(actionMsg)}><Trash2 /><span className="txt">Apagar para todos</span></button>
            : canModerate && <button className="list-item danger" onClick={() => modDelete(actionMsg)}><Trash2 /><span className="txt">Apagar (moderação)</span></button>}
        </div>
      </Sheet>

      {viewer && <AlbumViewer albumId={viewer.album_id} title={viewer.title} expiresAt={viewer.expires_at} onClose={() => setViewer(null)} />}
      {zoomImg && (
        <div className="viewer" onClick={() => setZoomImg(null)}>
          <div className="viewer-slide"><img src={zoomImg} alt="" /></div>
        </div>
      )}
    </div>
  );
}

function MessageBody({ m, mine, myId, other, onOpenAlbum, onZoom, onShareAlbum }) {
  if (m.deleted_at) return <div className="bubble deleted">Mensagem apagada</div>;
  switch (m.kind) {
    case 'image':
      return (
        <button className="bubble img" onClick={() => m.meta?.url && onZoom(m.meta.url)}>
          {m.meta?.url ? <img src={m.meta.url} alt="Foto" className="blurrable" /> : <span className="spinner" />}
        </button>
      );
    case 'album': {
      const expired = m.meta?.expires_at && new Date(m.meta.expires_at) < new Date();
      return (
        <div className={`bubble album-card ${expired ? 'expired' : ''}`}>
          <div className="row">
            <span className="album-ico"><LockKeyhole size={18} /></span>
            <div className="grow">
              <b>{m.body || 'Álbum privado'}</b>
              <small>{expired ? 'Acesso expirado' : expiresLabel(m.meta?.expires_at)}</small>
            </div>
          </div>
          {mine ? (
            <small className="faint">Você compartilhou este álbum</small>
          ) : (
            <button className="btn btn-sm btn-light btn-block" disabled={expired} onClick={() => onOpenAlbum({ album_id: m.meta.album_id, title: m.body, expires_at: m.meta?.expires_at })}>Abrir álbum</button>
          )}
        </div>
      );
    }
    case 'album_request':
      return (
        <div className="bubble album-card">
          <div className="row">
            <span className="album-ico"><KeyRound size={18} /></span>
            <div className="grow"><b>{mine ? 'Você pediu para ver os álbuns' : 'Quer ver seus álbuns'}</b><small>{mine ? `Aguardando ${other?.display_name || ''}` : 'Envie se quiser. Você escolhe o prazo.'}</small></div>
          </div>
          {!mine && m.sender_id !== myId && <button className="btn btn-sm btn-primary btn-block" onClick={onShareAlbum}>Enviar um álbum</button>}
        </div>
      );
    case 'location':
      return (
        <a className="bubble loc-card" href={`https://maps.google.com/?q=${m.meta?.lat},${m.meta?.lng}`} target="_blank" rel="noreferrer">
          <MapPin size={18} /><span><b>Localização aproximada</b><small>Abrir no mapa</small></span>
        </a>
      );
    case 'audio':
      return (
        <div className="bubble audio-bubble">
          {m.meta?.url
            ? <audio controls preload="metadata"><source src={m.meta.url} type={m.meta.mime || 'audio/mp4'} /></audio>
            : <span className="spinner" />}
        </div>
      );
    case 'tap':
      return <div className="bubble">⚡ Faísca</div>;
    default:
      return <div className="bubble">{m.body}</div>;
  }
}
