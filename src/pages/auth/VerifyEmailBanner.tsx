import { useState } from "react";
import { useAuth } from "@/contexts/AuthContext";

/** Reminds password users to verify their email (Google accounts are already verified). */
export function VerifyEmailBanner() {
  const { user, resendVerification, refreshClaims } = useAuth();
  const [state, setState] = useState<"idle" | "sent" | "error">("idle");
  if (!user || user.emailVerified || !user.providerData.some((p) => p.providerId === "password")) return null;
  return (
    <div className="border-b border-royal-600/20 bg-royal-50 text-sm text-navy-900 no-print">
      <div className="container-page flex flex-wrap items-center justify-between gap-2 py-2">
        <p>Please verify <b>{user.email}</b> using the link we emailed you.</p>
        <div className="flex gap-3">
          <button className="font-semibold text-royal-700 hover:underline" onClick={() => resendVerification().then(() => setState("sent")).catch(() => setState("error"))}>
            {state === "sent" ? "Email sent" : state === "error" ? "Try again later" : "Resend email"}
          </button>
          <button className="font-semibold text-royal-700 hover:underline" onClick={() => void refreshClaims()}>I've verified</button>
        </div>
      </div>
    </div>
  );
}
