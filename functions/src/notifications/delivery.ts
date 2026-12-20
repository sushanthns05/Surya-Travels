/**
 * Email delivery through the provider chosen in the server environment. Nothing is sent (and nothing
 * claims to be sent) unless a provider is configured; every attempt reports SENT, DISABLED or FAILED.
 *
 * Email (EMAIL_PROVIDER):
 *   brevo   BREVO_API_KEY                      free 300 emails/day; works on Render's free plan (HTTPS)
 *   resend  RESEND_API_KEY                     free 100 emails/day; needs your own verified domain
 *   smtp    SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS (e.g. Gmail app password); Render's free plan blocks SMTP
 *   EMAIL_FROM      "Surya Travels <tickets@your-domain>" (must be a sender verified with the provider)
 *   EMAIL_REPLY_TO  optional
 *
 */
import { logger } from "firebase-functions";

export type DeliveryStatus = "SENT" | "DISABLED" | "FAILED";
export interface Attachment {
  filename: string;
  base64: string;
}
export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments?: Attachment[];
}

const env = (k: string) => (process.env[k] ?? "").trim();
type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;
let fetcher: FetchLike = (url, init) => fetch(url, init);
/** Tests replace the network call. */
export function setDeliveryFetch(f: FetchLike | null): void {
  fetcher = f ?? ((url, init) => fetch(url, init));
}

function parseFrom(from: string): { name: string; email: string } {
  const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(from);
  return m ? { name: m[1]!.replace(/^"|"$/g, "") || "Surya Travels", email: m[2]! } : { name: "Surya Travels", email: from };
}

async function post(url: string, headers: Record<string, string>, body: string): Promise<void> {
  const r = await fetcher(url, { method: "POST", headers, body });
  if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 300)}`);
}

export function emailProvider(): string {
  return env("EMAIL_PROVIDER").toLowerCase();
}

export async function sendEmail(m: Email): Promise<{ status: DeliveryStatus; error?: string }> {
  const provider = emailProvider();
  const from = env("EMAIL_FROM");
  if (!provider || provider === "none" || !from) return { status: "DISABLED" };
  try {
    if (provider === "brevo") {
      const sender = parseFrom(from);
      await post(
        "https://api.brevo.com/v3/smtp/email",
        { "api-key": env("BREVO_API_KEY"), "content-type": "application/json", accept: "application/json" },
        JSON.stringify({
          sender,
          to: [{ email: m.to }],
          ...(env("EMAIL_REPLY_TO") ? { replyTo: { email: env("EMAIL_REPLY_TO") } } : {}),
          subject: m.subject,
          htmlContent: m.html,
          textContent: m.text,
          ...(m.attachments?.length ? { attachment: m.attachments.map((a) => ({ name: a.filename, content: a.base64 })) } : {}),
        }),
      );
    } else if (provider === "resend") {
      await post(
        "https://api.resend.com/emails",
        { authorization: `Bearer ${env("RESEND_API_KEY")}`, "content-type": "application/json" },
        JSON.stringify({
          from,
          to: [m.to],
          ...(env("EMAIL_REPLY_TO") ? { reply_to: env("EMAIL_REPLY_TO") } : {}),
          subject: m.subject,
          html: m.html,
          text: m.text,
          ...(m.attachments?.length ? { attachments: m.attachments.map((a) => ({ filename: a.filename, content: a.base64 })) } : {}),
        }),
      );
    } else if (provider === "smtp") {
      const nodemailer = await import("nodemailer");
      const port = Number(env("SMTP_PORT") || 465);
      const t = nodemailer.createTransport({ host: env("SMTP_HOST"), port, secure: port === 465, auth: { user: env("SMTP_USER"), pass: env("SMTP_PASS") } });
      await t.sendMail({
        from,
        to: m.to,
        ...(env("EMAIL_REPLY_TO") ? { replyTo: env("EMAIL_REPLY_TO") } : {}),
        subject: m.subject,
        text: m.text,
        html: m.html,
        attachments: m.attachments?.map((a) => ({ filename: a.filename, content: Buffer.from(a.base64, "base64") })),
      });
    } else {
      return { status: "FAILED", error: `Unknown EMAIL_PROVIDER "${provider}"` };
    }
    return { status: "SENT" };
  } catch (e) {
    let error = (e as Error).message;
    if (provider === "brevo" && /\b40[13]\b/.test(error))
      error += " - Brevo refused the key: use an API key (starts xkeysib-, not an SMTP key), make sure transactional email is activated on the Brevo account, and turn off IP blocking under Security → Authorized IPs";
    logger.warn("Email delivery failed", { provider, subject: m.subject, err: error });
    return { status: "FAILED", error };
  }
}
