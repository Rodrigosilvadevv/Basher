import { useState } from 'react';
import { Activity, Users, MapPin, ShieldCheck } from 'lucide-react';
import { useApp } from '../store/useApp';
import '../styles/tour.css';

// Tour rápido na primeira vez: mostra que o app é mais que o mapa.
const STEPS = [
  { icon: <Activity size={34} />, title: 'Mapa de saúde', text: 'Encontre postos do SUS com testagem de HIV e PrEP perto de você, e veja avaliações da comunidade.' },
  { icon: <MapPin size={34} />, title: 'Gente perto de você', text: 'Na aba Perto, conheça pessoas da sua cidade. Você só aparece no mapa quando quiser.' },
  { icon: <Users size={34} />, title: 'Grupos da comunidade', text: 'Entre em grupos por interesse e cidade, ou crie o seu. Converse com várias pessoas ao mesmo tempo.' },
  { icon: <ShieldCheck size={34} />, title: 'Com segurança', text: 'Use o Encontro seguro antes de sair, denuncie e bloqueie quem passar do limite. A comunidade se cuida.' },
];

export default function WelcomeTour() {
  const seen = useApp((s) => s.tourSeen);
  const setSeen = useApp((s) => s.setTourSeen);
  const [i, setI] = useState(0);
  if (seen) return null;
  const step = STEPS[i];
  const last = i === STEPS.length - 1;

  return (
    <div className="tour-overlay" role="dialog" aria-label="Boas-vindas">
      <div className="tour-card">
        <div className="tour-icon">{step.icon}</div>
        <h2>{step.title}</h2>
        <p>{step.text}</p>
        <div className="tour-dots">
          {STEPS.map((_, ix) => <span key={ix} className={ix === i ? 'on' : ''} />)}
        </div>
        <div className="tour-actions">
          {!last && <button className="btn btn-glass" onClick={() => setSeen(true)}>Pular</button>}
          <button className="btn btn-primary grow" onClick={() => (last ? setSeen(true) : setI(i + 1))}>
            {last ? 'Começar' : 'Avançar'}
          </button>
        </div>
      </div>
    </div>
  );
}
