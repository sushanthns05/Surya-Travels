import { useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { db, doc, getDoc } from "@/services/store";

/**
 * Is the signed-in person Surya crew? The server keeps this in their profile (role "driver"), not in the sign-in
 * token that carries admin roles. Only decides what is shown: the server checks again before it accepts a location.
 */
export function useIsDriver(): boolean {
  const { user } = useAuth();
  const uid = user?.uid;
  const [driver, setDriver] = useState<string | null>(null);
  useEffect(() => {
    if (!uid) return;
    let active = true;
    getDoc(doc(db, "users", uid)).then((s) => active && setDriver(s.data()?.role === "driver" ? uid : null), () => undefined);
    return () => { active = false; };
  }, [uid]);
  return !!uid && driver === uid;
}
