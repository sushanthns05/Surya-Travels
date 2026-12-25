import { mark } from "@/i18n";
import { db, doc, getDoc } from "@/services/store";

export interface AboutLeader { name: string; role: string; /** "" none, "founder" the picture that comes with the site, or an uploaded picture. */ photo: string }
export interface AboutContent {
  tagline: string;
  intro: string;
  vision: string;
  mission: string;
  commitment: string;
  story: { when: string; title: string; text: string }[];
  /** The first one is shown largest. */
  leaders: AboutLeader[];
  services: { trains: string; buses: string; flights: string; tracking: string; language: string; help: string };
  company: { label: string; value: string }[];
}

/** What the About page says until an administrator changes it. These sentences also have Hindi and Kannada. */
export const STANDARD_ABOUT: AboutContent = {
  tagline: mark("Your Journey. Our Responsibility."),
  intro: mark("Surya Travels runs its own trains, buses and flights, and is part of the Surya Group of Industries. You book, travel and get help in one place."),
  vision: mark("To connect every part of India, and India with the world, through journeys that are comfortable, affordable and on time."),
  mission: mark("To run our own trains, buses and flights with honest prices, clear information and live tracking, and to put things right quickly when plans change."),
  commitment: mark("We want travel to be convenient, accessible and dependable. We keep improving how you book, the quality of our service, passenger support and our technology."),
  story: [
    { when: mark("2018"), title: mark("The idea"), text: mark("Surya Travels was planned as one company that runs its own trains, buses and flights.") },
    { when: mark("2019"), title: mark("Approved and founded"), text: mark("The plan was approved, and Surya Travels was founded.") },
    { when: mark("2019 to 2025"), title: mark("Building"), text: mark("Railway tracks, bus stations and airports were built, along with the trains, buses and aircraft.") },
    { when: mark("Up to 15 November 2026"), title: mark("Planning and testing"), text: mark("Routes were planned and the services were tested before the launch.") },
    { when: mark("19 December 2026"), title: mark("Launch"), text: mark("Surya Travels was launched and began running.") },
  ],
  leaders: [
    { name: "Sushanth N S", role: mark("Founder and CEO, Surya Group of Industries"), photo: "founder" },
    { name: "Vikas D K", role: mark("Vice Chairman, Surya Group"), photo: "" },
    { name: "Yashas Gowda H R", role: mark("President, Surya Travels"), photo: "" },
    { name: "Yashwanth S B", role: mark("Vice President, Surya Travels"), photo: "" },
  ],
  services: {
    trains: mark("978 routes across India with a daily train each way, and a train every 2 hours on six busy routes."),
    buses: mark("AC, non-AC, sleeper and seater buses. You choose your exact seat."),
    flights: mark("Surya's own flights in India and abroad, from 25 December 2026."),
    tracking: mark("See where your train or bus is, when it arrives and why it is late."),
    language: mark("The website works in English, Hindi and Kannada."),
    help: mark("Our support team answers 24×7 by phone and email."),
  },
  company: [
    { label: mark("Business name"), value: "Surya Travels" },
    { label: mark("Founded"), value: "2019" },
    { label: mark("Registered office"), value: mark("Kalyan Nagar, Bengaluru, Karnataka") },
    { label: mark("Website"), value: "https://suryatravels.web.app" },
  ],
};

/** Puts the standard text wherever nothing is saved. */
export function withStandard(saved: Partial<AboutContent> | null | undefined): AboutContent {
  const s = saved ?? {};
  const d = STANDARD_ABOUT;
  const text = (v: string | undefined, standard: string) => (v?.trim() ? v : standard);
  return {
    tagline: text(s.tagline, d.tagline),
    intro: text(s.intro, d.intro),
    vision: text(s.vision, d.vision),
    mission: text(s.mission, d.mission),
    commitment: text(s.commitment, d.commitment),
    story: s.story?.length ? s.story : d.story,
    leaders: s.leaders?.length ? s.leaders : d.leaders,
    services: Object.fromEntries(Object.entries(d.services).map(([k, v]) => [k, text(s.services?.[k as keyof AboutContent["services"]], v)])) as AboutContent["services"],
    company: s.company ?? d.company,
  };
}

/** Up to two capitals for someone without a photo: "Vikas D K" is VD. */
export const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("");

export async function getAbout(): Promise<AboutContent> {
  const s = await getDoc(doc(db, "appSettings", "about"));
  return withStandard(s.exists() ? (s.data() as Partial<AboutContent>) : null);
}
