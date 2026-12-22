import { useState } from "react";
import { clsx } from "clsx";
import { Languages } from "lucide-react";
import { getLang, setLang, tr, useLang } from "@/i18n";
import { refreshPush } from "@/services/push";
import { LANG_NAMES, LANGS, type Lang } from "@shared";

/** Every language is named in its own script, so it can be found without knowing the current one. */
export function LanguageSwitch({ className }: { className?: string }) {
  const lang = useLang();
  const [busy, setBusy] = useState(false);
  const choose = async (next: Lang) => {
    if (next === getLang()) return;
    setBusy(true);
    try {
      await setLang(next);
      void refreshPush(); // alerts follow the language of the app
    } catch {
      window.alert(tr("The language could not be loaded. Check your connection and try again."));
    } finally {
      setBusy(false);
    }
  };
  return (
    <label className={clsx("relative inline-flex items-center", className)}>
      <span className="sr-only">Language / भाषा / ಭಾಷೆ</span>
      <Languages className="pointer-events-none absolute left-2.5 size-4 text-muted sm:left-2" aria-hidden />
      <select value={lang} disabled={busy} onChange={(e) => void choose(e.target.value as Lang)} className="h-9 rounded-lg border border-line bg-white text-sm font-medium text-ink max-sm:w-9 max-sm:appearance-none max-sm:text-transparent sm:pl-7 sm:pr-1">
        {LANGS.map((l) => <option key={l} value={l} lang={l} className="text-ink">{LANG_NAMES[l]}</option>)}
      </select>
    </label>
  );
}
