# Tatkal booking

Tatkal is a limited quota on Surya's own trains and buses that opens shortly before the journey, for passengers
who decide late. All rules are enforced by the backend (Render, `functions/src`). The website only shows what
the server reports.

## Trains

| Rule | Default (Admin → Tatkal) |
| --- | --- |
| Tatkal share of each class | **25%** of the class's berths (rounded; at least 1 berth each way) |
| Classes | 2A, 3A, 3E, SL, CC, EC, 2S (never 1A) |
| Opens | 1 day before the train leaves its **origin**, 10:00 IST for AC classes, 11:00 IST for SL/2S |
| Closes | 6 h before origin departure; must be more than 4 h, because the chart is prepared at 4 h |
| Charge | ₹75 per passenger, added to the Smart Fare |
| Passengers per booking | up to 4 |
| Time to pay | 10 min |
| Tatkal waitlist | up to 20 per class (TQWL); 0 turns it off, and then a full quota shows SOLD OUT |

How the berths are split: the first 75% of each class's berths (coach by coach) are General and the last 25% are
Tatkal. General's waiting list (RAC/WL) is counted against General only.

When Tatkal closes, a job (every minute on Render, and `/internal/expire-holds`) moves every **unsold** Tatkal
berth to General and immediately confirms waiting General passengers (RAC → CNF, WL → RAC/CNF), each of whom is
emailed. Tatkal passengers still on TQWL at chart time are cancelled and refunded as usual.

Admins can override one train's share or charge (`setTatkalOverride`), or move free berths between General and
Tatkal for a single run (`setTatkalRunQuota`). Booked berths and waiting passengers are never moved.

## Buses

| Rule | Default |
| --- | --- |
| Tatkal seats | 20% of the bus, from the rear rows, never ladies' seats (or the bus's own `tatkal.seatIds`) |
| Opens | 1 day before the journey at 10:00 IST |
| Closes | 2 h before departure; unsold Tatkal seats then become normal seats |
| Charge | ₹50 per seat |
| Seats per booking | up to 4 |
| Hold while paying | 5 min |
| Waitlist | none for buses; SOLD OUT when every Tatkal seat is booked or held |

Customers don't pick Tatkal seats. They choose how many seats they need, and the server picks free Tatkal seats
together (see [SEAT_ALLOCATION.md](SEAT_ALLOCATION.md)) and holds them for the payment time. While Tatkal is open,
Tatkal seats show as **TQ** on the General seat map and cannot be selected there.

## Customer flow

1. Search a route and date and switch to **Tatkal** (train search and train details pages, or the bus seat page).
2. Each class (train) or trip (bus) shows its Tatkal status (Not open yet, Available, Few left, Waitlist,
   Sold out, Closed), the free and total Tatkal berths or seats, and a live countdown to opening and closing.
   These pages follow Socket.IO events, so the numbers change while you watch.
3. Enter passengers (train) or choose the seat count (bus) and continue. The server checks the window, the limits
   and the quota inside one transaction and allocates berths or seats.
4. Review and pay before the countdown ends. If the time runs out, the berths or seats go back to the quota and
   the page says so. Nothing is charged.
5. When payment is verified (Razorpay signature or webhook, or admin approval of a UPI transfer) the booking is
   confirmed, the ticket PDF is emailed and it can be downloaded from the confirmation page.

## Statuses

`NOT_OPEN`, `AVAILABLE`, `LIMITED_AVAILABILITY` (a fifth of the quota or fewer left, at least 2), `WAITLIST`, `SOLD_OUT`, `CLOSED`. On train
search results the per-class status also uses the existing values (`NOT_OPEN_YET`, `AVAILABLE`, `WAITLIST`,
`BOOKING_CLOSED`).

## Fairness

Berths and seats are given to requests in the order their transactions commit on the server; the client's clock
plays no part. The backend serializes these transactions per run, so it never allocates the same berth twice.
There is no separate queue: refreshing or retrying does not move anyone ahead, and each retry with the same
idempotency key returns the first result. This is first-come-first-served at the server. It is not a ticketed
virtual queue.
