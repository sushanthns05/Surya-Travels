/**
 * Website data access through the API (replaces direct Firestore reads and writes from the browser).
 * The access rules are the ones the Firestore security rules used to enforce:
 *  - customers read only what they own; everyone reads the public catalogue and content;
 *  - admins read according to their role;
 *  - customers write only a few validated documents of their own (profile name/phone, saved passengers,
 *    notification read flags, new support tickets). Everything else is written by the server's own operations.
 * Timestamps travel as { __ts: milliseconds }.
 */
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { z } from "../shared/zod";
import type { CallContext } from "../lib/context";
import { fail } from "../lib/errors";
import { db } from "../lib/firebase";
import { MASTER_LIST_MAX, masterPersonSchema } from "../shared";

type Dict = Record<string, unknown>;
const ADMIN = ["super_admin", "ops_admin", "support"];
const OPS = ["super_admin", "ops_admin"];
const isAdmin = (c: CallContext) => !!c.role && ADMIN.includes(c.role);
const isOps = (c: CallContext) => !!c.role && OPS.includes(c.role);

const PUBLIC = new Set(["trains", "buses", "operators", "routes", "announcements", "faqs", "trainTracking", "busTracking", "trackingRoutes", "trackingStops"]);
const ADMIN_ONLY = new Set(["schedules", "trainInventory", "trainRunStatus", "busRunStatus", "busInventory", "coupons", "cancellationAudit", "trainTrackingHistory", "busTrackingHistory"]);
const OPS_ONLY = new Set(["couponUsage", "trackingProviderConfig", "adminAuditLogs"]);
/** Collections whose documents belong to the user named in a field; who besides the owner may read them. */
const OWNED: Record<string, { field: string; staff: (c: CallContext) => boolean }> = {
  bookings: { field: "uid", staff: isAdmin },
  refunds: { field: "uid", staff: isAdmin },
  seatHolds: { field: "uid", staff: isAdmin },
  supportTickets: { field: "uid", staff: isAdmin },
  trackingAlerts: { field: "uid", staff: isAdmin },
  payments: { field: "uid", staff: isOps },
  trackingSessions: { field: "driverId", staff: isAdmin },
  trackingSubscriptions: { field: "createdBy", staff: isAdmin },
};

const segment = z.string().min(1).max(200).regex(/^[^/]+$/);
const pathSchema = z.array(segment).min(1).max(4);

/** Splits a path into collection and (optional) document id, checking it names a collection we know. */
function parse(parts: string[], kind: "doc" | "collection") {
  if (kind === "doc" ? parts.length % 2 !== 0 : parts.length % 2 !== 1) fail("invalid-argument", "Invalid path.");
  const top = parts[0]!;
  const sub = parts.length >= 3 ? parts[2] : null;
  if (sub && !(top === "users" && (sub === "savedPassengers" || sub === "notifications"))) fail("permission-denied", "You do not have access to this data.");
  return { top, sub, ownerUid: top === "users" ? (parts[1] ?? null) : null, collectionPath: parts.slice(0, kind === "doc" ? -1 : undefined).join("/"), id: kind === "doc" ? parts[parts.length - 1]! : null };
}

/** May this caller read this document? (`data` is the stored document.) */
function canRead(c: CallContext, parts: string[], data: Dict | undefined): boolean {
  const p = parse(parts, parts.length % 2 === 0 ? "doc" : "collection");
  if (p.top === "users") {
    if (p.sub === "savedPassengers") return c.uid === p.ownerUid;
    if (p.sub === "notifications") return c.uid === p.ownerUid || isAdmin(c);
    return c.uid === p.ownerUid || isAdmin(c);
  }
  if (p.top === "appSettings") return p.id === "public" || p.id === "about" || (p.id === "operations" && isAdmin(c));
  if (PUBLIC.has(p.top)) return true;
  if (ADMIN_ONLY.has(p.top)) return isAdmin(c);
  if (OPS_ONLY.has(p.top)) return isOps(c);
  const owned = OWNED[p.top];
  if (owned) return owned.staff(c) || (!!c.uid && data?.[owned.field] === c.uid);
  return false;
}

/** Converts stored values for JSON: timestamps become { __ts }. */
function out(v: unknown): unknown {
  if (v === null || typeof v !== "object") return v;
  if (typeof (v as { toMillis?: unknown }).toMillis === "function") return { __ts: (v as { toMillis(): number }).toMillis() };
  if (Array.isArray(v)) return v.map(out);
  const o: Dict = {};
  for (const [k, x] of Object.entries(v as Dict)) o[k] = out(x);
  return o;
}
/** Converts incoming filter values: { __ts } becomes a Timestamp. */
const inVal = (v: unknown): unknown =>
  v && typeof v === "object" && !Array.isArray(v) && typeof (v as Dict).__ts === "number" ? Timestamp.fromMillis((v as { __ts: number }).__ts) : Array.isArray(v) ? v.map(inVal) : v;

export const getSchema = z.object({ path: pathSchema });
export async function dataGet(c: CallContext, q: z.infer<typeof getSchema>) {
  parse(q.path, "doc");
  const snap = await db().doc(q.path.join("/")).get();
  const data = snap.exists ? (snap.data() as Dict) : undefined;
  // A missing document someone else would own gets the same answer as one that is not yours.
  if (!canRead(c, q.path, data)) fail(c.uid ? "permission-denied" : "unauthenticated", c.uid ? "You do not have access to this data." : "Please sign in to continue.");
  return { id: snap.id, exists: snap.exists, data: data ? out(data) : null };
}

const filterOp = z.enum(["==", "!=", "<", "<=", ">", ">=", "in", "not-in", "array-contains", "array-contains-any"]);
export const querySchema = z.object({
  path: pathSchema,
  where: z.array(z.tuple([z.string().min(1).max(100), filterOp, z.unknown()])).max(6).default([]),
  orderBy: z.array(z.tuple([z.string().min(1).max(100), z.enum(["asc", "desc"])])).max(3).default([]),
  limit: z.number().int().min(1).max(1000).default(50),
  offset: z.number().int().min(0).max(20000).default(0),
});
export async function dataQuery(c: CallContext, q: z.infer<typeof querySchema>) {
  const p = parse(q.path, "collection");
  // Customers may list only their own documents (as the Firestore rules required of every query).
  const owned = OWNED[p.top];
  if (owned && !owned.staff(c)) {
    if (!c.uid) fail("unauthenticated", "Please sign in to continue.");
    if (!q.where.some(([f, op, v]) => f === owned.field && op === "==" && v === c.uid)) fail("permission-denied", "You do not have access to this data.");
  } else if (!owned && !canRead(c, q.path, undefined)) {
    fail(c.uid ? "permission-denied" : "unauthenticated", c.uid ? "You do not have access to this data." : "Please sign in to continue.");
  }
  let query: FirebaseFirestore.Query = db().collection(q.path.join("/"));
  for (const [f, op, v] of q.where) query = query.where(f, op, inVal(v));
  for (const [f, dir] of q.orderBy) query = query.orderBy(f, dir);
  if (q.offset) query = query.offset(q.offset);
  const snap = await query.limit(q.limit).get();
  const docs = snap.docs.filter((d) => canRead(c, [...q.path, d.id], d.data() as Dict)).map((d) => ({ id: d.id, data: out(d.data()) }));
  return { docs };
}

// ───────── the few documents customers write themselves ─────────
const name = z.string().trim().min(2).max(60);

export const writeSchema = z.object({
  action: z.enum(["add", "update", "delete"]),
  path: pathSchema,
  data: z.record(z.string(), z.unknown()).optional(),
});

export async function dataWrite(c: CallContext, w: z.infer<typeof writeSchema>): Promise<{ id: string }> {
  if (!c.uid) fail("unauthenticated", "Please sign in to continue.");
  const kind = w.action === "add" ? "collection" : "doc";
  const p = parse(w.path, kind);
  const data = Object.fromEntries(Object.entries(w.data ?? {}).filter(([k]) => k !== "updatedAt" && k !== "createdAt"));
  const restricted = () => {
    if (c.blocked) fail("permission-denied", "Your Surya Travels account has been restricted. Please contact support.");
  };
  const now = FieldValue.serverTimestamp();

  if (p.top === "users" && p.ownerUid === c.uid) {
    if (!p.sub && w.action === "update") {
      restricted();
      const v = z
        .object({ fullName: name, phone: z.string().regex(/^[6-9]\d{9}$/, "Enter a 10-digit Indian mobile number").nullable().optional() })
        .strict()
        .parse(data);
      await db().doc(w.path.join("/")).update({ ...v, updatedAt: now });
      return { id: p.id! };
    }
    if (p.sub === "savedPassengers") {
      if (w.action === "delete") {
        await db().doc(w.path.join("/")).delete();
        return { id: p.id! };
      }
      restricted();
      const v = masterPersonSchema.parse(data);
      if (w.action === "add") {
        const size = (await db().collection(w.path.join("/")).limit(MASTER_LIST_MAX).get()).size;
        if (size >= MASTER_LIST_MAX) fail("failed-precondition", `Your master list can have up to ${MASTER_LIST_MAX} people. Remove someone first.`);
        const ref = await db().collection(w.path.join("/")).add({ ...v, updatedAt: now });
        return { id: ref.id };
      }
      await db().doc(w.path.join("/")).update({ ...v, updatedAt: now });
      return { id: p.id! };
    }
    if (p.sub === "notifications") {
      if (w.action === "delete") {
        await db().doc(w.path.join("/")).delete();
        return { id: p.id! };
      }
      if (w.action === "update") {
        z.object({ read: z.literal(true) }).strict().parse(data);
        await db().doc(w.path.join("/")).update({ read: true });
        return { id: p.id! };
      }
    }
  }
  if (p.top === "supportTickets" && !p.sub && w.action === "add") {
    restricted();
    const v = z
      .object({
        subject: z.string().trim().min(3).max(120),
        message: z.string().trim().min(10).max(2000),
        category: z.enum(["booking", "payment", "refund", "account", "other"]),
        bookingReference: z.string().trim().max(20).optional(),
        uid: z.string().optional(),
        email: z.string().optional(),
        status: z.string().optional(),
      })
      .strict()
      .parse(data);
    if (!c.email) fail("failed-precondition", "Add an email address to your account first.");
    const ref = await db().collection("supportTickets").add({
      uid: c.uid,
      email: c.email,
      subject: v.subject,
      message: v.message,
      category: v.category,
      ...(v.bookingReference ? { bookingReference: v.bookingReference } : {}),
      status: "OPEN",
      createdAt: now,
    });
    return { id: ref.id };
  }
  fail("permission-denied", "You cannot change this data.");
  throw new Error("unreachable");
}
