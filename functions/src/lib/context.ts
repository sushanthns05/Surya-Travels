import type { AdminRole } from "../shared";

export interface CallContext {
  uid: string | null;
  email: string | null;
  emailVerified: boolean;
  role: AdminRole | null;
  ip: string | null;
  now: number;
  blocked?: boolean;
  /** When the person last proved who they are (seconds), and how: "password", "google.com", "custom"… */
  authTime?: number;
  signInProvider?: string;
}

export const anonymousContext = (now = Date.now()): CallContext => ({
  uid: null,
  email: null,
  emailVerified: false,
  role: null,
  ip: null,
  now,
});
