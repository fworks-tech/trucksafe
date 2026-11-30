/** MSW handlers modeling the backend contract for tests.
 *
 * Success handlers return fixture payloads; failure handlers return the
 * standard error envelope with the request id echoed back, exactly like
 * `RequestIdMiddleware` + `error_response` do in production.
 */

import { delay, http, HttpResponse, type HttpHandler } from 'msw';

import {
  makeAllIneligiblePlan,
  makeMinimalPlan,
  makeRoute,
  makeRoutePlan,
} from '../fixtures';
import type { RiskLevel, WeatherGridResponse } from '../types';

export type Scenario =
  | 'success'
  | 'mockSuccess'
  | 'allIneligible'
  | 'minimal'
  | 'badRequest'
  | 'unroutable'
  | 'provider'
  | 'unavailable'
  | 'malformed'
  | 'networkError'
  | 'empty'
  | 'badSegments'
  | 'noSegments';

export interface CapturedRequest {
  headers: Record<string, string>;
  body: unknown;
}

const ENVELOPES: Record<string, { status: number; code: string; message: string }> = {
  badRequest: {
    status: 400,
    code: 'INVALID_REQUEST',
    message: 'origin: Endpoint address must not be blank.',
  },
  unroutable: {
    status: 422,
    code: 'UNROUTABLE',
    message: 'mock provider cannot route zero distance',
  },
  provider: {
    status: 502,
    code: 'PROVIDER_UNAVAILABLE',
    message: 'route provider failed',
  },
  unavailable: {
    status: 503,
    code: 'PROVIDER_UNAVAILABLE',
    message: 'weather provider temporarily unavailable',
  },
};

const API_PATH = '*/api/v1/route-plans';

/** Build a POST handler for one scenario, optionally capturing the request. */
export function routePlansHandler(
  scenario: Scenario,
  captured?: CapturedRequest,
  delayMs = 0,
): HttpHandler {
  return http.post(API_PATH, async ({ request }) => {
    if (delayMs > 0) await delay(delayMs);
    if (captured !== undefined) {
      const headers: Record<string, string> = {};
      request.headers.forEach((value, key) => {
        headers[key] = value;
      });
      captured.headers = headers;
      try {
        captured.body = await request.json();
      } catch {
        captured.body = null;
      }
    }
    const incomingId = request.headers.get('x-request-id') ?? 'test-request-id';

    switch (scenario) {
      case 'success':
        return HttpResponse.json(makeRoutePlan(), {
          status: 201,
          headers: { 'X-Request-ID': incomingId },
        });
      case 'mockSuccess':
        return HttpResponse.json(
          makeRoutePlan({
            routingProvider: 'mock',
            mockMode: true,
            warnings: [
              'mock routing provider in use: geometry is demonstration data, not road-network routing',
            ],
          }),
          { status: 201, headers: { 'X-Request-ID': incomingId } },
        );
      case 'allIneligible':
        return HttpResponse.json(makeAllIneligiblePlan(), {
          status: 201,
          headers: { 'X-Request-ID': incomingId },
        });
      case 'minimal':
        return HttpResponse.json(makeMinimalPlan(), {
          status: 201,
          headers: { 'X-Request-ID': incomingId },
        });
      case 'malformed':
        return HttpResponse.json(
          { routes: 'not-an-array' },
          { status: 201, headers: { 'X-Request-ID': incomingId } },
        );
      case 'badSegments':
        return HttpResponse.json(
          makeRoutePlan({
            routes: [
              {
                ...makeRoute('route-1', { recommended: true }),
                risk_segments: [
                  {
                    start_index: 0,
                    end_index: 99,
                    risk_level: 'LOW',
                    risk_score: 99,
                    risk_reasons: [],
                  },
                ],
              },
              makeRoute('route-2'),
              makeRoute('route-3'),
            ],
          }),
          { status: 201, headers: { 'X-Request-ID': incomingId } },
        );
      case 'noSegments':
        return HttpResponse.json(
          makeRoutePlan({
            routes: [
              {
                ...makeRoute('route-1', { recommended: true }),
                risk_segments: undefined,
              },
              { ...makeRoute('route-2'), risk_segments: undefined },
              { ...makeRoute('route-3'), risk_segments: undefined },
            ],
          }),
          { status: 201, headers: { 'X-Request-ID': incomingId } },
        );
      case 'empty':
        return HttpResponse.json(
          makeRoutePlan({
            planId: 'plan-empty',
            routes: [],
            recommendedRouteId: null,
            reason: null,
          }),
          { status: 201, headers: { 'X-Request-ID': incomingId } },
        );
      case 'networkError':
        return HttpResponse.error();
      default: {
        const envelope = ENVELOPES[scenario];
        if (envelope === undefined) throw new Error(`Unknown scenario: ${scenario}`);
        return HttpResponse.json(
          {
            error: {
              code: envelope.code,
              message: envelope.message,
              request_id: incomingId,
            },
          },
          { status: envelope.status, headers: { 'X-Request-ID': incomingId } },
        );
      }
    }
  });
}

const WEATHER_GRID_PATH = '*/api/v1/route-plans/:routePlanId/weather-grid';

/** Fallback departure when the demo POST body was not captured. */
const DEMO_FALLBACK_DEPARTURE = '2026-10-12T14:00:00Z';

/** Wind-risk bands from the risk model (rain/snow stay calm in the demo). */
function classifyDemoWind(windMph: number): { level: RiskLevel; score: number } {
  if (windMph >= 55) return { level: 'NO_TRAVEL', score: 5 };
  if (windMph >= 45) return { level: 'SEVERE', score: 4 };
  if (windMph >= 35) return { level: 'HIGH', score: 3 };
  if (windMph >= 25) return { level: 'MODERATE', score: 2 };
  return { level: 'LOW', score: 1 };
}

function toZulu(date: Date): string {
  return date.toISOString().replace('.000Z', 'Z');
}

/** Departure captured from the demo POST body, truncated to the hour like
 * the backend forecast window. */
function demoForecastBase(captured?: CapturedRequest): Date {
  const body = captured?.body as { departure_at?: unknown } | null | undefined;
  const raw =
    typeof body?.departure_at === 'string' && body.departure_at.length > 0
      ? body.departure_at
      : DEMO_FALLBACK_DEPARTURE;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return new Date(DEMO_FALLBACK_DEPARTURE);
  parsed.setUTCMinutes(0, 0, 0);
  return parsed;
}

/** Demo GET handler for the weather-grid endpoint.
 *
 * Serves deterministic cells derived from the demo plan's first-route
 * geometry: one cell per vertex, with wind (and therefore risk) varying by
 * forecast offset so the heatmap slider visibly changes the corridor.
 * Validation errors mirror the backend `INVALID_REQUEST` messages.
 */
export function weatherGridHandler(captured?: CapturedRequest): HttpHandler {
  return http.get(WEATHER_GRID_PATH, ({ request, params }) => {
    const incomingId = request.headers.get('x-request-id') ?? 'demo-request-id';
    const invalid = (message: string): Response =>
      HttpResponse.json(
        {
          error: {
            code: 'INVALID_REQUEST',
            message,
            request_id: incomingId,
          },
        },
        { status: 400, headers: { 'X-Request-ID': incomingId } },
      );
    const rawOffset = new URL(request.url).searchParams.get('offset_hours');
    if (rawOffset === null) {
      return invalid('Missing required query parameter: offset_hours');
    }
    if (!/^[+-]?\d+$/.test(rawOffset)) {
      return invalid('offset_hours must be an integer');
    }
    const offsetHours = Number(rawOffset);
    if (!Number.isSafeInteger(offsetHours) || offsetHours < 0 || offsetHours > 48) {
      return invalid('offset_hours must be in range 0..48');
    }

    const routePlanId =
      typeof params.routePlanId === 'string' ? params.routePlanId : 'plan-test-001';
    const route = makeRoutePlan({ mockMode: true }).routes[0];
    const vertices = route?.geometry?.coordinates ?? [];
    const base = demoForecastBase(captured).getTime() + offsetHours * 3_600_000;
    const forecastStart = new Date(base);
    const forecastEnd = new Date(base + 3_600_000);
    const cells = vertices.map((vertex, index) => {
      const windMph = 12 + ((index * 13 + offsetHours * 7) % 55);
      const risk = classifyDemoWind(windMph);
      return {
        cell_id: `cell-route-1-${index}`,
        latitude: vertex[1],
        longitude: vertex[0],
        valid_at: toZulu(forecastStart),
        risk_level: risk.level,
        risk_score: risk.score,
        risk_reasons: [`wind ${windMph.toFixed(1)} mph`],
        weather: {
          wind_mph: windMph,
          rain_inches_per_hour: 0.02,
          snow_inches_per_hour: 0.0,
        },
      };
    });
    const payload: WeatherGridResponse = {
      route_id: 'route-1',
      route_plan_id: routePlanId,
      forecast_start: toZulu(forecastStart),
      forecast_end: toZulu(forecastEnd),
      cells,
    };
    return HttpResponse.json(payload, {
      status: 200,
      headers: { 'X-Request-ID': incomingId },
    });
  });
}
