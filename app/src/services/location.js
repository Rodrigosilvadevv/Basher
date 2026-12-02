import { Capacitor } from '@capacitor/core';
import { DEFAULT_COORDS } from '../lib/env';

export async function getPosition() {
  if (Capacitor.isNativePlatform()) {
    const { Geolocation } = await import('@capacitor/geolocation');
    const perm = await Geolocation.checkPermissions().catch(() => null);
    if (perm?.location !== 'granted') {
      const req = await Geolocation.requestPermissions({ permissions: ['location'] });
      if (req.location !== 'granted') throw new Error('denied');
    }
    const p = await Geolocation.getCurrentPosition({ enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 });
    return { lat: p.coords.latitude, lng: p.coords.longitude };
  }
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('unsupported'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      (e) => reject(e),
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 },
    );
  });
}

export const fallbackCoords = () => ({ ...DEFAULT_COORDS });

// Cidades para o "Explorar" (Pro)
export const EXPLORE_CITIES = [
  { name: 'São Paulo', lat: -23.5535, lng: -46.6528 },
  { name: 'Rio de Janeiro', lat: -22.9839, lng: -43.1969 },
  { name: 'Florianópolis', lat: -27.5949, lng: -48.5482 },
  { name: 'Belo Horizonte', lat: -19.9227, lng: -43.9451 },
  { name: 'Salvador', lat: -12.9714, lng: -38.5014 },
  { name: 'Recife', lat: -8.1137, lng: -34.8963 },
  { name: 'Brasília', lat: -15.7942, lng: -47.8822 },
  { name: 'Porto Alegre', lat: -30.0277, lng: -51.2287 },
  { name: 'Curitiba', lat: -25.4284, lng: -49.2733 },
  { name: 'Fortaleza', lat: -3.7319, lng: -38.5267 },
  { name: 'Lisboa', lat: 38.7139, lng: -9.1394 },
  { name: 'Buenos Aires', lat: -34.5895, lng: -58.3974 },
];

const norm = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Busca de cidade para o Explorar: lista local na hora + OpenStreetMap (Nominatim) para o resto do mundo.
// Para muito tráfego, troque por um geocoder pago (MapTiler, Mapbox, Google) — a interface é a mesma.
export async function searchCities(term, signal) {
  const t = norm(term);
  const local = EXPLORE_CITIES.filter((c) => norm(c.name).includes(t)).map((c) => ({ ...c, region: '' }));
  let remote = [];
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=8&accept-language=pt-BR&featureType=city&q=${encodeURIComponent(term)}`;
    const r = await fetch(url, { signal, headers: { Accept: 'application/json' } });
    const rows = r.ok ? await r.json() : [];
    remote = rows.map((x) => {
      const a = x.address || {};
      const name = a.city || a.town || a.village || a.municipality || x.name;
      return {
        name,
        region: [a.state, a.country].filter(Boolean).join(', '),
        lat: +(+x.lat).toFixed(4),
        lng: +(+x.lon).toFixed(4),
      };
    }).filter((x) => x.name);
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
  }
  // remove repetidas (mesma cidade na lista local e no OpenStreetMap)
  const remoteNames = new Set(remote.map((c) => norm(c.name)));
  const seen = new Set();
  return [...local.filter((c) => !remoteNames.has(norm(c.name))), ...remote].filter((c) => {
    const k = `${norm(c.name)}|${norm(c.region || '')}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, 10);
}
