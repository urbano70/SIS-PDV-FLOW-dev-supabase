import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import EstabelecimentoPage from './pages/EstabelecimentoPage.tsx';
import './index.css';
import { applyDisplayScale } from './lib/displayScale';

// Detecta se a aplicação está rodando em um subdomínio de estabelecimento.
// Ex: bellamassa.fechaconta.app → slug = "bellamassa"
function detectSubdomainSlug(): string | null {
  const hostname = window.location.hostname;
  const appDomain = import.meta.env.VITE_APP_DOMAIN || 'fechaconta.app';
  if (hostname === appDomain || hostname === `www.${appDomain}`) return null;
  if (!hostname.endsWith(`.${appDomain}`)) return null;
  const sub = hostname.slice(0, hostname.length - appDomain.length - 1);
  if (!sub || sub === 'www') return null;
  return sub;
}

applyDisplayScale();

const slug = detectSubdomainSlug();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {slug ? <EstabelecimentoPage slug={slug} /> : <App />}
  </StrictMode>,
);
