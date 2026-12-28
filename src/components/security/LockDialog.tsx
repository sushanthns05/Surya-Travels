import { useEffect, type ReactNode, type Ref } from "react";
import { clsx } from "clsx";
import { X } from "lucide-react";
import { tr } from "@/i18n";
import { LockIcon } from "./lockParts";

/** The popup used for PINs and passwords. Without `onClose` it stays until it is finished. */
export function LockDialog({ title, titleId, open, onClose, boxRef, children }: {
  title: string; titleId: string; open: boolean; onClose?: () => void; boxRef?: Ref<HTMLDivElement>; children: ReactNode;
}) {
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; before?.focus?.(); };
  }, []);
  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="lock-backdrop fixed inset-0 z-[300] flex items-end justify-center bg-navy-950/70 backdrop-blur-[3px] sm:items-center sm:p-4"
      onMouseDown={(e) => onClose && e.target === e.currentTarget && onClose()}>
      <div ref={boxRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId}
        className="lock-pop relative max-h-full w-full overflow-y-auto rounded-t-3xl bg-white shadow-[0_30px_70px_-25px_rgba(12,26,46,0.9)] outline-none sm:max-w-md sm:rounded-3xl">
        <div className="install-sky relative h-24 overflow-hidden">
          <div className="sunrise-stars absolute inset-0 opacity-80" aria-hidden />
          <span className="sun-glow absolute -bottom-10 left-1/2 size-28 -translate-x-1/2 rounded-full bg-sun-400/50 blur-2xl" aria-hidden />
          {onClose && (
            <button type="button" onClick={onClose} aria-label={tr("Close dialog")}
              className="absolute top-3 right-3 rounded-full p-1.5 text-white/80 transition-colors hover:bg-white/15 hover:text-white">
              <X className="size-5" />
            </button>
          )}
        </div>
        <span className={clsx("install-glow relative mx-auto -mt-9 grid size-[4.5rem] place-items-center rounded-2xl shadow-lg ring-4 ring-white transition-colors duration-500",
          open ? "bg-linear-to-br from-green-400 to-green-600 text-white" : "bg-linear-to-br from-sun-400 to-dawn-500 text-navy-950")}>
          <LockIcon open={open} className="size-9" />
        </span>
        <div className="space-y-5 px-5 pt-4 pb-6 text-center sm:px-7">
          <h2 id={titleId} className="mb-1 text-xl font-bold">{title}</h2>
          {children}
        </div>
      </div>
    </div>
  );
}
