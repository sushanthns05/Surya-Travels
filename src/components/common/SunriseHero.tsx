import { useId, type ReactNode } from "react";

export type HeroScene = "train" | "bus" | "plane";

/**
 * The "sunrise journey" banner: a dawn sky over hills, with a train, bus or plane, and the heading on the dark part
 * of the sky so it stays readable. Anything passed as children (the search card) overlaps the foot of the banner.
 * The artwork is inline SVG and is hidden from screen readers; its motion stops for prefers-reduced-motion.
 */
export function SunriseHero({ eyebrow, title, subtitle, scene, children }: { eyebrow?: ReactNode; title: ReactNode; subtitle?: ReactNode; scene: HeroScene; children?: ReactNode }) {
  return (
    <div className="sunrise-hero relative">
      <section className="sunrise-sky relative overflow-hidden text-white">
        <div className="sunrise-stars pointer-events-none absolute inset-x-0 top-0 h-1/2 opacity-70" aria-hidden />
        <Sun />
        <Clouds />
        <Landscape scene={scene} />
        <div className="sunrise-ground absolute inset-x-0 bottom-0 bg-navy-950" aria-hidden />
        <div className="sunrise-copy container-page relative pt-10 sm:pt-14">
          <div className="max-w-2xl">
            {eyebrow && (
              <p className="mb-3 inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-white ring-1 ring-white/15 backdrop-blur-sm">
                <span className="size-1.5 rounded-full bg-sun-400" aria-hidden />
                {eyebrow}
              </p>
            )}
            <h1 className="text-3xl font-bold leading-tight text-white sm:text-[2.6rem]">{title}</h1>
            {subtitle && <p className="mt-3 text-base text-white/90 sm:text-lg">{subtitle}</p>}
          </div>
        </div>
      </section>
      {children && <div className="sunrise-card container-page relative z-10">{children}</div>}
    </div>
  );
}

/** SVG ids must be unique on the page and plain enough for url(#id). */
const useSvgId = () => `sr${useId().replace(/[^a-zA-Z0-9]/g, "")}`;

function Sun() {
  const id = useSvgId();
  return (
    <div className="sunrise-sun sun-rise pointer-events-none absolute right-[6%] size-28 sm:size-36 lg:right-[8%] lg:size-64" aria-hidden>
      <svg viewBox="0 0 200 200" className="size-full overflow-visible">
        <defs>
          <radialGradient id={`${id}-core`}>
            <stop offset="0" stopColor="#fffbea" />
            <stop offset="0.45" stopColor="#fde68a" />
            <stop offset="0.8" stopColor="#fbbf24" />
            <stop offset="1" stopColor="#f59e0b" />
          </radialGradient>
          <radialGradient id={`${id}-halo`}>
            <stop offset="0.3" stopColor="#fbbf24" stopOpacity="0.55" />
            <stop offset="1" stopColor="#f97316" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle className="sun-glow" cx="100" cy="100" r="100" fill={`url(#${id}-halo)`} />
        <g className="sun-rays" opacity="0.4">
          {Array.from({ length: 12 }, (_, i) => (
            <path key={i} d="M100 6 L104.5 38 L95.5 38 Z" fill="#fde68a" transform={`rotate(${i * 30} 100 100)`} />
          ))}
        </g>
        <circle cx="100" cy="100" r="46" fill={`url(#${id}-core)`} />
      </svg>
    </div>
  );
}

function Clouds() {
  return (
    <svg className="cloud-drift sunrise-land pointer-events-none absolute inset-x-0 w-full opacity-60" viewBox="0 0 1440 160" preserveAspectRatio="xMidYMax slice" aria-hidden>
      <g fill="#fff7ed">
        <ellipse cx="1130" cy="62" rx="150" ry="5" opacity="0.35" />
        <ellipse cx="1210" cy="74" rx="95" ry="4" opacity="0.3" />
        <ellipse cx="260" cy="40" rx="120" ry="4" opacity="0.18" />
        <ellipse cx="380" cy="52" rx="70" ry="3" opacity="0.15" />
      </g>
    </svg>
  );
}

/** Hills in three layers, then the scene on the near ridge. The scene sits in the middle so phones still see it. */
function Landscape({ scene }: { scene: HeroScene }) {
  return (
    <svg className="sunrise-land pointer-events-none absolute inset-x-0 w-full" viewBox="0 0 1440 160" preserveAspectRatio="xMidYMax slice" aria-hidden>
      <path d="M0 96 C120 60 240 58 360 80 S600 112 720 84 S960 40 1080 70 S1320 100 1440 72 V160 H0 Z" fill="#4a1f6b" opacity="0.75" />
      <path d="M0 118 C160 92 300 96 440 110 S700 128 860 104 S1140 84 1280 102 S1400 112 1440 106 V160 H0 Z" fill="#1f2350" />
      <path d="M0 136 C240 128 480 130 720 133 S1200 128 1440 132 V160 H0 Z" fill="#0c1a2e" />
      {scene === "train" ? <TrainScene /> : scene === "bus" ? <BusScene /> : <PlaneScene />}
    </svg>
  );
}

const INK = "#0c1a2e";
const GLOW = "#fbbf24";

function TrainScene() {
  return (
    <>
      <line x1="0" y1="133" x2="1440" y2="133" stroke={GLOW} strokeOpacity="0.55" strokeWidth="1.5" />
      <g className="ride-across">
        {[0, 1, 2].map((c) => {
          const x = 540 + c * 98;
          return (
            <g key={c}>
              <rect x={x} y="96" width="92" height="32" rx="5" fill={INK} />
              {[0, 1, 2, 3, 4].map((w) => <rect key={w} x={x + 9 + w * 16} y="103" width="10" height="8" rx="1.5" fill={GLOW} opacity="0.9" />)}
              {[14, 26, 66, 78].map((wx) => <circle key={wx} cx={x + wx} cy="129" r="4" fill={INK} />)}
            </g>
          );
        })}
        <path d="M834 96 H906 Q928 96 936 112 L941 128 H834 Z" fill={INK} />
        <rect x="900" y="102" width="20" height="10" rx="2" fill={GLOW} opacity="0.95" />
        <circle cx="938" cy="120" r="2.5" fill="#fff7d6" />
        <path d="M940 120 L1010 112 L1010 128 Z" fill={GLOW} opacity="0.18" />
        <rect x="540" y="118" width="390" height="2" fill="#f97316" opacity="0.9" />
        {[850, 866, 900, 916].map((wx) => <circle key={wx} cx={wx} cy="129" r="4" fill={INK} />)}
      </g>
    </>
  );
}

function BusScene() {
  return (
    <>
      <rect x="0" y="130" width="1440" height="6" fill="#15233b" />
      <line x1="0" y1="133" x2="1440" y2="133" stroke={GLOW} strokeOpacity="0.6" strokeWidth="1.2" strokeDasharray="14 12" />
      {[430, 476, 1000, 1046].map((x, i) => (
        <g key={x} fill={INK}>
          <rect x={x - 2} y={i % 2 ? 106 : 100} width="4" height={i % 2 ? 26 : 32} />
          <circle cx={x} cy={i % 2 ? 102 : 94} r={i % 2 ? 11 : 14} />
        </g>
      ))}
      <g className="ride-across">
        <path d="M620 128 V98 Q620 90 628 90 H800 Q812 90 816 100 L822 116 V128 Z" fill={INK} />
        {[0, 1, 2, 3, 4, 5].map((w) => <rect key={w} x={632 + w * 25} y="97" width="19" height="12" rx="2" fill={GLOW} opacity="0.9" />)}
        <path d="M790 97 H802 Q808 97 811 103 L815 112 H790 Z" fill={GLOW} opacity="0.95" />
        <rect x="620" y="114" width="196" height="2" fill="#f97316" opacity="0.9" />
        <circle cx="820" cy="120" r="2.5" fill="#fff7d6" />
        <path d="M822 120 L890 113 L890 128 Z" fill={GLOW} opacity="0.18" />
        {[655, 785].map((cx) => (
          <g key={cx}>
            <circle cx={cx} cy="128" r="9" fill={INK} />
            <circle cx={cx} cy="128" r="4" fill="none" stroke={GLOW} strokeOpacity="0.6" strokeWidth="1.5" />
          </g>
        ))}
      </g>
    </>
  );
}

function PlaneScene() {
  return (
    <>
      {Array.from({ length: 29 }, (_, i) => <circle key={i} cx={300 + i * 30} cy="134" r="1.6" fill={GLOW} opacity={0.5 + (i % 3) * 0.2} />)}
      <g fill={INK}>
        <rect x="1004" y="88" width="12" height="44" />
        <path d="M994 74 H1026 L1022 90 H998 Z" />
        <rect x="1000" y="78" width="20" height="5" fill={GLOW} opacity="0.85" />
      </g>
      <path d="M330 120 C440 108 540 90 640 74" fill="none" stroke="#fff7ed" strokeOpacity="0.4" strokeWidth="2" strokeDasharray="6 8" strokeLinecap="round" />
      <g className="ride-across">
        <g transform="translate(636 66) rotate(-12) scale(1.05)" fill={INK}>
          <path d="M0 10 C0 4 8 2 20 2 H138 C150 2 160 7 162 10 C160 13 150 16 138 16 H20 C8 16 0 14 0 10 Z" />
          <path d="M70 9 H104 L66 46 H52 Z" />
          <path d="M78 7 H100 L74 -14 H64 Z" opacity="0.85" />
          <path d="M4 8 H16 L8 -16 H0 Z" />
          <path d="M6 12 H24 L10 24 H2 Z" />
          {[0, 1, 2, 3, 4, 5, 6].map((w) => <circle key={w} cx={40 + w * 12} cy="8" r="1.8" fill={GLOW} />)}
          <path d="M144 6 Q154 7 157 10 H144 Z" fill={GLOW} opacity="0.9" />
        </g>
      </g>
    </>
  );
}
