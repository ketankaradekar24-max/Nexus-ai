import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined') {
  const dispatchQuota = () => {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  };

  (window as unknown as { gm_authFailure?: () => void }).gm_authFailure = dispatchQuota;

  const origConsoleError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    const joined = args.map((a) => (typeof a === 'string' ? a : String(a))).join(' ');
    if (/OverQuotaMapError|QuotaExceededError|REQUEST_DENIED|OVER_QUERY_LIMIT/i.test(joined)) {
      dispatchQuota();
    }
    origConsoleError(...args);
  };
}

createRoot(document.getElementById('root')!).render(<App />);
