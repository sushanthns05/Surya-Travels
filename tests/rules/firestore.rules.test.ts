/**
 * Security tests for firestore.rules, run against the Firestore emulator:
 *   npm run test:emulators
 * They prove that customers can only reach their own data and can never write money, inventory or roles.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where } from "firebase/firestore";

let env: RulesTestEnvironment;
const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? "127.0.0.1:8080").split(":");

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-surya-rules",
    firestore: { rules: readFileSync("firestore.rules", "utf8"), host, port: Number(port) },
  });
});
afterAll(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "users/alice"), { uid: "alice", fullName: "Alice", email: "alice@example.com", phone: "9876543210", role: null, disabled: false });
    await setDoc(doc(db, "users/bob"), { uid: "bob", fullName: "Bob", email: "bob@example.com", phone: null, role: null, disabled: false });
    await setDoc(doc(db, "bookings/b-alice"), { uid: "alice", status: "CONFIRMED", paymentStatus: "PAID", fare: { totalPaise: 100000 } });
    await setDoc(doc(db, "payments/p-alice"), { uid: "alice", status: "CAPTURED", amountPaise: 100000 });
    await setDoc(doc(db, "refunds/r-alice"), { uid: "alice", status: "PENDING" });
    await setDoc(doc(db, "busInventory/bus1_2027-01-10"), { booked: {}, holds: {} });
    await setDoc(doc(db, "trains/t1"), { number: "90101", active: true });
    await setDoc(doc(db, "coupons/WELCOME10"), { code: "WELCOME10", active: true, usedCount: 0 });
    await setDoc(doc(db, "adminAuditLogs/a1"), { action: "x" });
    await setDoc(doc(db, "appSettings/public"), { companyName: "Surya Travels" });
    await setDoc(doc(db, "appSettings/operations"), { fees: {} });
    await setDoc(doc(db, "users/alice/notifications/n1"), { title: "t", read: false });
  });
});

const anon = () => env.unauthenticatedContext().firestore();
const user = (uid: string, claims: Record<string, unknown> = {}) => env.authenticatedContext(uid, { email: `${uid}@example.com`, ...claims }).firestore();
const admin = (role: string) => user(`admin-${role}`, { stRole: role });

describe("unauthenticated visitors", () => {
  it("can read the public catalogue and content", async () => {
    await assertSucceeds(getDoc(doc(anon(), "trains/t1")));
    await assertSucceeds(getDoc(doc(anon(), "appSettings/public")));
  });
  it("cannot read private data", async () => {
    await assertFails(getDoc(doc(anon(), "users/alice")));
    await assertFails(getDoc(doc(anon(), "bookings/b-alice")));
    await assertFails(getDoc(doc(anon(), "appSettings/operations")));
    await assertFails(getDoc(doc(anon(), "coupons/WELCOME10")));
  });
  it("cannot write anything", async () => {
    await assertFails(setDoc(doc(anon(), "trains/t2"), { number: "1" }));
    await assertFails(addDoc(collection(anon(), "supportTickets"), { uid: "x" }));
  });
});

describe("customers (IDOR and ownership)", () => {
  it("read their own profile and bookings only", async () => {
    await assertSucceeds(getDoc(doc(user("alice"), "users/alice")));
    await assertSucceeds(getDoc(doc(user("alice"), "bookings/b-alice")));
    await assertSucceeds(getDocs(query(collection(user("alice"), "bookings"), where("uid", "==", "alice"))));
    await assertFails(getDoc(doc(user("bob"), "users/alice")));
    await assertFails(getDoc(doc(user("bob"), "bookings/b-alice")));
    await assertFails(getDoc(doc(user("bob"), "payments/p-alice")));
    await assertFails(getDocs(collection(user("bob"), "bookings")));
  });
  it("can edit only name and phone on their profile", async () => {
    await assertSucceeds(updateDoc(doc(user("alice"), "users/alice"), { fullName: "Alice Rao", phone: "9123456789" }));
    await assertFails(updateDoc(doc(user("alice"), "users/alice"), { phone: "12345" }));
    await assertFails(updateDoc(doc(user("alice"), "users/alice"), { role: "super_admin" }));
    await assertFails(updateDoc(doc(user("alice"), "users/alice"), { disabled: false, email: "x@y.z" }));
    await assertFails(updateDoc(doc(user("bob"), "users/alice"), { fullName: "Hacked" }));
    await assertFails(setDoc(doc(user("mallory"), "users/mallory"), { uid: "mallory", role: "super_admin" }));
  });
  it("cannot manipulate bookings, payments, refunds or ownership", async () => {
    await assertFails(updateDoc(doc(user("alice"), "bookings/b-alice"), { paymentStatus: "PAID" }));
    await assertFails(updateDoc(doc(user("alice"), "bookings/b-alice"), { uid: "bob" }));
    await assertFails(setDoc(doc(user("alice"), "bookings/new"), { uid: "alice", status: "CONFIRMED" }));
    await assertFails(updateDoc(doc(user("alice"), "payments/p-alice"), { status: "CAPTURED" }));
    await assertFails(setDoc(doc(user("alice"), "payments/fake"), { uid: "alice", status: "CAPTURED" }));
    await assertFails(updateDoc(doc(user("alice"), "refunds/r-alice"), { status: "SUCCESSFUL" }));
    await assertFails(deleteDoc(doc(user("alice"), "bookings/b-alice")));
  });
  it("cannot touch seat inventory, coupons or catalogue", async () => {
    await assertFails(getDoc(doc(user("alice"), "busInventory/bus1_2027-01-10")));
    await assertFails(updateDoc(doc(user("alice"), "busInventory/bus1_2027-01-10"), { "booked.L1": "alice" }));
    await assertFails(setDoc(doc(user("alice"), "seatHolds/h1"), { uid: "alice" }));
    await assertFails(updateDoc(doc(user("alice"), "coupons/WELCOME10"), { usedCount: 0 }));
    await assertFails(updateDoc(doc(user("alice"), "trains/t1"), { active: false }));
  });
  it("manage their own saved passengers with validation", async () => {
    const p = { name: "Asha Rao", age: 30, gender: "F", berthPreference: "LOWER", nationality: "Indian", updatedAt: serverTimestamp() };
    await assertSucceeds(setDoc(doc(user("alice"), "users/alice/savedPassengers/p1"), p));
    await assertFails(setDoc(doc(user("alice"), "users/alice/savedPassengers/p2"), { ...p, age: 200 }));
    const full = { ...p, bornOn: "1996-05-01", relation: "SELF", idProof: { type: "PAN", last4: "123A" } };
    await assertSucceeds(setDoc(doc(user("alice"), "users/alice/savedPassengers/p5"), full));
    await assertSucceeds(setDoc(doc(user("alice"), "users/alice/savedPassengers/p6"), { ...p, bornOn: null, relation: null, idProof: null }));
    await assertFails(setDoc(doc(user("alice"), "users/alice/savedPassengers/p7"), { ...full, relation: "BOSS" }));
    await assertFails(setDoc(doc(user("alice"), "users/alice/savedPassengers/p7"), { ...full, idProof: { type: "AADHAAR", last4: "123412341234" } }));
    await assertFails(setDoc(doc(user("alice"), "users/alice/savedPassengers/p7"), { ...full, idProof: { type: "AADHAAR", last4: "1234", number: "123412341234" } }));
    await assertFails(setDoc(doc(user("alice"), "users/alice/savedPassengers/p3"), { ...p, isAdmin: true }));
    await assertFails(setDoc(doc(user("bob"), "users/alice/savedPassengers/p4"), p));
    await assertFails(getDocs(collection(user("bob"), "users/alice/savedPassengers")));
  });
  it("may only mark their notifications as read", async () => {
    await assertSucceeds(updateDoc(doc(user("alice"), "users/alice/notifications/n1"), { read: true }));
    await assertFails(updateDoc(doc(user("alice"), "users/alice/notifications/n1"), { title: "changed" }));
    await assertFails(setDoc(doc(user("alice"), "users/alice/notifications/n2"), { title: "fake", read: false }));
    await assertFails(getDoc(doc(user("bob"), "users/alice/notifications/n1")));
  });
  it("can raise validated support tickets for themselves", async () => {
    const t = { uid: "alice", email: "alice@example.com", subject: "Refund query", message: "Where is my refund please?", category: "refund", bookingReference: "STB-ABCD1234", status: "OPEN", createdAt: serverTimestamp() };
    await assertSucceeds(addDoc(collection(user("alice"), "supportTickets"), t));
    await assertFails(addDoc(collection(user("alice"), "supportTickets"), { ...t, uid: "bob" }));
    await assertFails(addDoc(collection(user("alice"), "supportTickets"), { ...t, email: "bob@example.com" }));
    await assertFails(addDoc(collection(user("alice"), "supportTickets"), { ...t, status: "RESOLVED" }));
    await assertFails(addDoc(collection(user("alice", { stBlocked: true }), "supportTickets"), t));
  });
  it("blocked customers cannot edit their profile", async () => {
    await assertFails(updateDoc(doc(user("alice", { stBlocked: true }), "users/alice"), { fullName: "Alice B" }));
  });
  it("cannot self-assign an admin role through a forged claim name", async () => {
    // Only the namespaced, server-set `stRole` claim counts; a generic `role` or `admin` claim does nothing.
    await assertFails(getDoc(doc(user("eve", { role: "super_admin", admin: true }), "adminAuditLogs/a1")));
  });
});

describe("administrators", () => {
  it("support agents can read operational data but not payments or audit logs", async () => {
    await assertSucceeds(getDoc(doc(admin("support"), "bookings/b-alice")));
    await assertSucceeds(getDoc(doc(admin("support"), "users/alice")));
    await assertSucceeds(getDoc(doc(admin("support"), "coupons/WELCOME10")));
    await assertFails(getDoc(doc(admin("support"), "payments/p-alice")));
    await assertFails(getDoc(doc(admin("support"), "adminAuditLogs/a1")));
  });
  it("ops admins can read payments and audit logs", async () => {
    await assertSucceeds(getDoc(doc(admin("ops_admin"), "payments/p-alice")));
    await assertSucceeds(getDoc(doc(admin("ops_admin"), "adminAuditLogs/a1")));
  });
  it("even super admins cannot write directly — all changes go through audited functions", async () => {
    await assertFails(updateDoc(doc(admin("super_admin"), "trains/t1"), { active: false }));
    await assertFails(updateDoc(doc(admin("super_admin"), "adminAuditLogs/a1"), { action: "erased" }));
    await assertFails(deleteDoc(doc(admin("super_admin"), "adminAuditLogs/a1")));
    await assertFails(updateDoc(doc(admin("super_admin"), "bookings/b-alice"), { status: "CANCELLED" }));
  });
});
