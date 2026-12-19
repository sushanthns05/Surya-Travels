import { FieldValue, type Transaction } from "firebase-admin/firestore";
import { db } from "./firebase";
import type { CallContext } from "./context";

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  note?: string;
}

function strip(v: unknown): unknown {
  if (v === undefined) return null;
  return JSON.parse(JSON.stringify(v, (_k, val) => (val && typeof val === "object" && "_seconds" in val ? new Date(val._seconds * 1000).toISOString() : val)));
}

/** Append-only admin audit log. Client rules deny all writes; only functions write here. */
export function writeAudit(ctx: CallContext, entry: AuditEntry, tx?: Transaction): void {
  const ref = db().collection("adminAuditLogs").doc();
  const data = {
    actorUid: ctx.uid,
    actorEmail: ctx.email,
    actorRole: ctx.role,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    before: strip(entry.before),
    after: strip(entry.after),
    note: entry.note ?? null,
    createdAt: FieldValue.serverTimestamp(),
  };
  if (tx) tx.set(ref, data);
  else void ref.set(data);
}

export async function writeAuditAsync(ctx: CallContext, entry: AuditEntry): Promise<void> {
  const ref = db().collection("adminAuditLogs").doc();
  await ref.set({
    actorUid: ctx.uid,
    actorEmail: ctx.email,
    actorRole: ctx.role,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    before: strip(entry.before),
    after: strip(entry.after),
    note: entry.note ?? null,
    createdAt: FieldValue.serverTimestamp(),
  });
}
