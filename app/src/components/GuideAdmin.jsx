// Aba do painel de moderação: aprovar cadastros do guia de profissionais e ligar/desligar a tela.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { toast } from '../store/useApp';
import { errorMessage } from '../lib/errors';

export default function GuideAdmin() {
  const [status, setStatus] = useState('pending');
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try { setRows(await api.adminGuideList(status)); }
    catch (e) { toast(errorMessage(e), 'error'); }
    finally { setBusy(false); }
  }, [status]);

  useEffect(() => { load(); }, [load]);

  const review = async (id, approve) => {
    try {
      await api.adminGuideReview(id, approve);
      toast(approve ? 'Aprovado' : 'Recusado', 'success');
      load();
    } catch (e) { toast(errorMessage(e), 'error'); }
  };

  const toggle = async (on) => {
    if (!window.confirm(on ? 'Mostrar o guia para todos os usuários?' : 'Esconder o guia dos usuários?')) return;
    try { await api.adminGuideToggle(on); toast(on ? 'Guia ligado' : 'Guia desligado', 'success'); }
    catch (e) { toast(errorMessage(e), 'error'); }
  };

  return (
    <div className="admin-guide">
      <div className="admin-tabs" style={{ marginBottom: 12 }}>
        {[['pending', 'Pendentes'], ['approved', 'Aprovados'], ['rejected', 'Recusados']].map(([k, l]) => (
          <button key={k} className={status === k ? 'on' : ''} onClick={() => setStatus(k)}>{l}</button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <button className="btn btn-glass" onClick={() => toggle(true)}>Ligar guia</button>
        <button className="btn btn-glass" onClick={() => toggle(false)}>Desligar guia</button>
      </div>

      {busy && <span className="spinner" />}
      {!busy && rows.length === 0 && <p className="muted small">Nenhum cadastro nesta lista.</p>}

      {rows.map((p) => (
        <div key={p.id} className="admin-card" style={{ padding: 12, marginBottom: 10, borderRadius: 12, background: 'rgba(255,255,255,0.05)' }}>
          <strong>{p.name}</strong>
          <div className="small">{p.specialty} · {p.registration}</div>
          <div className="small">{p.city} / {p.uf}</div>
          {p.contact && <div className="small">Contato: {p.contact}</div>}
          {p.about && <div className="small">{p.about}</div>}
          {status === 'pending' && (
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button className="btn" onClick={() => review(p.id, true)}>Aprovar</button>
              <button className="btn btn-glass" onClick={() => review(p.id, false)}>Recusar</button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
