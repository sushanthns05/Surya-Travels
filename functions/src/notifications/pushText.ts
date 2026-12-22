/**
 * Short alert texts in the language the customer chose on that device. They show on a locked screen, so they never
 * name passengers. Names of trains and stations stay as they are printed on the ticket.
 */
import { formatDateIST, formatINR, type Lang } from "../shared";

export type PushAlert =
  | { kind: "moved"; ref: string; changes: string[] }
  | { kind: "chart"; ref: string; finals: string[] }
  | { kind: "otherTrain"; ref: string; train: string; from: string; date: string; time: string }
  | { kind: "dropped"; ref: string; refundPaise: number }
  | { kind: "cancelled"; ref: string; refundPaise: number }
  | { kind: "runCancelled"; ref: string; service: string; date: string; claim: boolean }
  | { kind: "delay"; ref: string; service: string; minutes: number; at: string; time: string }
  | { kind: "onTime"; ref: string; service: string }
  | { kind: "meal"; ref: string; station: string };

type Text = [title: string, body: string];
const T: Record<Lang, Record<PushAlert["kind"], Text> & { refund: string; noRefund: string; claim: string; support: string; passenger: string; confirmed: string; berth: string; hm: string; m: string }> = {
  en: {
    moved: ["Ticket {ref} moved up", "{lines}"],
    chart: ["Chart prepared: {ref}", "{lines}"],
    otherTrain: ["{ref}: confirmed on another train", "You are now on {train}, leaving {from} on {date} at {time}."],
    dropped: ["{ref} was not confirmed", "The ticket was cancelled when the chart was prepared. {refund}"],
    cancelled: ["Booking {ref} cancelled", "{refund}"],
    runCancelled: ["{service} on {date} is cancelled", "Ticket {ref}. {next}"],
    delay: ["{service} is running {late} late", "Now expected at {at} at {time}. Ticket {ref}."],
    onTime: ["{service} is no longer late", "It is running to the timetable again. Ticket {ref}."],
    meal: ["Meal order cancelled: {ref}", "Your meal at {station} can't be delivered. You have not been charged."],
    refund: "A refund of {amount} is pending.", noRefund: "No refund is due.", claim: "Open your ticket to claim a refund.", support: "Please contact Surya support.", passenger: "Passenger {n}", confirmed: "confirmed", berth: "berth", hm: "{h} h {m} min", m: "{m} min",
  },
  hi: {
    moved: ["टिकट {ref} आगे बढ़ा", "{lines}"],
    chart: ["चार्ट तैयार: {ref}", "{lines}"],
    otherTrain: ["{ref}: दूसरी ट्रेन में कन्फ़र्म", "अब आपका टिकट {train} में है, जो {date} को {time} बजे {from} से चलेगी।"],
    dropped: ["{ref} कन्फ़र्म नहीं हुआ", "चार्ट बनने पर टिकट रद्द कर दिया गया। {refund}"],
    cancelled: ["बुकिंग {ref} रद्द", "{refund}"],
    runCancelled: ["{date} की {service} रद्द है", "टिकट {ref}। {next}"],
    delay: ["{service} {late} देरी से चल रही है", "अब {at} पर {time} बजे आने की उम्मीद है। टिकट {ref}।"],
    onTime: ["{service} अब लेट नहीं है", "यह फिर से समय-सारणी के अनुसार चल रही है। टिकट {ref}।"],
    meal: ["भोजन का ऑर्डर रद्द: {ref}", "{station} पर आपका भोजन नहीं दिया जा सकेगा। आपसे कोई पैसा नहीं लिया गया है।"],
    refund: "{amount} का रिफ़ंड लंबित है।", noRefund: "कोई रिफ़ंड नहीं बनता।", claim: "रिफ़ंड का दावा करने के लिए अपना टिकट खोलें।", support: "कृपया सूर्या सहायता से संपर्क करें।", passenger: "यात्री {n}", confirmed: "कन्फ़र्म", berth: "बर्थ", hm: "{h} घंटे {m} मिनट", m: "{m} मिनट",
  },
  kn: {
    moved: ["ಟಿಕೆಟ್ {ref} ಮುಂದೆ ಸರಿದಿದೆ", "{lines}"],
    chart: ["ಚಾರ್ಟ್ ಸಿದ್ಧ: {ref}", "{lines}"],
    otherTrain: ["{ref}: ಬೇರೆ ರೈಲಿನಲ್ಲಿ ದೃಢಪಟ್ಟಿದೆ", "ನಿಮ್ಮ ಟಿಕೆಟ್ ಈಗ {train} ರೈಲಿನಲ್ಲಿದೆ. ಅದು {date} ರಂದು {time} ಕ್ಕೆ {from} ನಿಂದ ಹೊರಡುತ್ತದೆ."],
    dropped: ["{ref} ದೃಢಪಡಲಿಲ್ಲ", "ಚಾರ್ಟ್ ಸಿದ್ಧವಾದಾಗ ಟಿಕೆಟ್ ರದ್ದಾಗಿದೆ. {refund}"],
    cancelled: ["ಬುಕಿಂಗ್ {ref} ರದ್ದಾಗಿದೆ", "{refund}"],
    runCancelled: ["{date} ರ {service} ರದ್ದಾಗಿದೆ", "ಟಿಕೆಟ್ {ref}. {next}"],
    delay: ["{service} {late} ತಡವಾಗಿ ಚಲಿಸುತ್ತಿದೆ", "ಈಗ {at} ಗೆ {time} ಕ್ಕೆ ಬರುವ ನಿರೀಕ್ಷೆಯಿದೆ. ಟಿಕೆಟ್ {ref}."],
    onTime: ["{service} ಈಗ ತಡವಾಗಿಲ್ಲ", "ಮತ್ತೆ ವೇಳಾಪಟ್ಟಿಯಂತೆ ಚಲಿಸುತ್ತಿದೆ. ಟಿಕೆಟ್ {ref}."],
    meal: ["ಊಟದ ಆರ್ಡರ್ ರದ್ದು: {ref}", "{station} ನಲ್ಲಿ ನಿಮ್ಮ ಊಟ ನೀಡಲು ಆಗುವುದಿಲ್ಲ. ನಿಮ್ಮಿಂದ ಹಣ ಪಡೆದಿಲ್ಲ."],
    refund: "{amount} ಮರುಪಾವತಿ ಬಾಕಿ ಇದೆ.", noRefund: "ಯಾವುದೇ ಮರುಪಾವತಿ ಇಲ್ಲ.", claim: "ಮರುಪಾವತಿ ಕೋರಲು ನಿಮ್ಮ ಟಿಕೆಟ್ ತೆರೆಯಿರಿ.", support: "ದಯವಿಟ್ಟು ಸೂರ್ಯ ಸಹಾಯವನ್ನು ಸಂಪರ್ಕಿಸಿ.", passenger: "ಪ್ರಯಾಣಿಕ {n}", confirmed: "ದೃಢಪಟ್ಟಿದೆ", berth: "ಬರ್ತ್", hm: "{h} ಗಂಟೆ {m} ನಿಮಿಷ", m: "{m} ನಿಮಿಷ",
  },
};

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ""));

export function pushText(a: PushAlert, lang: Lang): { title: string; body: string } {
  const t = T[lang] ?? T.en;
  const v: Record<string, string | number> = { ref: a.ref };
  const refund = (paise: number) => (paise > 0 ? fill(t.refund, { amount: formatINR(paise) }) : t.noRefund);
  const lines = (l: string[]) => l.map((x) => x.replace(/^Passenger (\d+)/, (_, n: string) => fill(t.passenger, { n })).replace(/\bconfirmed\b/, t.confirmed).replace(/\bberth\b/, t.berth)).join("\n");
  if (a.kind === "moved") v.lines = lines(a.changes);
  else if (a.kind === "chart") v.lines = lines(a.finals);
  else if (a.kind === "dropped" || a.kind === "cancelled") v.refund = refund(a.refundPaise);
  else if (a.kind === "otherTrain") Object.assign(v, { train: a.train, from: a.from, date: formatDateIST(a.date, lang), time: a.time });
  else if (a.kind === "runCancelled") Object.assign(v, { service: a.service, date: formatDateIST(a.date, lang), next: a.claim ? t.claim : t.support });
  else if (a.kind === "delay") Object.assign(v, { service: a.service, at: a.at, time: a.time, late: a.minutes >= 60 && a.minutes % 60 ? fill(t.hm, { h: Math.floor(a.minutes / 60), m: a.minutes % 60 }) : fill(a.minutes >= 60 ? t.hm.replace(/ \{m\}.*/, "") : t.m, { h: Math.floor(a.minutes / 60), m: a.minutes }) });
  else if (a.kind === "onTime") v.service = a.service;
  else if (a.kind === "meal") v.station = a.station;
  const [title, body] = t[a.kind];
  return { title: fill(title, v), body: fill(body, v) };
}
