/** Editing the About page, against the emulators. */
process.env.GCLOUD_PROJECT ||= "demo-surya-about";
process.env.DISABLE_RATE_LIMIT = "true";

import { afterAll, describe, expect, it } from "vitest";
import { adminOps, publicOps } from "../api";
import type { CallContext } from "../lib/context";
import { dispatch } from "../lib/dispatcher";
import { db } from "../lib/firebase";
import type { AdminRole } from "../shared";

const ctx = (uid: string | null, role: AdminRole | null = null): CallContext => ({ uid, email: uid ? `${uid}@example.com` : null, emailVerified: true, role, ip: "127.0.0.1", now: Date.now() });
const save = (data: unknown, role: AdminRole | null = "ops_admin") => dispatch(adminOps, ctx("about-boss", role), { op: "updateAbout", data });
const read = () => dispatch(publicOps, ctx(null), { op: "dataGet", data: { path: ["appSettings", "about"] } }) as Promise<{ exists: boolean; data: any }>;
const photo = `data:image/jpeg;base64,${"A".repeat(4000)}`;
const about = (o: object = {}) => ({
  tagline: "", intro: "", vision: "A new vision", mission: "", commitment: "",
  story: [{ when: "2019", title: "Founded", text: "" }],
  leaders: [{ name: "Test Leader", role: "President", photo }],
  services: { trains: "", buses: "", flights: "", tracking: "", language: "", help: "" },
  company: [{ label: "Founded", value: "2019" }], ...o,
});

afterAll(() => db().collection("appSettings").doc("about").delete());

describe("the About page", () => {
  it("shows everyone what an administrator saved", async () => {
    await save(about());
    const got = await read();
    expect(got.data).toMatchObject({ vision: "A new vision", leaders: [{ name: "Test Leader", photo }] });
  });

  it("logs the change without the photo itself", async () => {
    await save(about({ vision: "Newer" }));
    const logs = (await db().collection("adminAuditLogs").where("actorUid", "==", "about-boss").get()).docs.map((d) => d.data());
    expect(logs.some((l) => l.action === "about.update" && l.after.vision === "Newer")).toBe(true);
    expect(JSON.stringify(logs)).not.toContain("AAAAAAAA");
  });

  it("is refused to customers and to other staff", async () => {
    await expect(save(about(), null)).rejects.toThrow();
    await expect(save(about(), "support_admin" as AdminRole)).rejects.toThrow();
  });

  it("refuses wrong registration numbers and files that are not photos", async () => {
    await expect(save(about({ company: [{ label: "GSTIN", value: "29AAACI1234A1Z0" }] }))).rejects.toThrow();
    await expect(save(about({ leaders: [{ name: "X", role: "Y", photo: "data:image/svg+xml;base64,AAAA" }] }))).rejects.toThrow();
    await expect(save(about({ leaders: [] }))).rejects.toThrow();
  });
});
