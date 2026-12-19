import { useEffect, useState } from 'react';
import { api } from '../api';
import { supabase } from '../lib/supabase';

const SPECIALTIES = [
  { value: 'psicologia', label: 'Psicologia', reg: 'CRP' },
  { value: 'advocacia', label: 'Advocacia', reg: 'OAB' },
  { value: 'medicina', label: 'Medicina', reg: 'CRM' },
  { value: 'odontologia', label: 'Odontologia', reg: 'CRO' },
  { value: 'outro', label: 'Outro', reg: 'Registro' },
];

const EMPTY = { name: '', specialty: 'psicologia', registration: '', city: '', uf: '', contact: '', about: '' };

// Só aparece quando o administrador liga a chave guia_profissionais_ativo.
export default function GuidePage() {
  const [enabled, setEnabled] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [list, setList] = useState([]);
  const [filterUf, setFilterUf] = useState('PR');
  const [filterCity, setFilterCity] = useState('Curitiba');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [consent, setConsent] = useState(false);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const { data } = await supabase.from('app_config').select('value').eq('key', 'guia_profissionais_ativo').maybeSingle();
      setEnabled(data?.value === true || data?.value === 'true');
      setLoaded(true);
    })();
  }, []);

  useEffect(() => {
    if (!enabled) return;
    api.guideList(filterUf || null, filterCity || null).then(setList).catch(() => setList([]));
  }, [enabled, filterUf, filterCity]);

  if (!loaded) return null;
  if (!enabled) return null;

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    if (!consent) { setMsg('Marque o aceite para continuar.'); return; }
    setBusy(true); setMsg('');
    try {
      await api.guideRegister(form);
      setMsg('Cadastro enviado. Ele aparece no guia depois da aprovação.');
      setForm(EMPTY); setConsent(false); setShowForm(false);
    } catch (err) {
      setMsg(err?.message || 'Não foi possível enviar agora.');
    } finally { setBusy(false); }
  }

  return (
    <div className="guide-page">
      <h2>Guia de profissionais</h2>
      <p className="muted">Profissionais que acolhem bem a comunidade LGBTQIA+. Os cadastros são conferidos antes de aparecer.</p>

      <div className="guide-filters">
        <input value={filterUf} maxLength={2} onChange={(e) => setFilterUf(e.target.value.toUpperCase())} placeholder="UF" aria-label="Estado" />
        <input value={filterCity} onChange={(e) => setFilterCity(e.target.value)} placeholder="Cidade" aria-label="Cidade" />
      </div>

      {list.length === 0 && <p className="muted">Ainda não há profissionais aprovados nessa cidade.</p>}

      <ul className="guide-list">
        {list.map((p) => (
          <li key={p.id} className="guide-card">
            <strong>{p.name}</strong>
            <span>{SPECIALTIES.find((s) => s.value === p.specialty)?.label} · {p.registration}</span>
            <span>{p.city} / {p.uf}</span>
            {p.about && <p>{p.about}</p>}
            {p.contact && <p>Contato: {p.contact}</p>}
          </li>
        ))}
      </ul>

      {!showForm && <button className="btn" onClick={() => setShowForm(true)}>Sou profissional e quero me cadastrar</button>}

      {showForm && (
        <form className="guide-form" onSubmit={submit}>
          <input required minLength={2} maxLength={120} placeholder="Nome profissional" value={form.name} onChange={set('name')} />
          <select value={form.specialty} onChange={set('specialty')}>
            {SPECIALTIES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
          <input required minLength={3} maxLength={40} placeholder={`Número do registro (${SPECIALTIES.find((s) => s.value === form.specialty)?.reg})`} value={form.registration} onChange={set('registration')} />
          <input required maxLength={80} placeholder="Cidade" value={form.city} onChange={set('city')} />
          <input required maxLength={2} placeholder="UF (ex.: PR)" value={form.uf} onChange={(e) => setForm({ ...form, uf: e.target.value.toUpperCase() })} />
          <input maxLength={160} placeholder="Contato (opcional)" value={form.contact} onChange={set('contact')} />
          <textarea maxLength={500} placeholder="Sobre você (opcional)" value={form.about} onChange={set('about')} />
          <label className="guide-consent">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            Autorizo a exibição destes dados no guia após a aprovação.
          </label>
          <button className="btn" disabled={busy} type="submit">{busy ? 'Enviando…' : 'Enviar cadastro'}</button>
        </form>
      )}

      {msg && <p className="muted">{msg}</p>}
    </div>
  );
}
