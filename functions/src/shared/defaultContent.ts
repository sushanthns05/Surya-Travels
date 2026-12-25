/**
 * Surya Travels' standard public content: contact details, policies and FAQs. The website falls back to these
 * whenever the admin-editable copy in Firestore is missing or still holds pre-launch placeholder text, and
 * loading the timetable replaces untouched placeholder documents with them.
 */
import { DEFAULT_CANCELLATION_RULES } from "./types";
import { TATKAL_CHARGE_RUPEES } from "./tatkal";
import { WAITLIST_CLERKAGE_RUPEES } from "./pricing";

export const SURYA_CONTACT = {
  email: "suryatravels26@gmail.com",
  phone: "+91 8123465790",
  address: "Bengaluru, Karnataka (Main Office)",
};
export const SURYA_SUPPORT = { hours: "24×7", email: SURYA_CONTACT.email, phone: SURYA_CONTACT.phone };

const slabText = (mode: "train" | "bus") =>
  DEFAULT_CANCELLATION_RULES[mode]
    .map((s, i, all) =>
      s.hoursBefore === 0
        ? `no refund within ${all[i - 1]?.hoursBefore ?? 0} hours of departure`
        : i === 0
          ? `${s.refundPercent}% of the fare if you cancel ${s.hoursBefore} hours or more before departure`
          : `${s.refundPercent}% between ${s.hoursBefore} and ${all[i - 1]!.hoursBefore} hours`,
    )
    .join("; ");

export const SURYA_POLICIES = {
  terms: [
    "1. About your ticket. Surya Travels runs its own trains and buses on its own network. Every ticket is a Surya Travels ticket identified by its Surya booking reference. It is not an Indian Railways (IRCTC) e-ticket and no railway PNR is issued.",
    "2. Fares. All amounts are calculated by Surya Travels at the time of booking and shown before you pay. Train fares include the reservation charge and Surya Smart Fare, which rises as the travel date gets closer, for weekend departures and on long journeys. " +
      `Tatkal bookings add a flat ₹${TATKAL_CHARGE_RUPEES} per passenger. Premium Tatkal fares, where offered, rise as berths are sold; the fare is fixed when you book. A convenience fee and GST on that fee are shown separately at checkout.`,
    "3. Payment. Pay by UPI to the Surya Travels UPI ID shown at checkout and enter the 12-digit UTR (UPI transaction reference). Your booking is confirmed once the payment is verified. Bookings that are not paid within the payment window are released.",
    "4. Passengers. Enter each passenger's details exactly as on their photo ID. A confirmed train ticket can be transferred once to a close family member, until 24 hours before departure; Tatkal, Premium Tatkal, Disability and staff-issued tickets can't be. Otherwise tickets are not transferable. Every booking needs a government photo ID (Aadhaar, PAN, Voter ID, Passport or Driving licence) of one passenger aged 12 or over: only its type and last 4 characters are recorded, and that passenger must carry the original for staff to check on board.",
    "5. Seats and berths. Bus seats you select are held for a few minutes while you check out. Train berths are allotted when the booking is confirmed; RAC and waitlisted tickets are confirmed only if berths become free. After the chart is prepared, 4 hours before departure, berths still vacant may be sold until shortly before the train leaves (current booking), as confirmed berths only. You can choose a later boarding station until the chart is prepared; the fare does not change. Some berths may be kept for the Ladies, Senior Citizen and Disability quotas; staff check age and disability certificates on board, and a passenger who does not qualify may be refused the berth. Any concession is shown in the fare before you pay; staff check proof of age or eligibility on board, and a place bought with a concession can't be transferred. If you agree to it, a ticket that is still fully waitlisted when the chart is prepared is moved to confirmed berths on another Surya train between the same stations in the same class, instead of being cancelled. Nothing more is charged, and a lower fare on that train is not refunded. Where a journey needs a change of train, each train is a separate ticket.",
    "6. Cancellations and refunds follow the Cancellation Policy. Approved refunds are returned to the account you paid from.",
    "7. Service changes. Timings can change for operational or safety reasons; we will inform you using the contact details on the booking. If Surya Travels cancels a service, the full fare is refunded.",
    `8. Contact. Email ${SURYA_CONTACT.email} or call ${SURYA_CONTACT.phone}. Main office: ${SURYA_CONTACT.address}.`,
  ].join("\n\n"),
  cancellation: [
    "You can cancel from My Account → Bookings. The refund is calculated from the time left before departure and is shown before you confirm.",
    `Trains: ${slabText("train")}. A minimum cancellation charge per passenger applies by class. Confirmed Tatkal and Premium Tatkal tickets are not refundable. RAC and waitlisted passengers are charged only ₹${WAITLIST_CLERKAGE_RUPEES} each. A ticket moved to another train with your consent is a confirmed ticket on that train, so these charges apply from its departure time.`,
    "On a confirmed train ticket you can cancel some of the passengers and let the others travel. Each passenger's refund is worked out from their own share of the fare and their own status. At least one passenger aged 12 or over must stay on the ticket. Bus bookings are cancelled as a whole.",
    `Buses: ${slabText("bus")}.`,
    "The convenience fee and GST on it are not refundable. If Surya Travels cancels a service, the full fare is refunded.",
    "Travel insurance is optional and is sold by the insurance company named at checkout. Its premium is not refundable when you cancel. It is refunded if the booking could not be confirmed or if Surya Travels cancels the service.",
    "Refund claims (trains): if your train was cancelled, left your station 3 hours or more late and you did not travel, or you could not travel for another reason, open the ticket and choose Claim a refund within 3 days of the journey. We check each claim against our records. For a cancelled train everything you paid is refunded; for a long delay, the fare. In other cases a refund is not guaranteed.",
    "Refunds are returned to the account you paid from. A refund is shown as successful only after it has been sent.",
  ].join("\n\n"),
  privacy: [
    "Surya Travels collects only what is needed to book and run your journey: your name, email and mobile number, each passenger's name, age and gender, the type and last 4 characters of one passenger's photo ID, and your payment reference (UTR). We never ask for a full Aadhaar or other ID number, your UPI PIN or card details.",
    "Passenger details are visible only to you and to authorised Surya Travels staff who handle bookings and support. We use your contact details to send booking, payment, journey and refund updates.",
    "If you save people to your master list, we keep their name, date of birth or age, gender, relationship, nationality, berth preference and, if you add it, the type and last 4 characters of their photo ID, to fill in your bookings. Only you can see the list in your account, and you can change or remove anyone at any time.",
    "If you choose travel insurance, we share the insured passengers' names, ages, genders and journey, and your contact details, with the insurance company you chose, so that it can cover them and settle claims.",
    "Location is used only on the live-tracking pages that need it, and only with your permission.",
    `To correct or delete your details, email ${SURYA_CONTACT.email}.`,
  ].join("\n\n"),
};

export const SURYA_FAQS = [
  { question: "Whose trains and buses are listed on Surya Travels?", answer: "Every train and bus listed here is a Surya Travels service with its own Surya train number or fleet number, timetable and seat inventory. Surya Travels tickets are not Indian Railways (IRCTC) e-tickets and no railway PNR is issued; use your Surya booking reference.", category: "General", order: 1 },
  { question: "How long are my selected bus seats held?", answer: "Selected seats are held for you for a limited time (10 minutes by default) while you enter passenger details and pay. If the hold expires, the seats are released for other customers.", category: "Bus", order: 2 },
  { question: "What do AVAILABLE, RAC and WAITLIST mean?", answer: "AVAILABLE means confirmed berths can be allotted. RAC (Reservation Against Cancellation) gives a shared berth. WAITLIST bookings are confirmed only if others cancel. Availability is calculated from the live Surya seat inventory for each run.", category: "Train", order: 3 },
  { question: "How do I cancel a booking?", answer: "Go to My Account → Bookings, open the booking and choose Cancel booking. On a train ticket you can also cancel only some of the passengers. The refund amount is calculated from the cancellation policy and shown before you confirm.", category: "Cancellations", order: 4 },
  { question: "When will I receive my refund?", answer: "Refunds are processed after a cancellation is reviewed and returned to the account you paid from. You can track refund status (pending, processing, successful or failed) on the booking page.", category: "Cancellations", order: 5 },
  { question: "How do I pay?", answer: "Pay by UPI from any UPI app: scan the QR code or pay to the Surya Travels UPI ID shown at checkout, then enter the 12-digit UTR (transaction reference). Your booking is confirmed as soon as the payment is verified.", category: "Payments", order: 6 },
  { question: "Why do train fares change?", answer: `Surya Smart Fare: fares rise as the travel date gets closer, for Friday–Sunday departures and on long journeys. Book early for the lowest fare. Tatkal adds a flat ₹${TATKAL_CHARGE_RUPEES} per passenger.`, category: "Train", order: 7 },
  { question: "What can I change after booking a train ticket?", answer: "Open the ticket from My Account → Bookings. Until the chart is prepared you can choose a later boarding station, and until 24 hours before departure you can transfer a confirmed ticket once to a close family member. The fare and the berth stay the same.", category: "Train", order: 8 },
  { question: "Can I book a train after its chart is prepared?", answer: "Yes, if berths are still vacant. This is called current booking. Only confirmed berths are sold, and booking closes shortly before departure. The Vacant berths page shows which berths are empty.", category: "Train", order: 9 },
  { question: "What if my waitlisted ticket is not confirmed?", answer: "If everyone on the ticket is still waitlisted when the chart is prepared, it is cancelled and refunded, less a small charge per passenger. If you ticked the box to move to another train, we first look for confirmed berths for all of you on another Surya train between the same stations in the same class. You can change that choice on the ticket until the chart is prepared.", category: "Train", order: 10 },
  { question: "How does travel insurance work?", answer: "It is optional. Where it is offered, you choose an insurance company at checkout and see its price, the sums insured and its terms before you pay. The price is between ₹0.25 and ₹0.75 for each passenger on each journey. Children under 5 and passengers who are still waitlisted are not covered. The insurance company settles claims: its contact details and policy number are on your ticket.", category: "General", order: 11 },
];

/** True for pre-launch placeholder text that must never be shown to customers. */
export function isPlaceholderText(v: unknown): boolean {
  if (typeof v !== "string") return false;
  return /to be configured|placeholder|test mode|test payment|not charged|demo/i.test(v);
}
