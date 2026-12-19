/**
 * Bus seat-layout templates. A layout is a grid per deck; the aisle is simply an empty column.
 * Seat categories map to fares configured on each bus: seater | sleeper (lower) | upper (upper sleeper).
 */
export type SeatKind = "seater" | "sleeper";
export type SeatCategory = "seater" | "sleeper" | "upper";
export type Deck = "lower" | "upper";

export interface SeatDef {
  id: string;
  label: string;
  deck: Deck;
  row: number;
  col: number;
  kind: SeatKind;
  category: SeatCategory;
}

export interface DeckDef {
  deck: Deck;
  rows: number;
  cols: number;
}

export interface SeatLayout {
  key: string;
  name: string;
  decks: DeckDef[];
  seats: SeatDef[];
}

function grid(
  deck: Deck,
  rows: number,
  cols: number,
  seatCols: number[],
  kind: SeatKind,
  category: SeatCategory,
  prefix: string,
  lastRowFull = false,
  start = 1,
): SeatDef[] {
  const seats: SeatDef[] = [];
  let n = start;
  for (let r = 0; r < rows; r++) {
    const colsForRow = lastRowFull && r === rows - 1 ? Array.from({ length: cols }, (_, i) => i) : seatCols;
    for (const c of colsForRow) {
      const id = `${prefix}${n}`;
      seats.push({ id, label: id, deck, row: r, col: c, kind, category });
      n++;
    }
  }
  return seats;
}

const LAYOUTS: SeatLayout[] = [
  {
    key: "2x2-seater-45",
    name: "2+2 Seater (45 seats)",
    decks: [{ deck: "lower", rows: 11, cols: 5 }],
    seats: grid("lower", 11, 5, [0, 1, 3, 4], "seater", "seater", "", true),
  },
  {
    key: "2x2-semi-sleeper-36",
    name: "2+2 Semi-sleeper (36 seats)",
    decks: [{ deck: "lower", rows: 9, cols: 5 }],
    seats: grid("lower", 9, 5, [0, 1, 3, 4], "seater", "seater", ""),
  },
  {
    key: "2x1-sleeper-36",
    name: "2+1 Sleeper (36 berths)",
    decks: [
      { deck: "lower", rows: 6, cols: 4 },
      { deck: "upper", rows: 6, cols: 4 },
    ],
    seats: [
      ...grid("lower", 6, 4, [0, 2, 3], "sleeper", "sleeper", "L"),
      ...grid("upper", 6, 4, [0, 2, 3], "sleeper", "upper", "U"),
    ],
  },
  {
    key: "2x1-seater-sleeper-48",
    name: "2+1 Seater + Sleeper (30 seats, 18 berths)",
    decks: [
      { deck: "lower", rows: 10, cols: 4 },
      { deck: "upper", rows: 6, cols: 4 },
    ],
    seats: [
      ...grid("lower", 10, 4, [0, 2, 3], "seater", "seater", ""),
      ...grid("upper", 6, 4, [0, 2, 3], "sleeper", "upper", "U"),
    ],
  },
];

const BY_KEY = new Map(LAYOUTS.map((l) => [l.key, l]));

export function listLayouts(): SeatLayout[] {
  return LAYOUTS;
}

export function getLayout(key: string): SeatLayout | undefined {
  return BY_KEY.get(key);
}

export function seatFareRupees(fares: { seater?: number; sleeper?: number; upper?: number }, category: SeatCategory): number {
  const v = fares[category] ?? fares.seater ?? fares.sleeper ?? fares.upper;
  if (v === undefined) throw new Error(`No fare configured for ${category}`);
  return v;
}
