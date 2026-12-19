import { FieldValue } from "firebase-admin/firestore";
import { adminAuth, db, ROLE_CLAIM, BLOCK_CLAIM } from "../lib/firebase";
import { fail } from "../lib/errors";
import type { CallContext } from "../lib/context";
import { writeAuditAsync } from "../lib/audit";
import type { AdminRole } from "../shared";

/**
 * Creates the customer's profile document on first sign-in. Idempotent. Role fields are never accepted from
 * the client: `role` is mirrored from the server-controlled custom claim only.
 */
export async function ensureUserProfile(ctx: CallContext, input: { fullName?: string; phone?: string }) {
  const ref = db().collection("users").doc(ctx.uid!);
  const user = await adminAuth().getUser(ctx.uid!);
  await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists) {
      const patch: Record<string, unknown> = { email: user.email ?? null, emailVerified: user.emailVerified, lastLoginAt: FieldValue.serverTimestamp() };
      if (!snap.data()?.fullName && (input.fullName || user.displayName)) patch.fullName = input.fullName ?? user.displayName;
      if (!snap.data()?.phone && input.phone) patch.phone = input.phone;
      tx.update(ref, patch);
      return;
    }
    tx.set(ref, {
      uid: ctx.uid,
      fullName: input.fullName ?? user.displayName ?? "",
      email: user.email ?? null,
      emailVerified: user.emailVerified,
      phone: input.phone ?? null,
      role: (user.customClaims?.[ROLE_CLAIM] as string | undefined) ?? null,
      disabled: false,
      providers: user.providerData.map((p) => p.providerId),
      createdAt: FieldValue.serverTimestamp(),
      lastLoginAt: FieldValue.serverTimestamp(),
    });
  });
  return { ok: true, role: ctx.role };
}

async function applyRole(uid: string, role: AdminRole | null) {
  const user = await adminAuth().getUser(uid);
  // Preserve claims set by other apps in this shared Firebase project; only touch our namespaced key.
  const claims = { ...(user.customClaims ?? {}) };
  if (role) claims[ROLE_CLAIM] = role;
  else delete claims[ROLE_CLAIM];
  await adminAuth().setCustomUserClaims(uid, claims);
  await db().collection("users").doc(uid).set({ role, roleUpdatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return user;
}

/** Super Admin only (enforced by the dispatcher). Admins cannot change their own role. */
export async function setUserRole(ctx: CallContext, input: { uid?: string; email?: string; role: AdminRole | null }) {
  let uid = input.uid;
  if (!uid && input.email) uid = (await adminAuth().getUserByEmail(input.email).catch(() => fail("not-found", "No user with that email."))).uid;
  if (!uid) return fail("invalid-argument", "Specify a user.");
  if (uid === ctx.uid) fail("failed-precondition", "You cannot change your own role.");
  const before = (await adminAuth().getUser(uid)).customClaims?.[ROLE_CLAIM] ?? null;
  await applyRole(uid, input.role);
  await writeAuditAsync(ctx, { action: input.role ? "role.grant" : "role.revoke", entityType: "user", entityId: uid, before: { role: before }, after: { role: input.role } });
  return { uid, role: input.role, note: "The user must sign out and back in (or wait up to an hour) for the new role to take effect." };
}

/**
 * One-time Super Admin bootstrap. Allowed only when no Super Admin exists yet AND the caller's verified email
 * is listed in BOOTSTRAP_ADMIN_EMAILS (functions/.env.<project>), which only the project owner can set at deploy.
 */
export async function bootstrapSuperAdmin(ctx: CallContext) {
  const allowed = (process.env.BOOTSTRAP_ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (!allowed.length) fail("failed-precondition", "Admin bootstrap is not configured for this project.");
  if (!ctx.email || !ctx.emailVerified || !allowed.includes(ctx.email.toLowerCase()))
    fail("permission-denied", "This account is not authorised to bootstrap administrator access.");
  const lockRef = db().collection("appSettings").doc("bootstrap");
  await db().runTransaction(async (tx) => {
    const lock = await tx.get(lockRef);
    if (lock.exists && lock.data()?.superAdminUid) fail("already-exists", "A Super Admin already exists. Ask them to grant you access.");
    tx.set(lockRef, { superAdminUid: ctx.uid, at: FieldValue.serverTimestamp() });
  });
  await applyRole(ctx.uid!, "super_admin");
  await writeAuditAsync({ ...ctx, role: "super_admin" }, { action: "role.bootstrap", entityType: "user", entityId: ctx.uid!, after: { role: "super_admin" } });
  return { ok: true, role: "super_admin", note: "Sign out and sign in again to activate administrator access." };
}

/**
 * Blocks/unblocks a customer on Surya Travels only. The Firebase Auth pool is shared with other apps in this
 * project, so we never disable the global Auth account; instead we set a namespaced claim (stBlocked) and a
 * profile flag that the API dispatcher and security rules enforce.
 */
export async function setUserDisabled(ctx: CallContext, input: { uid: string; disabled: boolean; reason: string }) {
  if (input.uid === ctx.uid) fail("failed-precondition", "You cannot disable your own account.");
  const target = await adminAuth().getUser(input.uid).catch(() => fail("not-found", "User not found."));
  if (target.customClaims?.[ROLE_CLAIM] && ctx.role !== "super_admin") fail("permission-denied", "Only a Super Admin can block another administrator.");
  const claims = { ...(target.customClaims ?? {}) };
  if (input.disabled) claims[BLOCK_CLAIM] = true;
  else delete claims[BLOCK_CLAIM];
  await adminAuth().setCustomUserClaims(input.uid, claims);
  const before = (await db().collection("users").doc(input.uid).get()).data()?.disabled ?? false;
  await db().collection("users").doc(input.uid).set({ disabled: input.disabled, disabledReason: input.disabled ? input.reason : null }, { merge: true });
  await writeAuditAsync(ctx, { action: input.disabled ? "user.block" : "user.unblock", entityType: "user", entityId: input.uid, before: { disabled: before }, after: { disabled: input.disabled }, note: input.reason });
  return { uid: input.uid, disabled: input.disabled };
}
