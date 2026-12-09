const url = import.meta.env.VITE_SUPABASE_URL;

export const env = {
  SUPABASE_URL: url,
  SUPABASE_ANON_KEY: import.meta.env.VITE_SUPABASE_ANON_KEY,
  API_URL: (import.meta.env.VITE_API_URL || '').replace(/\/$/, ''),
  APP_URL: (import.meta.env.VITE_APP_URL || 'https://basher-s4uq.onrender.com').replace(/\/$/, ''),
  // Sem Supabase configurado o app roda sozinho com dados simulados.
  DEMO: import.meta.env.VITE_DEMO === 'true' || !url,
  // Push no Android só liga depois de colocar android/app/google-services.json (Firebase); sem ele o app fecha ao registrar.
  ANDROID_PUSH: import.meta.env.VITE_ANDROID_PUSH === 'true',
  ROUTER: import.meta.env.VITE_ROUTER || 'browser',
  DEEP_LINK: 'basher://auth/callback',
  MAP_TILES: import.meta.env.VITE_MAP_TILES || 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
  MAP_ATTRIBUTION: import.meta.env.VITE_MAP_ATTRIBUTION || '&copy; OpenStreetMap &copy; CARTO',
  // Páginas legais: servidas pelo Render (domínio padrão do Render).
  TERMS_URL: (import.meta.env.VITE_LEGAL_URL || 'https://basher-s4uq.onrender.com').replace(/\/$/, '') + '/legal/termos.html',
  PRIVACY_URL: (import.meta.env.VITE_LEGAL_URL || 'https://basher-s4uq.onrender.com').replace(/\/$/, '') + '/legal/privacidade.html',
  SUPPORT_EMAIL: 'rodrigoss1053@gmail.com',
  // Ligações: servidor TURN (recomendado em produção; sem ele parte das redes 4G/5G não conecta).
  TURN_URLS: import.meta.env.VITE_TURN_URLS || '',
  TURN_USERNAME: import.meta.env.VITE_TURN_USERNAME || '',
  TURN_CREDENTIAL: import.meta.env.VITE_TURN_CREDENTIAL || '',
};

// Centro padrão (Frei Caneca/Augusta, SP) quando a localização não está disponível.
export const DEFAULT_COORDS = { lat: -23.5535, lng: -46.6528 };
