import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Phone, PhoneOff, Mic, MicOff, Video, VideoOff, SwitchCamera, UsersRound } from 'lucide-react';
import { useApp } from '../store/useApp';
import { useCall, acceptCall, declineCall, ignoreCall, endCall, toggleMute, toggleCamera, flipCamera } from '../lib/calls';
import Avatar from './Avatar';
import '../styles/callfix.css';

function MediaEl({ stream, muted, mirror, className, video }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    if (el.srcObject !== stream) el.srcObject = stream || null;
    if (!stream) return undefined;
    // iPhone (WKWebView/Safari) costuma ignorar autoPlay em <audio> criado depois: força o play
    // e tenta de novo no próximo toque na tela se o sistema bloquear.
    const play = () => el.play?.().catch(() => {});
    play();
    const retry = () => play();
    document.addEventListener('touchend', retry, { once: true });
    document.addEventListener('click', retry, { once: true });
    stream.addEventListener?.('addtrack', play);
    return () => {
      document.removeEventListener('touchend', retry);
      document.removeEventListener('click', retry);
      stream.removeEventListener?.('addtrack', play);
    };
  }, [stream]);
  // se o vídeo e a tela estão na mesma orientação (os dois em pé ou os dois deitados), preenche a tela;
  // se não (ex.: câmera deitada do computador vista no celular em pé), mostra inteiro com faixas
  const [fit, setFit] = useState('contain');
  const measure = () => {
    const el = ref.current;
    if (!el || !el.videoWidth) return;
    const box = el.getBoundingClientRect();
    const vidWide = el.videoWidth >= el.videoHeight;
    const boxWide = box.width >= box.height;
    setFit(vidWide === boxWide ? 'cover' : 'contain');
  };
  useEffect(() => {
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!video) return <audio ref={ref} autoPlay playsInline muted={muted} />;
  return (
    <video ref={ref} className={className} autoPlay playsInline muted={muted}
      onLoadedMetadata={measure} onResize={measure}
      style={{ objectFit: fit, ...(mirror ? { transform: 'scaleX(-1)' } : {}) }} />
  );
}

function Timer({ from }) {
  const [, force] = useState(0);
  useEffect(() => { const t = setInterval(() => force((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  const s = Math.max(0, Math.floor((Date.now() - from) / 1000));
  return <span className="num">{String(Math.floor(s / 60)).padStart(2, '0')}:{String(s % 60).padStart(2, '0')}</span>;
}

export default function CallScreen() {
  const me = useApp((s) => s.me);
  const { call, local, remotes, muted, cameraOff } = useCall();
  if (!call) return null;

  const video = call.kind === 'video';
  const remoteList = Object.entries(remotes);
  const label = {
    ringing: video ? 'Ligação de vídeo recebida' : 'Ligação de voz recebida',
    calling: 'Chamando…',
    connecting: 'Conectando…',
    active: null,
  }[call.status];

  // espelha só a câmera frontal; a traseira aparece na posição real
  const facingMode = local?.getVideoTracks?.()[0]?.getSettings?.().facingMode;
  const selfMirror = facingMode ? facingMode === 'user' : true;

  return createPortal(
    <div className={`call-layer ${video ? 'is-video' : ''}`} role="dialog" aria-label="Ligação">
      {/* vídeos dos outros */}
      {video && remoteList.length > 0 && (
        <div className={`call-grid n${Math.min(remoteList.length, 4)}`}>
          {remoteList.map(([uid, st]) => <MediaEl key={uid} stream={st} video className="call-remote" />)}
        </div>
      )}
      {!video && remoteList.map(([uid, st]) => <MediaEl key={uid} stream={st} />)}

      {(!video || !remoteList.length) && (
        <div className="call-center">
          {call.is_group ? <div className="group-avatar xl"><UsersRound size={44} /></div> : <Avatar src={call.avatar} name={call.title} size={120} />}
          <h2>{call.title}</h2>
          <p className="muted">{label || <Timer from={call.startedAt || Date.now()} />}</p>
          {call.is_group && call.status === 'active' && <p className="faint small">{remoteList.length + 1} na ligação</p>}
        </div>
      )}
      {video && remoteList.length > 0 && call.startedAt && <div className="call-top"><b>{call.title}</b> · <Timer from={call.startedAt} /></div>}

      {video && local && !cameraOff && call.status !== 'ringing' && (
        <MediaEl stream={local} video muted mirror={selfMirror} className="call-self" />
      )}

      {call.status === 'ringing' && (
        <button className="btn btn-ghost" style={{ alignSelf: 'center', marginBottom: 18, color: '#fff' }} onClick={ignoreCall}>Ignorar</button>
      )}
      <div className="call-actions">
        {call.status === 'ringing' ? (
          <>
            <button className="call-btn danger" onClick={declineCall} aria-label="Recusar"><PhoneOff size={28} /></button>
            <button className="call-btn ok" onClick={() => acceptCall(me.id)} aria-label="Atender">{video ? <Video size={28} /> : <Phone size={28} />}</button>
          </>
        ) : (
          <>
            <button className={`call-btn ${muted ? 'on' : ''}`} onClick={toggleMute} aria-label={muted ? 'Ativar microfone' : 'Silenciar microfone'}>{muted ? <MicOff size={24} /> : <Mic size={24} />}</button>
            {video && <button className={`call-btn ${cameraOff ? 'on' : ''}`} onClick={toggleCamera} aria-label="Câmera">{cameraOff ? <VideoOff size={24} /> : <Video size={24} />}</button>}
            {video && <button className="call-btn" onClick={flipCamera} aria-label="Virar câmera"><SwitchCamera size={24} /></button>}
            <button className="call-btn danger" onClick={() => endCall('ended')} aria-label="Desligar"><PhoneOff size={26} /></button>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
