// Seja embaixador(a) Basher: requisitos + candidatura. A equipe aprova pelo painel admin e cria o código.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Star, Check } from 'lucide-react';
import { api } from '../api';
import { toast } from '../store/useApp';
import { errorMessage } from '../lib/errors';
import TopBar from '../components/TopBar';

const REQUISITOS = [
  'Ter 18 anos ou mais e perfil com foto real.',
  'Ter o perfil verificado por selfie no app.',
  'Frequentar baladas, festas e eventos, ou liderar um grupo ou comunidade (WhatsApp, Instagram, TikTok etc.).',
  'Divulgar o Basher de forma honesta, sem spam e sem prometer o que o app não oferece.',
  'Seguir as regras da comunidade e os Termos de Uso.',
];

const BENEFICIOS = [
  'Selo ⭐ Embaixador Basher no seu perfil.',
  'Basher Pro liberado enquanto for embaixador(a).',
  'Código próprio (ex.: ANA30): quem usar ganha 1 mês de Pro.',
  'R$ 8 por pessoa que assinar com o seu código, pagos uma vez por mês, e bônus de R$ 300 ao chegar a 100 assinantes.',
  'Painel com quem assinou e quanto você tem a receber.',
];

export default function Ambassador() {
  const nav = useNavigate();
  const [st, setSt] = useState(undefined);
  const [instagram, setInstagram] = useState('');
  const [contact, setContact] = useState('');
  const [about, setAbout] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { api.ambassadorStatus().then(setSt).catch(() => setSt(null)); }, []);

  const send = async () => {
    setBusy(true);
    try {
      setSt(await api.ambassadorApply(instagram, contact, about));
      toast('Candidatura enviada! A equipe vai analisar.', 'success');
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const app = st?.application;
  return (
    <div className="screen">
      <TopBar title="Seja embaixador(a)" back />
      <div className="scroll pad" style={{ paddingTop: 12, paddingBottom: 60 }}>
        <div className="card" style={{ padding: 16, textAlign: 'center', marginBottom: 14 }}>
          <Star size={28} color="#c4a6ff" />
          <h2 style={{ margin: '6px 0 4px' }}>Embaixador Basher</h2>
          <p className="small muted">Leve o Basher para a sua galera e ganhe por cada pessoa que assinar.</p>
        </div>

        {st === undefined && <div className="center"><span className="spinner" /></div>}

        {st?.is_ambassador && (
          <div className="card" style={{ padding: 16 }}>
            <b>Você já é embaixador(a)! ⭐</b>
            <p className="small muted" style={{ marginTop: 6 }}>Seu código, quem assinou e quanto você tem a receber ficam na tela do Pro.</p>
            <button className="btn btn-primary btn-block" style={{ marginTop: 10 }} onClick={() => nav('/pro')}>Ver meu painel</button>
          </div>
        )}

        {st && !st.is_ambassador && (
          <>
            <div className="section-title">Requisitos</div>
            <div className="list" style={{ marginBottom: 14 }}>
              {REQUISITOS.map((r) => <div key={r} className="list-item"><Check size={16} /><span className="txt small">{r}</span></div>)}
            </div>
            <div className="section-title">O que você ganha</div>
            <div className="list" style={{ marginBottom: 14 }}>
              {BENEFICIOS.map((r) => <div key={r} className="list-item"><Star size={16} /><span className="txt small">{r}</span></div>)}
            </div>

            {app?.status === 'pending' ? (
              <div className="card" style={{ padding: 16 }}>
                <b>Candidatura em análise</b>
                <p className="small muted" style={{ marginTop: 6 }}>Enviada em {new Date(app.created_at).toLocaleDateString('pt-BR')}. Avisaremos quando a equipe responder.</p>
              </div>
            ) : (
              <div className="card" style={{ padding: 16 }}>
                {app?.status === 'rejected' && (
                  <p className="small" style={{ marginBottom: 10 }}>Sua candidatura anterior não foi aprovada{app.admin_note ? `: ${app.admin_note}` : '.'} Você pode enviar de novo.</p>
                )}
                <b>Quero ser embaixador(a)</b>
                <input className="input" style={{ marginTop: 10 }} placeholder="Seu Instagram ou TikTok (ex.: @seuperfil)" value={instagram} onChange={(e) => setInstagram(e.target.value)} maxLength={80} />
                <input className="input" style={{ marginTop: 8 }} placeholder="WhatsApp para contato (opcional)" inputMode="tel" value={contact} onChange={(e) => setContact(e.target.value)} maxLength={40} />
                <textarea className="input" style={{ marginTop: 8, minHeight: 100 }} placeholder="Conte sobre você: onde você sai, que eventos frequenta, que grupos ou comunidades você tem…" value={about} onChange={(e) => setAbout(e.target.value)} maxLength={1000} />
                <button className="btn btn-primary btn-block" style={{ marginTop: 10 }} disabled={busy || about.trim().length < 20} onClick={send}>
                  {busy ? <span className="spinner" /> : 'Enviar candidatura'}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
