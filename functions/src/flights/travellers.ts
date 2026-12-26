/** Saved flight passengers. Everything about the person is sealed; lists show the name and the end of the passport number. */
import { FieldValue } from "firebase-admin/firestore";
import { z } from "../shared/zod";
import type { CallContext } from "../lib/context";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import { flightPassengerSchema, passportSchema } from "../shared/flights";
import { maskDocument, seal, unseal } from "./vault";

export const travellerSchema = flightPassengerSchema.omit({ offerPassengerId: true, travellerId: true, passport: true }).extend({
  id: z.string().regex(/^[A-Za-z0-9_-]{6,64}$/).optional(),
  /** Left out: keep the passport already saved. null: remove it. */
  passport: passportSchema.nullish(),
});
type Person = Omit<z.infer<typeof travellerSchema>, "id">;
const col = () => db().collection("flightVault");
const about = (uid: string, id: string) => `traveller:${uid}:${id}`;
const MAX = 20;

async function own(ctx: CallContext, id: string): Promise<{ person: Person }> {
  const d = (await col().doc(id).get()).data() as { uid: string; kind: string; sealed: string } | undefined;
  if (!d || d.kind !== "traveller" || d.uid !== ctx.uid) return fail("not-found", "Saved passenger not found.");
  return { person: unseal<Person>(d.sealed, about(ctx.uid!, id)) };
}
export async function listTravellers(ctx: CallContext) {
  const s = await col().where("uid", "==", ctx.uid).where("kind", "==", "traveller").get();
  return {
    travellers: s.docs.map((d) => {
      const { passport, ...p } = unseal<Person>((d.data() as { sealed: string }).sealed, about(ctx.uid!, d.id));
      return { id: d.id, ...p, passport: passport ? { masked: maskDocument(passport.number), issuingCountry: passport.issuingCountry, expiresOn: passport.expiresOn } : null };
    }),
  };
}
export async function saveTraveller(ctx: CallContext, { id, ...p }: z.infer<typeof travellerSchema>) {
  if (id && p.passport === undefined) p.passport = (await own(ctx, id)).person.passport;
  else if (id) await own(ctx, id);
  else if ((await col().where("uid", "==", ctx.uid).where("kind", "==", "traveller").get()).size >= MAX) fail("resource-exhausted", "You can save up to 20 passengers.");
  const ref = id ? col().doc(id) : col().doc();
  await ref.set({ uid: ctx.uid, kind: "traveller", sealed: seal(p, about(ctx.uid!, ref.id)), updatedAt: FieldValue.serverTimestamp() });
  return { id: ref.id };
}
export async function deleteTraveller(ctx: CallContext, id: string) {
  const d = (await col().doc(id).get()).data() as { uid: string; kind: string } | undefined;
  if (!d || d.kind !== "traveller" || d.uid !== ctx.uid) fail("not-found", "Saved passenger not found.");
  await col().doc(id).delete();
  return { ok: true };
}
export const travellerPassport = async (ctx: CallContext, id: string) => (await own(ctx, id)).person.passport ?? null;
