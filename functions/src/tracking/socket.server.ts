import type http from "node:http";
import { Server } from "socket.io";
import { adminAuth, ROLE_CLAIM, BLOCK_CLAIM } from "../lib/firebase";
import { ADMIN_ROLES, type AdminRole } from "../shared";
import { liteTrainStatus } from "./railTrack";
import { getTrainTrackingProvider } from "./train.provider";
import type { BusLiveLocation, TrainLiveStatus } from "./types";

interface SocketUser {
  uid: string | null;
  role: AdminRole | null;
  blocked: boolean;
}

let ioInstance: Server | null = null;

export function getIO(): Server | null {
  return ioInstance;
}

export function initSocketServer(httpServer: http.Server, allowedOrigins: string[]): Server {
  const io = new Server(httpServer, {
    cors: {
      origin: (origin, cb) => {
        if (!origin) return cb(null, true);
        const norm = origin.trim().replace(/\/+$/, "");
        if (allowedOrigins.includes("*") || allowedOrigins.includes(norm) || norm === "https://suryatravels.web.app") {
          return cb(null, true);
        }
        return cb(new Error("Origin not allowed by Socket.IO CORS"));
      },
      methods: ["GET", "POST"],
      credentials: true,
    },
    transports: ["websocket", "polling"],
  });

  // Authenticate Firebase ID token when provided. Public read-only tracking rooms are permitted for guests;
  // privileged rooms (admin:fleet) require verified admin role.
  io.use(async (socket, next) => {
    const token =
      (typeof socket.handshake.auth?.token === "string" && socket.handshake.auth.token) ||
      (typeof socket.handshake.headers.authorization === "string" &&
      socket.handshake.headers.authorization.startsWith("Bearer ")
        ? socket.handshake.headers.authorization.slice("Bearer ".length).trim()
        : "");

    if (!token) {
      socket.data.user = { uid: null, role: null, blocked: false } satisfies SocketUser;
      return next();
    }

    try {
      const decoded = await adminAuth().verifyIdToken(token);
      const claimRole = decoded[ROLE_CLAIM] as string | undefined;
      const role = claimRole && (ADMIN_ROLES as string[]).includes(claimRole) ? (claimRole as AdminRole) : null;
      socket.data.user = {
        uid: decoded.uid,
        role,
        blocked: decoded[BLOCK_CLAIM] === true,
      } satisfies SocketUser;
      return next();
    } catch {
      return next(new Error("Invalid authentication token"));
    }
  });

  io.on("connection", (socket) => {
    const user = (socket.data.user as SocketUser | undefined) ?? { uid: null, role: null, blocked: false };

    socket.on("tracking:subscribe", (payload: { lite?: boolean; type?: string; room?: string; trainNumber?: string; journeyDate?: string; busId?: string; tripId?: string; shareToken?: string }) => {
      if (payload?.type === "admin-fleet") {
        if (!user.role) {
          socket.emit("tracking:error", { code: "permission-denied", message: "Admin access required for fleet stream." });
          return;
        }
        void socket.join("admin:fleet");
        return;
      }

      if (payload?.type === "train" && payload.trainNumber && payload.journeyDate) {
        // A page that already has the line asks for updates without it.
        void socket.join(`train:${payload.trainNumber}:${payload.journeyDate}${payload.lite ? ":lite" : ""}`);
        return;
      }

      if (payload?.type === "bus" && payload.busId && payload.tripId) {
        void socket.join(`bus:${payload.busId}:${payload.tripId}`);
        return;
      }

      if (payload?.type === "share" && payload.shareToken) {
        void socket.join(`share:${payload.shareToken}`);
        return;
      }

      socket.emit("tracking:error", { code: "invalid-argument", message: "Invalid tracking subscription payload." });
    });

    socket.on("tracking:unsubscribe", (payload: { type?: string; trainNumber?: string; journeyDate?: string; busId?: string; tripId?: string; shareToken?: string }) => {
      if (payload?.type === "admin-fleet") void socket.leave("admin:fleet");
      if (payload?.type === "train" && payload.trainNumber && payload.journeyDate) {
        void socket.leave(`train:${payload.trainNumber}:${payload.journeyDate}`);
        void socket.leave(`train:${payload.trainNumber}:${payload.journeyDate}:lite`);
      }
      if (payload?.type === "bus" && payload.busId && payload.tripId) void socket.leave(`bus:${payload.busId}:${payload.tripId}`);
      if (payload?.type === "share" && payload.shareToken) void socket.leave(`share:${payload.shareToken}`);
    });

    socket.on("tracking:request-update", async (payload: { type?: string; trainNumber?: string; journeyDate?: string }) => {
      if (payload?.type === "train" && payload.trainNumber && payload.journeyDate) {
        try {
          const status = await getTrainTrackingProvider().getLiveStatus(payload.trainNumber, payload.journeyDate, Date.now());
          socket.emit("train:status", status);
        } catch (err) {
          socket.emit("tracking:error", { code: "unavailable", message: err instanceof Error ? err.message : "Could not refresh train status." });
        }
      }
    });
  });

  ioInstance = io;
  return io;
}

export function emitBusLocationUpdate(loc: BusLiveLocation, shareTokens: string[] = []): void {
  const io = ioInstance;
  if (!io) return;
  io.to(`bus:${loc.busId}:${loc.tripId}`).emit("bus:location", loc);
  io.to(`bus:${loc.busId}:${loc.tripId}`).emit("bus:status", {
    busId: loc.busId,
    tripId: loc.tripId,
    trackingStatus: loc.trackingStatus,
    freshness: loc.freshness,
    lastUpdatedAt: loc.lastUpdatedAt,
  });
  if (loc.nextStop) {
    io.to(`bus:${loc.busId}:${loc.tripId}`).emit("bus:arrival-estimate", {
      busId: loc.busId,
      tripId: loc.tripId,
      nextStop: loc.nextStop,
      expectedArrival: loc.expectedArrival,
    });
  }
  // Public share tokens never receive private driver metadata (already excluded from BusLiveLocation)
  for (const token of shareTokens) {
    io.to(`share:${token}`).emit("bus:location", loc);
  }
  io.to("admin:fleet").emit("bus:location", loc);
}

export function emitTrainStatusUpdate(status: TrainLiveStatus): void {
  const io = ioInstance;
  if (!io) return;
  io.to(`train:${status.trainNumber}:${status.journeyDate}`).emit("train:status", status);
  io.to(`train:${status.trainNumber}:${status.journeyDate}:lite`).emit("train:status", liteTrainStatus(status));
  if ((status.delayMinutes ?? 0) > 0) {
    io.to([`train:${status.trainNumber}:${status.journeyDate}`, `train:${status.trainNumber}:${status.journeyDate}:lite`]).emit("train:delay", {
      trainNumber: status.trainNumber,
      journeyDate: status.journeyDate,
      delayMinutes: status.delayMinutes,
    });
  }
}

