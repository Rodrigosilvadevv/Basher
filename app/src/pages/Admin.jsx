// Painel de moderação — basher.com.br/admin (só para quem está na tabela app_admins)
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldAlert, Search, RefreshCw, Ban, CheckCircle2, ImageOff, Trash2, X, Undo2, Eraser, ArrowLeft, Send, Lock } from 'lucide-react';
import { api } from '../api';
import { toast } from '../store/useApp';
import { errorMessage } from '../lib/errors';
import Avatar from '../components/Avatar';
import GuideAdmin from '../components/GuideAdmin';

const REASONS = {
  underage: '🚨 Menor de idade', fake: 'Perfil falso', harassment: 'Assédio', spam: 'Spam',
  explicit_public: 'Nudez em foto pública', violence: 'Violência', selling: 'Venda / golpe', other: 'Outro',
};
const when = (d) => (d ? new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');

export default function Admin() {
  const nav = useNavigate();
  const [allowed, setAllowed] = useState(null);
  const [stats, setStats] = useState(null);
  const [tab, setTab] = useState('open');
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState('');
  const [recent, setRecent] = useState(null);
  const [found, setFound] = useState(null);
  const [user, setUser] = useState(null);
  const [busy, setBusy] = useState(false);
  const [section, setSection] = useState('reports'); // reports | support
  const [supTab, setSupTab] = useState('open');
  const [tickets, setTickets] = useState([]);
  const [thread, setThread] = useState(null);
  const [reply, setReply] = useState('');
  const [verifs, setVerifs] = useState([]);
  const [albums, setAlbums] = useState(null); // álbuns privados do usuário aberto (moderação)

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const [s, r] = await Promise.all([api.adminStats(), api.adminReports(tab)]);
      setStats(s);
      setRows(r);
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  }, [tab]);

  useEffect(() => { api.adminIsAdmin?.().then(setAllowed).catch(() => setAllowed(false)); }, []);
  useEffect(() => { if (allowed) api.adminRecentUsers?.().then(setRecent).catch(() => {}); }, [allowed]);
  useEffect(() => { if (allowed) load(); }, [allowed, load]);

  // suporte: lista + conversa aberta, atualiza sozinho quando chega mensagem
  const loadSupport = useCallback(async () => {
    try {
      setTickets(await api.adminSupportList(supTab));
      setStats(await api.adminStats());
      if (thread?.id) setThread(await api.adminSupportThread(thread.id));
    } catch (e) { toast(errorMessage(e), 'error'); }
  }, [supTab, thread?.id]);
  useEffect(() => { if (allowed && section === 'support') loadSupport(); }, [allowed, section, supTab]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!allowed) return undefined;
    const off = api.subscribeSupport(() => { loadSupport(); });
    const t = setInterval(() => section === 'support' && loadSupport(), 20000);
    return () => { off(); clearInterval(t); };
  }, [allowed, section, loadSupport]);
  const loadVerifs = useCallback(async () => {
    try { setVerifs(await api.adminVerifications('pending')); setStats(await api.adminStats()); }
    catch (e) { toast(errorMessage(e), 'error'); }
  }, []);
  useEffect(() => { if (allowed && section === 'verif') loadVerifs(); }, [allowed, section, loadVerifs]);
  const decide = async (v, approve) => {
    let reason = '';
    if (!approve) {
      reason = window.prompt('Motivo (a pessoa vai ver):', 'A selfie não confere com as fotos do perfil.');
      if (reason === null) return;
    }
    try { await api.adminVerify(v.id, approve, reason); setVerifs((l) => l.filter((x) => x.id !== v.id)); toast(approve ? 'Verificado ✓' : 'Recusado', 'success'); }
    catch (e) { toast(errorMessage(e), 'error'); }
  };

  const openThread = async (id) => {
    try { setThread(await api.adminSupportThread(id)); setTickets((l) => l.map((x) => (x.id === id ? { ...x, unread: false } : x))); }
    catch (e) { toast(errorMessage(e), 'error'); }
  };
  const sendReply = async () => {
    const body = reply.trim();
    if (!body) return;
    try {
      setThread(await api.adminSupportReply(thread.id, body, thread.user_id));
      setReply('');
      loadSupport();
    } catch (e) { toast(errorMessage(e), 'error'); }
  };
  const closeThread = async () => {
    if (!window.confirm('Encerrar este atendimento? A conversa some para o usuário.')) return;
    try { await api.adminSupportClose(thread.id); setThread(null); loadSupport(); toast('Atendimento encerrado', 'success'); }
    catch (e) { toast(errorMessage(e), 'error'); }
  };

  const loadAlbums = async (uid) => { try { setAlbums(await api.adminUserAlbums(uid)); } catch (e) { toast(errorMessage(e), 'error'); } };
  const open = async (id) => {
    setAlbums(null);
    try { setUser(await api.adminUser(id)); } catch (e) { toast(errorMessage(e), 'error'); }
  };
  const act = async (action, confirmText) => {
    if (confirmText && !window.confirm(confirmText)) return;
    try {
      setUser(await api.adminModerate(user.id, action));
      toast('Feito', 'success');
      load();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  const search = async (e) => {
    e.preventDefault();
    if (!q.trim()) return setFound(null);
    try { setFound(await api.adminSearch(q)); } catch (err) { toast(errorMessage(err), 'error'); }
  };

  if (allowed === null) return <div className="screen center"><span className="spinner" /></div>;
  if (!allowed) {
    return (
      <div className="screen center" style={{ padding: 24, textAlign: 'center' }}>
        <ShieldAlert size={40} />
        <h2 style={{ margin: '12px 0 6px' }}>Acesso restrito</h2>
        <p className="muted small">Esta conta não é administradora.</p>
        <button className="btn btn-glass" style={{ marginTop: 16 }} onClick={() => nav('/')}>Voltar</button>
      </div>
    );
  }

  return (
    <div className="screen admin">
      <header className="admin-head">
        <button className="icon-btn" onClick={() => nav('/')} aria-label="Voltar"><ArrowLeft size={20} /></button>
        <h1>Moderação</h1>
        <button className="icon-btn" onClick={load} aria-label="Atualizar">{busy ? <span className="spinner" /> : <RefreshCw size={18} />}</button>
      </header>

      <div className="admin-body">
        {stats && (
          <div className="admin-stats">
            <div className={stats.underage_open ? 'danger' : ''}><b>{stats.open_reports}</b><small>denúncias abertas</small></div>
            <div className={stats.underage_open ? 'danger' : ''}><b>{stats.underage_open}</b><small>menor de idade</small></div>
            <div><b>{stats.suspended}</b><small>suspensos</small></div>
            <div><b>{stats.users}</b><small>usuários</small></div>
            <div><b>{stats.new_today}</b><small>novos (24h)</small></div>
            <div><b>{stats.active_today}</b><small>ativos (24h)</small></div>
            <div><b>{stats.pro}</b><small>Pro</small></div>
            {stats.verified != null && <div><b>{stats.verified}</b><small>verificados</small></div>}
          </div>
        )}

        <div className="admin-tabs" style={{ marginBottom: 14 }}>
          <button className={section === 'reports' ? 'on' : ''} onClick={() => setSection('reports')}>🚩 Denúncias {stats?.open_reports ? `(${stats.open_reports})` : ''}</button>
          <button className={section === 'support' ? 'on' : ''} onClick={() => setSection('support')}>🛟 Suporte {stats?.support_unread ? `(${stats.support_unread} nova${stats.support_unread > 1 ? 's' : ''})` : ''}</button>
          <button className={section === 'verif' ? 'on' : ''} onClick={() => setSection('verif')}>✅ Verificações {stats?.verif_pending ? `(${stats.verif_pending})` : ''}</button>
          <button className={section === 'promo' ? 'on' : ''} onClick={() => setSection('promo')}>🎟️ Promotoras</button>
          <button className={section === 'guia' ? 'on' : ''} onClick={() => setSection('guia')}>🩺 Guia</button>
        </div>

        {section === 'promo' && <><Candidates /><Promoters /></>}
        {section === 'guia' && <GuideAdmin />}

        {section === 'verif' && (
          <>
            {!verifs.length && <p className="faint small" style={{ padding: 16, textAlign: 'center' }}>Nenhuma selfie esperando. 🎉</p>}
            {verifs.map((v) => (
              <div key={v.id} className="card" style={{ padding: 14, marginBottom: 12 }}>
                <div className="row">
                  <b className="grow">{v.display_name || '(sem nome)'}</b>
                  <button className="btn btn-ghost btn-sm" onClick={() => open(v.user_id)}>Ver perfil</button>
                </div>
                <small className="faint">Gesto pedido: <b style={{ color: '#fff' }}>{v.gesture}</b> · {when(v.created_at)}</small>
                <div className="admin-verif">
                  <div><small className="faint">Selfie</small><a href={v.selfie_url} target="_blank" rel="noreferrer"><img src={v.selfie_url} alt="Selfie" /></a></div>
                  <div><small className="faint">Foto do perfil</small><img src={v.avatar_url} alt="Perfil" /></div>
                </div>
                {v.photos?.length > 1 && (
                  <div className="admin-photos" style={{ marginBottom: 10 }}>
                    {v.photos.slice(0, 6).map((u) => <div key={u}><img src={u} alt="" /></div>)}
                  </div>
                )}
                <div className="row" style={{ gap: 8 }}>
                  <button className="btn btn-glass grow" onClick={() => decide(v, false)}><X size={16} /> Recusar</button>
                  <button className="btn btn-primary grow" onClick={() => decide(v, true)}><CheckCircle2 size={16} /> Aprovar selo</button>
                </div>
              </div>
            ))}
          </>
        )}

        {section === 'support' && (
          <>
            <div className="admin-tabs">
              {[['open', 'Abertos'], ['closed', 'Encerrados'], ['all', 'Todos']].map(([k, l]) => (
                <button key={k} className={supTab === k ? 'on' : ''} onClick={() => setSupTab(k)}>{l}</button>
              ))}
            </div>
            {!tickets.length && <p className="faint small" style={{ padding: 16, textAlign: 'center' }}>Nenhum atendimento aqui.</p>}
            <div className="list">
              {tickets.map((t) => (
                <button key={t.id} className={`list-item ${t.unread ? 'admin-urgent' : ''}`} onClick={() => openThread(t.id)}>
                  <Avatar src={t.avatar_url} name={t.display_name} size={40} />
                  <span className="txt">
                    <b>{t.display_name || '(sem nome)'}</b> {t.status === 'closed' && <span className="faint">· encerrado</span>}
                    <small className="ellipsis">{t.last_body}</small>
                    <small className="faint">{when(t.last_message_at)}</small>
                  </span>
                  {t.unread && <span className="end admin-count">●</span>}
                </button>
              ))}
            </div>
          </>
        )}

        {section === 'reports' && <>
        <form className="city-search" onSubmit={search}>
          <Search size={18} />
          <input className="input" placeholder="Buscar por nome, e-mail ou ID…" value={q} onChange={(e) => setQ(e.target.value)} />
        </form>
        {found && (
          <div className="list" style={{ marginBottom: 16 }}>
            {!found.length && <p className="faint small" style={{ padding: 12 }}>Ninguém encontrado.</p>}
            {found.map((u) => (
              <button key={u.id} className="list-item" onClick={() => open(u.id)}>
                <Avatar src={u.avatar_url} name={u.display_name} size={36} />
                <span className="txt">{u.display_name || '(sem nome)'}<small>{u.email} · desde {when(u.created_at)}</small></span>
                {u.suspended && <span className="end" style={{ color: '#f87171' }}>suspenso</span>}
              </button>
            ))}
          </div>
        )}
        {!found && recent && recent.length > 0 && (
          <div className="list" style={{ marginBottom: 16 }}>
            <div className="section-title" style={{ padding: '4px 4px 2px' }}><span className="grow">Usuários</span><span className="faint tiny">mais recentes</span></div>
            {recent.map((u) => (
              <button key={u.id} className="list-item" onClick={() => open(u.id)}>
                <Avatar src={u.avatar_url} name={u.display_name} size={36} />
                <span className="txt">{u.display_name || '(sem nome)'}<small>{u.email} · desde {when(u.created_at)}</small></span>
                {u.suspended && <span className="end" style={{ color: '#f87171' }}>suspenso</span>}
              </button>
            ))}
          </div>
        )}

        <div className="admin-tabs">
          {[['open', 'Abertas'], ['actioned', 'Resolvidas'], ['dismissed', 'Arquivadas'], ['all', 'Todas']].map(([k, l]) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>

        {!rows.length && !busy && <p className="faint small" style={{ padding: 16, textAlign: 'center' }}>Nenhuma denúncia aqui. 🎉</p>}
        <div className="list">
          {rows.map((r) => (
            <button key={r.reported_id} className={`list-item ${r.has_underage ? 'admin-urgent' : ''}`} onClick={() => open(r.reported_id)}>
              <Avatar src={r.avatar_url} name={r.display_name} size={44} />
              <span className="txt">
                <b>{r.display_name || '(sem nome)'}</b> {r.suspended && <span style={{ color: '#f87171' }}>· suspenso</span>}
                <small>{r.reasons.map((x) => REASONS[x] || x).join(' · ')}</small>
                <small className="faint">última: {when(r.last_at)}</small>
              </span>
              <span className="end admin-count">{r.total}</span>
            </button>
          ))}
        </div>
        </>}
      </div>

      {thread && (
        <div className="admin-drawer" role="dialog">
          <div className="admin-panel" style={{ display: 'flex', flexDirection: 'column' }}>
            <header className="admin-head">
              <Avatar src={thread.avatar_url} name={thread.display_name} size={34} />
              <h2 style={{ fontSize: 17 }}>{thread.display_name || '(sem nome)'}</h2>
              <button className="icon-btn" onClick={() => open(thread.user_id)} aria-label="Ver perfil"><Search size={18} /></button>
              <button className="icon-btn" onClick={() => setThread(null)} aria-label="Fechar"><X size={20} /></button>
            </header>
            <div className="admin-body" style={{ flex: 1, overflowY: 'auto' }}>
              <p className="tiny faint" style={{ textAlign: 'center', marginBottom: 10 }}>Aberto em {when(thread.created_at)}{thread.status === 'closed' ? ` · encerrado ${when(thread.closed_at)}` : ''}</p>
              {thread.messages.map((m) => (
                <div key={m.id} className={`msg-row ${m.from_admin ? 'mine' : ''}`}>
                  <div className="msg-col">
                    <div className="bubble" style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
                    <span className="msg-time">{when(m.created_at)}</span>
                  </div>
                </div>
              ))}
            </div>
            <div style={{ padding: '10px 12px calc(var(--safe-bottom) + 10px)', borderTop: '1px solid var(--line-2)' }}>
              <div className="row" style={{ gap: 8 }}>
                <textarea className="input grow" rows={2} placeholder="Responder como Equipe Basher…" value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendReply(); } }} />
                <button className="btn btn-primary" onClick={sendReply} disabled={!reply.trim()} aria-label="Enviar"><Send size={18} /></button>
              </div>
              {thread.status === 'open' && (
                <button className="btn btn-glass btn-block" style={{ marginTop: 8 }} onClick={closeThread}><Lock size={15} /> Encerrar atendimento</button>
              )}
            </div>
          </div>
        </div>
      )}

      {user && (
        <div className="admin-drawer" role="dialog">
          <div className="admin-panel">
            <header className="admin-head">
              <h2 style={{ fontSize: 18 }}>{user.display_name || '(sem nome)'}</h2>
              <button className="icon-btn" onClick={() => setUser(null)} aria-label="Fechar"><X size={20} /></button>
            </header>
            <div className="admin-body">
              <div className="row" style={{ gap: 14, alignItems: 'flex-start' }}>
                <Avatar src={user.avatar_url} name={user.display_name} size={84} />
                <div className="small">
                  <div>{user.email}</div>
                  <div className="faint">Criado {when(user.created_at)} · visto {when(user.last_active)}</div>
                  <div className="faint">{user.is_pro ? '👑 Pro · ' : ''}{user.reports_received} denúncias recebidas · {user.reports_sent} feitas</div>
                  {user.suspended_at && <div style={{ color: '#f87171' }}>Suspenso desde {when(user.suspended_at)}</div>}
                  <div className="faint tiny" style={{ marginTop: 4, userSelect: 'all' }}>{user.id}</div>
                </div>
              </div>
              {(user.status_text || user.bio) && <p className="small" style={{ margin: '12px 0', whiteSpace: 'pre-wrap' }}>{user.status_text && <b>{user.status_text}<br /></b>}{user.bio}</p>}

              <div className="admin-actions">
                {user.suspended_at
                  ? <button className="btn btn-glass" onClick={() => act('unsuspend', 'Reativar este perfil?')}><Undo2 size={16} /> Reativar</button>
                  : <button className="btn btn-danger" onClick={() => act('suspend', 'Banir este perfil? Ele some do app e não consegue mais usar.')}><Ban size={16} /> Banir</button>}
                <button className="btn btn-glass" onClick={() => act('dismiss')}><CheckCircle2 size={16} /> Arquivar denúncias</button>
                <button className="btn btn-glass" onClick={() => act('remove_photos', 'Apagar TODAS as fotos do perfil?')}><ImageOff size={16} /> Apagar fotos</button>
                <button className="btn btn-glass" onClick={() => act('remove_posts', 'Apagar posts e stories?')}><Trash2 size={16} /> Apagar posts</button>
                <button className="btn btn-glass" onClick={() => act('clear_bio')}><Eraser size={16} /> Limpar bio</button>
              </div>

              {!!user.photos?.length && (
                <>
                  <div className="section-title">Fotos</div>
                  <div className="admin-photos">
                    {user.photos.map((ph) => (
                      <div key={ph.id}>
                        <a href={ph.url} target="_blank" rel="noreferrer"><img src={ph.url} alt="" /></a>
                        <button onClick={async () => { await api.adminRemovePhoto(ph.id); open(user.id); }} aria-label="Apagar foto"><X size={14} /></button>
                      </div>
                    ))}
                  </div>
                </>
              )}

              <div className="section-title">Álbuns privados</div>
              {albums === null ? (
                <button className="btn btn-glass btn-sm" onClick={() => loadAlbums(user.id)}><Search size={15} /> Ver álbuns privados</button>
              ) : !albums.length ? (
                <p className="faint small">Este usuário não tem álbuns privados.</p>
              ) : (
                albums.map((al) => (
                  <div key={al.id} style={{ marginBottom: 14 }}>
                    <div className="row" style={{ gap: 8, alignItems: 'center', marginBottom: 6 }}>
                      <b className="small grow">{al.title || 'Álbum'} <span className="faint tiny">· {al.items.length} {al.items.length === 1 ? 'item' : 'itens'}</span></b>
                      <button className="btn btn-danger btn-sm" onClick={async () => { if (!window.confirm('Apagar este álbum inteiro?')) return; await api.adminDeleteAlbum(al.id); loadAlbums(user.id); }}><Trash2 size={14} /> Apagar álbum</button>
                    </div>
                    <div className="admin-photos">
                      {al.items.map((it) => (
                        <div key={it.id}>
                          {it.media_type === 'video'
                            ? <a href={it.url} target="_blank" rel="noreferrer"><video src={it.url} /></a>
                            : <a href={it.url} target="_blank" rel="noreferrer"><img src={it.url} alt="" /></a>}
                          <button onClick={async () => { await api.adminDeleteAlbumItem(it); loadAlbums(user.id); }} aria-label="Apagar item"><X size={14} /></button>
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}

              {(() => {
                const r = rows.find((x) => x.reported_id === user.id);
                return r ? (
                  <>
                    <div className="section-title">Denúncias</div>
                    {r.items.map((it) => (
                      <div key={it.id} className="card" style={{ padding: 12, marginBottom: 8 }}>
                        <b className="small">{REASONS[it.reason] || it.reason}</b> <span className="faint tiny">· {when(it.created_at)} · por {it.reporter || '?'} · {it.status}</span>
                        {it.details && <p className="small" style={{ marginTop: 6 }}>{it.details}</p>}
                      </div>
                    ))}
                  </>
                ) : null;
              })()}

              {!!user.posts?.length && (
                <>
                  <div className="section-title">Posts recentes</div>
                  {user.posts.map((p) => (
                    <div key={p.id} className="card" style={{ padding: 10, marginBottom: 8 }}>
                      {p.media_url && <img src={p.media_url} alt="" style={{ width: '100%', borderRadius: 10, marginBottom: 6 }} />}
                      <p className="small">{p.body}</p>
                      <span className="faint tiny">{when(p.created_at)}</span>
                    </div>
                  ))}
                </>
              )}

              {!!user.history?.length && (
                <>
                  <div className="section-title">Histórico de moderação</div>
                  {user.history.map((h, i) => <div key={i} className="small faint">{when(h.created_at)} — {h.action}{h.note ? ` (${h.note})` : ''}</div>)}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Códigos de promotoras: cria o código e mostra quantas pessoas cada uma trouxe e quantas pagaram no mês.
function Promoters() {
  const now = new Date();
  const [month, setMonth] = useState(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
  const [rows, setRows] = useState([]);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const range = () => {
    const [y, m] = month.split('-').map(Number);
    return [new Date(y, m - 1, 1).toISOString(), new Date(y, m, 1).toISOString()];
  };
  const load = useCallback(async () => {
    try { const [a, b] = range(); setRows(await api.adminPromoterReport(a, b)); }
    catch (e) { toast(errorMessage(e), 'error'); }
  }, [month]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  const save = async () => {
    setBusy(true);
    try { await api.adminPromoterSave(code, name, true, email.trim() || null); setCode(''); setName(''); setEmail(''); toast('Código salvo', 'success'); load(); }
    catch (e) { toast(errorMessage(e), 'error'); }
    finally { setBusy(false); }
  };
  const toggle = async (r) => {
    try { await api.adminPromoterSave(r.code, r.name, !r.active, null); load(); }
    catch (e) { toast(errorMessage(e), 'error'); }
  };
  const tot = rows.reduce((a, r) => ({ i: a.i + r.indicados, p: a.p + r.pagaram }), { i: 0, p: 0 });
  return (
    <>
      <div className="card" style={{ padding: 14, marginBottom: 12 }}>
        <b>Novo código</b>
        <div className="row" style={{ gap: 8, marginTop: 8 }}>
          <input className="input grow" placeholder="ANA30" autoCapitalize="characters" value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20))} />
          <input className="input grow" placeholder="Nome da promotora" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="row" style={{ gap: 8, marginTop: 8 }}>
          <input className="input grow" type="email" autoCapitalize="none" placeholder="E-mail da conta dela no app (opcional)" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className="btn btn-primary" disabled={busy || code.length < 3 || !name.trim()} onClick={save}>Salvar</button>
        </div>
        <small className="faint">Com o e-mail, a conta dela vira afiliada: ganha Pro e vê o próprio painel. Para trocar o código dela, crie o novo com o mesmo e-mail e pause o antigo. Quem usar o código nos 2 primeiros dias da conta ganha 30 dias de Pro.</small>
      </div>
      <div className="row" style={{ gap: 8, marginBottom: 10 }}>
        <span className="grow faint small">Mês</span>
        <input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} style={{ maxWidth: 180 }} />
      </div>
      <p className="small" style={{ marginBottom: 10 }}>Total no mês: <b>{tot.i}</b> contas criadas · <b>{tot.p}</b> assinaram · a pagar <b>{(tot.p * 8).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</b></p>
      {!rows.length && <p className="faint small" style={{ padding: 16, textAlign: 'center' }}>Nenhum código criado ainda.</p>}
      <div className="list">
        {rows.map((r) => (
          <div key={r.code} className="list-item">
            <span className="txt">
              <b>{r.code}</b> · {r.name} {!r.active && <span className="faint">· pausado</span>}{r.email && <small className="faint">{r.email}</small>}
              <small>{r.indicados} contas criadas · <b>{r.pagaram} assinaram</b> no mês · pagar <b>{(r.pagaram * 8).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</b> · {r.total} no total</small>
            </span>
            <button className="btn btn-ghost btn-sm" onClick={() => toggle(r)}>{r.active ? 'Pausar' : 'Ativar'}</button>
          </div>
        ))}
      </div>
    </>
  );
}

// Candidaturas a embaixador(a): aprovar cria o código e liga à conta da pessoa.
function Candidates() {
  const [rows, setRows] = useState([]);
  const [codes, setCodes] = useState({});
  const [busy, setBusy] = useState(null);
  const load = useCallback(() => api.adminAmbassadorList('pending').then(setRows).catch((e) => toast(errorMessage(e), 'error')), []);
  useEffect(() => { load(); }, [load]);
  const review = async (r, approve) => {
    const code = (codes[r.user_id] || '').trim();
    if (approve && code.length < 3) return toast('Digite o código dela/dele (ex.: ANA30).', 'error');
    setBusy(r.user_id);
    try {
      await api.adminAmbassadorReview(r.user_id, approve, approve ? code : null, null);
      toast(approve ? `Aprovado: código ${code.toUpperCase()}` : 'Candidatura recusada', 'success');
      load();
    } catch (e) { toast(errorMessage(e), 'error'); }
    finally { setBusy(null); }
  };
  if (!rows.length) return null;
  return (
    <div className="card" style={{ padding: 14, marginBottom: 12 }}>
      <b>Candidaturas a embaixador(a) ({rows.length})</b>
      {rows.map((r) => (
        <div key={r.user_id} style={{ borderTop: '1px solid rgba(255,255,255,0.08)', marginTop: 10, paddingTop: 10 }}>
          <div className="small"><b>{r.name || 'Sem nome'}</b> · {r.email} {r.verified ? '· ✅ verificado' : '· sem verificação'}</div>
          {r.instagram && <div className="tiny muted">Rede: {r.instagram}</div>}
          {r.contact && <div className="tiny muted">Contato: {r.contact}</div>}
          <p className="small" style={{ whiteSpace: 'pre-wrap', margin: '6px 0' }}>{r.about}</p>
          <div className="row" style={{ gap: 8 }}>
            <input className="input grow" placeholder="Código (ex.: ANA30)" autoCapitalize="characters" value={codes[r.user_id] || ''}
              onChange={(e) => setCodes({ ...codes, [r.user_id]: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20) })} />
            <button className="btn btn-primary btn-sm" disabled={busy === r.user_id} onClick={() => review(r, true)}>Aprovar</button>
            <button className="btn btn-ghost btn-sm" disabled={busy === r.user_id} onClick={() => review(r, false)}>Recusar</button>
          </div>
        </div>
      ))}
    </div>
  );
}
