import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Crown, Infinity as InfinityIcon, SlidersHorizontal, Globe, EyeOff, Eye, LockKeyhole, UsersRound, Sparkles } from 'lucide-react';

const Icons = { Crown, Infinity: InfinityIcon, SlidersHorizontal, Globe, EyeOff, Eye, LockKeyhole, UsersRound, Sparkles };
import { useApp, toast } from '../store/useApp';
import { errorMessage } from '../lib/errors';
import { env } from '../lib/env';
import { PRODUCTS, PRO_FEATURES, LIMITS } from '../config/plans';
import { buy, restore, loadOffers, openExternal, manageSubscriptionsUrl, storeName, isAndroid, offerRedeemUrl } from '../services/purchases';
import TopBar from '../components/TopBar';
import { MyReferral, RedeemReferral, AffiliatePanel } from '../components/Referral';
import { tap } from '../lib/haptics';

const REASONS = {
  filtros: 'Filtre por posição, tribos e o que cada um procura.',
  explorar: 'Explore outras cidades antes de viajar.',
  invisivel: 'Fique invisível e navegue no seu tempo.',
  visitas: 'Veja exatamente quem visitou seu perfil.',
  limite: 'Veja todo mundo por perto, sem limite.',
  albuns: 'Envie seus álbuns privados sem limite.',
  grupos: 'Crie grupos sem pagar por cada um.',
  visto: 'Leia mensagens sem mostrar o “visto”.',
};

const PlanDetails = ({ prices }) => (
  <div className="section plan-details" style={{ marginTop: 18 }}>
    <div className="section-title">Como funciona cada opção</div>
    <div className="list" style={{ padding: '12px 14px', lineHeight: 1.5, fontSize: 14 }}>
      <p style={{ margin: '0 0 10px' }}>
        <b>Grátis</b> · sem custo. Inclui ver até {LIMITS.freeGridLimit} perfis por perto, chat, mapa, modo Agora,
        stories, Encontro Seguro e {LIMITS.albumFreeMonthly} envios de álbum privado por mês. Não inclui filtros avançados,
        explorar outras cidades, modo invisível, lista de quem te viu nem criação de grupos sem custo.
      </p>
      <p style={{ margin: '0 0 10px' }}>
        <b>{PRODUCTS.pro_monthly.title}</b> · {prices.pro_monthly} por {PRODUCTS.pro_monthly.period}, assinatura com renovação automática.
        Libera tudo da lista acima: perfis sem limite, filtros avançados, explorar cidades, modo invisível, quem me viu,
        álbuns ilimitados, grupos grátis e o brilho Pro. Não inclui verificação de perfil paga, destaque garantido
        nem garantia de encontros ou respostas. Cancele quando quiser nos Ajustes da loja; o acesso continua até o fim do período já pago.
      </p>
      <p style={{ margin: '0 0 10px' }}>
        <b>{PRODUCTS.album_pack.title}</b> · {prices.album_pack}, compra única (não é assinatura). Adiciona {LIMITS.albumPackSize} envios de álbum
        além dos {LIMITS.albumFreeMonthly} grátis do mês. Os créditos não expiram e não são reembolsáveis após o uso. Não libera outros recursos Pro.
      </p>
      <p style={{ margin: 0 }}>
        <b>{PRODUCTS.group.title}</b> · {prices.group}, compra única (não é assinatura). Permite criar um grupo, sem limite de pessoas.
        Não libera outros recursos Pro.
      </p>
    </div>
  </div>
);

export default function Pro() {
  const [params] = useSearchParams();
  const reason = REASONS[params.get('motivo')];
  const me = useApp((s) => s.me);
  const status = useApp((s) => s.status);
  const setStatus = useApp((s) => s.setStatus);
  const [plan, setPlan] = useState('pro_monthly');
  const [prices, setPrices] = useState(() => Object.fromEntries(Object.entries(PRODUCTS).map(([k, p]) => [k, p.fallbackPrice])));
  const [trials, setTrials] = useState(() => Object.fromEntries(Object.entries(PRODUCTS).map(([k, p]) => [k, p.fallbackTrial || null])));
  const [busy, setBusy] = useState(null);
  const pro = !!status?.is_pro;
  const trial = trials[plan];
  const legalLink = (url) => (e) => { e.preventDefault(); openExternal(url); };

  useEffect(() => { loadOffers().then((o) => { setPrices(o.prices); setTrials(o.trials); }); }, []);

  const purchase = async (key) => {
    setBusy(key);
    tap('Medium');
    try {
      let s = await buy(key, me.id);
      // A loja pode devolver uma transação antiga/vencida (comum no sandbox e quando já existe assinatura).
      // Antes de dar boas-vindas, confirmamos que o Pro está ativo; se não, buscamos a transação mais recente.
      if (PRODUCTS[key].kind === 'pro' && !s?.is_pro) {
        try { s = await restore(me.id); } catch { /* segue com o status atual */ }
      }
      setStatus(s);
      if (PRODUCTS[key].kind === 'pro' && !s?.is_pro) {
        toast('A compra foi registrada, mas a assinatura ainda não está ativa. Toque em "Restaurar compras" em alguns instantes.', 'error');
        return;
      }
      toast(PRODUCTS[key].kind === 'pro' ? 'Bem-vindo ao Basher Pro 👑' : 'Compra concluída', 'success');
    } catch (e) {
      if (e.code !== 'IAP_CANCELLED') toast(e?.code === 'UNKNOWN' || !e?.code ? `Erro na compra: ${String(e?.message || e).slice(0, 160)}` : errorMessage(e), 'error');
    } finally {
      setBusy(null);
    }
  };
  const doRestore = async () => {
    setBusy('restore');
    try {
      setStatus(await restore(me.id));
      toast('Compras restauradas', 'success');
    } catch (e) {
      toast(e?.code === 'UNKNOWN' || !e?.code ? `Erro ao restaurar: ${String(e?.message || e).slice(0, 160)}` : errorMessage(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="screen pro-screen">
      <TopBar clear />
      <div className="scroll" style={{ paddingBottom: 40 }}>
        <div className="pro-hero">
          <div className="pro-crown"><Icons.Crown size={38} /></div>
          <h1>basher <span className="serif grad-text">pro</span></h1>
          <p className="muted">{pro ? `Ativo até ${new Date(status.pro_until).toLocaleDateString('pt-BR')}${status.pro_source === 'referral' ? ' (presente de indicação)' : ''}. Aproveite tudo 💜` : reason || 'Tudo liberado. Sem limites, do seu jeito.'}</p>
        </div>

        <div className="pad">
          <div className="pro-features">
            {PRO_FEATURES.map((f, i) => {
              const Ico = Icons[f.icon] || Icons.Sparkles;
              return (
                <div key={f.title} className="pro-feat rise" style={{ animationDelay: `${i * 45}ms` }}>
                  <span className="pf-ico"><Ico size={19} /></span>
                  <div><b>{f.title}</b><small>{f.text}</small></div>
                </div>
              );
            })}
          </div>

          <PlanDetails prices={prices} />

          {!pro && (
            <>
              <div className="plans">
                {['pro_monthly'].map((k) => (
                  <button key={k} className={`plan ${plan === k ? 'on' : ''}`} onClick={() => setPlan(k)}>
                    {PRODUCTS[k].note && <span className="plan-tag">{PRODUCTS[k].note}</span>}
                    <b>{PRODUCTS[k].title}</b>
                    <span className="plan-price num">{prices[k]}</span>
                    <small>por {PRODUCTS[k].period} · cobrança {PRODUCTS[k].periodicity}</small>
                    {trials[k] && <small className="plan-trial">{trials[k]} grátis, depois {prices[k]}/{PRODUCTS[k].period}</small>}
                  </button>
                ))}
              </div>
              <div className="billing-summary" role="note" aria-live="polite" style={{ margin: '14px 0 10px', padding: '12px 14px', borderRadius: 14, background: 'rgba(255,255,255,.06)', border: '1px solid rgba(255,255,255,.12)', textAlign: 'center', lineHeight: 1.45 }}>
                {trial ? (
                  <>
                    <b>{trial} grátis.</b> Depois, <b>{prices[plan]} por {PRODUCTS[plan].period}</b> (cobrança {PRODUCTS[plan].periodicity}, renovação automática).
                    <br /><small className="muted">Cancele até 24 h antes do fim do teste e nada será cobrado.</small>
                  </>
                ) : (
                  <>
                    <b>{prices[plan]} por {PRODUCTS[plan].period}</b> (cobrança {PRODUCTS[plan].periodicity}, renovação automática).
                  </>
                )}
              </div>
              <button className="btn btn-primary btn-block pro-cta" disabled={!!busy} onClick={() => purchase(plan)}>
                {busy === plan ? <span className="spinner" /> : <Icons.Crown size={18} />}{' '}
                {trial ? `Começar ${trial} grátis` : `Assinar por ${prices[plan]}/${PRODUCTS[plan].period}`}
              </button>
              <p className="faint tiny legal">
                {trial
                  ? `Após o teste grátis de ${trial}, você será cobrado ${prices[plan]} por ${PRODUCTS[plan].period} na sua conta ${storeName()}, de forma recorrente (${PRODUCTS[plan].periodicity}). `
                  : `Cobrança de ${prices[plan]} por ${PRODUCTS[plan].period} na sua conta ${storeName()}, de forma recorrente (${PRODUCTS[plan].periodicity}). `}
                A assinatura renova automaticamente pelo mesmo valor e período, a menos que seja cancelada até 24 h antes do fim do período atual, {isAndroid() ? 'no Google Play › Pagamentos e assinaturas' : 'em Ajustes › seu nome › Assinaturas'}.
                {' '}Ao assinar, você concorda com os termos abaixo.
              </p>
              <p className="tiny legal-links" style={{ textAlign: 'center', margin: '8px 0 0' }}>
                <a href={env.TERMS_URL} onClick={legalLink(env.TERMS_URL)} style={{ textDecoration: 'underline' }}>Termos de Uso (EULA)</a>
                {'  ·  '}
                <a href={env.PRIVACY_URL} onClick={legalLink(env.PRIVACY_URL)} style={{ textDecoration: 'underline' }}>Política de Privacidade</a>
              </p>
            </>
          )}
          <div style={{ margin: '18px 0' }}><AffiliatePanel /></div>
          <div style={{ margin: '18px 0' }}><MyReferral /></div>
          <div style={{ margin: '18px 0' }}><RedeemReferral /></div>
          {pro && !env.DEMO && status?.pro_source !== 'referral' && <a className="btn btn-glass btn-block" href={manageSubscriptionsUrl} target="_blank" rel="noreferrer">Gerenciar assinatura</a>}

          <div className="section">
            <div className="section-title">Compras avulsas</div>
            <div className="list">
              <div className="list-item">
                <Icons.LockKeyhole />
                <span className="txt"><b>+10 envios de álbum</b><small>{pro ? 'Você já tem envios ilimitados' : `Você tem ${status?.album_credits || 0} extras · 20 grátis por mês`}</small></span>
                <button className="btn btn-glass btn-sm" disabled={pro || !!busy} onClick={() => purchase('album_pack')}>{busy === 'album_pack' ? <span className="spinner" /> : prices.album_pack}</button>
              </div>
              <div className="list-item">
                <Icons.UsersRound />
                <span className="txt"><b>Criar 1 grupo</b><small>{pro ? 'Grátis no seu Pro' : `Sem limite de pessoas · ${status?.group_credits || 0} créditos`}</small></span>
                <button className="btn btn-glass btn-sm" disabled={pro || !!busy} onClick={() => purchase('group')}>{busy === 'group' ? <span className="spinner" /> : prices.group}</button>
              </div>
            </div>
          </div>

          <p className="faint tiny legal" style={{ marginTop: 10 }}>
            Compras avulsas são cobradas uma única vez na sua conta {storeName()}, não renovam e são de uso pessoal na sua conta Basher.
            Ao comprar, você concorda com os Termos de Uso (EULA) e a Política de Privacidade.
          </p>
          <p className="tiny legal-links" style={{ textAlign: 'center', margin: '8px 0 0' }}>
            <a href={env.TERMS_URL} onClick={legalLink(env.TERMS_URL)} style={{ textDecoration: 'underline' }}>Termos de Uso (EULA)</a>
            {'  ·  '}
            <a href={env.PRIVACY_URL} onClick={legalLink(env.PRIVACY_URL)} style={{ textDecoration: 'underline' }}>Política de Privacidade</a>
          </p>

          <button className="btn btn-ghost btn-block" style={{ marginTop: 18 }} onClick={doRestore} disabled={!!busy}>
            {busy === 'restore' ? <span className="spinner" /> : 'Restaurar compras'}
          </button>
          {!isAndroid() && !env.DEMO && (
            <button className="btn btn-ghost btn-block" onClick={() => openExternal(offerRedeemUrl())} disabled={!!busy}>
              Resgatar código de oferta da App Store
            </button>
          )}
          {env.DEMO && <p className="faint tiny" style={{ textAlign: 'center' }}>Demonstração: as compras são simuladas.</p>}
        </div>
      </div>
    </div>
  );
}
