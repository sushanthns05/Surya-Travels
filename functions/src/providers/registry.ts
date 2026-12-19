import type { BusProvider, TrainProvider } from "./types";
import { DemoTrainProvider } from "./demo/DemoTrainProvider";
import { DemoBusProvider } from "./demo/DemoBusProvider";
import { FutureAuthorizedTrainProvider } from "./authorized/FutureAuthorizedTrainProvider";
import { FutureAuthorizedBusProvider } from "./authorized/FutureAuthorizedBusProvider";

/** Selected by TRAIN_PROVIDER / BUS_PROVIDER env vars: "surya" (own inventory, default) or "authorized". */
export function getTrainProvider(): TrainProvider {
  return process.env.TRAIN_PROVIDER === "authorized" ? new FutureAuthorizedTrainProvider() : new DemoTrainProvider();
}

export function getBusProvider(): BusProvider {
  return process.env.BUS_PROVIDER === "authorized" ? new FutureAuthorizedBusProvider() : new DemoBusProvider();
}
