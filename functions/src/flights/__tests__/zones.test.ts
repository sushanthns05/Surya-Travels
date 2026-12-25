import { describe, expect, it } from "vitest";
import { zoneAt } from "../../shared/zones";
import { WORLD_FLIGHTS } from "../../shared/suryaDraftWorld";
import { airport } from "../reference/service";
import { epochToLocal, localToEpoch } from "../time";

const offset = (zone: string, at: string) => (localToEpoch(at, "UTC") - localToEpoch(at, zone)) / 60_000;

describe("clocks that changed recently", () => {
  // From the IANA time zone database 2026f, whatever data this computer has.
  it.each([
    ["Africa/Casablanca", "2026-12-25T12:00", 0],
    ["Africa/Casablanca", "2027-07-01T12:00", 0],
    ["Africa/El_Aaiun", "2027-07-01T12:00", 0],
    ["America/Havana", "2027-01-15T12:00", -240],
    ["America/Havana", "2027-07-01T12:00", -240],
    ["America/Havana", "2027-12-01T12:00", -300],
    ["America/Vancouver", "2027-01-15T12:00", -420],
    ["America/Edmonton", "2027-01-15T12:00", -360],
    ["America/Winnipeg", "2027-01-15T12:00", -300],
    ["Asia/Kolkata", "2027-01-15T12:00", 330],
    ["Europe/London", "2027-07-01T12:00", 60],
  ])("%s on %s", (zone, at, minutes) => {
    expect(offset(zone, at)).toBe(minutes);
    expect(epochToLocal(localToEpoch(at, zone), zone)).toBe(at);
  });
  it("leaves times before the change alone", () => {
    expect(zoneAt("Africa/Casablanca", Date.UTC(2026, 8, 1))).toBe("Africa/Casablanca");
    expect(offset("Africa/Casablanca", "2026-08-01T12:00")).toBe(60);
  });
  it("gives the flights there and back the same time in the air", () => {
    const minutes = (n: string) => { const f = WORLD_FLIGHTS.find((x) => x[0] === n)!; return (localToEpoch(`2027-01-${15 + f[5]}T${f[4]}`, airport(f[2])!.timeZone) - localToEpoch(`2027-01-15T${f[3]}`, airport(f[1])!.timeZone)) / 60_000; };
    expect([minutes("3007"), minutes("3008")]).toEqual([675, 675]);
    expect([minutes("4021"), minutes("4022")]).toEqual([580, 580]);
  });
});
