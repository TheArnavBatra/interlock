import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Analytics } from '@vercel/analytics/react';
import { App } from './App';
import { scrubAnalytics } from './lib/analytics';
import './ui/tokens.css';
import './ui/components.css';
import './pages/base.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <Analytics beforeSend={scrubAnalytics} />
  </StrictMode>,
);
