import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { LocateFixed, ShieldCheck, Flame, X } from 'lucide-react';
import { api } from '../api';
import { useApp, toast } from '../store/useApp';
import { env, DEFAULT_COORDS } from '../lib/env';
import { errorMessage } from '../lib/errors';
import { formatDistance } from '../lib/format';

// se a pessoa ativou o perfil no mapa nesta sessão (volta a false quando o app fecha)
let mapConsentAsked = false;
import { positionShort } from '../config/options';
import Segmented from '../components/Segmented';
import { useProGate } from '../components/Upsell';
import Avatar from '../components/Avatar';
import saudePrep from '../data/saude_prep.json';
import './mapHealth.css';
import PlaceReviews from '../components/PlaceReviews';

const ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5 19.5 21 12 16.8 4.5 21Z"/></svg>';
const CLUSTER_PX = 40;

// ângulo estável por pessoa, para as setinhas não ficarem todas iguais
const angleOf = (id) => {
  let h = 0;
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
};

// escapa texto vindo do JSON antes de montar HTML
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function clusterize(map, people) {
  const pts = people.map((p) => ({ p, pt: map.latLngToLayerPoint([p.approx_lat, p.approx_lng]) }));
  const used = new Set();
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    if (used.has(i)) continue;
    const group = [pts[i]];
    used.add(i);
    for (let j = i + 1; j < pts.length; j++) {
      if (!used.has(j) && pts[i].pt.distanceTo(pts[j].pt) < CLUSTER_PX) {
        group.push(pts[j]);
        used.add(j);
      }
    }
    const lat = group.reduce((s, g) => s + g.p.approx_lat, 0) / group.length;
    const lng = group.reduce((s, g) => s + g.p.approx_lng, 0) / group.length;
    out.push({ lat, lng, people: group.map((g) => g.p) });
  }
  return out;
}

function iconFor(c) {
  const n = c.people.length;
  if (n === 1) {
    const p = c.people[0];
    return L.divIcon({
      className: '',
      iconSize: [34, 34],
      iconAnchor: [17, 17],
      html: `<div class="mk-one ${p.online ? 'on' : ''} ${p.is_pro ? 'pro' : ''}" style="--r:${angleOf(p.id)}deg">${ARROW}</div>`,
    });
  }
  const shown = Math.min(n, 5);
  const arrows = Array.from({ length: shown }, (_, i) => {
    const spread = (i - (shown - 1) / 2) * 26;
    return `<span style="--r:${spread}deg;--d:${i * 60}ms">${ARROW}</span>`;
  }).join('');
  const hot = n >= 3;
  return L.divIcon({
    className: '',
    iconSize: [64, 64],
    iconAnchor: [32, 32],
    html: `<div class="mk-cluster ${hot ? 'hot' : ''} ${c.people.some((p) => p.online) ? 'on' : ''}">${hot ? '<i class="mk-pulse"></i>' : ''}<div class="mk-arrows">${arrows}</div><b class="mk-count">${n}</b></div>`,
  });
}

// marcador de unidade de saúde (dado público, não tem relação com pessoas)
const healthIcon = () => L.divIcon({
  className: '',
  iconSize: [22, 22],
  iconAnchor: [11, 11],
  html: '<div class="mk-health"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 3h4v7h7v4h-7v7h-4v-7H3v-4h7z"/></svg></div>',
});

const healthPopup = (u) => `
  <div class="health-pop">
    <b>${esc(u.nome)}</b>
    <small>${esc(u.tipo)} · ${esc(u.municipio)}</small>
    <p>${esc(u.endereco)}</p>
    <p class="health-note">Testagem e PrEP pelo SUS. Confirme o atendimento na unidade antes de ir.</p>
  </div>`;

export default function MapPage() {
  const nav = useNavigate();
  const coords = useApp((s) => s.coords);
  const explore = useApp((s) => s.explore);
  // fora do Brasil (ex.: revisor nos EUA) o mapa abre em São Paulo, onde há unidades de saúde
  const inBrazil = (c) => c && c.lat > -34 && c.lat < 5.5 && c.lng > -74 && c.lng < -34;
  const center = explore || (inBrazil(coords) ? coords : DEFAULT_COORDS);
  const el = useRef(null);
  const map = useRef(null);
  const layer = useRef(null);
  const healthLayer = useRef(null);
  const meMarker = useRef(null);
  const [people, setPeople] = useState([]);
  const [mode, setMode] = useState('all');
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tilesOk, setTilesOk] = useState(true);
  const [zoomTick, setZoomTick] = useState(0);
  const [showHealth, setShowHealth] = useState(true); // ligada por padrão
  // começa sempre desativado; a pessoa ativa na mão e some ao fechar o app
  const [onMap, setOnMap] = useState(mapConsentAsked);
  const toggleOnMap = async (show) => {
    try {
      await api.updatePrivate({ hide_distance: !show });
      mapConsentAsked = show;
      setOnMap(show);
    } catch (e) { toast(errorMessage(e), 'error'); }
  };
  const [healthSel, setHealthSel] = useState(null); // unidade de saúde aberta, para avaliar
  const [pick, setPick] = useState(null); // ponto segurado no mapa, para explorar
  const setExplore = useApp((s) => s.setExplore);
  const status = useApp((s) => s.status);
  const pro = !!status?.is_pro;
  const gate = useProGate();

  // cria o mapa uma vez
  useEffect(() => {
    const m = L.map(el.current, {
      zoomControl: false,
      attributionControl: true,
      center: [center.lat, center.lng],
      zoom: 15,
      minZoom: 11,
      maxZoom: 18,
      zoomSnap: 0.5,
    });
    const tiles = L.tileLayer(env.MAP_TILES, { subdomains: 'abcd', maxZoom: 19, attribution: env.MAP_ATTRIBUTION, detectRetina: true }).addTo(m);
    let errs = 0;
    tiles.on('tileerror', () => { if (++errs > 6) setTilesOk(false); });
    tiles.on('tileload', () => { errs = 0; setTilesOk(true); });
    m.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
    layer.current = L.layerGroup().addTo(m);
    healthLayer.current = L.layerGroup();
    meMarker.current = L.marker([center.lat, center.lng], {
      icon: L.divIcon({ className: '', iconSize: [26, 26], iconAnchor: [13, 13], html: '<div class="mk-me"><i></i><b></b></div>' }),
      interactive: false,
      zIndexOffset: 1000,
    }).addTo(m);
    m.on('zoomend', () => setZoomTick((t) => t + 1));
    m.on('click', () => setSelected(null));
    // segurar um ponto no mapa oferece explorar a região ali (sem nome de cidade: usa só as coordenadas)
    m.on('contextmenu', (e) => { setSelected(null); setPick({ lat: e.latlng.lat, lng: e.latlng.lng }); });
    // no app nativo do iPhone o Leaflet não gera o toque longo; detecta na mão (segurar ~600 ms sem arrastar)
    {
      const el = m.getContainer();
      let t = null; let start = null;
      const cancel = () => { clearTimeout(t); t = null; };
      el.addEventListener('touchstart', (ev) => {
        if (ev.touches.length !== 1) return cancel();
        const p = ev.touches[0];
        start = { x: p.clientX, y: p.clientY };
        cancel();
        t = setTimeout(() => {
          const r = el.getBoundingClientRect();
          const ll = m.containerPointToLatLng([start.x - r.left, start.y - r.top]);
          setSelected(null); setPick({ lat: ll.lat, lng: ll.lng });
        }, 600);
      }, { passive: true });
      el.addEventListener('touchmove', (ev) => {
        const p = ev.touches[0];
        if (start && p && Math.hypot(p.clientX - start.x, p.clientY - start.y) > 10) cancel();
      }, { passive: true });
      el.addEventListener('touchend', cancel, { passive: true });
      el.addEventListener('touchcancel', cancel, { passive: true });
    }
    map.current = m;
    setTimeout(() => m.invalidateSize(), 50);
    return () => m.remove();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // recentra quando muda a posição ou a cidade explorada
  useEffect(() => {
    if (!map.current) return;
    map.current.setView([center.lat, center.lng], map.current.getZoom());
    meMarker.current?.setLatLng([center.lat, center.lng]);
    meMarker.current?.setOpacity(explore ? 0 : 1);
  }, [center.lat, center.lng, explore]);

  // liga e desliga a camada de saúde
  useEffect(() => {
    const m = map.current;
    const g = healthLayer.current;
    if (!m || !g) return;
    if (showHealth) {
      if (!g.getLayers().length) {
        saudePrep.unidades.forEach((u) => {
          L.marker([u.lat, u.lng], { icon: healthIcon(), keyboard: true, title: u.nome })
            .bindPopup(healthPopup(u), { maxWidth: 260 })
            .on('click', () => { setSelected(null); setHealthSel(u); })
            .addTo(g);
        });
      }
      g.addTo(m);
    } else {
      m.removeLayer(g);
    }
  }, [showHealth]);

  // carrega pessoas
  useEffect(() => {
    let alive = true;
    setLoading(true);
    api.nearby({ filters: { online_only: mode === 'online' }, explore, limit: 100 })
      .then((rows) => alive && setPeople(rows.filter((p) => p.approx_lat != null)))
      .catch((e) => toast(errorMessage(e), 'error'))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [mode, explore, coords?.lat, coords?.lng]);

  const clusters = useMemo(() => (map.current ? clusterize(map.current, people) : []), [people, zoomTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // desenha marcadores
  useEffect(() => {
    const g = layer.current;
    if (!g) return;
    g.clearLayers();
    clusters.forEach((c) => {
      // privacidade: as setas só mostram movimento; tocar nelas não revela quem é a pessoa
      const mk = L.marker([c.lat, c.lng], { icon: iconFor(c), interactive: false, keyboard: false });
      g.addLayer(mk);
    });
  }, [clusters]);

  const hotspots = clusters.filter((c) => c.people.length >= 3).length;
  const onlineCount = people.filter((p) => p.online).length;

  return (
    <div className="screen map-screen">
      {/* a classe do container do Leaflet não pode ser controlada pelo React */}
      <div className={`map-wrap ${tilesOk ? '' : 'no-tiles'}`}>
        <div ref={el} className="map" />
      </div>

      <div className="map-top">
        <Segmented
          value={mode}
          onChange={setMode}
          options={[{ id: 'all', label: 'Todos' }, { id: 'online', label: 'Online' }]}
        />
        <div className="map-stats card">
          {loading ? <span className="spinner" style={{ width: 14, height: 14 }} /> : (
            <>
              <span><b className="num">{people.length}</b> por perto</span>
              <span className="sep" />
              <i className="dot-online" /> <span className="num">{onlineCount}</span>
              {hotspots > 0 && (<><span className="sep" /><Flame size={14} color="#f0abfc" /> <span className="num">{hotspots}</span></>)}
            </>
          )}
        </div>
      </div>

      <button
        className={`map-health-toggle glass ${showHealth ? 'on' : ''}`}
        aria-pressed={showHealth}
        onClick={() => { setSelected(null); setShowHealth((v) => !v); }}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12h4l2-5 4 10 2-5h6" /></svg> Saúde
      </button>

      <div className="map-privacy"><ShieldCheck size={13} /> Posições aproximadas (~200 m)</div>

      <button className="icon-btn glass map-locate" aria-label="Centralizar" onClick={() => map.current?.flyTo([center.lat, center.lng], 15, { duration: 0.6 })}>
        <LocateFixed size={22} />
      </button>

      <div style={{ position: 'absolute', left: 12, bottom: 130, zIndex: 500, maxWidth: 230 }}>
        <button className={`map-health-toggle glass ${onMap ? 'on' : ''}`} style={{ position: 'static' }}
          aria-pressed={onMap} onClick={() => toggleOnMap(!onMap)}>
          {onMap ? 'Perfil ativo no mapa' : 'Ativar perfil no mapa'}
        </button>
        {onMap && <div style={{ marginTop: 6, padding: '5px 9px', fontSize: 11, lineHeight: 1.3, color: '#fff', background: 'rgba(30,22,48,0.35)', backdropFilter: 'blur(16px) saturate(160%)', WebkitBackdropFilter: 'blur(16px) saturate(160%)', border: '1px solid rgba(255,255,255,0.18)', borderRadius: 12 }}>
          Seu perfil fica ativo só enquanto você estiver online ou com o app em segundo plano.</div>}
      </div>

      {healthSel && <PlaceReviews unit={healthSel} onClose={() => setHealthSel(null)} />}

      {pick && (
        <div className="map-panel rise">
          <div className="row" style={{ padding: '0 4px 10px' }}>
            <b className="grow">Explorar esta região?</b>
            <button className="icon-btn" style={{ width: 34, height: 34 }} onClick={() => setPick(null)} aria-label="Cancelar"><X size={18} /></button>
          </div>
          <p className="muted small" style={{ padding: '0 4px 10px' }}>Veja quem está por ali, mesmo sem estar lá.</p>
          <button className="btn" onClick={() => {
            if (!pro) { setPick(null); gate('explorar'); return; }
            setExplore({ name: 'Ponto no mapa', lat: pick.lat, lng: pick.lng });
            setPick(null);
            nav('/');
          }}>Explorar aqui</button>
        </div>
      )}

      {selected && (
        <div className="map-panel rise">
          <div className="row" style={{ padding: '0 4px 10px' }}>
            {selected.people.length >= 3 && <Flame size={16} color="#f0abfc" />}
            <b className="grow">
              {selected.people.length === 1 ? 'Por aqui' : `${selected.people.length} pessoas ${selected.people.length >= 3 ? 'neste hotspot' : 'juntas'}`}
            </b>
            <button className="icon-btn" style={{ width: 34, height: 34 }} onClick={() => setSelected(null)} aria-label="Fechar"><X size={18} /></button>
          </div>
          <div className="map-people hscroll">
            {selected.people.map((p) => (
              <button key={p.id} className="map-person" onClick={() => nav(`/u/${p.id}`)}>
                <Avatar src={p.avatar_url} name={p.display_name} size={58} online={p.online} ring={p.has_story} blur />
                <b className="ellipsis">{p.display_name}{p.age ? `, ${p.age}` : ''}</b>
                <small className="num">{[positionShort(p.sex_position), formatDistance(p.distance_m)].filter(Boolean).join(' · ')}</small>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
