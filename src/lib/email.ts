/**
 * Outbound mail, via the Resend HTTP API.
 *
 * Called with fetch rather than the SDK — one HTTP POST is the whole contract,
 * and it keeps the dependency list short.
 *
 * Needs RESEND_API_KEY. MAIL_FROM defaults to the app's own domain; it must be
 * an address on a domain verified in Resend, or the send is rejected.
 */

const FROM = process.env.MAIL_FROM || "Unlimited Appliances <no-reply@unlimitedapp.net>";

export function mailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY);
}

export async function sendMail(to: string, subject: string, html: string, text: string): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error("RESEND_API_KEY is not set");

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: FROM, to: [to], subject, html, text }),
  });
  if (!res.ok) {
    throw new Error(`Resend rejected the message (${res.status}): ${await res.text()}`);
  }
}

/** The reset email. Deliberately plain — it has one job and one link. */
export function resetEmail(name: string, url: string, minutes: number) {
  const text = [
    `Hi ${name},`,
    ``,
    `Use this link to set a new password for Unlimited Appliances:`,
    url,
    ``,
    `The link works once and expires in ${minutes} minutes.`,
    `If you did not ask for this, ignore this email — your password has not changed.`,
  ].join("\n");

  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:480px;color:#0f172a">
      <p>Hi ${escapeHtml(name)},</p>
      <p>Use this link to set a new password for Unlimited Appliances:</p>
      <p><a href="${escapeHtml(url)}"
            style="display:inline-block;background:#2563eb;color:#fff;padding:11px 18px;
                   border-radius:8px;text-decoration:none;font-weight:600">Set a new password</a></p>
      <p style="color:#64748b;font-size:13px">
        The link works once and expires in ${minutes} minutes.<br>
        If you did not ask for this, ignore this email — your password has not changed.
      </p>
    </div>`;

  return { subject: "Reset your Unlimited Appliances password", html, text };
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!
  );
}
