import { useEffect, useState } from 'react';
import { Gift, Copy, Crown, Ticket } from 'lucide-react';
import { api } from '../api';
import { useApp, toast } from '../store/useApp';
import { errorMessage } from '../lib/errors';
import { Capacitor } from '@capacitor/core';
import { offerRedeemUrl } from '../services/purchases';

// No iPhone a Apple (regra 3.1.1) não permite liberar o Pro digitando códigos próprios no app,
// então o campo de código e o ID numérico dos usuários comuns ficam escondidos no iOS.
const IOS = Capacitor.getPlatform() === 'ios';

// Seu ID Pro: número de 7 dígitos (não é link). Quem cria conta nova pode digitar em até 2 dias e ganha 1 mês de Pro.
export function MyReferral() {
  const status = useApp((s) => s.status);
  const [code, setCode] = useState(null);
  const [affiliate, setAffiliate] = useState(false);
  useEffect(() => {
    if (!status?.is_pro) return;
    // afiliadas divulgam só o código com nome (ex.: ANA30), então o ID numérico fica escondido
    api.myPromoter?.().then((p) => {
      if (p) setAffiliate(true);
      else api.myReferralCode().then(setCode).catch(() => {});
    }).catch(() => api.myReferralCode().then(setCode).catch(() => {}));
  }, [status?.is_pro]);
  if (IOS || !status?.is_pro || affiliate || !code) return null;
  const copy = () => navigator.clipboard?.writeText(code).then(() => toast('ID copiado', 'success')).catch(() => toast(code));
  return (
    <div className="ref-card">
      <div className="grow">
        <small className="faint">Seu ID Pro</small>
        <div className="ref-code">{code}</div>
        <small className="muted">Quem criar conta e digitar este número em até 2 dias ganha <b>1 mês de Pro</b>.</small>
      </div>
      <button className="btn btn-glass btn-sm" onClick={copy}><Copy size={15} /> Copiar</button>
    </div>
  );
}

export function RedeemReferral({ compact = false }) {
  const status = useApp((s) => s.status);
  const setStatus = useApp((s) => s.setStatus);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  if (IOS || !status?.can_redeem_referral) return null;
  const left = status.referral_deadline ? Math.max(0, Math.ceil((new Date(status.referral_deadline) - Date.now()) / 3600000)) : null;
  const redeem = async () => {
    setBusy(true);
    try {
      setStatus(await api.redeemReferral(code));
      toast('Pronto! Você ganhou 1 mês de Basher Pro 👑', 'success');
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={compact ? '' : 'card'} style={compact ? undefined : { padding: 16 }}>
      <div className="row" style={{ marginBottom: 10 }}>
        <Gift size={20} color="#c4a6ff" />
        <b className="grow">Tem um código ou ID Pro?</b>
        {left != null && <small className="faint">{left}h restantes</small>}
      </div>
      <p className="small muted" style={{ marginBottom: 10 }}>Digite o código (ex.: ANA30) ou o ID de alguém e ganhe 1 mês de Pro grátis. Vale uma vez, só nos 2 primeiros dias da conta.</p>
      <div className="row">
        <input className="input grow" autoCapitalize="characters" autoCorrect="off" maxLength={20} placeholder="ANA30 ou 0000000" value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20))} />
        <button className="btn btn-primary" disabled={code.length < 3 || busy} onClick={redeem}>
          {busy ? <span className="spinner" /> : <><Crown size={16} /> Usar</>}
        </button>
      </div>
    </div>
  );
}

// Painel da embaixadora: aparece só para contas ligadas a um código de promotora.
const BONUS = 8; // R$ por assinatura trazida (pago 1x por pessoa)
const GOAL = 100; // meta de assinantes
const GOAL_BONUS = 300; // R$ extra ao bater a meta
const brl = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export function AffiliatePanel() {
  const [p, setP] = useState(null);
  useEffect(() => { api.myPromoter?.().then(setP).catch(() => {}); }, []);
  if (!p) return null;
  const copy = () => navigator.clipboard?.writeText(p.code).then(() => toast('Código copiado', 'success')).catch(() => toast(p.code));
  const label = (m) => { const [y, mm] = m.split('-'); return `${MONTHS[Number(mm) - 1]}/${y.slice(2)}`; };
  return (
    <div className="ref-card" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
      <div className="row">
        <Ticket size={20} color="#c4a6ff" />
        <div className="grow">
          <small className="faint">Seu código de embaixadora{!p.active && ' (pausado)'}</small>
          <div className="ref-code">{p.code}</div>
        </div>
        <button className="btn btn-glass btn-sm" onClick={copy}><Copy size={15} /> Copiar</button>
      </div>
      <small className="muted">Quem usar seu código ganha 1 mês de Pro: no iPhone, pelo link abaixo (resgate na App Store); no Android, digitando o código no app ao criar a conta.</small>
      <button className="btn btn-glass btn-sm" onClick={() => {
        const url = offerRedeemUrl(p.code);
        navigator.clipboard?.writeText(url).then(() => toast('Link para iPhone copiado', 'success')).catch(() => toast(url));
      }}><Copy size={15} /> Copiar link para iPhone</button>
      <div className="card" style={{ padding: 12 }}>
        <div className="row" style={{ marginBottom: 6 }}>
          <b className="grow">Meta: {GOAL} assinantes</b>
          <small className="faint">{Math.min(p.total_paid, GOAL)}/{GOAL}</small>
        </div>
        <div style={{ height: 8, borderRadius: 8, background: 'rgba(255,255,255,0.1)', overflow: 'hidden' }}>
          <div style={{ width: `${Math.min(100, (p.total_paid / GOAL) * 100)}%`, height: '100%', background: 'linear-gradient(90deg,#8b5cf6,#c084fc)' }} />
        </div>
        <small className="muted" style={{ display: 'block', marginTop: 6 }}>
          {p.total_paid >= GOAL
            ? `Meta batida! Você ganhou o bônus de ${brl(GOAL_BONUS)}. 🎉`
            : `Faltam ${GOAL - p.total_paid} assinantes para ganhar ${brl(GOAL_BONUS)} de bônus.`}
        </small>
      </div>
      <div className="list">
        {(p.months || []).map((m) => (
          <div key={m.month} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <div className="row">
              <span className="txt grow"><b>{label(m.month)}</b><small>{m.indicados} contas criadas com seu código · {m.pagaram} assinaram</small></span>
              <b>{brl(m.pagaram * BONUS)}</b>
            </div>
            {(m.pagos || []).map((x, i) => (
              <small key={i} className="muted">{x.nome} assinou em {new Date(x.pagou_em).toLocaleDateString('pt-BR')} · {brl(BONUS)}</small>
            ))}
          </div>
        ))}
      </div>
      <small className="faint">Você recebe {brl(BONUS)} por pessoa que assinar. O pagamento é feito uma vez por mês, referente às assinaturas do mês anterior.</small>
      <small className="faint">Total: {p.total} indicados · {p.total_paid} pagaram</small>
    </div>
  );
}
