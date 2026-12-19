import { Fragment, useState } from "react";
import { collection, orderBy, query, where } from "firebase/firestore";
import { Alert, Badge, PageHeader, Spinner } from "@/components/common/ui";
import { db } from "@/firebase/config";
import { formatDateTimeIST } from "@shared";
import { AdminSection, LoadMore, TableWrap, tsToMillis, usePagedQuery } from "./adminCommon";

interface AuditLog { actorUid: string; actorEmail: string | null; actorRole: string | null; action: string; entityType: string; entityId: string; before: unknown; after: unknown; note: string | null; createdAt?: unknown }
const TYPES = ["", "train", "bus", "operator", "route", "schedule", "coupon", "announcement", "faq", "settings", "booking", "refund", "user", "supportTicket", "catalog"];

/** Read-only view. Firestore rules deny every client write to adminAuditLogs; only Cloud Functions append entries. */
export function AdminAudit() {
  const [type, setType] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const list = usePagedQuery<AuditLog>(() => query(collection(db, "adminAuditLogs"), ...(type ? [where("entityType", "==", type)] : []), orderBy("createdAt", "desc")), [type], 50);
  return (
    <div className="space-y-4">
      <PageHeader title="Audit logs" subtitle="Append-only record of administrative actions. Entries cannot be edited or deleted from the dashboard." />
      <label className="block w-60 text-sm"><span className="label">Entity type</span><select className="input" value={type} onChange={(e) => setType(e.target.value)}>{TYPES.map((t) => <option key={t} value={t}>{t || "All"}</option>)}</select></label>
      <AdminSection title="Entries">
        {list.error ? <div className="p-4"><Alert kind="error">{list.error}</Alert></div> : list.loading && !list.items.length ? <Spinner /> : !list.items.length ? <p className="p-6 text-center text-sm text-muted">No entries.</p> : (
          <>
            <TableWrap>
              <table className="table-base min-w-[56rem]">
                <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Entity</th><th>Note</th><th /></tr></thead>
                <tbody>
                  {list.items.map((l) => (
                    <Fragment key={l.id}>
                      <tr>
                        <td className="whitespace-nowrap text-xs">{tsToMillis(l.createdAt) ? formatDateTimeIST(tsToMillis(l.createdAt)!) : "—"}</td>
                        <td className="text-xs">{l.actorEmail ?? l.actorUid ?? "system"} {l.actorRole && <Badge>{l.actorRole}</Badge>}</td>
                        <td className="font-mono text-xs">{l.action}</td>
                        <td className="text-xs">{l.entityType} · <span className="font-mono">{l.entityId}</span></td>
                        <td className="max-w-xs truncate text-xs">{l.note ?? ""}</td>
                        <td><button className="text-xs font-semibold text-royal-700" onClick={() => setExpanded(expanded === l.id ? null : l.id)} aria-expanded={expanded === l.id}>{expanded === l.id ? "Hide" : "Changes"}</button></td>
                      </tr>
                      {expanded === l.id && (
                        <tr>
                          <td colSpan={6}>
                            <div className="grid gap-2 md:grid-cols-2">
                              <pre className="max-h-64 overflow-auto rounded bg-canvas p-2 text-[0.7rem]"><b>Before</b>{"\n"}{JSON.stringify(l.before, null, 2)}</pre>
                              <pre className="max-h-64 overflow-auto rounded bg-canvas p-2 text-[0.7rem]"><b>After</b>{"\n"}{JSON.stringify(l.after, null, 2)}</pre>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <LoadMore hasMore={list.hasMore} loading={list.loading} onClick={() => void list.loadMore()} />
          </>
        )}
      </AdminSection>
    </div>
  );
}
