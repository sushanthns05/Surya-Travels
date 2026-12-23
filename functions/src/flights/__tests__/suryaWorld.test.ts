/** The suggested international flights: every one must be possible to fly, and no country may be forgotten. */
import { describe, expect, it } from "vitest";
import { airport } from "../reference/service";
import { runOf } from "../surya/timetable";
import { addDays, dayOfWeek } from "../../shared";
import { DRAFT_HELD, DRAFT_NO_AIRPORT, regionOf, suryaDraft, suryaPlace } from "../../shared/suryaDraft";
import { suryaFlightSchema } from "../../shared/suryaFlights";

// The 193 members of the United Nations.
const UN = "AF AL DZ AD AO AG AR AM AU AT AZ BS BH BD BB BY BE BZ BJ BT BO BA BW BR BN BG BF BI CV KH CM CA CF TD CL CN CO KM CG CD CR CI HR CU CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FJ FI FR GA GM GE DE GH GR GD GT GN GW GY HT HN HU IS IN ID IR IQ IE IL IT JM JP JO KZ KE KI KW KG LA LV LB LS LR LY LI LT LU MG MW MY MV ML MT MH MR MU MX FM MD MC MN ME MA MZ MM NA NR NP NL NZ NI NE NG KP MK NO OM PK PW PA PG PY PE PH PL PT QA KR RO RU RW KN LC VC WS SM ST SA SN RS SC SL SG SK SI SB SO ZA SS ES LK SD SR SE CH SY TJ TZ TH TL TG TO TT TN TR TM TV UG UA AE GB US UY UZ VU VE VN YE ZM ZW".split(" ");
const FIRST = "2026-12-25";
const all = suryaDraft(FIRST, "2027-03-13").filter((f) => regionOf(f.number) !== "India");
/** The first date a flight runs. */
const firstRun = (f: (typeof all)[number]) => { let d = f.firstDate; while (!f.days.includes(dayOfWeek(d))) d = addDays(d, 1); return runOf(f, d); };

describe("the suggested international flights", () => {
  it("serve every UN member, or the country is named as left out", () => {
    expect(new Set(UN).size).toBe(193);
    const served = new Set(all.map((f) => airport(f.to)!.countryCode));
    expect(UN.filter((c) => !served.has(c) && !DRAFT_HELD[c] && !DRAFT_NO_AIRPORT[c])).toEqual([]);
    expect(Object.keys({ ...DRAFT_HELD, ...DRAFT_NO_AIRPORT }).filter((c) => served.has(c))).toEqual([]);
  });
  it("are valid, closed, and take a believable time", () => {
    expect(new Set(all.map((f) => f.number)).size).toBe(all.length);
    for (const f of all) {
      expect(suryaFlightSchema.parse(f)).toEqual(f);
      expect(f.onSale).toBe(false);
      expect(suryaPlace(f.to), f.to).not.toBe(f.to);
      const r = firstRun(f);
      const a = r.from, b = r.to, q = Math.PI / 180;
      const km = 12_742 * Math.asin(Math.sqrt(Math.sin(((b.lat - a.lat) * q) / 2) ** 2 + Math.cos(a.lat * q) * Math.cos(b.lat * q) * Math.sin(((b.lon - a.lon) * q) / 2) ** 2));
      const hours = (r.arriveEpoch - r.departEpoch) / 3_600_000;
      expect(km / hours, `${f.number} ${f.from}-${f.to} ${hours} h for ${km} km`).toBeGreaterThan(280);
      expect(km / hours, `${f.number} ${f.from}-${f.to} ${hours} h for ${km} km`).toBeLessThan(850);
      expect(km, f.number).toBeLessThan(13_500);
    }
  });
  it("bring each aircraft back: every return leaves after its flight has landed, on as many days", () => {
    for (let i = 0; i < all.length; i += 2) {
      const [out, back] = [all[i]!, all[i + 1]!];
      expect([back.from, back.to, back.days.length], out.number).toEqual([out.to, out.from, out.days.length]);
      const wait = (firstRun(back).departEpoch - firstRun(out).arriveEpoch) / 60_000;
      expect(wait, out.number).toBeGreaterThanOrEqual(45);
      expect(wait, out.number).toBeLessThan(24 * 60);
    }
  });
  it("connect at Singapore, Madrid, Nadi and Bridgetown on the date the flight there lands", () => {
    const onward = all.filter((f, i) => i % 2 === 0 && f.from !== "BLR");
    expect([...new Set(onward.map((f) => f.from))].sort()).toEqual(["BGI", "MAD", "NAN", "SIN"]);
    for (const f of onward) {
      const run = firstRun(f);
      const feeder = all.find((x) => x.to === f.from && Number(x.number) % 2 === 1)!;
      const lands = [0, 1, 2].map((n) => addDays(run.date, -n)).filter((d) => d >= feeder.firstDate && feeder.days.includes(dayOfWeek(d))).map((d) => runOf(feeder, d).arriveEpoch);
      expect(lands.some((t) => run.departEpoch - t >= 90 * 60_000 && run.departEpoch - t < 24 * 3_600_000), f.number).toBe(true);
    }
  });
});
