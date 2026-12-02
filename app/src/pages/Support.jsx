// Fale com a equipe — conversa com o suporte. Fica guardada até a equipe encerrar o atendimento.
import { useEffect, useRef, useState } from 'react';
import { Send, LifeBuoy } from 'lucide-react';
import { api } from '../api';
import { toast } from '../store/useApp';
import { errorMessage } from '../lib/errors';
import TopBar from '../components/TopBar';
import { clockTime } from '../lib/format';

export default function Support() {
  const [ticket, setTicket] = useState(undefined);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const list = useRef(null);

  const load = () => api.supportMyTicket().then(setTicket).catch(() => setTicket(null));
  useEffect(() => {
    load();
    const off = api.subscribeSupport(load);
    const t = setInterval(load, 15000);
    return () => { off(); clearInterval(t); };
  }, []);
  useEffect(() => { const el = list.current; if (el) el.scrollTop = el.scrollHeight; }, [ticket?.messages?.length]);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      await api.supportSend(body);
      setText('');
      await load();
    } catch (e) {
      toast(e?.message === 'RATE_LIMIT' ? 'Muitas mensagens seguidas. Aguarde um pouco.' : errorMessage(e), 'error');
    } finally {
      setSending(false);
    }
  };

  const closed = ticket?.status === 'closed';
  const msgs = closed ? [] : ticket?.messages || [];

  return (
    <div className="screen chat">
      <TopBar title="Fale com a equipe" back />
      <div className="scroll msgs" ref={list}>
        <div className="card" style={{ padding: 14, marginBottom: 14, textAlign: 'center' }}>
          <LifeBuoy size={26} color="#c4a6ff" />
          <p className="small" style={{ marginTop: 6 }}>Conte o que aconteceu: dúvidas, problemas com a assinatura, denúncias ou sugestões. Respondemos por aqui e você recebe uma notificação.</p>
          {closed && <p className="tiny faint" style={{ marginTop: 6 }}>Seu último atendimento foi encerrado. Mande uma mensagem para abrir outro.</p>}
        </div>
        {ticket === undefined && <div className="center"><span className="spinner" /></div>}
        {msgs.map((m) => (
          <div key={m.id} className={`msg-row ${m.from_admin ? '' : 'mine'}`}>
            <div className="msg-col">
              {m.from_admin && <span className="msg-name">Equipe Basher</span>}
              <div className="bubble" style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
              <span className="msg-time">{clockTime(m.created_at)}</span>
            </div>
          </div>
        ))}
      </div>
      <footer className="composer">
        <div className="composer-row">
        <textarea className="composer-input" rows={1} placeholder="Escreva sua mensagem…" value={text} maxLength={2000}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
        <button className="send-btn" onClick={send} disabled={!text.trim() || sending} aria-label="Enviar">
          {sending ? <span className="spinner" /> : <Send size={20} />}
        </button>
        </div>
      </footer>
    </div>
  );
}
