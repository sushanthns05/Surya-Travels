import http from "node:http";
import { invalidateCaches } from "./lib/catalogCache";
import { retryFailedEmails } from "./notifications/messages";
import { adminAuth, ROLE_CLAIM, BLOCK_CLAIM } from "./lib/firebase";
import { dispatch, type OpMap } from "./lib/dispatcher";
import { toHttpsError } from "./lib/errors";
import type { CallContext } from "./lib/context";
import { adminOps, customerOps, paymentOps, publicOps } from "./api";
import { expireStaleBookings } from "./bookings/service";
import { backfillChartTimes, prepareDueCharts } from "./trains/waitlist";
import { handleRazorpayWebhook } from "./payments/service";
import { ADMIN_ROLES, type AdminRole } from "./shared";
import { handleTrackingRequest } from "./tracking/routes";
import { initSocketServer } from "./tracking/socket.server";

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
    sendJson(res, 200, { ok: true, service: "surya-travels-api", version: "2.0.0" });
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

  if (req.method === "POST" && pathname === "/internal/expire-holds") {
    const secret = process.env.CRON_SECRET;
    const provided = req.headers["x-cron-secret"];
    if (!secret || provided !== secret) {
      sendJson(res, 401, { error: { code: "unauthenticated", message: "Unauthorized" } });
      return;
    }
    try {
      const result = { ...(await expireStaleBookings()), ...(await prepareDueCharts()), ...(await retryFailedEmails()) };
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

    try {
      const ctx = await buildContext(req);
      const data = await dispatch(ops, ctx, payload);
      sendJson(res, 200, { data });
    } catch (err) {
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

  sendJson(res, 404, { error: { code: "not-found", message: "Endpoint not found." } });
});

initSocketServer(server, configuredOrigins);

// Background upkeep while the server is awake: release unpaid bookings (moving RAC/WL passengers up) and prepare
// charts that are due. Both are idempotent, so overlapping runs or the /internal endpoint are harmless.
const UPKEEP_MS = 5 * 60_000;
let upkeepRunning = false;
setInterval(() => {
  if (upkeepRunning) return;
  upkeepRunning = true;
  Promise.all([expireStaleBookings(), prepareDueCharts()])
    .then(() => retryFailedEmails())
    .then(() => invalidateCaches())
    .catch((e) => console.error("Upkeep failed", e instanceof Error ? e.message : String(e)))
    .finally(() => (upkeepRunning = false));
}, UPKEEP_MS).unref();

backfillChartTimes()
  .then((n) => n && console.log(`Gave ${n} confirmed train bookings a chart time`))
  .catch((e) => console.error("Chart-time backfill failed", e instanceof Error ? e.message : String(e)));

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Surya Travels API + Socket.IO listening on port ${PORT}`);
});

