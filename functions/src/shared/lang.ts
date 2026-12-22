/** Languages of the app and of push alerts. */
export const LANGS = ["en", "hi", "kn"] as const;
export type Lang = (typeof LANGS)[number];
export const LANG_NAMES: Record<Lang, string> = { en: "English", hi: "हिन्दी", kn: "ಕನ್ನಡ" };
