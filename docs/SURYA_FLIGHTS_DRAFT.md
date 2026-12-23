# Surya Airlines: draft timetable for India

Flights abroad are in [SURYA_FLIGHTS_WORLD_DRAFT.md](SURYA_FLIGHTS_WORLD_DRAFT.md).

Drafted on 23 December 2026. **These times, seats and fares are suggestions for you to check.** Nothing here can
be booked until you load it in Admin and open it for booking. Surya Airlines flies from 25 December 2026.

It covers eight cities with 20 flights a day, every day. It assumes three aircraft, all starting and ending the day in
Bengaluru: one turboprop with 70 seats and two jets with 180 seats. All times are Indian time.

## Flights

| Aircraft | Flight | Route | Leaves | Arrives |
| --- | --- | --- | --- | --- |
| Turboprop | 101 | Bengaluru to Mangaluru | 06:30 | 07:40 |
| | 102 | Mangaluru to Bengaluru | 08:10 | 09:20 |
| | 111 | Bengaluru to Hubballi | 09:55 | 11:15 |
| | 112 | Hubballi to Bengaluru | 11:45 | 13:05 |
| | 121 | Bengaluru to Belagavi | 13:40 | 15:10 |
| | 122 | Belagavi to Bengaluru | 15:40 | 17:10 |
| | 103 | Bengaluru to Mangaluru | 17:45 | 18:55 |
| | 104 | Mangaluru to Bengaluru | 19:25 | 20:35 |
| Jet 1 | 301 | Bengaluru to Delhi | 06:00 | 08:50 |
| | 302 | Delhi to Bengaluru | 09:40 | 12:30 |
| | 401 | Bengaluru to Chennai | 13:20 | 14:20 |
| | 402 | Chennai to Bengaluru | 15:05 | 16:10 |
| | 203 | Bengaluru to Mumbai | 17:00 | 18:50 |
| | 204 | Mumbai to Bengaluru | 19:35 | 21:25 |
| Jet 2 | 201 | Bengaluru to Mumbai | 06:45 | 08:35 |
| | 211 | Mumbai to Mangaluru | 09:20 | 10:55 |
| | 212 | Mangaluru to Mumbai | 11:40 | 13:15 |
| | 202 | Mumbai to Bengaluru | 14:00 | 15:50 |
| | 501 | Bengaluru to Hyderabad | 16:40 | 17:55 |
| | 502 | Hyderabad to Bengaluru | 18:40 | 19:55 |

There are at least 30 minutes between flights for the turboprop and 45 minutes for the jets. There is no spare aircraft.

## Fares

One way, economy, the same in both directions.

| Route | Distance | Suggested fare | GST 5% | Total before airport charges |
| --- | --- | --- | --- | --- |
| Bengaluru – Chennai | 268 km | ₹2,499 | ₹125 | ₹2,624 |
| Bengaluru – Mangaluru | 307 km | ₹2,999 | ₹150 | ₹3,149 |
| Bengaluru – Hubballi | 371 km | ₹3,199 | ₹160 | ₹3,359 |
| Bengaluru – Hyderabad | 455 km | ₹3,299 | ₹165 | ₹3,464 |
| Bengaluru – Belagavi | 445 km | ₹3,499 | ₹175 | ₹3,674 |
| Mumbai – Mangaluru | 715 km | ₹3,999 | ₹200 | ₹4,199 |
| Bengaluru – Mumbai | 834 km | ₹4,299 | ₹215 | ₹4,514 |
| Bengaluru – Delhi | 1,709 km | ₹5,999 | ₹300 | ₹6,299 |

Also suggested: infant without a seat ₹1,000; one checked and one cabin bag; ₹1,000 charge to cancel, until 24 hours
before departure. The fares are not based on your costs or on other airlines' prices.

## Check before opening flights

- **Airport charges are not in the totals.** They differ by airport: Bengaluru's user development fee was reported as
  ₹300 for a domestic departure from 1 September 2026. Add each airport's fees to "Taxes per person".
- **Free cancellation is built in.** Within 48 hours of booking the full fare is refunded, as DGCA has required since
  26 March 2026, on any fare. It applies if the flight was at least 7 days away on the day of booking, or 15 days for a
  flight abroad. DGCA's free date changes and free name corrections are not built: a customer can cancel free and book
  again within the 48 hours.
- **Airport taxes on a late cancellation.** DGCA is reported to require them back on every fare, also after a no-show.
  The site refunds what the fare rule allows and does not add them yet.
- **Airport slots and opening hours** are not checked. Delhi, Mumbai and Bengaluru slots must be granted, and smaller
  airports may not be open at these times.
- **Aircraft, crew hours and maintenance** must be confirmed by your operations team. If your aircraft have other seat
  numbers, change them. The aircraft type is left empty.

## Load it

1. Admin → Aviation → Surya Airlines → Timetable, seats and fares → "Load the draft timetable".
2. The first date is already 25 December 2026. Choose the last date. Choose the region: India has these 20 flights. They arrive as "Closed".
3. Press "Change" to correct a flight. Then press "Open for booking" on it. The "Open … for booking"
   button opens every flight in the list at once; use the search box to choose a city, country or region first.

Customers can book an open flight straight away, once `FLIGHT_DATA_KEY` is set in Render and "Customers can book and pay
for flights" is ticked in Admin → Aviation → Settings.

Sources: [GST on air tickets](https://www.bajajfinserv.in/gst-on-air-tickets),
[DGCA refund rules](https://www.scconline.com/blog/post/2026/02/27/dgca-new-airline-ticket-refund-rules-2026/),
[Bengaluru airport fee](https://www.outlookbusiness.com/news/bengaluru-airport-aera-slashes-user-development-fee-to-300-for-domestic-passengers).
