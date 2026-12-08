import { useEffect, useState } from 'react';
import { Gift, Copy, Crown, Ticket } from 'lucide-react';
import { api } from '../api';
import { useApp, toast } from '../store/useApp';
import { errorMessage } from '../lib/errors';

// Seu ID Pro: número de 7 dígitos (não é link). Quem cria conta nova pode digitar em até 2 dias e ganha 1 mês de Pro.
export function MyReferral() {
  const status = useApp((s) => s.status);
  const [code, setCode] = useState(null);
  useEffect(() => {
    if (status?.is_pro) api.myReferralCode().then(setCode).catch(() => {});
  }, [status?.is_pro]);
  if (!status?.is_pro || !code) return null;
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
  if (!status?.can_redeem_referral) return null;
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

// Painel da afiliada: aparece só para contas ligadas a um código de promotora.
const BONUS = 8; // R$ por assinatura trazida (pago 1x por pessoa)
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
          <small className="faint">Seu código de afiliada{!p.active && ' (pausado)'}</small>
          <div className="ref-code">{p.code}</div>
        </div>
        <button className="btn btn-glass btn-sm" onClick={copy}><Copy size={15} /> Copiar</button>
      </div>
      <small className="muted">Quem criar conta e usar seu código em até 2 dias ganha 1 mês de Pro.</small>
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
