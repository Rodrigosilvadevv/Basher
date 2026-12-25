import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { UsersRound, MessageCircle, KeyRound, Link2, BellOff, Bell, Plus, ChevronRight, Search, Globe, Pin, Trash2, Ban } from 'lucide-react';
import { tap as haptic } from '../lib/haptics';
import { api } from '../api';
import { useApp, toast } from '../store/useApp';
import { errorMessage } from '../lib/errors';
import { timeAgo } from '../lib/format';
import { TAP_KINDS } from '../config/options';
import Segmented from '../components/Segmented';
import Avatar from '../components/Avatar';
import Empty from '../components/Empty';
import Sheet from '../components/Sheet';
import ShareAlbumSheet from '../components/ShareAlbumSheet';
import '../styles/convSwipe.css';

export default function Chats() {
  const nav = useNavigate();
  const tab = useApp((s) => s.chatsTab);
  const setTab = useApp((s) => s.setChatsTab);
  const cache = useApp((s) => s.convCache);
  const setCache = useApp((s) => s.setConvCache);
  const pinned = useApp((s) => s.pinnedConvs);
  const togglePin = useApp((s) => s.togglePin);
  const [openId, setOpenId] = useState(null);
  const sw = useRef(null);
  const [convs, setConvs] = useState(cache);
  const [taps, setTaps] = useState(null);
  const [reqs, setReqs] = useState(null);
  const [join, setJoin] = useState(false);
  const [code, setCode] = useState('');
  const [gq, setGq] = useState('');
  const [groups, setGroups] = useState(null);
  const [searching, setSearching] = useState(false);
  const [shareTo, setShareTo] = useState(null);
  const [actionConv, setActionConv] = useState(null);
  const press = useRef(null);
  const tabSwipe = useRef(null);
  const TAB_ORDER = ['messages', 'taps', 'requests'];
  const goTab = (delta) => {
    const i = TAB_ORDER.indexOf(tab);
    const n = TAB_ORDER[Math.min(TAB_ORDER.length - 1, Math.max(0, i + delta))];
    if (n !== tab) { haptic('Light'); setTab(n); }
  };
  const pressed = useRef(false);
  const startPress = (c) => {
    pressed.current = false;
    press.current = setTimeout(() => { pressed.current = true; haptic('Medium'); setActionConv(c); }, 450);
  };
  const endPress = () => clearTimeout(press.current);
  const doPin = (c) => { setOpenId(null); togglePin(c.id); toast(pinned.includes(c.id) ? 'Desafixado' : 'Fixado no topo', 'success'); };
  const toggleMute = async (c) => {
    setActionConv(null);
    setOpenId(null);
    try {
      await api.setMuted(c.id, !c.muted);
      const next = convs.map((x) => (x.id === c.id ? { ...x, muted: !c.muted } : x));
      setConvs(next);
      setCache(next);
      toast(c.muted ? 'Notificações reativadas' : (c.is_group ? 'Grupo silenciado' : 'Conversa silenciada'), 'success');
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  const deleteConv = async (c) => {
    setActionConv(null); setOpenId(null);
    try {
      await api.leaveConversation(c.id);
      const next = convs.filter((x) => x.id !== c.id);
      setConvs(next); setCache(next);
      toast(c.is_group ? 'Você saiu do grupo' : 'Conversa excluída', 'success');
    } catch (e) { toast(errorMessage(e), 'error'); }
  };
  const blockConv = async (c) => {
    setActionConv(null); setOpenId(null);
    try {
      const full = await api.conversation(c.id);
      const uid = full.other?.id;
      if (!uid) { toast('Não consegui identificar a pessoa', 'error'); return; }
      await api.block(uid);
      await api.leaveConversation(c.id).catch(() => {});
      const next = convs.filter((x) => x.id !== c.id);
      setConvs(next); setCache(next);
      toast('Pessoa bloqueada', 'success');
    } catch (e) { toast(errorMessage(e), 'error'); }
  };

  const load = useCallback(async () => {
    try {
      const [c, t, r] = await Promise.all([api.conversations(), api.myTaps(), api.myAlbumRequests()]);
      setConvs(c);
      setCache(c);
      setTaps(t);
      setReqs(r);
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  }, [setCache]);

  useEffect(() => {
    load();
    const off = api.subscribeInbox(() => load());
    return off;
  }, [load]);

  useEffect(() => {
    if (tab === 'taps' && taps?.some((t) => !t.seen)) api.markTapsSeen();
  }, [tab, taps]);

  const openWith = async (userId) => {
    try {
      nav(`/chat/${await api.openDirect(userId)}`);
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  const doJoin = async () => {
    try {
      const id = await api.joinGroup(code);
      setJoin(false);
      nav(`/chat/${id}`);
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  const searchGroups = async (q) => {
    setGq(q);
    setSearching(true);
    try { setGroups(await api.searchPublicGroups(q.trim() || null)); }
    catch (e) { toast(errorMessage(e), 'error'); }
    finally { setSearching(false); }
  };
  const askToJoin = async (g) => {
    if (g.is_member) { setJoin(false); nav(`/chat/${g.id}`); return; }
    try {
      const st = await api.requestJoinGroup(g.id);
      if (st === 'member') { setJoin(false); nav(`/chat/${g.id}`); return; }
      setGroups((list) => list.map((x) => (x.id === g.id ? { ...x, pending: true } : x)));
      toast('Pedido enviado. Um admin do grupo vai aprovar.', 'success');
    } catch (e) {
      toast(e?.message === 'GROUP_FULL' ? 'Esse grupo está cheio.' : errorMessage(e), 'error');
    }
  };
  const decline = async (r) => {
    await api.declineAlbumRequest(r.id).catch(() => {});
    setReqs((x) => x.filter((y) => y.id !== r.id));
  };

  const newTaps = taps?.filter((t) => !t.seen).length || 0;

  return (
    <div className="screen">
      <header className="topbar">
        <div className="title">Conversas</div>
      </header>
      <div className="chat-actions">
        <button className="chat-action primary" onClick={() => nav('/chats/novo-grupo')}>
          <span className="ico"><UsersRound size={20} /></span>
          <span className="grow"><b>Criar grupo</b><small>Sem limite de pessoas</small></span>
        </button>
        <button className="chat-action" onClick={() => { setJoin(true); setGq(''); searchGroups(''); }}>
          <span className="ico"><Globe size={20} /></span>
          <span className="grow"><b>Entrar em grupo</b><small>Procure pelo nome ou use um código</small></span>
        </button>
      </div>
      <div style={{ padding: '12px 16px 4px' }}>
        <Segmented value={tab} onChange={setTab} options={[
          { id: 'messages', label: 'Mensagens' },
          { id: 'taps', label: 'Faíscas', badge: newTaps },
          { id: 'requests', label: 'Pedidos', badge: reqs?.length || 0 },
        ]} />
      </div>
      <div className="scroll with-tabbar" style={{ paddingTop: 8 }}
        onTouchStart={(e) => { tabSwipe.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, onRow: !!e.target.closest('.conv-swipe') }; }}
        onTouchEnd={(e) => {
          const st = tabSwipe.current; tabSwipe.current = null; if (!st) return;
          const t = e.changedTouches[0]; const dx = t.clientX - st.x, dy = t.clientY - st.y;
          if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy)) return;
          if (dx < 0) goTab(1);                 // arrasta pra esquerda: próxima aba
          else if (!st.onRow) goTab(-1);        // pra direita fora de uma conversa: aba anterior (na conversa, abre o menu)
        }}>
        {tab === 'messages' && (
          !convs.length ? (
            <Empty icon={<MessageCircle />} title="Nenhuma conversa ainda" text="Mande um oi para alguém da grade ou do mapa. Quem chama primeiro leva vantagem 😉" action={<button className="btn btn-primary" onClick={() => nav('/')}>Ver quem está perto</button>} />
          ) : (
            <div className="conv-list">
              {[...convs].sort((a, b) => (pinned.includes(b.id) ? 1 : 0) - (pinned.includes(a.id) ? 1 : 0)).map((c, i) => (
                <div key={c.id} className="conv-swipe">
                  <button className="conv rise" style={{ animationDelay: `${Math.min(i, 12) * 25}ms`, transform: openId === c.id ? 'translateX(70px)' : 'translateX(0)' }}
                    onClick={() => { if (openId === c.id) { setOpenId(null); return; } if (!pressed.current) nav(`/chat/${c.id}`); }}
                    onTouchStart={(e) => { startPress(c); sw.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, id: c.id, fired: false }; }}
                    onTouchMove={(e) => {
                      const st = sw.current; if (!st) return;
                      const dx = e.touches[0].clientX - st.x, dy = e.touches[0].clientY - st.y;
                      if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 8) endPress();
                      if (!st.fired && dx > 55 && Math.abs(dx) > Math.abs(dy)) { st.fired = true; haptic('Medium'); setActionConv(c); }
                    }}
                    onTouchEnd={endPress}
                    onContextMenu={(e) => { e.preventDefault(); setActionConv(c); }}>
                    {c.is_group ? (
                      <div className="group-avatar"><UsersRound size={22} /></div>
                    ) : (
                      <Avatar src={c.avatar_url} name={c.title} size={54} online={c.other_online} blur />
                    )}
                    <div className="grow conv-mid">
                      <div className="row" style={{ gap: 6 }}>
                        {pinned.includes(c.id) && <Pin size={12} className="faint" style={{ transform: 'rotate(45deg)' }} />}
                        <b className="ellipsis">{c.title || 'Conversa'}</b>
                        {c.is_group && <span className="faint tiny nowrap">· {c.member_count}</span>}
                        {c.muted && <BellOff size={13} className="faint" />}
                      </div>
                      <p className={`ellipsis small ${c.unread ? '' : 'faint'}`}>{c.last_message_preview}</p>
                    </div>
                    <div className="conv-end">
                      <span className="tiny faint nowrap">{timeAgo(c.last_message_at)}</span>
                      {c.unread > 0 && <span className="unread num">{c.unread}</span>}
                    </div>
                  </button>
                </div>
              ))}
            </div>
          )
        )}

        {tab === 'taps' && (
          !taps ? null : !taps.length ? (
            <Empty icon={<span style={{ fontSize: 28 }}>⚡</span>} title="Sem faíscas por enquanto" text="Quando alguém te mandar uma faísca, ela aparece aqui por 7 dias." />
          ) : (
            <div className="conv-list">
              {taps.map((t) => (
                <div key={t.from_id} className="conv">
                  <button onClick={() => nav(`/u/${t.from_id}`)}><Avatar src={t.avatar_url} name={t.display_name} size={54} blur /></button>
                  <div className="grow conv-mid">
                    <b>{t.display_name} {!t.seen && <span className="badge vibe" style={{ marginLeft: 4 }}>nova</span>}</b>
                    <p className="small faint">te mandou {TAP_KINDS.find((k) => k.id === t.kind)?.emoji} · {timeAgo(t.created_at)}</p>
                  </div>
                  <button className="btn btn-glass btn-sm" onClick={() => openWith(t.from_id)}>Responder</button>
                </div>
              ))}
            </div>
          )
        )}

        {tab === 'requests' && (
          !reqs ? null : !reqs.length ? (
            <Empty icon={<KeyRound />} title="Nenhum pedido de álbum" text="Quem conversou com você ou está por perto pode pedir para ver seus álbuns privados." />
          ) : (
            <div className="conv-list">
              {reqs.map((r) => (
                <div key={r.id} className="conv">
                  <button onClick={() => nav(`/u/${r.requester_id}`)}><Avatar src={r.avatar_url} name={r.display_name} size={54} blur /></button>
                  <div className="grow conv-mid">
                    <b>{r.display_name}</b>
                    <p className="small faint">quer ver seus álbuns · {timeAgo(r.created_at)}</p>
                  </div>
                  <button className="btn btn-ghost btn-sm" onClick={() => decline(r)}>Recusar</button>
                  <button className="btn btn-primary btn-sm" onClick={() => setShareTo(r)}>Enviar</button>
                </div>
              ))}
            </div>
          )
        )}
      </div>

      <Sheet open={!!actionConv} onClose={() => setActionConv(null)} title={actionConv?.title || 'Conversa'}>
        <div className="list">
          <button className="list-item" onClick={() => { const c = actionConv; setActionConv(null); nav(`/chat/${c.id}`); }}>
            <MessageCircle /><span className="txt">Abrir</span><ChevronRight size={18} className="faint" />
          </button>
          <button className="list-item" onClick={() => toggleMute(actionConv)}>
            {actionConv?.muted ? <Bell /> : <BellOff />}
            <span className="txt">{actionConv?.muted ? 'Reativar notificações' : (actionConv?.is_group ? 'Silenciar grupo' : 'Silenciar conversa')}</span>
          </button>
          <button className="list-item" onClick={() => doPin(actionConv)}>
            <Pin /><span className="txt">{pinned.includes(actionConv?.id) ? 'Desafixar' : 'Fixar no topo'}</span>
          </button>
          <button className="list-item danger" onClick={() => deleteConv(actionConv)}>
            <Trash2 /><span className="txt">{actionConv?.is_group ? 'Sair do grupo' : 'Excluir conversa'}</span>
          </button>
          {!actionConv?.is_group && (
            <button className="list-item danger" onClick={() => blockConv(actionConv)}>
              <Ban /><span className="txt">Bloquear pessoa<small>Some da sua grade e não fala mais com você</small></span>
            </button>
          )}
        </div>
      </Sheet>

      <Sheet open={join} onClose={() => setJoin(false)} title="Entrar num grupo" tall>
        <div className="col" style={{ gap: 14 }}>
          <div className="search">
            <Search size={18} />
            <input placeholder="Procurar grupo pelo nome" value={gq} onChange={(e) => searchGroups(e.target.value)} autoCapitalize="off" />
          </div>
          {searching && <div className="center" style={{ padding: 12 }}><span className="spinner" /></div>}
          {groups && (
            <div className="list">
              {!groups.length && <div className="list-item faint">Nenhum grupo encontrado</div>}
              {groups.map((g) => (
                <div key={g.id} className="list-item">
                  <div className="group-avatar sm"><UsersRound size={18} /></div>
                  <span className="txt"><b className="ellipsis">{g.title}</b><small>{g.member_count} {g.member_count === 1 ? 'pessoa' : 'pessoas'}{g.member_limit ? ` · limite ${g.member_limit}` : ''}</small></span>
                  <button className="btn btn-sm btn-glass" disabled={g.pending} onClick={() => askToJoin(g)}>
                    {g.is_member ? 'Abrir' : g.pending ? 'Pedido enviado' : 'Pedir para entrar'}
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="section-title" style={{ marginTop: 4 }}>Tem um código?</div>
          <input className="input" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Código de convite (ex.: augusta23)" autoCapitalize="off" />
          <button className="btn btn-primary btn-block" disabled={!code.trim()} onClick={doJoin}><Plus size={18} /> Entrar com código</button>
        </div>
      </Sheet>
      <ShareAlbumSheet open={!!shareTo} onClose={() => setShareTo(null)} toId={shareTo?.requester_id} toName={shareTo?.display_name} onShared={load} />
    </div>
  );
}
