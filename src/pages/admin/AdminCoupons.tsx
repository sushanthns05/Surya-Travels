import { useState } from "react";
import { collection, orderBy, query } from "firebase/firestore";
import { Pencil, Plus, Power } from "lucide-react";
import { Alert, Button, Modal, PageHeader, SelectInput, Spinner, StatusBadge, TextInput } from "@/components/common/ui";
import { db } from "@/firebase/config";
import { adminApi, ApiError, errorMessage } from "@/services/api";
import { addDays, formatDateIST, todayIST, type Coupon } from "@shared";
import { useCanEdit } from "./AdminApp";
import { AdminSection, TableWrap, usePagedQuery } from "./adminCommon";

export function AdminCoupons() {
  const canEdit = useCanEdit();
  const list = usePagedQuery<Coupon>(() => query(collection(db, "coupons"), orderBy("code")), [], 200);
  const [editing, setEditing] = useState<Coupon | "new" | null>(null);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const today = todayIST();
  return (
    <div className="space-y-4">
      <PageHeader title="Coupons" subtitle="Eligibility, limits and usage are enforced on the server at booking time." actions={canEdit && <Button icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>Create coupon</Button>} />
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <AdminSection title={`${list.items.length} coupons`}>
        {list.loading ? <Spinner /> : list.error ? <div className="p-4"><Alert kind="error">{list.error}</Alert></div> : (
          <TableWrap>
            <table className="table-base min-w-[60rem]">
              <thead><tr><th>Code</th><th>Discount</th><th>Applies to</th><th>Min. amount</th><th>Validity</th><th>Usage</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
              <tbody>
                {list.items.map((c) => {
                  const live = c.active && c.validFrom <= today && c.validTo >= today;
                  return (
                    <tr key={c.code}>
                      <td><p className="font-mono font-semibold">{c.code}</p><p className="text-xs text-muted">{c.description}</p></td>
                      <td>{c.type === "PERCENT" ? `${c.value}%${c.maxDiscountRupees ? ` up to ₹${c.maxDiscountRupees}` : ""}` : `₹${c.value}`}</td>
                      <td className="capitalize">{c.modes.join(", ")}</td>
                      <td>₹{c.minAmountRupees}</td>
                      <td className="whitespace-nowrap text-xs">{formatDateIST(c.validFrom)} – {formatDateIST(c.validTo)}</td>
                      <td className="text-xs">{c.usedCount ?? 0}{c.usageLimit ? ` / ${c.usageLimit}` : ""} · {c.perUserLimit}/user</td>
                      <td><StatusBadge status={live ? "AVAILABLE" : "CLOSED"} label={!c.active ? "Disabled" : live ? "Live" : c.validTo < today ? "Expired" : "Scheduled"} /></td>
                      <td className="whitespace-nowrap text-right">
                        {canEdit && <>
                          <button className="rounded p-1.5 hover:bg-canvas" aria-label={`Edit ${c.code}`} onClick={() => setEditing(c)}><Pencil className="size-4" /></button>
                          <button className="rounded p-1.5 hover:bg-canvas" aria-label={`${c.active ? "Disable" : "Enable"} ${c.code}`} onClick={async () => { try { await adminApi("setEntityActive", { collection: "coupons", id: c.code, active: !c.active }); setMsg({ kind: "success", text: `${c.code} ${c.active ? "disabled" : "enabled"}.` }); void list.reload(); } catch (e) { setMsg({ kind: "error", text: errorMessage(e) }); } }}><Power className="size-4" /></button>
                        </>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
      </AdminSection>
      {editing && <CouponEditor initial={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setMsg({ kind: "success", text: "Coupon saved." }); void list.reload(); }} />}
    </div>
  );
}

function CouponEditor({ initial, onClose, onSaved }: { initial: Coupon | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    code: initial?.code ?? "", description: initial?.description ?? "", type: initial?.type ?? "PERCENT", value: String(initial?.value ?? ""),
    maxDiscountRupees: String(initial?.maxDiscountRupees ?? ""), minAmountRupees: String(initial?.minAmountRupees ?? 0),
    validFrom: initial?.validFrom ?? todayIST(), validTo: initial?.validTo ?? addDays(todayIST(), 30),
    usageLimit: String(initial?.usageLimit ?? ""), perUserLimit: String(initial?.perUserLimit ?? 1), active: initial?.active ?? true,
  });
  const [modes, setModes] = useState<("train" | "bus")[]>(initial?.modes ?? ["train", "bus"]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const up = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const save = async () => {
    setBusy(true); setErrors({}); setError(null);
    try {
      await adminApi("upsertCoupon", {
        code: f.code, description: f.description, type: f.type, value: Number(f.value),
        maxDiscountRupees: f.maxDiscountRupees ? Number(f.maxDiscountRupees) : null, minAmountRupees: Number(f.minAmountRupees) || 0,
        modes, validFrom: f.validFrom, validTo: f.validTo, usageLimit: f.usageLimit ? Number(f.usageLimit) : null, perUserLimit: Number(f.perUserLimit) || 1, active: f.active,
      });
      onSaved();
    } catch (e) { if (e instanceof ApiError) setErrors(e.fields); setError(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open size="lg" onClose={onClose} title={initial ? `Edit ${initial.code}` : "Create coupon"} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save coupon</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextInput label="Code" value={f.code} disabled={!!initial} onChange={(e) => up({ code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} error={errors.code} hint="3–20 letters/digits" />
        <TextInput label="Description" value={f.description} onChange={(e) => up({ description: e.target.value })} error={errors.description} />
        <SelectInput label="Discount type" value={f.type} onChange={(e) => up({ type: e.target.value as "PERCENT" | "FLAT" })} options={[{ value: "PERCENT", label: "Percentage of fare" }, { value: "FLAT", label: "Flat amount (₹)" }]} />
        <TextInput label={f.type === "PERCENT" ? "Percent off" : "Amount off (₹)"} type="number" value={f.value} onChange={(e) => up({ value: e.target.value })} error={errors.value} />
        {f.type === "PERCENT" && <TextInput label="Maximum discount (₹, optional)" type="number" value={f.maxDiscountRupees} onChange={(e) => up({ maxDiscountRupees: e.target.value })} />}
        <TextInput label="Minimum booking amount (₹)" type="number" value={f.minAmountRupees} onChange={(e) => up({ minAmountRupees: e.target.value })} />
        <TextInput label="Valid from" type="date" value={f.validFrom} onChange={(e) => up({ validFrom: e.target.value })} error={errors.validFrom} />
        <TextInput label="Valid to" type="date" value={f.validTo} onChange={(e) => up({ validTo: e.target.value })} error={errors.validTo} />
        <TextInput label="Total usage limit (optional)" type="number" value={f.usageLimit} onChange={(e) => up({ usageLimit: e.target.value })} />
        <TextInput label="Uses per customer" type="number" value={f.perUserLimit} onChange={(e) => up({ perUserLimit: e.target.value })} error={errors.perUserLimit} />
        <fieldset className="sm:col-span-2"><legend className="label">Applies to</legend>
          <div className="flex gap-4 text-sm">{(["train", "bus"] as const).map((m) => <label key={m} className="flex items-center gap-2 capitalize"><input type="checkbox" checked={modes.includes(m)} onChange={(e) => setModes((x) => (e.target.checked ? [...x, m] : x.filter((y) => y !== m)))} /> {m}</label>)}</div>
          {errors.modes && <p className="text-xs text-red-600">{errors.modes}</p>}
        </fieldset>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => up({ active: e.target.checked })} /> Enabled</label>
        {error && <div className="sm:col-span-2"><Alert kind="error">{error}</Alert></div>}
      </div>
    </Modal>
  );
}
