/**
 * The train's horn on the tracking page: when it is blown, and its sound: one blast of a recorded train horn,
 * held for as long as needed and ending in the recording's own echo.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import hornUrl from "@/assets/train-horn.mp3";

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

/** Seconds into the recording: the blast begins; its steady part, which is repeated to hold it; its end and echo. */
const REC = { begin: 0.42, holdFrom: 1.6, holdTo: 6.15, end: 6.2, last: 7.5 } as const;
/** Seconds over which one piece of the recording blends into the next. */
const BLEND = 0.35;
const LET_GO = 0.12;

/** Plays one blast of `rec` on `ctx`, from `start` (seconds) for `seconds`; returns a function that ends it early. */
export function playBlast(ctx: BaseAudioContext, rec: AudioBuffer, start: number, seconds: number): () => void {
  const end = start + seconds;
  // Without the rumble of the engine under it, which only takes room from the horn.
  const horn = ctx.createBiquadFilter();
  horn.type = "highpass";
  horn.frequency.value = 260;
  const limit = ctx.createDynamicsCompressor();
  limit.threshold.value = -20;
  limit.knee.value = 6;
  limit.ratio.value = 12;
  limit.attack.value = 0.003;
  const loud = ctx.createGain();
  loud.gain.value = 1.32;
  horn.connect(limit).connect(loud).connect(ctx.destination);
  const sources: AudioBufferSourceNode[] = [];
  const piece = (at: number, from: number, length: number, fadeIn: number, fadeOut: number) => {
    const src = ctx.createBufferSource();
    src.buffer = rec;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(1, at + fadeIn);
    g.gain.setValueAtTime(1, at + length - fadeOut);
    g.gain.linearRampToValueAtTime(0, at + length);
    src.connect(g).connect(horn);
    src.start(at, from, length);
    sources.push(src);
  };
  let at = start;
  let from: number = REC.begin;
  let fadeIn = 0.01;
  for (;;) {
    const most = REC.holdTo - from;
    if (end - at <= most) {
      piece(at, from, Math.max(end - at, fadeIn + LET_GO), fadeIn, LET_GO);
      break;
    }
    // Longer than the recorded blast: carry on from its steady part.
    piece(at, from, most, fadeIn, BLEND);
    at += most - BLEND;
    from = REC.holdFrom;
    fadeIn = BLEND;
  }
  piece(end - LET_GO, REC.end, REC.last - REC.end, LET_GO, 0.3);
  return () => {
    const t = ctx.currentTime;
    loud.gain.cancelScheduledValues(t);
    loud.gain.setTargetAtTime(0, t, 0.08);
    for (const src of sources) src.stop(t + 0.5);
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

/** The recording, fetched once when the page may first make sound. */
let recording: Promise<AudioBuffer> | null = null;
function loadRecording(ctx: AudioContext): Promise<AudioBuffer> {
  recording ??= fetch(hornUrl)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`Horn sound: ${r.status}`))))
    .then((bytes) => ctx.decodeAudioData(bytes))
    .catch((e: unknown) => {
      recording = null;
      throw e;
    });
  return recording;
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
  /** The latest horn asked for: one still loading when a newer one starts is dropped. */
  const latest = useRef(0);
  const hornRef = useRef<Horn | null>(null);
  hornRef.current = horn;

  const hush = useCallback(() => {
    latest.current++;
    silence.current();
    silence.current = () => undefined;
  }, []);
  const sound = useCallback((until: number) => {
    hush();
    if (!onRef.current || document.visibilityState === "hidden") return;
    const ctx = openAudio();
    if (!ctx) return;
    const mine = latest.current;
    // Until the first tap on the page the browser keeps it silent; the tap starts it (below).
    void ctx.resume().catch(() => undefined);
    void loadRecording(ctx).then((rec) => {
      const left = (until - Date.now()) / 1000;
      if (mine === latest.current && left > 0.3 && ctx.state === "running") silence.current = playBlast(ctx, rec, ctx.currentTime + 0.02, left);
    }, () => undefined);
  }, [hush]);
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
      hush();
    };
  }, [sound, hush]);

  // Fetched ahead, so the horn is on time.
  useEffect(() => {
    if (allowed && on && audio) void loadRecording(audio).catch(() => undefined);
  }, [allowed, on]);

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
        hush();
        setHorn(null);
      }
    };
  }, [movesAt, from, blow, hush]);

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
    if (!next) hush();
    // Turned on: the horn being blown now, or a short blast to hear that it works.
    else sound(hornRef.current?.until ?? Date.now() + 1300);
  }, [sound, hush]);

  return { horn, on, allowed, toggle };
}
