import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { fetchWeatherGrid } from './client';
import { weatherGridHandler, type CapturedRequest } from './handlers';

const GRID_BASE = '/api/v1/route-plans/plan-demo-1/weather-grid';

const captured: CapturedRequest = {
  headers: {},
  body: { departure_at: '2026-10-12T14:35:00Z' },
};

const server = setupServer(weatherGridHandler(captured));

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('weatherGridHandler (demo)', () => {
  it('serves a deterministic grid anchored to the submitted departure hour', async () => {
    const first = await fetchWeatherGrid('plan-demo-1', 0, { requestId: 'grid-1' });
    const second = await fetchWeatherGrid('plan-demo-1', 0, { requestId: 'grid-2' });
    expect(first.data.route_plan_id).toBe('plan-demo-1');
    expect(first.data.route_id).toBe('route-1');
    expect(first.data.forecast_start).toBe('2026-10-12T14:00:00Z');
    expect(first.data.forecast_end).toBe('2026-10-12T15:00:00Z');
    expect(first.data.cells).toHaveLength(3);
    expect(first.data).toEqual(second.data);
    expect(first.requestId).toBe('grid-1');
  });

  it('shifts the forecast window and varies risk with the offset', async () => {
    const base = await fetchWeatherGrid('plan-demo-1', 0);
    const later = await fetchWeatherGrid('plan-demo-1', 2);
    expect(later.data.forecast_start).toBe('2026-10-12T16:00:00Z');
    expect(later.data.cells[0]!.valid_at).toBe('2026-10-12T16:00:00Z');
    // Cell 0 at offset 2: wind 12 + 14 = 26 mph -> MODERATE per the
    // documented 25 mph band boundary.
    expect(base.data.cells[0]!.risk_level).toBe('LOW');
    expect(later.data.cells[0]!.risk_level).toBe('MODERATE');
    expect(later.data.cells[0]!.risk_score).toBe(2);
  });

  it('serves the final forecast hour at offset 48', async () => {
    const result = await fetchWeatherGrid('plan-demo-1', 48);
    expect(result.data.forecast_start).toBe('2026-10-14T14:00:00Z');
    expect(result.data.forecast_end).toBe('2026-10-14T15:00:00Z');
    expect(result.data.cells).toHaveLength(3);
  });

  it('falls back to the default departure when none was captured', async () => {
    captured.body = null;
    try {
      const result = await fetchWeatherGrid('plan-demo-1', 0);
      expect(result.data.forecast_start).toBe('2026-10-12T14:00:00Z');
    } finally {
      captured.body = { departure_at: '2026-10-12T14:35:00Z' };
    }
  });

  it('rejects a missing offset with the backend error message', async () => {
    const response = await fetch(GRID_BASE, {
      headers: { 'X-Request-ID': 'grid-missing' },
    });
    expect(response.status).toBe(400);
    expect(response.headers.get('X-Request-ID')).toBe('grid-missing');
    const body = (await response.json()) as {
      error: { code: string; message: string; request_id: string };
    };
    expect(body.error.code).toBe('INVALID_REQUEST');
    expect(body.error.message).toBe('Missing required query parameter: offset_hours');
    expect(body.error.request_id).toBe('grid-missing');
  });

  it('rejects non-integer and out-of-range offsets', async () => {
    for (const offset of ['abc', '1.5', '49']) {
      const response = await fetch(`${GRID_BASE}?offset_hours=${offset}`);
      expect(response.status).toBe(400);
      const body = (await response.json()) as {
        error: { code: string; message: string };
      };
      expect(body.error.code).toBe('INVALID_REQUEST');
    }
    const range = (await (await fetch(`${GRID_BASE}?offset_hours=49`)).json()) as {
      error: { message: string };
    };
    expect(range.error.message).toBe('offset_hours must be in range 0..48');
  });
});
