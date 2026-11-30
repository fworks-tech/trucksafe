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
    const { startDemoWorker } = await import('./mocks/browser');
    await startDemoWorker();
  }
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void bootstrap();
