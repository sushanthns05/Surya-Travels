import { useEffect, useState } from "react";
import { Alert, Button, Modal, Spinner } from "@/components/common/ui";
import { useAsync } from "@/hooks/useAsync";
import { adminApi, errorMessage } from "@/services/api";
import { getStation, OTHER_COACHES, parseCoachOrder } from "@shared";

/** The order coaches stand in on the platform, shown to customers on their ticket and PNR page. */
export function CoachOrderEditor({ train, onClose, onSaved }: { train: { id: string; number: string }; onClose: () => void; onSaved: () => void }) {
  const { data, error: failed } = useAsync(() => adminApi<{ order: string[]; confirmed: boolean; usual: string[]; reversesAt: string[]; stations: string[] }>("getCoachOrder", { trainId: train.id }), [train.id]);
  const [text, setText] = useState("");
  const [reverses, setReverses] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!data) return;
    setText(data.order.join(" "));
    setReverses(data.reversesAt);
  }, [data]);
  const save = async (order: string[]) => {
    setBusy(true);
    setError(null);
    try {
      await adminApi("setCoachOrder", { trainId: train.id, order, reversesAt: reverses });
      onSaved();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={`Coaches of ${train.number}`} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="outline" disabled={busy || !data} onClick={() => save([])}>Use the usual order</Button><Button loading={busy} disabled={!data} onClick={() => save(parseCoachOrder(text))}>Save</Button></>}>
      {failed ? <Alert kind="error">{failed}</Alert> : !data ? <Spinner /> : (
        <div className="space-y-4 text-sm">
          {!data.confirmed && <Alert kind="info">No order has been set for this train, so customers see the usual one below.</Alert>}
          <label className="block">
            <span className="label">Coaches from the engine back, at the first station</span>
            <textarea className="input min-h-24 font-mono" value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <p className="text-xs text-muted">Passenger coaches need all of {data.usual.slice(1).join(", ")}. You can add {Object.entries(OTHER_COACHES).map(([c, n]) => `${c} (${n.toLowerCase()})`).join(", ")}.</p>
          {!!data.stations.length && (
            <fieldset>
              <legend className="label">Leaves in the opposite direction from</legend>
              <div className="flex max-h-40 flex-wrap gap-x-4 gap-y-1 overflow-y-auto">
                {data.stations.map((s) => (
                  <label key={s} className="flex items-center gap-1.5"><input type="checkbox" checked={reverses.includes(s)} onChange={(e) => setReverses(e.target.checked ? [...reverses, s] : reverses.filter((x) => x !== s))} /> {getStation(s)?.name ?? s}</label>
                ))}
              </div>
            </fieldset>
          )}
          {error && <Alert kind="error">{error}</Alert>}
        </div>
      )}
    </Modal>
  );
}
