import { z } from "../shared/zod";

const MAX_PAST_MS = 5 * 60 * 1000; // 5 min clock skew / offline queue buffer
const MAX_FUTURE_MS = 60 * 1000; // 1 min clock skew

export const gpsLocationSchema = z.object({
  busId: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/),
  tripId: z.string().trim().min(1).max(100),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  speed: z.number().finite().min(0).max(200).nullable().optional(), // km/h
  heading: z.number().finite().min(0).max(360).nullable().optional(),
  accuracy: z.number().finite().min(0).max(5000).nullable().optional(), // meters
  timestamp: z.number().finite().optional(),
});

export type GpsLocationInput = z.infer<typeof gpsLocationSchema>;

export function validateGpsTimestamp(timestamp: number | undefined, now: number): { ok: boolean; epoch: number; reason?: string } {
  const epoch = timestamp ?? now;
  if (epoch < now - MAX_PAST_MS) {
    return { ok: false, epoch, reason: "GPS timestamp is too old (more than 5 minutes in the past)." };
  }
  if (epoch > now + MAX_FUTURE_MS) {
    return { ok: false, epoch, reason: "GPS timestamp is in the future." };
  }
  return { ok: true, epoch };
}

