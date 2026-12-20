import { afterEach, describe, expect, it } from "vitest";
import { indianMobile, sendEmail, sendSms, setDeliveryFetch } from "../notifications/delivery";

const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
const fake = (ok = true) =>
  setDeliveryFetch(async (url, init) => {
    calls.push({ url, headers: init.headers, body: init.body });
    return { ok, status: ok ? 201 : 401, text: async () => (ok ? "{}" : "unauthorised") };
  });
const ENV_KEYS = ["EMAIL_PROVIDER", "EMAIL_FROM", "BREVO_API_KEY", "RESEND_API_KEY", "SMS_PROVIDER", "MSG91_AUTH_KEY", "SMS_TEMPLATE_BOOKING", "FAST2SMS_API_KEY", "SMS_SENDER_ID", "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM"];
afterEach(() => {
  calls.length = 0;
  setDeliveryFetch(null);
  for (const k of ENV_KEYS) delete process.env[k];
});
const mail = { to: "rider@example.com", subject: "Ticket", text: "t", html: "<p>t</p>", attachments: [{ filename: "t.pdf", base64: "JVBERi0=" }] };

describe("email delivery", () => {
  it("does nothing until a provider and sender are configured", async () => {
    fake();
    expect(await sendEmail(mail)).toEqual({ status: "DISABLED" });
    process.env.EMAIL_PROVIDER = "brevo";
    expect(await sendEmail(mail)).toEqual({ status: "DISABLED" });
    expect(calls).toHaveLength(0);
  });

  it("sends through Brevo with the PDF attached", async () => {
    fake();
    Object.assign(process.env, { EMAIL_PROVIDER: "brevo", EMAIL_FROM: "Surya Travels <tickets@example.com>", BREVO_API_KEY: "k1" });
    expect(await sendEmail(mail)).toEqual({ status: "SENT" });
    expect(calls[0]!.url).toBe("https://api.brevo.com/v3/smtp/email");
    expect(calls[0]!.headers["api-key"]).toBe("k1");
    expect(JSON.parse(calls[0]!.body)).toMatchObject({ sender: { name: "Surya Travels", email: "tickets@example.com" }, to: [{ email: "rider@example.com" }], attachment: [{ name: "t.pdf", content: "JVBERi0=" }] });
  });

  it("sends through Resend and reports provider errors as FAILED", async () => {
    fake(false);
    Object.assign(process.env, { EMAIL_PROVIDER: "resend", EMAIL_FROM: "tickets@example.com", RESEND_API_KEY: "k2" });
    const r = await sendEmail(mail);
    expect(r.status).toBe("FAILED");
    expect(r.error).toContain("401");
    expect(JSON.parse(calls[0]!.body)).toMatchObject({ from: "tickets@example.com", attachments: [{ filename: "t.pdf", content: "JVBERi0=" }] });
  });
});

describe("SMS delivery", () => {
  it("normalises Indian mobile numbers", () => {
    expect(indianMobile("+91 98765 43210")).toBe("9876543210");
    expect(indianMobile("09876543210")).toBe("9876543210");
    expect(indianMobile("12345")).toBeNull();
  });

  it("uses DLT templates with MSG91 and skips kinds without a template", async () => {
    fake();
    Object.assign(process.env, { SMS_PROVIDER: "msg91", MSG91_AUTH_KEY: "m", SMS_TEMPLATE_BOOKING: "tpl-1" });
    expect(await sendSms("9876543210", "BOOKING", ["STT-1", "93701 SBC-KAWR"], "text")).toEqual({ status: "SENT" });
    expect(JSON.parse(calls[0]!.body)).toEqual({ template_id: "tpl-1", short_url: "0", recipients: [{ mobiles: "919876543210", var1: "STT-1", var2: "93701 SBC-KAWR" }] });
    expect(await sendSms("9876543210", "CHART", ["STT-1"], "text")).toEqual({ status: "DISABLED" });
  });

  it("sends the full text with Twilio", async () => {
    fake();
    Object.assign(process.env, { SMS_PROVIDER: "twilio", TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "tok", TWILIO_FROM: "+15550001111" });
    expect(await sendSms("9876543210", "CHART", [], "Chart prepared")).toEqual({ status: "SENT" });
    expect(calls[0]!.url).toContain("/Accounts/AC1/Messages.json");
    expect(new URLSearchParams(calls[0]!.body).get("To")).toBe("+919876543210");
  });
});
