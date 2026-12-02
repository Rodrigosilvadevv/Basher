// Verificação por selfie: a pessoa imita um gesto sorteado e tira uma selfie na hora.
// A equipe compara com as fotos do perfil no painel e libera o selo azul.
import { useEffect, useMemo, useRef, useState } from 'react';
import { BadgeCheck, Camera, Clock, XCircle, RefreshCw } from 'lucide-react';
import { api } from '../api';
import { useApp, toast } from '../store/useApp';
import { errorMessage } from '../lib/errors';
import TopBar from '../components/TopBar';

const GESTURES = [
  { id: 'joinha', label: 'Faça um joinha 👍 com a mão perto do rosto' },
  { id: 'paz', label: 'Faça o sinal de paz ✌️ ao lado do rosto' },
  { id: 'mao-cabeca', label: 'Coloque a mão aberta em cima da cabeça 🖐️' },
  { id: 'tres-dedos', label: 'Mostre três dedos 🤟 perto do queixo' },
  { id: 'apontar', label: 'Aponte para a câmera com o dedo indicador 👉' },
  { id: 'orelha', label: 'Segure a orelha esquerda com a mão 👂' },
];

export default function Verify() {
  const me = useApp((s) => s.me);
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const [file, setFile] = useState(null);
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * GESTURES.length));
  const gesture = useMemo(() => GESTURES[seed % GESTURES.length], [seed]);
  const input = useRef(null);

  useEffect(() => { api.myVerification().then(setSt).catch(() => setSt({})); }, []);
  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);

  const pick = (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setFile(f);
    setPreview(URL.createObjectURL(f));
  };
  const send = async () => {
    setBusy(true);
    try {
      await api.submitVerification(file, gesture.label);
      setSt({ status: 'pending' });
      setFile(null);
      setPreview(null);
      toast('Selfie enviada! Avisaremos quando for aprovada.', 'success');
    } catch (e) {
      toast(e?.message === 'PHOTO_REQUIRED' ? 'Coloque uma foto de perfil antes de verificar.' : e?.message === 'RATE_LIMIT' ? 'Muitas tentativas hoje. Tente amanhã.' : errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const hasAvatar = !!me?.profile?.avatar_url;

  return (
    <div className="screen">
      <TopBar title="Verificar perfil" back />
      <div className="scroll pad" style={{ paddingBottom: 40 }}>
        {st === null ? <div className="center" style={{ padding: 40 }}><span className="spinner" /></div>
        : st.verified ? (
          <div className="verify-state">
            <BadgeCheck size={56} className="verified-badge" />
            <h2>Perfil verificado</h2>
            <p className="muted small">O selo azul aparece no seu perfil e na grade. Quem vê sabe que as fotos são suas.</p>
          </div>
        ) : st.status === 'pending' && !file ? (
          <div className="verify-state">
            <Clock size={50} color="#c4a6ff" />
            <h2>Em análise</h2>
            <p className="muted small">Nossa equipe vai comparar sua selfie com as fotos do perfil. Normalmente leva até 2 dias.</p>
          </div>
        ) : (
          <>
            {st.status === 'rejected' && (
              <div className="card" style={{ padding: 14, marginBottom: 14, borderColor: 'rgba(248,113,113,.5)' }}>
                <div className="row"><XCircle size={18} color="#f87171" /><b className="small">Verificação não aprovada</b></div>
                {st.reason && <p className="small muted" style={{ marginTop: 6 }}>{st.reason}</p>}
                <p className="tiny faint" style={{ marginTop: 4 }}>Você pode tentar de novo.</p>
              </div>
            )}
            <div className="verify-state" style={{ paddingTop: 8 }}>
              <BadgeCheck size={44} className="verified-badge" />
              <h2>Ganhe o selo azul</h2>
              <p className="muted small">Mostre que suas fotos são reais. A selfie é privada: só a equipe do Basher vê, e ela nunca aparece no seu perfil.</p>
            </div>

            {!hasAvatar && <p className="small" style={{ color: '#f87171', textAlign: 'center', margin: '8px 0 14px' }}>Coloque uma foto de perfil com seu rosto antes de verificar.</p>}

            <div className="card verify-gesture">
              <small className="faint">Faça este gesto na selfie:</small>
              <b>{gesture.label}</b>
              <button className="btn btn-ghost btn-sm" onClick={() => setSeed((x) => x + 1)}><RefreshCw size={14} /> Outro gesto</button>
            </div>
            <ul className="small muted verify-tips">
              <li>Rosto inteiro, bem iluminado, sem óculos escuros.</li>
              <li>Tire a foto na hora, pela câmera frontal.</li>
              <li>Precisa ser a mesma pessoa das fotos do perfil.</li>
            </ul>

            {preview && <img src={preview} alt="Sua selfie" className="verify-preview" />}

            <input ref={input} type="file" accept="image/*" capture="user" hidden onChange={pick} />
            {!preview ? (
              <button className="btn btn-primary btn-block" disabled={!hasAvatar} onClick={() => input.current?.click()}><Camera size={18} /> Tirar selfie</button>
            ) : (
              <div className="row" style={{ gap: 8 }}>
                <button className="btn btn-glass grow" onClick={() => input.current?.click()}>Tirar outra</button>
                <button className="btn btn-primary grow" disabled={busy} onClick={send}>{busy ? <span className="spinner" /> : 'Enviar para análise'}</button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
