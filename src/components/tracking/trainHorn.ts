/**
 * The train's horn on the tracking page: when it is blown, and its sound. The sound is made here from tones (an air
 * horn is a chord of three trumpets), so there is no recording to load.
 */
import { useCallback, useEffect, useRef, useState } from "react";

/** The horn sounds this long before the train moves off, and stops as it does. */
export const DEPARTURE_HORN_MS = 7000;
/** Short blasts on the way are at least this far apart. */
const QUIET_MS = 20_000;
/** How far ahead (km) it is blown for each thing on the line, and for how long. */
const ON_THE_WAY = {
  CROSSING: { ahead: 0.6, ms: 3000 },
  TUNNEL: { ahead: 0.4, ms: 2000 },
  STATION: { ahead: 0.5, ms: 3000 },
} as const;

export interface HornPlace {
  kind: keyof typeof ON_THE_WAY;
  km: number;
  /** What it is, as in "Horn for the level crossing". */
  name: string;
}
export interface Horn {
  id: string;
  text: string;
  /** When it stops (epoch ms). */
  until: number;
}

/** The place ahead the horn is blown for at this moment, if any. */
export function hornPlaceAhead(places: readonly HornPlace[], km: number, speedKmh: number): HornPlace | null {
  if (speedKmh < 15) return null;
  return places.filter((p) => p.km > km && p.km - km <= ON_THE_WAY[p.kind].ahead).sort((a, b) => a.km - b.km)[0] ?? null;
}

/** Builds one blast on `ctx`, from `start` (seconds) for `seconds`; returns a function that ends it early. */
export function buildBlast(ctx: BaseAudioContext, start: number, seconds: number): () => void {
  const end = start + seconds;
  const out = ctx.createGain();
  out.gain.setValueAtTime(0, start);
  out.gain.linearRampToValueAtTime(1, start + 0.14);
  out.gain.setValueAtTime(1, end);
  out.gain.exponentialRampToValueAtTime(0.001, end + 0.45);
  const tone = ctx.createBiquadFilter();
  tone.type = "lowpass";
  tone.frequency.setValueAtTime(700, start);
  tone.frequency.linearRampToValueAtTime(2600, start + 0.22);
  const body = ctx.createBiquadFilter();
  body.type = "peaking";
  body.frequency.value = 850;
  body.Q.value = 0.9;
  body.gain.value = 7;
  const limit = ctx.createDynamicsCompressor();
  limit.threshold.value = -14;
  limit.knee.value = 6;
  limit.ratio.value = 14;
  limit.attack.value = 0.004;
  const loud = ctx.createGain();
  loud.gain.value = 1.08;
  // The echo of open country.
  const echo = ctx.createDelay(1);
  echo.delayTime.value = 0.31;
  const again = ctx.createGain();
  again.gain.value = 0.2;
  tone.connect(body).connect(out);
  out.connect(limit);
  out.connect(echo);
  echo.connect(again).connect(echo);
  again.connect(limit);
  limit.connect(loud).connect(ctx.destination);
  const sources: (OscillatorNode | AudioBufferSourceNode)[] = [];
  for (const hz of [311.1, 370, 466.2])
    for (const cents of [-5, 5]) {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.detune.value = cents;
      // The note rises as the air comes up, and sags as it goes.
      o.frequency.setValueAtTime(hz * 0.93, start);
      o.frequency.exponentialRampToValueAtTime(hz, start + 0.2);
      o.frequency.setValueAtTime(hz, end);
      o.frequency.exponentialRampToValueAtTime(hz * 0.95, end + 0.45);
      const g = ctx.createGain();
      g.gain.value = 0.16;
      o.connect(g).connect(tone);
      sources.push(o);
    }
  // The rush of air.
  const air = ctx.createBufferSource();
  const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  air.buffer = noise;
  air.loop = true;
  const hiss = ctx.createGain();
  hiss.gain.value = 0.035;
  air.connect(hiss).connect(tone);
  sources.push(air);
  for (const s of sources) {
    s.start(start);
    s.stop(end + 0.5);
  }
  return () => {
    const t = ctx.currentTime;
    if (t >= end) return;
    out.gain.cancelScheduledValues(t);
    out.gain.setTargetAtTime(0, t, 0.08);
    for (const s of sources) s.stop(t + 0.5);
  };
}

const KEY = "surya-train-horn";
/** Whether this browser lets the page make sound yet: only after the first tap or key press on it. */
let audio: AudioContext | null = null;
function openAudio(): AudioContext | null {
  if (typeof window === "undefined" || typeof window.AudioContext === "undefined") return null;
  audio ??= new AudioContext();
  return audio;
}

/**
 * Blows the horn for a train being watched. `movesAt` is when a standing train moves off; `places` are what it blows
 * for on the way. The horn is shown (`horn`) whether or not its sound is on.
 */
export function useTrainHorn({ movesAt, from, km, speed, places }: { movesAt: number | null; from: string; km: number | null; speed: number | null; places: readonly HornPlace[] }) {
  const [horn, setHorn] = useState<Horn | null>(null);
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(KEY) !== "off";
    } catch {
      return true;
    }
  });
  const [allowed, setAllowed] = useState(false);
  const onRef = useRef(on);
  onRef.current = on;
  /** When a tap first let the page make sound: that tap on the horn button must not also turn the horn off. */
  const unlockedAt = useRef(0);
  const silence = useRef<() => void>(() => undefined);
  const hornRef = useRef<Horn | null>(null);
  hornRef.current = horn;

  const sound = useCallback((until: number) => {
    silence.current();
    silence.current = () => undefined;
    if (!onRef.current || document.visibilityState === "hidden") return;
    const ctx = openAudio();
    if (!ctx) return;
    const blast = () => {
      const left = (until - Date.now()) / 1000;
      if (left > 0.3 && onRef.current && ctx.state === "running") silence.current = buildBlast(ctx, ctx.currentTime + 0.02, left);
    };
    if (ctx.state === "running") blast();
    else void ctx.resume().then(blast, () => undefined);
  }, []);
  const blow = useCallback((h: Horn) => {
    setHorn(h);
    sound(h.until);
  }, [sound]);

  // The first tap anywhere on the page lets it make sound; a horn already being blown is then heard.
  useEffect(() => {
    const unlock = () => {
      const ctx = openAudio();
      if (!ctx) return;
      unlockedAt.current ||= Date.now();
      void ctx.resume().then(() => {
        setAllowed(ctx.state === "running");
        for (const e of ["pointerdown", "keydown"]) window.removeEventListener(e, unlock);
        if (hornRef.current && hornRef.current.until - Date.now() > 500) sound(hornRef.current.until);
      }, () => undefined);
    };
    if (audio?.state === "running") setAllowed(true);
    // Came here by a tap on another page of the site: sound is allowed already.
    else if (navigator.userActivation?.hasBeenActive) {
      void openAudio()?.resume().then(() => setAllowed(true), () => undefined);
    } else for (const e of ["pointerdown", "keydown"]) window.addEventListener(e, unlock);
    return () => {
      for (const e of ["pointerdown", "keydown"]) window.removeEventListener(e, unlock);
      silence.current();
    };
  }, [sound]);

  // Before moving off: seven seconds, ending as the train starts.
  useEffect(() => {
    if (movesAt === null) return;
    const wait = movesAt - DEPARTURE_HORN_MS - Date.now();
    if (movesAt - Date.now() < 400 || wait > 3_600_000) return;
    let blown = false;
    const id = setTimeout(() => {
      blown = true;
      blow({ id: `go-${movesAt}`, text: from, until: movesAt });
    }, Math.max(0, wait));
    return () => {
      clearTimeout(id);
      // Held after all: the horn stops too.
      if (blown && movesAt - Date.now() > 1000) {
        silence.current();
        setHorn(null);
      }
    };
  }, [movesAt, from, blow]);

  // On the way: once for each place, with some quiet in between.
  const last = useRef({ id: "", at: 0 });
  const place = movesAt === null && km !== null && speed !== null ? hornPlaceAhead(places, km, speed) : null;
  const placeId = place ? `${place.kind}-${place.km}` : "";
  const placeText = place ? `Horn for ${place.name}` : "";
  const placeMs = place ? ON_THE_WAY[place.kind].ms : 0;
  useEffect(() => {
    if (!placeId || placeId === last.current.id) return;
    const now = Date.now();
    if (now - last.current.at < QUIET_MS) return;
    last.current = { id: placeId, at: now };
    blow({ id: placeId, text: placeText, until: now + placeMs });
  }, [placeId, placeText, placeMs, blow]);

  useEffect(() => {
    if (!horn) return;
    const id = setTimeout(() => setHorn((h) => (h?.id === horn.id ? null : h)), Math.max(0, horn.until - Date.now()));
    return () => clearTimeout(id);
  }, [horn]);

  const toggle = useCallback(() => {
    const next = !onRef.current || Date.now() - unlockedAt.current < 1000;
    onRef.current = next;
    setOn(next);
    try {
      localStorage.setItem(KEY, next ? "on" : "off");
    } catch {
      /* not remembered */
    }
    if (!next) silence.current();
    // Turned on: the horn being blown now, or a short blast to hear that it works.
    else sound(hornRef.current?.until ?? Date.now() + 1300);
  }, [sound]);

  return { horn, on, allowed, toggle };
}
