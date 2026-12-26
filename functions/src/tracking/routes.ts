import type http from "node:http";
import { assertCrewAuthorized, storeTrainFix, trainGpsSchema } from "./train.gps";
import { liteTrainStatus } from "./railTrack";
import { forgetTrainStatus } from "./train.provider";
import { emitTrainStatusUpdate } from "./socket.server";
import { z } from "../shared/zod";
import type { CallContext } from "../lib/context";
import { fail, toHttpsError } from "../lib/errors";
import { supabaseEnabled } from "../lib/supabase";
import { todayIST, type Train } from "../shared";
import { db, DATABASE_ID } from "../lib/firebase";
import { gpsLocationSchema } from "./gps.validation";
import { getTrainTrackingProvider } from "./train.provider";
import { ensureCustomStations } from "../stations/service";
import { catalog } from "../lib/catalogCache";
import {
  createShareToken,
  getAdminFleetOverview,
  getBusLiveLocation,
  getBusRouteAndStops,
  getTripHistory,
  ingestBusLocation,
  resolveShareToken,
  revokeShareToken,
  searchTrackedBuses,
  startTrackingSession,
  updateSessionStatus,
} from "./bus.service";

const HTTP_STATUS_BY_CODE: Record<string, number> = {
  "invalid-argument": 400,
  "unauthenticated": 401,
  "permission-denied": 403,
  "not-found": 404,
  "already-exists": 409,
  "failed-precondition": 412,
  "resource-exhausted": 429,
  "internal": 500,
  "unavailable": 503,
};

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

const sessionSchema = z.object({
  busId: z.string().trim().min(1).max(64),
  tripId: z.string().trim().min(1).max(100),
  demo: z.boolean().optional(),
});

/**
 * Handles all /api/health and /api/tracking/* REST routes.
 * Returns true if the request was handled, false otherwise.
 */
export async function handleTrackingRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  buildContext: (r: http.IncomingMessage) => Promise<CallContext>,
  readRawBody: (r: http.IncomingMessage) => Promise<Buffer>,
): Promise<boolean> {
  const path = url.pathname;
  const method = req.method ?? "GET";
  // Admin-added stations need their map positions for tracking.
  if (path.startsWith("/api/tracking")) await ensureCustomStations();

  if (method === "GET" && path === "/api/health") {
    // Non-secret diagnostics: which database is used, whether credentials are present, and whether Firestore answers.
    let firestore: { ok: boolean; error?: string } = { ok: true };
    try {
      await Promise.race([
        db().collection("appSettings").doc("public").get(),
        new Promise((_, rej) => setTimeout(() => rej(new Error("timeout after 8s")), 8000)),
      ]);
    } catch (e) {
      const err = e as { code?: unknown; message?: string };
      firestore = { ok: false, error: `${err.code ?? ""} ${String(err.message ?? e).slice(0, 300)}`.trim() };
    }
    let projectId: string | null = null;
    try {
      const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
      projectId = raw ? ((JSON.parse(raw) as { project_id?: string }).project_id ?? null) : null;
    } catch {
      projectId = "unparseable FIREBASE_SERVICE_ACCOUNT_JSON";
    }
    sendJson(res, 200, {
      database: { id: DATABASE_ID, serviceAccountSet: Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_JSON), projectId, bootstrapConfigured: Boolean(process.env.BOOTSTRAP_ADMIN_EMAILS), firestore },
      ok: true,
      service: "surya-travels-api",
      version: "2.0.0",
      tracking: {
        trainProvider: (process.env.TRAIN_TRACKING_PROVIDER ?? "authorized").toLowerCase(),
        realtime: "socket.io",
        storage: supabaseEnabled() ? "supabase" : "firestore",
      },
      timestamp: Date.now(),
    });
    return true;
  }

  if (!path.startsWith("/api/tracking/")) return false;

  const parseJson = async () => {
    const raw = await readRawBody(req);
    return raw.length ? JSON.parse(raw.toString("utf8")) : {};
  };

  try {
    // ───────── TRAIN TRACKING ─────────
    if (method === "GET" && path === "/api/tracking/trains/search") {
      const q = url.searchParams.get("q") ?? "";
      const results = await getTrainTrackingProvider().searchTrains(q);
      sendJson(res, 200, { results, provider: getTrainTrackingProvider().id, dataMode: getTrainTrackingProvider().dataMode });
      return true;
    }

    const trainMatch = path.match(/^\/api\/tracking\/trains\/([^/]+)\/(status|route|stations)$/);
    if (method === "GET" && trainMatch) {
      const trainNumber = decodeURIComponent(trainMatch[1]!);
      const sub = trainMatch[2]!;
      const date = url.searchParams.get("date") || (trainMatch[2] === "status" ? "auto" : todayIST(Date.now()));
      const provider = getTrainTrackingProvider();

      if (sub === "status") {
        const status = await provider.getLiveStatus(trainNumber, date, Date.now());
        sendJson(res, 200, url.searchParams.get("lite") === "1" ? liteTrainStatus(status) : status);
        return true;
      }
      if (sub === "route") {
        const polyline = await provider.getRoute(trainNumber);
        sendJson(res, 200, { trainNumber, routePolyline: polyline, dataMode: provider.dataMode });
        return true;
      }
      if (sub === "stations") {
        const stops = await provider.getTrainSchedule(trainNumber, date);
        sendJson(res, 200, { trainNumber, journeyDate: date, stations: stops, dataMode: provider.dataMode });
        return true;
      }
    }

    // ───────── BUS TRACKING (PUBLIC READ) ─────────
    if (method === "GET" && path === "/api/tracking/buses/search") {
      const q = url.searchParams.get("q") ?? "";
      const results = await searchTrackedBuses(q);
      sendJson(res, 200, { results });
      return true;
    }

    const busMatch = path.match(/^\/api\/tracking\/buses\/([^/]+)\/(location|route|stops)$/);
    if (method === "GET" && busMatch) {
      const busId = decodeURIComponent(busMatch[1]!);
      const sub = busMatch[2]!;
      const tripId = url.searchParams.get("tripId") || todayIST(Date.now());

      if (sub === "location") {
        const loc = await getBusLiveLocation(busId, tripId, Date.now());
        // A refresh: the page already has the road.
        if (url.searchParams.get("lite") === "1") sendJson(res, 200, { ...loc, routePolyline: [], routeLegStarts: undefined, roadMarks: undefined, lite: true });
        else sendJson(res, 200, loc);
        return true;
      }
      const route = await getBusRouteAndStops(busId);
      sendJson(res, 200, sub === "stops" ? { busId, stops: route.stops } : route);
      return true;
    }

    // ───────── TRAIN CREW GPS ─────────
    if (method === "POST" && path === "/api/tracking/trains/location") {
      const ctx = await buildContext(req);
      await assertCrewAuthorized(ctx);
      const input = trainGpsSchema.parse(await parseJson());
      const train = ((await catalog<Omit<Train, "id">>("trains")) as Train[]).find((t) => t.number === input.trainNumber || t.id === input.trainNumber);
      if (!train) fail("not-found", "Train not found.");
      const stored = await storeTrainFix(ctx, train!.id, input);
      forgetTrainStatus(train!.number);
      const status = await getTrainTrackingProvider().getLiveStatus(train!.number, input.startDate, ctx.now);
      emitTrainStatusUpdate(status);
      sendJson(res, 200, {
        ok: stored.ok,
        ignored: stored.ignored ?? null,
        positionType: status.positionType,
        section: status.currentSection ?? status.currentStationName,
        kmCovered: status.distanceCoveredKm,
        delayMinutes: status.delayMinutes,
        speedKmh: status.speedKmh,
        nextStation: status.nextStation,
      });
      return true;
    }

    // ───────── DRIVER GPS & SESSION LIFECYCLE ─────────
    if (method === "POST" && path === "/api/tracking/buses/location") {
      const ctx = await buildContext(req);
      const input = gpsLocationSchema.parse(await parseJson());
      const result = await ingestBusLocation(ctx, input);
      sendJson(res, 200, result);
      return true;
    }

    const sessionAction = path.match(/^\/api\/tracking\/buses\/(start|pause|resume|end)$/);
    if (method === "POST" && sessionAction) {
      const ctx = await buildContext(req);
      const input = sessionSchema.parse(await parseJson());
      const action = sessionAction[1]!;
      if (action === "start") {
        sendJson(res, 200, await startTrackingSession(ctx, input));
      } else {
        const status = action === "pause" ? "PAUSED" : action === "resume" ? "ACTIVE" : "COMPLETED";
        sendJson(res, 200, await updateSessionStatus(ctx, { busId: input.busId, tripId: input.tripId, status }));
      }
      return true;
    }

    // ───────── HISTORY & SHARING ─────────
    const histMatch = path.match(/^\/api\/tracking\/history\/([^/]+)$/);
    if (method === "GET" && histMatch) {
      const ctx = await buildContext(req);
      if (!ctx.uid) fail("unauthenticated", "Please sign in to view tracking history.");
      const tripId = decodeURIComponent(histMatch[1]!);
      const points = await getTripHistory(tripId);
      sendJson(res, 200, { tripId, points });
      return true;
    }

    if (method === "POST" && path === "/api/tracking/share") {
      const ctx = await buildContext(req);
      const input = z.object({ busId: z.string().min(1), tripId: z.string().min(1), expiresInHours: z.number().optional() }).parse(await parseJson());
      sendJson(res, 200, await createShareToken(ctx, input));
      return true;
    }

    const shareMatch = path.match(/^\/api\/tracking\/share\/([^/]+)$/);
    if (shareMatch) {
      const token = decodeURIComponent(shareMatch[1]!);
      if (method === "GET") {
        sendJson(res, 200, await resolveShareToken(token, Date.now()));
        return true;
      }
      if (method === "DELETE") {
        const ctx = await buildContext(req);
        sendJson(res, 200, await revokeShareToken(ctx, token));
        return true;
      }
    }

    // ───────── ADMIN FLEET ─────────
    if (method === "GET" && path === "/api/tracking/admin/fleet") {
      const ctx = await buildContext(req);
      sendJson(res, 200, await getAdminFleetOverview(ctx));
      return true;
    }

    sendJson(res, 404, { error: { code: "not-found", message: "Tracking endpoint not found." } });
    return true;
  } catch (err) {
    const httpsErr = toHttpsError(err, path);
    const status = HTTP_STATUS_BY_CODE[httpsErr.code] ?? 500;
    sendJson(res, status, { error: { code: httpsErr.code, message: httpsErr.message, details: httpsErr.details } });
    return true;
  }
}

