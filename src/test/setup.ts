import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';

// Screen tests render into a fresh page each time.
afterEach(async () => {
  if (typeof document === 'undefined') return;
  const { cleanup } = await import('@testing-library/react');
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});
