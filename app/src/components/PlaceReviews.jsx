// Avaliação anônima de uma unidade de saúde: ninguém vê quem avaliou ou comentou.
import { useEffect, useState } from 'react';
import { X, Star } from 'lucide-react';
import { api } from '../api';
import { toast } from '../store/useApp';
import { errorMessage } from '../lib/errors';

const keyOf = (u) => `${Number(u.lat).toFixed(5)},${Number(u.lng).toFixed(5)}`;

function YesNo({ label, value, onChange }) {
  return (
    <div className="row" style={{ gap: 6, alignItems: 'center', margin: '6px 0' }}>
      <span className="grow small">{label}</span>
      <button type="button" className={`btn btn-sm ${value === true ? '' : 'btn-glass'}`} onClick={() => onChange(value === true ? null : true)}>Sim</button>
      <button type="button" className={`btn btn-sm ${value === false ? '' : 'btn-glass'}`} onClick={() => onChange(value === false ? null : false)}>Não</button>
    </div>
  );
}

export default function PlaceReviews({ unit, onClose }) {
  const key = keyOf(unit);
  const [sum, setSum] = useState(null);
  const [form, setForm] = useState({ rating: 0, has_test: null, has_prep: null, comment: '' });
  const [busy, setBusy] = useState(false);

  const load = () => api.placeSummary(key).then((s) => {
    setSum(s);
    if (s?.mine) setForm({ ...s.mine, comment: s.mine.comment || '' });
  }).catch(() => setSum({ count: 0, comments: [] }));
  useEffect(() => { setSum(null); setForm({ rating: 0, has_test: null, has_prep: null, comment: '' }); load(); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async () => {
    if (!form.rating) { toast('Escolha de 1 a 5 estrelas', 'error'); return; }
    setBusy(true);
    try { await api.placeReview(key, form); toast('Avaliação enviada (anônima)', 'success'); load(); }
    catch (e) { toast(errorMessage(e), 'error'); }
    finally { setBusy(false); }
  };

  return (
    <div className="map-panel rise" style={{ maxHeight: '60vh', overflowY: 'auto' }}>
      <div className="row" style={{ padding: '0 4px 6px' }}>
        <b className="grow">{unit.nome}</b>
        <button className="icon-btn" style={{ width: 34, height: 34 }} onClick={onClose} aria-label="Fechar"><X size={18} /></button>
      </div>
      {unit.endereco && <p className="muted small" style={{ padding: '0 4px 6px' }}>{unit.endereco}</p>}

      {sum && (
        <p className="small" style={{ padding: '0 4px 8px' }}>
          {sum.count ? <>⭐ {sum.avg} · {sum.count} avaliação{sum.count > 1 ? 'ões' : ''}<br />
            Testagem: {sum.test_yes} sim / {sum.test_no} não · PrEP: {sum.prep_yes} sim / {sum.prep_no} não</>
            : 'Ainda sem avaliações. Seja a primeira pessoa a contar como foi.'}
        </p>
      )}

      <div style={{ padding: '0 4px' }}>
        <div className="row" style={{ gap: 4 }} aria-label="Nota">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" className="icon-btn" style={{ width: 34, height: 34 }} onClick={() => setForm({ ...form, rating: n })} aria-label={`${n} estrelas`}>
              <Star size={20} fill={n <= form.rating ? '#facc15' : 'none'} color="#facc15" />
            </button>
          ))}
        </div>
        <YesNo label="Faz testagem?" value={form.has_test} onChange={(v) => setForm({ ...form, has_test: v })} />
        <YesNo label="Oferece PrEP?" value={form.has_prep} onChange={(v) => setForm({ ...form, has_prep: v })} />
        <textarea className="input" maxLength={300} placeholder="Comentário (opcional, anônimo)" value={form.comment}
          onChange={(e) => setForm({ ...form, comment: e.target.value })} style={{ width: '100%', minHeight: 60 }} />
        <button className="btn" style={{ marginTop: 8, width: '100%' }} disabled={busy} onClick={send}>
          {busy ? 'Enviando…' : sum?.mine ? 'Atualizar minha avaliação' : 'Enviar avaliação'}
        </button>
        <p className="faint tiny" style={{ marginTop: 6 }}>Ninguém vê quem avaliou ou comentou.</p>
      </div>

      {sum?.comments?.length > 0 && (
        <div style={{ padding: '8px 4px 0' }}>
          {sum.comments.map((c, i) => (
            <p key={i} className="small" style={{ margin: '6px 0' }}>{'⭐'.repeat(c.rating)} {c.comment}</p>
          ))}
        </div>
      )}
    </div>
  );
}
