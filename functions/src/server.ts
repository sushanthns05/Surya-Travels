import http from "node:http";
import { invalidateCaches, warmCatalog } from "./lib/catalogCache";
import { retryFailedEmails } from "./notifications/messages";
import { migrateTatkalSplit, releaseDueTatkal } from "./trains/tatkal";
import { adminAuth, ROLE_CLAIM, BLOCK_CLAIM } from "./lib/firebase";
import { dispatch, type OpMap } from "./lib/dispatcher";
import { canSignIn } from "./auth/quickSignIn";
import { noteOpened, noteSignIn, recentSignIns, sinceStart, startup, wokeUp } from "./lib/startup";
import { toHttpsError } from "./lib/errors";
import type { CallContext } from "./lib/context";
import { adminOps, customerOps, paymentOps, publicOps } from "./api";
import { expireStaleBookings } from "./bookings/service";
import { backfillChartTimes, prepareDueCharts } from "./trains/waitlist";
import { assignMissingPnrs } from "./bookings/pnr";
import { getSettings } from "./lib/settings";
import { syncBerthRecords } from "./trains/berthRecords";
import { handleRazorpayWebhook } from "./payments/service";
import { ADMIN_ROLES, type AdminRole } from "./shared";
import { handleTrackingRequest } from "./tracking/routes";
import { initSocketServer } from "./tracking/socket.server";
import { registerTatkalSocket } from "./realtime/tatkal";
import { flightUpkeep } from "./flights/bookings";
import { watchFlights } from "./flights/monitor";
import { handleDuffelWebhook } from "./flights/webhook";

let quickSignIn: "checking" | "ready" | "unavailable" = "checking";
void canSignIn().then((ok) => { quickSignIn = ok ? "ready" : "unavailable"; });

const PORT = Number(process.env.PORT) || 8080;
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MiB

const API_ROUTES: Record<string, OpMap> = {
  "/api/publicApi": publicOps,
  "/api/customerApi": customerOps,
  "/api/paymentApi": paymentOps,
  "/api/adminApi": adminOps,
};

const HTTP_STATUS_BY_CODE: Record<string, number> = {
  "invalid-argument": 400,
  "unauthenticated": 401,
  "permission-denied": 403,
  "not-found": 404,
  "already-exists": 409,
  "failed-precondition": 412,
  "aborted": 409,
  "resource-exhausted": 429,
  "cancelled": 499,
  "internal": 500,
  "unavailable": 503,
};

const normalizeOrigin = (s: string) => s.trim().replace(/\/+$/, "");

const configuredOrigins = (process.env.CORS_ORIGINS || "https://suryatravels.web.app")
  .split(",")
  .map(normalizeOrigin)
  .filter(Boolean);

// Always allowed, whatever CORS_ORIGINS says: the website, and the Capacitor mobile app's WebView origins
// (Android serves the app from https://localhost, iOS from capacitor://localhost; http://localhost covers Android
// builds configured with androidScheme "http"). These origins only exist inside the installed app or on a
// developer's own machine; every API op still requires a valid Firebase ID token where it did before.
for (const origin of ["https://suryatravels.web.app", "https://localhost", "capacitor://localhost", "http://localhost"]) {
  if (!configuredOrigins.includes(origin)) configuredOrigins.push(origin);
}

function setCorsHeaders(req: http.IncomingMessage, res: http.ServerResponse): void {
  const origin = req.headers.origin ? normalizeOrigin(req.headers.origin) : "";
  if (origin && (configuredOrigins.includes("*") || configuredOrigins.includes(origin))) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization");
  res.setHeader("Access-Control-Max-Age", "3600");
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(payload);
}

function readRawBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function getClientIp(req: http.IncomingMessage): string | null {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0]!.trim();
  }
  return req.socket.remoteAddress ?? null;
}

async function buildContext(req: http.IncomingMessage): Promise<CallContext> {
  const base: CallContext = {
    uid: null,
    email: null,
    emailVerified: false,
    role: null,
    blocked: false,
    ip: getClientIp(req),
    now: Date.now(),
  };

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return base;
  }

  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) return base;

  try {
    const decoded = await adminAuth().verifyIdToken(token);
    const claimRole = decoded[ROLE_CLAIM] as string | undefined;
    const role = claimRole && (ADMIN_ROLES as string[]).includes(claimRole) ? (claimRole as AdminRole) : null;
    return {
      ...base,
      uid: decoded.uid,
      email: decoded.email ?? null,
      emailVerified: decoded.email_verified === true,
      role,
      blocked: decoded[BLOCK_CLAIM] === true,
      authTime: decoded.auth_time,
      signInProvider: decoded.firebase?.sign_in_provider,
    };
  } catch {
    return base;
  }
}

const server = http.createServer(async (req, res) => {
  setCorsHeaders(req, res);

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  const url = new URL(req.url ?? "/", `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;

  if (req.method === "GET" && (pathname === "/" || pathname === "/health")) {
    sendJson(res, 200, { ok: true, service: "surya-travels-api", version: "2.0.0", quickSignIn, startup, upMs: sinceStart(), memoryMb: Math.round(process.memoryUsage().rss / 1_048_576), signIns: recentSignIns() });
    return;
  }

  const handledTracking = await handleTrackingRequest(req, res, url, buildContext, readRawBody);
  if (handledTracking) return;

  if (pathname === "/webhooks/razorpay") {
    if (req.method !== "POST") {
      res.statusCode = 405;
      res.end("method not allowed");
      return;
    }
    try {
      const rawBody = await readRawBody(req);
      const sig = req.headers["x-razorpay-signature"];
      const out = await handleRazorpayWebhook(rawBody, typeof sig === "string" ? sig : undefined);
      invalidateCaches();
      res.statusCode = out.status;
      res.end(out.message);
    } catch (e) {
      console.error("Webhook processing failed", e instanceof Error ? e.message : String(e));
      res.statusCode = 500;
      res.end("error");
    }
    return;
  }

  if (req.method === "POST" && pathname === "/webhooks/duffel") {
    try {
      const sig = req.headers["x-duffel-signature"];
      const out = await handleDuffelWebhook(await readRawBody(req), typeof sig === "string" ? sig : undefined);
      res.statusCode = out.status;
      res.end(out.message);
    } catch (e) {
      console.error("Duffel webhook failed", e instanceof Error ? e.message : String(e));
      res.statusCode = 500;
      res.end("error");
    }
    return;
  }

  if (req.method === "POST" && pathname === "/internal/expire-holds") {
    const secret = process.env.CRON_SECRET;
    const provided = req.headers["x-cron-secret"];
    if (!secret || provided !== secret) {
      sendJson(res, 401, { error: { code: "unauthenticated", message: "Unauthorized" } });
      return;
    }
    try {
      const result = { ...(await expireStaleBookings()), ...(await releaseDueTatkal()), ...(await prepareDueCharts()), ...(await retryFailedEmails()), ...(await flightUpkeep().then(async (f) => ({ ...f, ...(await watchFlights()) })).catch(() => ({ flights: "failed" }))) };
      invalidateCaches();
      sendJson(res, 200, { data: result });
    } catch (e) {
      console.error("Expiry job failed", e instanceof Error ? e.message : String(e));
      sendJson(res, 500, { error: { code: "internal", message: "Expiry job failed" } });
    }
    return;
  }

  const ops = Object.prototype.hasOwnProperty.call(API_ROUTES, pathname) ? API_ROUTES[pathname] : undefined;
  if (ops && req.method === "POST") {
    let payload: unknown = {};
    try {
      const rawBody = await readRawBody(req);
      if (rawBody.length > 0) {
        payload = JSON.parse(rawBody.toString("utf8"));
      }
    } catch {
      sendJson(res, 400, { error: { code: "invalid-argument", message: "Invalid JSON request body." } });
      return;
    }

    const op =
      typeof payload === "object" && payload && "op" in payload
        ? String((payload as { op: unknown }).op)
        : "unknown";

    const began = Date.now();
    try {
      const ctx = await buildContext(req);
      const data = await dispatch(ops, ctx, payload);
      sendJson(res, 200, { data });
      noteSignIn(op, Date.now() - began, true);
    } catch (err) {
      noteSignIn(op, Date.now() - began, false);
      const httpsErr = toHttpsError(err, op);
      const status = HTTP_STATUS_BY_CODE[httpsErr.code] ?? 500;
      sendJson(res, status, {
        error: {
          code: httpsErr.code,
          message: httpsErr.message,
          details: httpsErr.details ?? undefined,
        },
      });
    }
    return;
  }

  // REST paths for the Tatkal API (docs/TATKAL_API.md). Each maps onto the same checked operation as the RPC API.
  const rest = tatkalRoute(req.method ?? "GET", pathname, url.searchParams);
  if (rest) {
    let body: Record<string, unknown> = {};
    if (req.method === "POST") {
      try {
        const raw = await readRawBody(req);
        body = raw.length ? (JSON.parse(raw.toString("utf8")) as Record<string, unknown>) : {};
      } catch {
        sendJson(res, 400, { error: { code: "invalid-argument", message: "Invalid JSON request body." } });
        return;
      }
    }
    const { ops: target, op, data } = rest(body);
    try {
      const ctx = await buildContext(req);
      sendJson(res, 200, { data: await dispatch(target, ctx, { op, data }) });
    } catch (err) {
      const e = toHttpsError(err, op);
      sendJson(res, HTTP_STATUS_BY_CODE[e.code] ?? 500, { error: { code: e.code, message: e.message, details: e.details ?? undefined } });
    }
    return;
  }

  sendJson(res, 404, { error: { code: "not-found", message: "Endpoint not found." } });
});

type RestTarget = (body: Record<string, unknown>) => { ops: OpMap; op: string; data: unknown };
/** scheduleId = "train_<trainId>_<startDate>" or "bus_<busId>_<date>" (as in the schedules collection). */
function parseScheduleId(id: string): { mode: "train" | "bus"; id: string; date: string } | null {
  const m = /^(train|bus)_(.+)_(\d{4}-\d{2}-\d{2})$/.exec(id);
  return m ? { mode: m[1] as "train" | "bus", id: m[2]!, date: m[3]! } : null;
}
function tatkalRoute(method: string, path: string, qs: URLSearchParams): RestTarget | null {
  const q = Object.fromEntries(qs.entries());
  let m: RegExpExecArray | null;
  if (method === "GET" && path === "/api/tatkal/search") return () => ({ ops: publicOps, op: "tatkalSearch", data: q });
  if (method === "GET" && (m = /^\/api\/tatkal\/availability\/([^/]+)$/.exec(path))) {
    const r = parseScheduleId(decodeURIComponent(m[1]!));
    return () => ({ ops: publicOps, op: "tatkalAvailability", data: r ?? {} });
  }
  if (method === "GET" && (m = /^\/api\/tatkal\/config\/(train|bus)_([^/]+)$/.exec(path))) return () => ({ ops: publicOps, op: "tatkalConfig", data: { mode: m![1], id: decodeURIComponent(m![2]!) } });
  if (method === "GET" && (m = /^\/api\/tatkal\/booking\/([^/]+)$/.exec(path))) return () => ({ ops: publicOps, op: "dataGet", data: { path: ["bookings", decodeURIComponent(m![1]!)] } });
  if (method === "POST" && path === "/api/tatkal/reserve")
    // Buses: the server picks seats. Trains: a Tatkal booking (berths allocated at once, RAC/WL when full).
    return (b) => (b.mode === "bus" ? { ops: customerOps, op: "reserveBusTatkal", data: { busId: b.busId, date: b.date, count: b.count } } : { ops: customerOps, op: "createBooking", data: { ...b, mode: "train", quota: "TQ" } });
  if (method === "POST" && path === "/api/tatkal/waitlist") return (b) => ({ ops: customerOps, op: "createBooking", data: { ...b, mode: "train", quota: "TQ" } });
  if (method === "POST" && path === "/api/tatkal/confirm") return (b) => ({ ops: paymentOps, op: "verifyPayment", data: b });
  if (method === "POST" && path === "/api/tatkal/release") return (b) => ({ ops: customerOps, op: "releaseSeatHold", data: { holdId: b.holdId } });
  if (method === "GET" && path === "/api/admin/tatkal/analytics") return () => ({ ops: adminOps, op: "tatkalAnalytics", data: q });
  if (method === "GET" && path === "/api/admin/tatkal/monitor") return () => ({ ops: adminOps, op: "tatkalMonitor", data: q });
  if (method === "POST" && path === "/api/admin/tatkal/configure") return (b) => (b.mode ? { ops: adminOps, op: "setTatkalOverride", data: b } : { ops: adminOps, op: "updateTatkalSettings", data: b });
  if (method === "POST" && path === "/api/admin/tatkal/inventory") return (b) => ({ ops: adminOps, op: "setTatkalRunQuota", data: b });
  return null;
}

registerTatkalSocket(initSocketServer(server, configuredOrigins));

// Background upkeep while the server is awake: release unpaid bookings (moving RAC/WL passengers up) and prepare
// charts that are due. Both are idempotent, so overlapping runs or the /internal endpoint are harmless.
const UPKEEP_MS = 5 * 60_000;
let upkeepRunning = false;
setInterval(() => {
  if (upkeepRunning) return;
  upkeepRunning = true;
  expireStaleBookings()
    .then(() => releaseDueTatkal())
    .then(() => prepareDueCharts())
    .then(() => retryFailedEmails())
    .then(() => invalidateCaches())
    .catch((e) => console.error("Upkeep failed", e instanceof Error ? e.message : String(e)))
    .finally(() => (upkeepRunning = false));
}, UPKEEP_MS).unref();

// Flights have their own upkeep, so trouble with an airline provider never delays trains and buses.
let flightsRunning = false;
setInterval(() => {
  if (flightsRunning) return;
  flightsRunning = true;
  flightUpkeep()
    .then(() => watchFlights())
    .catch((e) => console.error("Flight upkeep failed", e instanceof Error ? e.message : String(e)))
    .finally(() => (flightsRunning = false));
}, UPKEEP_MS).unref();

/** Once after starting, when trains and buses are loaded: customers waiting for the server come first. */
function afterStart() {
  migrateTatkalSplit()
    .then((r) => (r.split || r.kept) && console.log(`Tatkal split: ${r.split} runs split, ${r.kept} kept as before`))
    .catch((e) => console.error("Tatkal split migration failed", e instanceof Error ? e.message : String(e)));

  backfillChartTimes()
    .then((n) => n && console.log(`Gave ${n} confirmed train bookings a chart time`))
    .catch((e) => console.error("Chart-time backfill failed", e instanceof Error ? e.message : String(e)));

  // While berths are sold stretch by stretch, make sure the berth records match the bookings (e.g. after a rollback).
  getSettings()
    .then((s) => (s.booking.segmentWise ? syncBerthRecords({ apply: true }) : null))
    .then((r) => r?.outOfDate && console.log("Berth records brought up to date", r.outOfDate))
    .catch((e) => console.error("Berth record check failed", e instanceof Error ? e.message : String(e)));
  assignMissingPnrs()
    .then((n) => n && console.log(`Gave ${n} train bookings a PNR`))
    .catch((e) => console.error("PNR backfill failed", e instanceof Error ? e.message : String(e)));
}

/** Lets the request that woke the server go first; a search asks for the catalogue itself. */
const WARM_DELAY_MS = 3_000;
const open = () => new Promise<void>((done) => server.listen(PORT, "0.0.0.0", () => {
  startup.openMs = sinceStart();
  console.log(`Surya Travels API + Socket.IO listening on port ${PORT} after ${startup.openMs} ms`);
  done();
}));
async function start() {
  startup.woke = await wokeUp();
  if (startup.woke) {
    await open();
    await new Promise((r) => setTimeout(r, WARM_DELAY_MS));
  }
  // For a new version the host keeps the old server answering until the port opens, so nobody waits for the first load.
  // If the database is slow it opens anyway after 30 seconds.
  const ready = await warmCatalog(30_000);
  startup.catalogueMs = sinceStart();
  console.log(`Catalogue ${ready ? "loaded" : "not loaded yet"} after ${startup.catalogueMs} ms`);
  if (!startup.woke) await open();
  await noteOpened();
  afterStart();
}
void start();
