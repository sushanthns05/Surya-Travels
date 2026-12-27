import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router";
import { Download, RefreshCw, Sparkles, Sunrise } from "lucide-react";
import { Alert, Button, Modal } from "@/components/common/ui";
import { APP_VERSION, checkForUpdate, downloadUpdate, installUpdate, isBusyPage, later, showUpdateDialog, useUpdate, type UpdateState } from "@/app/update";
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
function Progress({ u }: { u: UpdateState }) {
  if (u.phase !== "downloading") return null;
  const now = Math.floor(u.progress * 100);
  return (
    <div className="space-y-1">
      <div role="progressbar" aria-label={tr("Download progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={now} aria-valuetext={u.bytesTotal ? downloadLine(u) : undefined} className="h-1.5 w-full overflow-hidden rounded-full bg-navy-900/10">
        <div className="h-full rounded-full bg-royal-600 transition-[width]" style={{ width: `${now}%` }} />
      </div>
      {u.bytesTotal > 0 && <p className="text-xs tabular-nums text-muted">{downloadLine(u)}</p>}
    </div>
  );
}

const STEPS = [mark("Checking the downloaded files"), mark("Installing the new version"), mark("Restarting Surya Travels")];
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
  return (
    <div className="fixed inset-0 z-[200] grid place-items-center bg-navy-950/90 p-4 backdrop-blur-sm">
      <div ref={box} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="installing-title" aria-describedby="installing-step" aria-busy="true" className="card w-full max-w-md space-y-5 rounded-2xl p-6 text-center outline-none">
        <span className="mx-auto grid size-14 place-items-center rounded-full bg-sun-50 text-sun-600" aria-hidden><Sunrise className="size-7" /></span>
        <div>
          <h2 id="installing-title" className="text-xl font-bold">{title(u)}</h2>
          <p id="installing-step" className="mt-1 text-sm text-muted" role="status">{say(STEPS[u.step] ?? STEPS[0]!)}</p>
        </div>
        <div className="space-y-1.5">
          <div role="progressbar" aria-label={tr("Installation progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={now} className="h-2.5 w-full overflow-hidden rounded-full bg-navy-900/10">
            <div className="h-full rounded-full bg-linear-to-r from-sun-400 via-sun-500 to-dawn-500 transition-[width] duration-200 motion-reduce:transition-none" style={{ width: `${now}%` }} />
          </div>
          <p className="text-sm font-semibold tabular-nums text-navy-900">{now}%</p>
        </div>
        <ol className="space-y-1.5 text-left text-sm">
          {STEPS.map((s, i) => (
            <li key={s} className={i < u.step ? "text-green-700" : i === u.step ? "font-semibold text-navy-900" : "text-muted"}>
              <span aria-hidden>{i < u.step ? "✓" : i === u.step ? "●" : "○"}</span> {say(s)}
            </li>
          ))}
        </ol>
        <p className="text-xs text-muted">{tr("Please keep this page open. Surya Travels restarts by itself when the update is installed.")}</p>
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
        <section aria-label={tr("App update")} className="no-print border-b border-royal-600/20 bg-royal-50 text-sm text-navy-900">
          <div className="container-page flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5">
            <Sparkles className="size-4 shrink-0 text-royal-600 max-sm:hidden" aria-hidden />
            <div className="min-w-0 flex-1 basis-64 space-y-1">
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
