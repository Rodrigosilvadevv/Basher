import { useEffect, useState } from 'react';
import { Gift, Copy, Crown } from 'lucide-react';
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
        <b className="grow">Tem um ID Pro de alguém?</b>
        {left != null && <small className="faint">{left}h restantes</small>}
      </div>
      <p className="small muted" style={{ marginBottom: 10 }}>Digite o número e ganhe 1 mês de Pro grátis. Vale uma vez, só nos 2 primeiros dias da conta.</p>
      <div className="row">
        <input className="input grow num" inputMode="numeric" maxLength={7} placeholder="0000000" value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 7))} />
        <button className="btn btn-primary" disabled={code.length !== 7 || busy} onClick={redeem}>
          {busy ? <span className="spinner" /> : <><Crown size={16} /> Usar</>}
        </button>
      </div>
    </div>
  );
}
