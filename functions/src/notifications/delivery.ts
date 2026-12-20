/**
 * Email and SMS delivery through the provider chosen in the server environment. Nothing is sent (and nothing
 * claims to be sent) unless a provider is configured; every attempt reports SENT, DISABLED or FAILED.
 *
 * Email (EMAIL_PROVIDER):
 *   brevo   BREVO_API_KEY                      free 300 emails/day; works on Render's free plan (HTTPS)
 *   resend  RESEND_API_KEY                     free 100 emails/day; needs your own verified domain
 *   smtp    SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS (e.g. Gmail app password); Render's free plan blocks SMTP
 *   EMAIL_FROM      "Surya Travels <tickets@your-domain>" (must be a sender verified with the provider)
 *   EMAIL_REPLY_TO  optional
 *
 * SMS (SMS_PROVIDER). Indian numbers need DLT-registered templates (TRAI); set the template ids below.
 *   msg91     MSG91_AUTH_KEY, SMS_TEMPLATE_BOOKING, SMS_TEMPLATE_CHART, SMS_TEMPLATE_NOT_CONFIRMED (flow ids;
 *             variables ##var1##, ##var2##, …)
 *   fast2sms  FAST2SMS_API_KEY, SMS_SENDER_ID, SMS_TEMPLATE_* (DLT message ids; variables {#var#} in order)
 *   twilio    TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM (full text is sent)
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
    const error = (e as Error).message;
    logger.warn("Email delivery failed", { provider, subject: m.subject, err: error });
    return { status: "FAILED", error };
  }
}

export type SmsKind = "BOOKING" | "CHART" | "NOT_CONFIRMED";
const TEMPLATE_ENV: Record<SmsKind, string> = { BOOKING: "SMS_TEMPLATE_BOOKING", CHART: "SMS_TEMPLATE_CHART", NOT_CONFIRMED: "SMS_TEMPLATE_NOT_CONFIRMED" };

/** Indian 10-digit mobile → digits with country code (91XXXXXXXXXX), or null. */
export function indianMobile(phone: string): string | null {
  const d = phone.replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

/** `vars` fill the DLT template in order; `text` is the full message (used where the provider takes free text). */
export async function sendSms(phone: string, kind: SmsKind, vars: string[], text: string): Promise<{ status: DeliveryStatus; error?: string }> {
  const provider = env("SMS_PROVIDER").toLowerCase();
  if (!provider || provider === "none") return { status: "DISABLED" };
  const mobile = indianMobile(phone);
  if (!mobile) return { status: "FAILED", error: "Not an Indian mobile number" };
  const template = env(TEMPLATE_ENV[kind]);
  const clean = vars.map((v) => v.replace(/[|#{}]/g, " ").slice(0, 30));
  try {
    if (provider === "msg91") {
      if (!template) return { status: "DISABLED" };
      await post(
        "https://control.msg91.com/api/v5/flow",
        { authkey: env("MSG91_AUTH_KEY"), "content-type": "application/json", accept: "application/json" },
        JSON.stringify({ template_id: template, short_url: "0", recipients: [{ mobiles: `91${mobile}`, ...Object.fromEntries(clean.map((v, i) => [`var${i + 1}`, v])) }] }),
      );
    } else if (provider === "fast2sms") {
      if (!template) return { status: "DISABLED" };
      await post(
        "https://www.fast2sms.com/dev/bulkV2",
        { authorization: env("FAST2SMS_API_KEY"), "content-type": "application/json" },
        JSON.stringify({ route: "dlt", sender_id: env("SMS_SENDER_ID"), message: template, variables_values: clean.join("|"), flash: 0, numbers: mobile }),
      );
    } else if (provider === "twilio") {
      const sid = env("TWILIO_ACCOUNT_SID");
      const body = new URLSearchParams({ To: `+91${mobile}`, From: env("TWILIO_FROM"), Body: text }).toString();
      await post(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`,
        { authorization: `Basic ${Buffer.from(`${sid}:${env("TWILIO_AUTH_TOKEN")}`).toString("base64")}`, "content-type": "application/x-www-form-urlencoded" },
        body,
      );
    } else {
      return { status: "FAILED", error: `Unknown SMS_PROVIDER "${provider}"` };
    }
    return { status: "SENT" };
  } catch (e) {
    const error = (e as Error).message;
    logger.warn("SMS delivery failed", { provider, kind, err: error });
    return { status: "FAILED", error };
  }
}
