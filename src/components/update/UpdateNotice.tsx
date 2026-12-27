import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router";
import { CheckCircle2, Circle, Download, Loader2, RefreshCw, Sparkles, Sunrise } from "lucide-react";
import { Alert, Button, Modal } from "@/components/common/ui";
import { APP_VERSION, checkForUpdate, downloadUpdate, installUpdate, isBusyPage, isMajorUpdate, later, showUpdateDialog, useUpdate, type UpdateState } from "@/app/update";
import { isNativeApp } from "@/native/platform";
import { getLang, mark, say, tr, useLang } from "@/i18n";

const notesOf = (u: UpdateState) => u.info?.notes[getLang()] ?? u.info?.notes.en ?? [];

function title(u: UpdateState): string {
  if (u.phase === "downloading") return tr("Downloading version {0}: {1}%", u.version!, Math.floor(u.progress * 100));
  if (u.phase === "installing") return tr("Installing version {0}", u.version!);
  if (u.phase === "failed") return tr("Version {0} could not be downloaded", u.version!);
  return tr("Version {0} is available", u.version!);
}
function Notes({ u }: { u: UpdateState }) {
  const notes = notesOf(u);
  return notes.length ? <ul className="list-disc space-y-0.5 pl-5">{notes.map((n) => <li key={n}>{n}</li>)}</ul> : null;
}
const MB = 1024 * 1024;
const mb = (bytes: number) => (bytes / MB).toFixed(1);
const rate = (perSecond: number) => (perSecond >= MB ? tr("{0} MB/s", (perSecond / MB).toFixed(1)) : tr("{0} KB/s", Math.max(1, Math.round(perSecond / 1024))));
const left = (seconds: number) => (seconds < 60 ? tr("About {0} s left", Math.max(1, Math.ceil(seconds))) : tr("About {0} min left", Math.ceil(seconds / 60)));
/** "3.2 MB of 8.4 MB · 1.1 MB/s · About 5 s left". Speed and time appear once they are known. */
export function downloadLine(u: Pick<UpdateState, "bytes" | "bytesTotal" | "speed">): string {
  const parts = [tr("{0} MB of {1} MB", mb(u.bytes), mb(u.bytesTotal))];
  if (u.speed > 0 && u.bytes < u.bytesTotal) parts.push(rate(u.speed), left((u.bytesTotal - u.bytes) / u.speed));
  return parts.join(" · ");
}
/**
 * A circle that fills clockwise in the sunrise colours, with the percentage in the middle. `dark` is for the navy
 * install screen. The ring is the progressbar for screen readers; what is inside it is only for the eye.
 */
export function ProgressRing({ value, size, stroke, label, valuetext, dark, children }: {
  value: number; size: number; stroke: number; label: string; valuetext?: string; dark?: boolean; children?: ReactNode;
}) {
  const id = "ring-" + useId().replace(/[^\w-]/g, "");
  const now = Math.max(0, Math.min(100, Math.floor(value)));
  const r = (size - stroke) / 2;
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={now} aria-valuetext={valuetext}
      className="relative grid shrink-0 place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="absolute inset-0 -rotate-90" aria-hidden>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#fbbf24" />
            <stop offset="55%" stopColor="#f59e0b" />
            <stop offset="100%" stopColor="#f97316" />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className={dark ? "stroke-white/15" : "stroke-navy-900/10"} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} stroke={`url(#${id})`} strokeLinecap="round"
          pathLength={100} strokeDasharray="100" strokeDashoffset={100 - now} opacity={now > 0 ? 1 : 0}
          className="transition-[stroke-dashoffset] duration-300 ease-out motion-reduce:transition-none" />
      </svg>
      <div className="relative text-center leading-none" aria-hidden>{children ?? <span className="text-xs font-bold tabular-nums">{now}%</span>}</div>
    </div>
  );
}
function Progress({ u }: { u: UpdateState }) {
  if (u.phase !== "downloading") return null;
  const line = u.bytesTotal ? downloadLine(u) : undefined;
  return (
    <div className="flex w-fit max-w-full items-center gap-3 rounded-xl bg-white/80 p-2 pr-4 ring-1 ring-sun-500/25">
      <ProgressRing value={u.progress * 100} size={52} stroke={5} label={tr("Download progress")} valuetext={line} />
      {line && <p className="text-xs tabular-nums text-navy-800">{line}</p>}
    </div>
  );
}

const STEPS = [mark("Checking the downloaded files"), mark("Installing the new version"), mark("Restarting Surya Travels")];
function MajorBadge() {
  return <span className="inline-block rounded-full bg-linear-to-r from-dusk-700 to-navy-900 px-2 py-0.5 align-middle text-[0.7rem] font-bold uppercase tracking-wide text-white">{tr("Major update")}</span>;
}
/** Covers the whole page while the update is installed; the page restarts by itself at the end. */
function InstallScreen({ u }: { u: UpdateState }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; };
  }, []);
  const now = Math.floor(u.progress * 100);
  const step = Math.min(u.step, STEPS.length - 1);
  return (
    <div className="install-sky fixed inset-0 z-[200] grid place-items-center overflow-y-auto p-4">
      <div className="sunrise-stars pointer-events-none absolute inset-0 opacity-70" aria-hidden />
      <div ref={box} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="installing-title" aria-describedby="installing-step" aria-busy="true"
        className="relative w-full max-w-md space-y-5 rounded-3xl border border-white/15 bg-white/95 p-6 text-center shadow-[0_24px_60px_-20px_rgba(12,26,46,0.8)] outline-none sm:p-8">
        <div className="mx-auto w-fit rounded-full p-1 install-glow">
          <ProgressRing value={now} size={168} stroke={12} label={tr("Installation progress")}>
            <Sunrise className="mx-auto mb-1 size-7 text-sun-600" />
            <span className="block text-3xl font-bold tabular-nums text-navy-900">{now}%</span>
            <span className="mt-1 block text-xs font-medium text-muted">{tr("Step {0} of {1}", step + 1, STEPS.length)}</span>
          </ProgressRing>
        </div>
        <div>
          {isMajorUpdate(APP_VERSION, u.version!) && <div className="mb-1.5"><MajorBadge /></div>}
          <h2 id="installing-title" className="text-xl font-bold">{title(u)}</h2>
          <p id="installing-step" className="mt-1 text-sm text-muted" role="status">{say(STEPS[step]!)}</p>
        </div>
        <ol className="mx-auto w-fit space-y-2 text-left text-sm">
          {STEPS.map((s, i) => (
            <li key={s} className={`flex items-center gap-2 ${i < step ? "text-green-700" : i === step ? "font-semibold text-navy-900" : "text-muted"}`}>
              {i < step ? <CheckCircle2 className="size-4 shrink-0" aria-hidden />
                : i === step ? <Loader2 className="size-4 shrink-0 animate-spin text-sun-600 motion-reduce:animate-none" aria-hidden />
                : <Circle className="size-4 shrink-0" aria-hidden />}
              {say(s)}
            </li>
          ))}
        </ol>
        <p className="rounded-xl bg-sun-50 px-3 py-2 text-xs text-navy-800">{tr("Please keep this page open. Surya Travels restarts by itself when the update is installed.")}</p>
      </div>
    </div>
  );
}
/** The one thing the customer can do now. Nothing while the download runs. */
function Action({ u, size = "sm" }: { u: UpdateState; size?: "sm" | "md" }) {
  const [busy, setBusy] = useState(false);
  if (u.phase === "waiting") return <Button size={size} onClick={() => void downloadUpdate()} icon={<Download className="size-4" />}>{tr("Download update")}</Button>;
  if (u.phase === "failed") return <Button size={size} onClick={() => void downloadUpdate()} icon={<RefreshCw className="size-4" />}>{tr("Try again")}</Button>;
  if (u.phase !== "ready") return null;
  const run = () => { setBusy(true); void installUpdate().finally(() => setBusy(false)); };
  return <Button size={size} loading={busy} onClick={run} icon={<Download className="size-4" />}>{isNativeApp() ? tr("Download update") : tr("Install update")}</Button>;
}
function Hint({ u }: { u: UpdateState }) {
  const text =
    u.phase === "failed" ? tr("The version you have keeps working. Check your internet and try again.")
    : isNativeApp() ? tr("The download opens in your browser. Open the downloaded file, and Android installs it.")
    : u.phase === "waiting" ? tr("First download it, then install it. The version you have keeps working until you install.")
    : u.phase === "ready" ? tr("Downloaded. Install it to start using the new version.")
    : null;
  return text && <p className="text-xs text-muted">{text}</p>;
}

/** Slim strip above the page. Not shown while seats are held or a payment is being made; it appears afterwards. */
export function UpdateBanner() {
  useLang();
  const u = useUpdate();
  const { pathname } = useLocation();
  const busy = isBusyPage(pathname);
  const show = u.phase !== "current" && u.phase !== "installing" && !busy && (u.required || !u.hidden);
  return (
    <>
      {u.phase === "installing" && <InstallScreen u={u} />}
      {show && (
        <section aria-label={tr("App update")} className="update-strip no-print relative border-b border-sun-500/25 text-sm text-navy-900">
          <div className="container-page flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-linear-to-br from-sun-400 to-dawn-500 text-navy-950 shadow-[0_4px_12px_-4px_rgba(249,115,22,0.6)] max-sm:hidden" aria-hidden>
              <Sparkles className="size-4" />
            </span>
            <div className="min-w-0 flex-1 basis-64 space-y-1">
              {u.version && isMajorUpdate(APP_VERSION, u.version) && <div><MajorBadge /></div>}
              <p className="font-semibold" role="status">{title(u)}</p>
              {u.required && <p className="font-medium text-red-700">{tr("This update is needed. New bookings are paused until you install it.")}</p>}
              <Notes u={u} />
              <Hint u={u} />
              <Progress u={u} />
            </div>
            <div className="flex shrink-0 gap-2">
              <Action u={u} />
              {!u.required && <Button size="sm" variant="outline" onClick={later}>{tr("Later")}</Button>}
            </div>
          </div>
        </section>
      )}
      <Modal open={u.dialog} onClose={() => showUpdateDialog(false)} title={tr("App version")}>
        <div className="space-y-3 text-sm">
          <p>{tr("You have version {0}.", <b>{APP_VERSION}</b>)}</p>
          {u.phase === "current" ? (
            u.checkFailed ? <Alert kind="warning">{tr("We could not check for updates. Check your internet and try again.")}</Alert>
              : u.checking || !u.info ? <p className="text-muted" role="status">{tr("Checking for updates…")}</p>
              : <Alert kind="success">{tr("You have the latest version.")}</Alert>
          ) : (
            <>
              <p className="font-semibold" role="status">{title(u)}</p>
              <Notes u={u} />
              <Hint u={u} />
              <Progress u={u} />
              {busy && <Alert kind="info">{tr("Finish or leave this booking first, then install the update.")}</Alert>}
            </>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {u.phase === "current" ? <Button size="sm" variant="outline" loading={u.checking} onClick={() => void checkForUpdate(true)} icon={<RefreshCw className="size-4" />}>{tr("Check for updates")}</Button> : !busy && <Action u={u} />}
          </div>
        </div>
      </Modal>
    </>
  );
}

/** In the menus and the footer, signed in or not. */
export function AppVersionButton({ className, icon, onClick, ...rest }: { className?: string; icon?: ReactNode; onClick?: () => void; role?: string }) {
  useLang();
  const { phase, version } = useUpdate();
  return (
    <button type="button" className={className} onClick={() => { onClick?.(); showUpdateDialog(true); }} {...rest}>
      {icon}
      <span>{phase === "current" ? tr("App version {0} · Check for updates", APP_VERSION) : tr("Update available: {0}", version!)}</span>
    </button>
  );
}

/**
 * Around the pages where a new booking starts. Only a customer who arrives there is stopped: whoever is already on the
 * page when a required update is published can finish. Payment for a booking already made is never stopped.
 */
export function NeedsLatest({ children }: { children: ReactNode }) {
  useLang();
  const u = useUpdate();
  const { pathname } = useLocation();
  // Seats on a bus are held from the page before, which has this check itself.
  const [stopped] = useState(u.required && pathname !== "/checkout/bus");
  if (!stopped || !u.required) return children;
  return (
    <div className="container-page py-10">
      <div className="card mx-auto max-w-lg space-y-4 p-6 text-sm">
        <h1 className="text-xl font-bold">{tr("Update needed to book")}</h1>
        <p>{tr("This update is needed. New bookings are paused until you install it.")} {tr("Your bookings and payments are not affected.")}</p>
        {u.phase === "current" ? (
          <>
            {u.checkFailed && <Alert kind="warning">{tr("We could not check for updates. Check your internet and try again.")}</Alert>}
            <Button loading={u.checking} onClick={() => void checkForUpdate(true)} icon={<RefreshCw className="size-4" />}>{tr("Check for updates")}</Button>
          </>
        ) : (
          <>
            <p className="font-semibold" role="status">{title(u)}</p>
            <Notes u={u} />
            <Hint u={u} />
            <Progress u={u} />
            <Action u={u} size="md" />
          </>
        )}
      </div>
    </div>
  );
}
