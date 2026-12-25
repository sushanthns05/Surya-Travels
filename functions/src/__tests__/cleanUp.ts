import { db } from "../lib/firebase";

/** Removes trains a test made, with their tickets and berths: the test files share one database. */
export async function removeTestTrains(ids: string[]): Promise<void> {
  for (const id of ids) {
    const [tickets, berths] = await Promise.all([db().collection("bookings").where("journey.trainId", "==", id).get(), db().collection("trainInventory").where("trainId", "==", id).get()]);
    await Promise.all([...tickets.docs, ...berths.docs].map((d) => d.ref.delete()));
    await db().collection("trains").doc(id).delete();
  }
}
