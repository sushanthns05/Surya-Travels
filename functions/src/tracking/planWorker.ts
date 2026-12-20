/** Worker thread that builds the line plan (see planCompute.ts), so the server's main thread never stalls on it. */
import { parentPort } from "node:worker_threads";
import { computePlan, type PlanInput } from "./planCompute";

parentPort?.on("message", (msg: { id: number; input: PlanInput }) => {
  try {
    parentPort!.postMessage({ id: msg.id, ok: true, result: computePlan(msg.input) });
  } catch (e) {
    parentPort!.postMessage({ id: msg.id, ok: false, error: e instanceof Error ? e.message : String(e) });
  }
});
