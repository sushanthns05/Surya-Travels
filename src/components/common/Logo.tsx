import { Link } from "react-router";
import { clsx } from "clsx";

/** Original Surya Travels mark: a rising sun over a road/rail line. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={clsx("shrink-0", className)} aria-hidden>
      <rect width="64" height="64" rx="14" fill="#142B4A" />
      <circle cx="32" cy="36" r="11" fill="#F59E0B" />
      <g stroke="#F59E0B" strokeWidth="3.5" strokeLinecap="round">
        <path d="M32 13v6" />
        <path d="M15.5 20l4.2 4.2" />
        <path d="M48.5 20l-4.2 4.2" />
        <path d="M10 36h6" />
        <path d="M48 36h6" />
      </g>
      <path d="M10 47h44" stroke="#fff" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

export function Logo({ light = false, className, compactTagline = false }: { light?: boolean; className?: string; compactTagline?: boolean }) {
  return (
    <Link to="/" className={clsx("flex shrink-0 items-center gap-2.5 whitespace-nowrap", className)} aria-label="Surya Travels home">
      <LogoMark className="size-9" />
      <span className={clsx("leading-none", compactTagline && "max-[339px]:hidden")}>
        <span className={clsx("block text-[1.05rem] font-extrabold tracking-wide", light ? "text-white" : "text-navy-900")}>SURYA TRAVELS</span>
        <span className={clsx("mt-0.5 block text-[0.68rem] font-medium", light ? "text-white/70" : "text-muted", compactTagline && "max-sm:hidden")}>Your Journey. Our Responsibility.</span>
      </span>
    </Link>
  );
}
