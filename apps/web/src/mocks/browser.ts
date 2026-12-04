/** MSW browser worker for the zero-backend portfolio demo.
 *
 * Started only when `VITE_DEMO_MODE=true` (see `main.tsx`). It serves the
 * same contract the Django API serves: the `mockSuccess` route plan plus a
 * deterministic weather grid, so the deployed static bundle needs no
 * backend. The plan handler captures the POST body so grid forecast times
 * derive from the departure the visitor actually submitted.
 */

import { setupWorker } from 'msw/browser';

import {
  routePlansHandler,
  weatherGridHandler,
  type CapturedRequest,
} from '../features/route-planning/api/handlers';

const capturedDemoRequest: CapturedRequest = { headers: {}, body: null };

export const demoWorker = setupWorker(
  routePlansHandler('mockSuccess', capturedDemoRequest),
  weatherGridHandler(capturedDemoRequest),
);

/** Start intercepting API requests in the browser. Anything not part of
 * the demo contract (map tiles, static assets) passes through to the
 * network untouched. */
export async function startDemoWorker(): Promise<void> {
  await demoWorker.start({ onUnhandledRequest: 'bypass' });
}
