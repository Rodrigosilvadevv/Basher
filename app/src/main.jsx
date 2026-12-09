import { StrictMode, Component } from 'react';
import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import '@fontsource/syne/700.css';
import '@fontsource/syne/800.css';
import '@fontsource/instrument-serif/400-italic.css';
import '@fontsource-variable/onest';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/pages.css';
import { lockdown, nativeKeyboard } from './lib/lockdown';
import App from './App';

lockdown();

// Em vez de tela preta, mostra o erro (ajuda a descobrir o problema) e um botão para voltar.
class ErrorBoundary extends Component {
  constructor(p) { super(p); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { console.error('[crash]', error, info?.componentStack); this.stack = info?.componentStack || ''; }
  render() {
    if (!this.state.error) return this.props.children;
    const where = (this.stack || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 3).join(' ← ');
    return (
      <div style={{ minHeight: '100vh', padding: '80px 24px', color: '#fff', background: '#07050b', fontFamily: 'system-ui' }}>
        <h2 style={{ marginBottom: 8 }}>Algo deu errado nesta tela</h2>
        <p style={{ opacity: 0.7, fontSize: 14 }}>Tire um print e mande para o suporte.</p>
        <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, background: 'rgba(255,255,255,0.06)', padding: 12, borderRadius: 10, marginTop: 12 }}>
          {String(this.state.error?.message || this.state.error)}{where ? `\n\n${where}` : ''}
        </pre>
        <button style={{ marginTop: 16, padding: '12px 18px', borderRadius: 12, border: 0, background: '#8b5cf6', color: '#fff', fontWeight: 600 }}
          onClick={() => { this.setState({ error: null }); window.location.replace('/'); }}>Voltar ao início</button>
      </div>
    );
  }
}

if (Capacitor.isNativePlatform()) {
  nativeKeyboard();
  import('@capacitor/status-bar').then(({ StatusBar, Style }) => {
    StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
    StatusBar.setOverlaysWebView({ overlay: true }).catch(() => {});
  });
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
