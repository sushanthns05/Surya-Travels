/** Coach order, alert texts and delay alerts: pure rules. */
import { describe, expect, it } from "vitest";
import { coachesAt, coachOrderOf, coachOrderProblem, coachPlace, formatDateIST, LANGS, mealTotal, neededCoaches, parseCoachOrder, usualCoachOrder, type Train } from "../shared";
import { pushText, type PushAlert } from "../notifications/pushText";
import { delayAlertDue } from "../notifications/disruptions";
import { messageFor } from "../notifications/push";
import { simulatedBerth } from "../trains/berths";

const cls = { SL: { capacity: 150, fareRupees: 1 }, "3A": { capacity: 64, fareRupees: 1 } };
const stops = ["AAA", "BBB", "CCC", "DDD"].map((code, i) => ({ code, arrival: null, departure: null, dayOffset: 0, distanceKm: i }));
const train = (x: Partial<Train> = {}) => ({ classes: cls, stops, ...x }) as Train;

describe("coach order", () => {
  it("covers every berth that can be sold", () => {
    expect(neededCoaches(cls)).toEqual(["B1", "S1", "S2", "S3"]);
    expect(neededCoaches(cls)).toContain(simulatedBerth("SL", 150).coach);
    expect(usualCoachOrder(cls)).toEqual(["ENG", "B1", "S1", "S2", "S3"]);
  });
  it("refuses an order that would hide a passenger's coach", () => {
    expect(parseCoachOrder(" eng, s3 s2>S1  pc b1 ")).toEqual(["ENG", "S3", "S2", "S1", "PC", "B1"]);
    expect(coachOrderProblem(["ENG", "S3", "S2", "S1", "PC", "B1", "GS", "GS"], cls)).toBeNull();
    expect(coachOrderProblem(["ENG", "S1", "S2", "B1"], cls)).toMatch(/Missing.*S3/);
    expect(coachOrderProblem(["B1", "ENG", "S1", "S2", "S3"], cls)).toMatch(/engine/);
    expect(coachOrderProblem(["B1", "S1", "S1", "S2", "S3"], cls)).toMatch(/S1 appears twice/);
    expect(coachOrderProblem(["B1", "S1", "S2", "S3", "Z9"], cls)).toMatch(/Unknown coach: Z9/);
  });
  it("goes back to the usual order once the train has more coaches than the saved one", () => {
    const coachOrder = ["ENG", "S1", "S2", "S3", "B1"];
    expect(coachOrderOf(train({ coachOrder }))).toEqual({ order: coachOrder, confirmed: true });
    expect(coachOrderOf(train({ coachOrder, classes: { ...cls, "3A": { capacity: 65, fareRupees: 1 } } }))).toMatchObject({ confirmed: false, order: ["ENG", "B1", "B2", "S1", "S2", "S3"] });
  });
  it("turns the coaches round after a station where the train reverses", () => {
    const t = train({ reversesAt: ["BBB"] });
    expect(coachesAt(t, "BBB").coaches).toEqual(["ENG", "B1", "S1", "S2", "S3"]); // as it comes in
    expect(coachesAt(t, "CCC").coaches).toEqual(["ENG", "S3", "S2", "S1", "B1"]);
    expect(coachesAt(train({ reversesAt: ["BBB", "CCC"] }), "DDD").coaches[1]).toBe("B1");
    expect(coachPlace(coachesAt(t, "AAA").coaches, "S1")).toBe(2);
    expect(coachPlace(coachesAt(t, "CCC").coaches, "S1")).toBe(3);
    expect(coachPlace(["ENG", "S1"], "B9")).toBeNull();
  });
});

it("alerts for a delay when it matters, not for every update", () => {
  expect(delayAlertDue(10, 0, 15)).toBe(false);
  expect(delayAlertDue(15, 0, 15)).toBe(true);
  expect(delayAlertDue(25, 15, 15)).toBe(false);
  expect(delayAlertDue(30, 15, 15)).toBe(true);
  expect(delayAlertDue(5, 30, 15)).toBe(true); // much better than they were told
  expect(delayAlertDue(0, 30, 15)).toBe(true);
  expect(delayAlertDue(0, 0, 15)).toBe(false);
});

it("writes every alert in every language with nothing left blank", () => {
  const ref = "STT-ABC";
  const alerts: PushAlert[] = [
    { kind: "moved", ref, changes: ["Passenger 2: WL 3 → RAC 1"] }, { kind: "chart", ref, finals: ["Passenger 1: CNF / S1 / 4 / LB"] },
    { kind: "otherTrain", ref, train: "96003 Hourly", from: "Mysuru", date: "2026-12-29", time: "06:00" }, { kind: "dropped", ref, refundPaise: 50000 }, { kind: "cancelled", ref, refundPaise: 0 },
    { kind: "runCancelled", ref, service: "96001 Hourly", date: "2026-12-29", claim: true }, { kind: "delay", ref, service: "96001 Hourly", minutes: 95, at: "Mysuru", time: "07:35" }, { kind: "onTime", ref, service: "96001 Hourly" }, { kind: "meal", ref, station: "Mysuru" },
  ];
  for (const lang of LANGS)
    for (const a of alerts) {
      const { title, body } = pushText(a, lang);
      expect(`${title} ${body}`).not.toMatch(/[{}]|undefined|NaN/);
      expect(title.length).toBeGreaterThan(5);
      expect(body.length).toBeGreaterThan(5);
      expect(`${title} ${body}`).toContain(ref);
      if (lang !== "en") expect(`${title} ${body}`).toMatch(lang === "hi" ? /[\u0900-\u097F]/ : /[\u0C80-\u0CFF]/);
    }
  const delay = (minutes: number, lang: (typeof LANGS)[number]) => pushText({ kind: "delay", ref, service: "X", minutes, at: "Y", time: "07:35" }, lang).title;
  expect([delay(45, "en"), delay(60, "en"), delay(95, "en")]).toEqual(["X is running 45 min late", "X is running 1 h late", "X is running 1 h 35 min late"]);
  expect([delay(120, "hi"), delay(120, "kn")]).toEqual(["X 2 घंटे देरी से चल रही है", "X 2 ಗಂಟೆ ತಡವಾಗಿ ಚಲಿಸುತ್ತಿದೆ"]);
  expect(pushText(alerts[0]!, "hi").body).toBe("यात्री 2: WL 3 → RAC 1");
});

it("builds the right message for browsers and phones", () => {
  const alert: PushAlert = { kind: "onTime", ref: "R1", service: "96001" };
  const web = messageFor({ token: "t", platform: "web", lang: "en" }, alert, "b1");
  expect(web).toMatchObject({ token: "t", data: { url: "/booking/confirmation/b1", tag: "delay-R1" } });
  expect(web).not.toHaveProperty("notification"); // the service worker shows it, so it never shows twice
  expect(messageFor({ token: "t", platform: "android", lang: "xx" as never }, alert, undefined)).toMatchObject({ notification: { title: "96001 is no longer late" }, data: { url: "/account/notifications" }, android: { notification: { channelId: "travel" } } });
});

it("dates can be shown in Hindi and Kannada, in English by default", () => {
  expect(formatDateIST("2026-12-29")).toMatch(/^Tue, 29 Dec,? 2026$/);
  expect(formatDateIST("2026-12-29", "hi")).toMatch(/29.*2026/);
  expect(formatDateIST("2026-12-29", "hi")).toMatch(/[\u0900-\u097F]/);
  expect(formatDateIST("2026-12-29", "kn")).toMatch(/[\u0C80-\u0CFF]/);
  expect(mealTotal([{ qty: 2, pricePaise: 100 }, { qty: 1, pricePaise: 50 }])).toBe(250);
});
