/**
 * Hindi and Kannada. The English sentence is the key, so the code stays readable and a missing translation shows
 * English instead of a blank: tr("Board at {0} by {1}", <b>Mysuru</b>, "10:20"). Translations may put the numbered
 * parts in any order, or leave out one that only makes an English plural. A test checks that every key has both.
 *
 * Components that call tr() also call useLang(), so they show the new language as soon as it is chosen.
 */
import { createElement, Fragment, useSyncExternalStore, type ReactNode } from "react";
import { LANGS, setDateLanguage, type Lang } from "@shared";
import { PHRASES } from "./phrases";

type Dictionary = Record<string, string>;
const KEY = "surya-lang";
const load: Record<Exclude<Lang, "en">, () => Promise<{ default: Dictionary }>> = { hi: () => import("./hi"), kn: () => import("./kn") };

let lang: Lang = "en";
let words: Dictionary = {};
const listeners = new Set<() => void>();

export const getLang = (): Lang => lang;
export const useLang = (): Lang => useSyncExternalStore((f) => (listeners.add(f), () => listeners.delete(f)), getLang);

export async function setLang(next: Lang): Promise<void> {
  const loaded = next === "en" ? {} : (await load[next]()).default;
  words = loaded;
  lang = next;
  setDateLanguage(next);
  document.documentElement.lang = next === "en" ? "en-IN" : `${next}-IN`;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // Private windows may refuse; the language then lasts until the page is closed.
  }
  listeners.forEach((f) => f());
}

/** Uses the language chosen last time. Waits for its words, so the page never flashes in English first. */
export async function initLang(): Promise<void> {
  const saved = localStorage.getItem(KEY) as Lang | null;
  if (saved && saved !== "en" && LANGS.includes(saved)) await setLang(saved).catch(() => undefined);
}

/** Months and weekdays in the chosen language, with ordinary digits. */
export const dateLocale = (): string => (lang === "en" ? "en-IN" : `${lang}-IN-u-nu-latn`);

export function tr(text: string, ...parts: (string | number)[]): string;
export function tr(text: string, ...parts: ReactNode[]): ReactNode;
export function tr(text: string, ...parts: ReactNode[]): ReactNode {
  const sentence = words[text] ?? text;
  if (!parts.length) return sentence;
  const pieces: ReactNode[] = sentence.split(/\{(\d+)\}/).map((s, i) => (i % 2 ? parts[Number(s)] : s));
  return parts.every((p) => typeof p === "string" || typeof p === "number") ? pieces.join("") : createElement(Fragment, null, ...pieces);
}

/** Notes a sentence kept in a list or a state, which say() translates where it is shown. */
export const mark = <T extends string>(text: T): T => text;

let patterns: { text: string; test: RegExp }[] | null = null;

/**
 * Translates text that arrives complete: messages and labels from the server, and those noted with mark().
 * Sentences with changing parts are recognised by the templates in phrases.ts. Unknown text is shown as it is.
 */
export function say(message: string): string {
  if (lang === "en" || !message) return message;
  const text = message.replace(/ \[\d{3}\]$/, ""); // the local Functions emulator adds the status, e.g. " [404]"
  if (words[text]) return words[text];
  patterns ??= PHRASES.filter((p) => p.includes("{0}")).map((p) => ({ text: p, test: new RegExp(`^${p.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\d+\}/g, "(.+?)")}$`) }));
  for (const p of patterns) {
    const found = p.test.exec(text);
    if (found) return tr(p.text, ...found.slice(1).map((part) => (part === text ? part : say(part))));
  }
  return text;
}

/** "Daily", or weekdays such as "Mon, Wed, Fri". */
export const sayDays = (days: string): string => days.split(", ").map(say).join(", ");

/** "10 h 05 min". */
export const sayDuration = (minutes: number): string => tr("{0} h {1} min", Math.floor(minutes / 60), String(minutes % 60).padStart(2, "0"));
