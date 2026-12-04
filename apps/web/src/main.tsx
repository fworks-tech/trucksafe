import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './app/App';

const rootElement = document.getElementById('root');
if (rootElement === null) {
  throw new Error('Root element #root not found.');
}
const container: HTMLElement = rootElement;

async function bootstrap(): Promise<void> {
  // Portfolio demo mode: serve the API from the MSW browser worker so the
  // deployed static bundle needs no backend. Local development keeps
  // talking to Django (VITE_DEMO_MODE is unset outside demo builds).
  if (import.meta.env['VITE_DEMO_MODE'] === 'true') {
    try {
      const { startDemoWorker } = await import('./mocks/browser');
      await startDemoWorker();
    } catch {
      // Worker unavailable (blocked Service Worker, missing build
      // asset): render anyway and let the client surface its
      // network-error UI instead of a blank page.
    }
  }
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void bootstrap();
