import { useEffect, useState } from "react";
import { collection, doc, getDoc, orderBy, query } from "@/services/store";
import { Pencil, Plus, Power, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Modal, PageHeader, SelectInput, Spinner, StatusBadge, Tabs, TextInput } from "@/components/common/ui";
import { db } from "@/services/store";
import { adminApi, ApiError, errorMessage } from "@/services/api";
import type { Announcement, Faq, PublicSettings } from "@/services/content";
import { AdminAbout } from "./AdminAbout";
import { useCanEdit } from "./AdminApp";
import { AdminSection, TableWrap, usePagedQuery } from "./adminCommon";

export function AdminContent() {
  const [tab, setTab] = useState<"announcements" | "faqs" | "about" | "site">("announcements");
  return (
    <div className="space-y-4">
      <PageHeader title="Content" subtitle="Homepage announcements and promotional banners, FAQs, the About page, contact and support details, and policies." />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: "announcements", label: "Announcements & banners" }, { value: "faqs", label: "FAQs" }, { value: "about", label: "About page" }, { value: "site", label: "Contact & policies" }]} />
      {tab === "announcements" ? <Announcements /> : tab === "faqs" ? <Faqs /> : tab === "about" ? <AdminAbout /> : <SiteSettings />}
    </div>
  );
}

function useActions(reload: () => Promise<void> | void) {
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setMsg(null);
    try { await fn(); setMsg({ kind: "success", text: ok }); await reload(); } catch (e) { setMsg({ kind: "error", text: errorMessage(e) }); }
  };
  return { msg, setMsg, act };
}

function Announcements() {
  const canEdit = useCanEdit();
  const list = usePagedQuery<Omit<Announcement, "id">>(() => query(collection(db, "announcements"), orderBy("order")), [], 100);
  const { msg, setMsg, act } = useActions(list.reload);
  const [editing, setEditing] = useState<Announcement | "new" | null>(null);
  return (
    <>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <AdminSection title="Announcements" actions={canEdit && <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>Add</Button>}>
        {list.loading ? <Spinner /> : (
          <TableWrap>
            <table className="table-base min-w-[40rem]">
              <thead><tr><th>Order</th><th>Title</th><th>Kind</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
              <tbody>
                {list.items.map((a) => (
                  <tr key={a.id}>
                    <td>{a.order}</td>
                    <td><p className="font-medium">{a.title}</p><p className="text-xs text-muted">{a.body}</p></td>
                    <td><Badge tone={a.kind === "warning" ? "amber" : a.kind === "promo" ? "blue" : "neutral"}>{a.kind === "promo" ? "Promotional banner" : a.kind}</Badge></td>
                    <td><StatusBadge status={a.active ? "AVAILABLE" : "CLOSED"} label={a.active ? "Shown" : "Hidden"} /></td>
                    <td className="whitespace-nowrap text-right">{canEdit && <>
                      <button className="rounded p-1.5 hover:bg-canvas" aria-label={`Edit ${a.title}`} onClick={() => setEditing(a)}><Pencil className="size-4" /></button>
                      <button className="rounded p-1.5 hover:bg-canvas" aria-label={a.active ? "Hide" : "Show"} onClick={() => act(() => adminApi("setEntityActive", { collection: "announcements", id: a.id, active: !a.active }), "Updated.")}><Power className="size-4" /></button>
                      <button className="rounded p-1.5 text-red-700 hover:bg-red-50" aria-label={`Delete ${a.title}`} onClick={() => confirm("Delete this announcement?") && act(() => adminApi("deleteEntity", { collection: "announcements", id: a.id }), "Deleted.")}><Trash2 className="size-4" /></button>
                    </>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </AdminSection>
      {editing && (
        <SimpleEditor
          title={editing === "new" ? "Add announcement" : "Edit announcement"}
          onClose={() => setEditing(null)}
          onSave={async (v) => { await adminApi("upsertAnnouncement", { id: editing === "new" ? undefined : editing.id, title: v.title, body: v.body, kind: v.kind, order: Number(v.order) || 0, active: v.active === "true" }); setEditing(null); setMsg({ kind: "success", text: "Announcement saved." }); void list.reload(); }}
          fields={[
            { key: "title", label: "Title", value: editing === "new" ? "" : editing.title },
            { key: "body", label: "Details (optional)", value: editing === "new" ? "" : editing.body, multiline: true },
            { key: "kind", label: "Kind", value: editing === "new" ? "info" : editing.kind, options: [{ value: "info", label: "Information" }, { value: "warning", label: "Service alert" }, { value: "promo", label: "Promotional banner" }] },
            { key: "order", label: "Display order", value: String(editing === "new" ? 0 : editing.order), type: "number" },
            { key: "active", label: "Visibility", value: String(editing === "new" ? true : editing.active), options: [{ value: "true", label: "Shown" }, { value: "false", label: "Hidden" }] },
          ]}
        />
      )}
    </>
  );
}

function Faqs() {
  const canEdit = useCanEdit();
  const list = usePagedQuery<Omit<Faq, "id">>(() => query(collection(db, "faqs"), orderBy("order")), [], 200);
  const { msg, setMsg, act } = useActions(list.reload);
  const [editing, setEditing] = useState<Faq | "new" | null>(null);
  return (
    <>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <AdminSection title="Frequently asked questions" actions={canEdit && <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>Add FAQ</Button>}>
        {list.loading ? <Spinner /> : (
          <div className="divide-y divide-line">
            {list.items.map((f) => (
              <div key={f.id} className="flex gap-3 px-4 py-3">
                <span className="w-8 text-xs text-muted">{f.order}</span>
                <div className="min-w-0 flex-1"><p className="font-medium">{f.question} {!f.active && <Badge>hidden</Badge>}</p><p className="line-clamp-2 text-sm text-muted">{f.answer}</p><p className="text-xs text-muted">{f.category}</p></div>
                {canEdit && <div className="flex shrink-0 items-start">
                  <button className="rounded p-1.5 hover:bg-canvas" aria-label="Edit FAQ" onClick={() => setEditing(f)}><Pencil className="size-4" /></button>
                  <button className="rounded p-1.5 hover:bg-canvas" aria-label={f.active ? "Hide FAQ" : "Show FAQ"} onClick={() => act(() => adminApi("setEntityActive", { collection: "faqs", id: f.id, active: !f.active }), "Updated.")}><Power className="size-4" /></button>
                  <button className="rounded p-1.5 text-red-700 hover:bg-red-50" aria-label="Delete FAQ" onClick={() => confirm("Delete this FAQ?") && act(() => adminApi("deleteEntity", { collection: "faqs", id: f.id }), "Deleted.")}><Trash2 className="size-4" /></button>
                </div>}
              </div>
            ))}
          </div>
        )}
      </AdminSection>
      {editing && (
        <SimpleEditor
          title={editing === "new" ? "Add FAQ" : "Edit FAQ"}
          onClose={() => setEditing(null)}
          onSave={async (v) => { await adminApi("upsertFaq", { id: editing === "new" ? undefined : editing.id, question: v.question, answer: v.answer, category: v.category || "General", order: Number(v.order) || 0, active: v.active === "true" }); setEditing(null); setMsg({ kind: "success", text: "FAQ saved." }); void list.reload(); }}
          fields={[
            { key: "question", label: "Question", value: editing === "new" ? "" : editing.question },
            { key: "answer", label: "Answer", value: editing === "new" ? "" : editing.answer, multiline: true },
            { key: "category", label: "Category", value: editing === "new" ? "General" : editing.category },
            { key: "order", label: "Display order", value: String(editing === "new" ? 0 : editing.order), type: "number" },
            { key: "active", label: "Visibility", value: String(editing === "new" ? true : editing.active), options: [{ value: "true", label: "Shown" }, { value: "false", label: "Hidden" }] },
          ]}
        />
      )}
    </>
  );
}

interface SimpleField { key: string; label: string; value: string; multiline?: boolean; type?: string; options?: { value: string; label: string }[] }

function SimpleEditor({ title, fields, onSave, onClose }: { title: string; fields: SimpleField[]; onSave: (v: Record<string, string>) => Promise<void>; onClose: () => void }) {
  const [v, setV] = useState<Record<string, string>>(Object.fromEntries(fields.map((f) => [f.key, f.value])));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setErrors({}); setError(null);
    try { await onSave(v); } catch (e) { if (e instanceof ApiError) setErrors(e.fields); setError(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open size="lg" onClose={onClose} title={title} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <div className="space-y-3">
        {fields.map((f) =>
          f.options ? <SelectInput key={f.key} label={f.label} value={v[f.key]} options={f.options} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} error={errors[f.key]} />
          : f.multiline ? (
            <div key={f.key}><label htmlFor={`f-${f.key}`} className="label">{f.label}</label><textarea id={`f-${f.key}`} className="input min-h-28" value={v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} />{errors[f.key] && <p className="mt-1 text-xs text-red-600">{errors[f.key]}</p>}</div>
          ) : <TextInput key={f.key} label={f.label} type={f.type} value={v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} error={errors[f.key]} />,
        )}
        {error && <Alert kind="error">{error}</Alert>}
      </div>
    </Modal>
  );
}

const EMPTY_SETTINGS: PublicSettings = { companyName: "Surya Travels", contact: { email: "", phone: "", address: "" }, support: { hours: "", email: "", phone: "" }, policies: { terms: "", cancellation: "", privacy: "" } };

function SiteSettings() {
  const canEdit = useCanEdit();
  const [s, setS] = useState<PublicSettings | null>(null);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getDoc(doc(db, "appSettings", "public")).then((d) => setS({ ...EMPTY_SETTINGS, ...(d.data() as Partial<PublicSettings> | undefined) }));
  }, []);
  if (!s) return <Spinner />;
  const set = <K extends keyof PublicSettings>(k: K, patch: Partial<PublicSettings[K]>) => setS({ ...s, [k]: typeof s[k] === "object" ? { ...(s[k] as object), ...patch } : patch });
  const save = async () => {
    setBusy(true); setMsg(null);
    try { await adminApi("updatePublicSettings", { companyName: s.companyName, contact: s.contact, support: s.support, policies: s.policies }); setMsg({ kind: "success", text: "Website details saved." }); } catch (e) { setMsg({ kind: "error", text: errorMessage(e) }); } finally { setBusy(false); }
  };
  const area = (label: string, key: keyof PublicSettings["policies"]) => (
    <div><label htmlFor={`p-${key}`} className="label">{label}</label><textarea id={`p-${key}`} className="input min-h-40 font-mono text-xs" disabled={!canEdit} value={s.policies[key]} onChange={(e) => set("policies", { [key]: e.target.value })} /></div>
  );
  return (
    <div className="space-y-4">
      <Alert kind="warning">Only publish real, verified company details. Empty fields show Surya Travels' standard contact details and policies.</Alert>
      <div className="card grid gap-3 p-4 sm:grid-cols-3">
        <TextInput label="Company / brand name" disabled={!canEdit} value={s.companyName} onChange={(e) => setS({ ...s, companyName: e.target.value })} />
        <TextInput label="Contact email" disabled={!canEdit} value={s.contact.email} onChange={(e) => set("contact", { email: e.target.value })} />
        <TextInput label="Contact phone" disabled={!canEdit} value={s.contact.phone} onChange={(e) => set("contact", { phone: e.target.value })} />
        <div className="sm:col-span-3"><TextInput label="Registered address" disabled={!canEdit} value={s.contact.address} onChange={(e) => set("contact", { address: e.target.value })} /></div>
        <TextInput label="Support email" disabled={!canEdit} value={s.support.email} onChange={(e) => set("support", { email: e.target.value })} />
        <TextInput label="Support phone" disabled={!canEdit} value={s.support.phone} onChange={(e) => set("support", { phone: e.target.value })} />
        <TextInput label="Support hours" disabled={!canEdit} value={s.support.hours} onChange={(e) => set("support", { hours: e.target.value })} />
      </div>
      <div className="card space-y-3 p-4">
        {area("Terms & conditions", "terms")}
        {area("Cancellation & refund policy", "cancellation")}
        {area("Privacy policy", "privacy")}
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {canEdit && <Button loading={busy} onClick={save}>Save website details</Button>}
    </div>
  );
}
