# Seat and berth allocation

## Trains (`functions/src/trains/berths.ts`, `trains/service.ts`, `bookings/service.ts`)

Each run of a class has two inventory documents:

- `trainInventory/{trainId}_{startDate}_{class}` (General)
- `trainInventory/{trainId}_{startDate}_{class}_TQ` (Tatkal)

Each holds `capacity`, `booked`, `rac`, `wl`, `nextBerthSeq`, `freeBerths`, `sold`, `berthLimit`, `blocked`,
`releaseAt`, `tatkalReleased` and the RAC/WL queue counters.

- Berths are numbered across the class (coach S1 berths 1–72, S2 1–72, …). General takes sequence numbers
  `0 … general-1` and Tatkal `general … capacity-1`, so the two never overlap.
- Berths nobody holds are the ones in `freeBerths` plus the numbers after `nextBerthSeq` up to `berthLimit`.
  `booked` counts berths at least one passenger holds.
- `pickBerths` chooses among the free berths: everyone in one coach when a coach has room, each passenger's berth
  preference where possible, then berths close together.
- "Book only if" (`berthRule`): everyone confirmed, everyone in the same coach, or at least one lower berth. When it
  can't be met the booking is refused and nothing changes.
- A booking runs `createBooking` → one Firestore transaction that reads the inventory, allocates a berth per
  passenger (or RAC/WL places), writes the inventory and the booking, and stores the idempotency key. Two
  requests for the last berth cannot both succeed: the second transaction sees the first one's write and gets
  RAC/WL or is refused.
- Cancellation or expiry frees the berth and promotes the queue: RAC1 takes the berth, WL1 takes RAC, and so on,
  with an email to each passenger who moved.
- Tatkal close (`releaseTatkalRun`) moves unsold Tatkal berths into General's `freeBerths` and promotes General's queue.
  A Tatkal berth cancelled after that goes to waiting Tatkal passengers first, then to General.

### Segment-wise berths (Admin → Settings → Booking rules, off by default)

`sold` lists each confirmed passenger's berth (`s`) with the stations they travel between (`f`, `t`). It is kept
whether or not the switch is on.

- Switch off: a held berth is taken for the whole route.
- Switch on: a berth can be sold again on any stretch where nobody holds it. Getting off where the next passenger
  boards is fine. Availability is shown for the journey searched.
- A held berth without a record in `sold` always counts as taken for the whole route, so it can't be sold twice.
- A freed stretch goes to the first passenger in the queue whose whole journey fits it.
- RAC and waiting-list places are counted for the whole route, as before.
- Once Tatkal has closed and nobody is waiting for it, General also looks after the sold Tatkal berths
  (`handedOver` counts them), so their free stretches can be sold.

`trains/berthRecords.ts` rebuilds `sold` from the bookings. **Check berth records** in Settings is a trial run that
changes nothing. Switching the feature on applies it first, and is refused while two passengers hold one berth over
the same stretch. Waiting passengers are then confirmed where they fit. With the switch on, the server repeats the
check each time it starts.

**Do not deploy a version from before this feature while the switch is on.** The old code doesn't know about shared
berths and could sell one twice. Switch it off first, and note that berths already shared stay shared until those
journeys are over.

### Other quotas (Admin → Quotas, all off by default)

Rules: `shared/quotas.ts`; inventory: `trains/service.ts`; settings: `trains/quotas.ts`.

| Quota | Who | Booked by |
| --- | --- | --- |
| `PT` Premium Tatkal | Anyone; opens and closes with Tatkal; no refund once confirmed | Customer |
| `LD` Ladies | Women, and children under 12 with them | Customer |
| `SS` Senior Citizen | Everyone 60 or over; lower berths first; not in seated classes | Customer |
| `HP` Disability | Passenger with a certificate (entered first) and one companion | Customer |
| `DP` Duty Pass, `EQ` Emergency | Approved by Surya Travels; normal fare | Admin, in Counter booking |

- Only Tatkal has its own inventory. These quotas are berths kept back inside General: `quotaHeld` counts what each
  one has left and `quotaSold` the passengers booked through it. General sells capacity − blocked − held. Together
  they never keep more than half of a class.
- They sell confirmed berths only. When one is full the customer books General, so there is no extra waiting list.
- While Senior Citizen berths are unsold, that many lower berths are left out of what other passengers can be given.
- A cancelled or unpaid booking gives its berth back to its quota. When Tatkal closes for the run, everything left
  goes to General, RAC and waitlisted passengers first.
- Saving the settings also updates upcoming runs that have bookings. A quota only takes free berths, and none while
  passengers are waiting; berths it no longer needs go to waiting passengers first.
- Premium Tatkal fare = normal fare + a percentage that rises evenly from the start value to the maximum as its
  berths sell. The website sends the total the customer saw (`quotedTotalPaise`); if the fare is now higher, nothing
  is booked and the new fare is shown.

### Cancelling some passengers

`cancelBooking` with `passengers` (positions from 0) cancels part of a confirmed train ticket. Those passengers
stay on the booking with status `CAN`, their berths go to the queue, and their refund is worked out from their own
share of the fare and their own status. Someone aged 12 or over must stay on the ticket.

### After the chart: current booking

The chart for a journey is prepared 4 hours before it leaves its boarding station. From then on General sells only the
berths still vacant, as confirmed berths (`currentBookingFree`): free berths, less those held back by staff, less one for
every RAC passenger. RAC and the waiting list are closed. Online sales stop 30 minutes before departure (Admin →
Settings); the counter can sell until the train leaves. Unpaid bookings expire at departure at the latest, and a payment
that arrives after departure is refunded. The public vacant berth chart (`trains/vacantBerths.ts`) reads the inventory only.

### Still waitlisted at the chart: moving to another train (`trains/alternateMove.ts`)

When a chart is prepared, a General ticket whose passengers are all still waitlisted is normally cancelled and refunded.
If the customer agreed (`alternateOk`), Surya first looks for another train between the same stations in the same class:
leaving no earlier than the booked one, at least 1 hour from now, and within the hours set by the admins (12 by default).
The first train with a confirmed berth for everyone is taken. Berths are checked and taken in the same transaction as the
chart, so a berth can't also be sold to someone else. The PNR and the amount paid stay the same. If no train has room, the
ticket is cancelled and refunded as before. A ticket with some passengers confirmed or on RAC is not moved.

### Waitlist chance (`trains/waitlistChance.ts`)

The same transaction counts each passenger's result against the waitlist position they booked at (`waitlistStats`). A
chance is shown only from 20 past passengers at about that position, on that train or else in that class, to the nearest 5%.

### Changes to a ticket (`bookings/changes.ts`)

- A new boarding station is stored in `journey.boardAt`. The berth stays sold from the original station, so nothing is
  released and the fare and refund times don't change.
- A transfer changes the passenger's name, age and gender and keeps their berth. It is allowed once per ticket, and not
  for Tatkal, Premium Tatkal, Disability, Duty Pass or Emergency tickets, nor for a place bought with a concession.
- An approved refund claim (`bookings/claims.ts`) goes through the normal cancellation, so berths return to the stock.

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
