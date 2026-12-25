import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ExternalLink, ImagePlus, Plus, Trash2 } from "lucide-react";
import { registrationProblem } from "@shared";
import founder from "@/assets/founder.jpg";
import { Alert, Button, Spinner, TextInput } from "@/components/common/ui";
import { adminApi, errorMessage } from "@/services/api";
import { getAbout, initials, STANDARD_ABOUT, type AboutContent } from "@/services/about";
import { useCanEdit } from "./AdminApp";

type Lists = "story" | "leaders" | "company";
const BLANK = { story: { when: "", title: "", text: "" }, leaders: { name: "", role: "", photo: "" }, company: { label: "", value: "" } };
const SERVICES: { key: keyof AboutContent["services"]; label: string }[] = [
  { key: "trains", label: "Trains" }, { key: "buses", label: "Buses" }, { key: "flights", label: "Flights" },
  { key: "tracking", label: "Live tracking" }, { key: "language", label: "Your language" }, { key: "help", label: "Help day and night" },
];

/** Cuts a photo to the page's portrait shape and makes it small enough to load quickly. */
async function smallPhoto(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error("This file could not be read as a photo. Choose a JPG, PNG or WebP photo.");
  const [w, h] = [400, 514];
  const scale = Math.max(w / bitmap.width, h / bitmap.height);
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [w, h];
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, w, h);
  // Faces are usually near the top, so a tall photo loses its bottom first.
  g.drawImage(bitmap, (w - bitmap.width * scale) / 2, (h - bitmap.height * scale) * 0.2, bitmap.width * scale, bitmap.height * scale);
  for (const quality of [0.85, 0.7, 0.5, 0.3]) {
    const url = canvas.toDataURL("image/jpeg", quality);
    if (url.length <= 110_000) return url;
  }
  throw new Error("This photo is too detailed to make small enough. Choose another one.");
}

/** What stops this from being saved, or null. */
export function aboutProblem(a: AboutContent): string | null {
  if (a.story.some((s) => !s.when.trim() || !s.title.trim())) return "Every step in the story needs a date and a heading.";
  if (a.leaders.some((l) => !l.name.trim() || !l.role.trim())) return "Every leader needs a name and a position.";
  if (a.company.some((c) => !c.label.trim() || !c.value.trim())) return "Every company detail needs a name and a value.";
  return registrationProblem(a.company);
}

export function AdminAbout() {
  const canEdit = useCanEdit();
  const [a, setA] = useState<AboutContent | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getAbout().then(setA, (e) => setLoadError(errorMessage(e)));
  }, []);
  // Never offer the standard text for saving when the saved text could not be read: saving would replace it.
  if (loadError) return <Alert kind="error">{loadError}</Alert>;
  if (!a) return <Spinner />;

  const change = (patch: Partial<AboutContent>) => { setMsg(null); setA({ ...a, ...patch }); };
  const list = <K extends Lists>(k: K) => {
    const rows = a[k] as AboutContent[K][number][];
    const put = (next: AboutContent[K][number][]) => change({ [k]: next } as unknown as Partial<AboutContent>);
    return {
      set: (i: number, patch: Partial<AboutContent[K][number]>) => put(rows.map((r, j) => (j === i ? { ...r, ...patch } : r))),
      add: () => put([...rows, BLANK[k] as AboutContent[K][number]]),
      remove: (i: number) => put(rows.filter((_, j) => j !== i)),
      up: (i: number) => put(rows.map((r, j) => (j === i - 1 ? rows[i]! : j === i ? rows[i - 1]! : r))),
      down: (i: number) => put(rows.map((r, j) => (j === i + 1 ? rows[i]! : j === i ? rows[i + 1]! : r))),
    };
  };
  const [story, leaders, company] = [list("story"), list("leaders"), list("company")];
  const save = async () => {
    const problem = aboutProblem(a);
    if (problem) return setMsg({ kind: "error", text: problem });
    setBusy(true); setMsg(null);
    try {
      await adminApi("updateAbout", { tagline: a.tagline, intro: a.intro, vision: a.vision, mission: a.mission, commitment: a.commitment, story: a.story, leaders: a.leaders, services: a.services, company: a.company });
      setMsg({ kind: "success", text: "About page saved. Customers see it now." });
    } catch (e) { setMsg({ kind: "error", text: errorMessage(e) }); } finally { setBusy(false); }
  };
  const area = (label: string, value: string, onChange: (v: string) => void, id: string, max: number) => (
    <div><label htmlFor={id} className="label">{label}</label><textarea id={id} className="input min-h-20" disabled={!canEdit} maxLength={max} value={value} onChange={(e) => onChange(e.target.value)} /></div>
  );
  const buttons = (l: { up: (i: number) => void; down: (i: number) => void; remove: (i: number) => void }, i: number, count: number, what: string, min: number) => canEdit && (
    <div className="flex shrink-0 gap-1">
      <Button size="sm" variant="ghost" aria-label={`Move ${what} up`} disabled={i === 0} onClick={() => l.up(i)}><ArrowUp className="size-4" /></Button>
      <Button size="sm" variant="ghost" aria-label={`Move ${what} down`} disabled={i === count - 1} onClick={() => l.down(i)}><ArrowDown className="size-4" /></Button>
      <Button size="sm" variant="ghost" aria-label={`Remove ${what}`} disabled={count <= min} onClick={() => l.remove(i)}><Trash2 className="size-4" /></Button>
    </div>
  );
  const add = (label: string, onClick: () => void, full: boolean) => canEdit && !full && <Button size="sm" variant="secondary" onClick={onClick}><Plus className="size-4" /> {label}</Button>;

  return (
    <div className="space-y-4">
      <Alert kind="info">An empty text box shows Surya's standard text. Text you change is shown exactly as you type it in every language, so it won't be translated to Hindi or Kannada.</Alert>
      <a className="inline-flex items-center gap-1 text-sm font-semibold text-royal-700 hover:underline" href="/about" target="_blank" rel="noreferrer">Open the About page <ExternalLink className="size-4" aria-hidden /></a>

      <section className="card space-y-3 p-4" aria-label="Main text">
        <h2 className="font-bold">Main text</h2>
        <TextInput label="Tagline" disabled={!canEdit} maxLength={120} value={a.tagline} onChange={(e) => change({ tagline: e.target.value })} />
        {area("Introduction", a.intro, (intro) => change({ intro }), "a-intro", 600)}
        {area("Vision", a.vision, (vision) => change({ vision }), "a-vision", 1000)}
        {area("Mission", a.mission, (mission) => change({ mission }), "a-mission", 1000)}
        {area("Our commitment", a.commitment, (commitment) => change({ commitment }), "a-commitment", 1500)}
      </section>

      <section className="card space-y-4 p-4" aria-label="Leadership">
        <h2 className="font-bold">Leadership</h2>
        <p className="text-sm text-muted">The first person is shown largest.</p>
        {a.leaders.map((l, i) => (
          <div key={i} className="flex flex-wrap items-start gap-3 border-t border-line pt-4">
            <Photo leader={l} disabled={!canEdit} onChange={(photo) => leaders.set(i, { photo })} onError={(text) => setMsg({ kind: "error", text })} />
            <div className="grid min-w-56 flex-1 gap-3 sm:grid-cols-2">
              <TextInput label="Name" id={`l-name-${i}`} disabled={!canEdit} maxLength={80} value={l.name} onChange={(e) => leaders.set(i, { name: e.target.value })} />
              <TextInput label="Position" id={`l-role-${i}`} disabled={!canEdit} maxLength={120} value={l.role} onChange={(e) => leaders.set(i, { role: e.target.value })} />
            </div>
            {buttons(leaders, i, a.leaders.length, l.name || "leader", 1)}
          </div>
        ))}
        {add("Add a leader", leaders.add, a.leaders.length >= 12)}
      </section>

      <section className="card space-y-4 p-4" aria-label="Our story">
        <h2 className="font-bold">Our story</h2>
        {a.story.map((s, i) => (
          <div key={i} className="flex flex-wrap items-start gap-3 border-t border-line pt-4">
            <div className="grid min-w-56 flex-1 gap-3 sm:grid-cols-2">
              <TextInput label="When" id={`s-when-${i}`} disabled={!canEdit} maxLength={60} value={s.when} onChange={(e) => story.set(i, { when: e.target.value })} />
              <TextInput label="Heading" id={`s-title-${i}`} disabled={!canEdit} maxLength={80} value={s.title} onChange={(e) => story.set(i, { title: e.target.value })} />
              <div className="sm:col-span-2">{area("What happened", s.text, (text) => story.set(i, { text }), `s-text-${i}`, 500)}</div>
            </div>
            {buttons(story, i, a.story.length, s.title || "step", 1)}
          </div>
        ))}
        {add("Add a step", story.add, a.story.length >= 15)}
      </section>

      <section className="card grid gap-3 p-4 sm:grid-cols-2" aria-label="What we run">
        <h2 className="font-bold sm:col-span-2">What we run</h2>
        {SERVICES.map((s) => <div key={s.key}>{area(s.label, a.services[s.key], (v) => change({ services: { ...a.services, [s.key]: v } }), `v-${s.key}`, 300)}</div>)}
      </section>

      <section className="card space-y-4 p-4" aria-label="Company details">
        <h2 className="font-bold">Company details</h2>
        <p className="text-sm text-muted">Copy registration numbers from the certificates. A number that can't be right is not saved. Phone and email come from the Contact &amp; policies tab.</p>
        {a.company.map((c, i) => (
          <div key={i} className="flex flex-wrap items-start gap-3">
            <div className="grid min-w-56 flex-1 gap-3 sm:grid-cols-2">
              <TextInput label="Detail" id={`c-label-${i}`} disabled={!canEdit} maxLength={60} value={c.label} onChange={(e) => company.set(i, { label: e.target.value })} />
              <TextInput label="Value" id={`c-value-${i}`} disabled={!canEdit} maxLength={200} value={c.value} onChange={(e) => company.set(i, { value: e.target.value })} />
            </div>
            {buttons(company, i, a.company.length, c.label || "detail", 0)}
          </div>
        ))}
        {add("Add a detail", company.add, a.company.length >= 15)}
      </section>

      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <Button loading={busy} onClick={save}>Save About page</Button>
          <Button variant="secondary" disabled={busy} onClick={() => { setA(STANDARD_ABOUT); setMsg({ kind: "success", text: "Standard text is back in the form. Press Save About page to use it." }); }}>Fill in the standard text</Button>
        </div>
      )}
    </div>
  );
}

function Photo({ leader, disabled, onChange, onError }: { leader: AboutContent["leaders"][number]; disabled: boolean; onChange: (photo: string) => void; onError: (text: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    try { onChange(await smallPhoto(file)); } catch (e) { onError(e instanceof Error ? e.message : "This photo could not be used."); }
  };
  const who = leader.name || "this leader";
  return (
    <div className="flex w-28 flex-col items-center gap-1 text-center">
      {leader.photo
        ? <img src={leader.photo === "founder" ? founder : leader.photo} alt={`Photo of ${who}`} className="h-28 w-[87px] rounded-lg object-cover object-top" />
        : <span className="grid h-28 w-[87px] place-items-center rounded-lg bg-navy-900 text-xl font-bold text-white" aria-hidden>{initials(leader.name) || "?"}</span>}
      {!disabled && (
        <>
          <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1} aria-label={`Choose a photo of ${who}`} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
          <Button size="sm" variant="ghost" className="whitespace-nowrap" aria-label={`${leader.photo ? "Change" : "Add"} photo of ${who}`} onClick={() => input.current?.click()}><ImagePlus className="size-4" /> {leader.photo ? "Change" : "Photo"}</Button>
          {leader.photo && <Button size="sm" variant="ghost" aria-label={`Remove photo of ${who}`} onClick={() => onChange("")}>Remove</Button>}
        </>
      )}
    </div>
  );
}
