# Seat and berth allocation

## Trains (`functions/src/trains/service.ts`, `bookings/service.ts`)

Each run of a class has two inventory documents:

- `trainInventory/{trainId}_{startDate}_{class}` (General)
- `trainInventory/{trainId}_{startDate}_{class}_TQ` (Tatkal)

Each holds `capacity`, `booked`, `rac`, `wl`, `nextBerthSeq`, `freeBerths`, `berthLimit`, `blocked`,
`releaseAt`, `tatkalReleased` and the RAC/WL queue counters.

- Berths are numbered across the class (coach S1 berths 1–72, S2 1–72, …). General takes sequence numbers
  `0 … general-1` and Tatkal `general … capacity-1`, so the two never overlap.
- `takeBerth` first reuses a freed berth (`freeBerths`, from cancellations), then the next sequence number. It
  refuses to go past `berthLimit`.
- A booking runs `createBooking` → one Firestore transaction that reads the inventory, allocates a berth per
  passenger (or RAC/WL places), writes the inventory and the booking, and stores the idempotency key. Two
  requests for the last berth cannot both succeed: the second transaction sees the first one's write and gets
  RAC/WL or is refused.
- A group is given berths together in sequence where they are free, so the berths are consecutive in the same coach.
- Cancellation or expiry frees the berth and promotes the queue: RAC1 takes the berth, WL1 takes RAC, and so on,
  with an email to each passenger who moved.
- Tatkal close (`releaseTatkalRun`) moves unsold Tatkal berths into General's `freeBerths` and promotes General's queue.

## Buses (`functions/src/buses/service.ts`, `buses/tatkal.ts`)

`busInventory/{busId}_{date}` holds `booked` (seat → booking) and `holds` (seat → hold with `uid`, `expiresAt`,
`quota`).

- General: the customer picks seats; `holdSeats` checks inside a transaction that each seat is free, not held by
  someone else (unexpired) and not a Tatkal seat while Tatkal is open, then writes the hold.
- Tatkal: `reserveBusTatkal` picks the seats itself in the same kind of transaction.
  - Candidates are the trip's Tatkal seats that are not booked and not held.
  - `allocateGroup` scores every anchor seat by the sum of pairwise distances between the chosen seats. The
    distance is the row gap, plus 0.6 × the column gap, plus 10 for a change of deck. It takes the lowest
    score, so seats side by side, or one row apart, win.
  - One active Tatkal hold per customer per trip: a new request replaces the customer's previous hold.
  - The hold lasts `holdMinutes`. Expired holds are ignored by every check and cleared by the expiry job.
- The booking (`createBooking`, quota `TQ`) must use the same hold, and the server adds the Tatkal charge.
- Ladies' seats are never Tatkal seats.

## Consistency

Counters and seat maps are written in the same transaction as the booking, so they can never disagree. The
integration tests in `functions/src/__tests__/tatkal.integration.test.ts` check, among other things:

- 12 concurrent Tatkal requests for a 5-berth quota: at most 5 confirmed, all berths distinct, and the counter
  equals the confirmed count;
- 8 concurrent bus reservations: no seat is held twice;
- expiry, the release job and the duplicate payment callbacks.
