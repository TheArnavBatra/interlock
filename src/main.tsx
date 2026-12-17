import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import '@fontsource/shrikhand';
import '@fontsource-variable/figtree';
import './styles.css';
import './ui/tokens.css';
import './ui/components.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
