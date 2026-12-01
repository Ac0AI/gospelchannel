#!/usr/bin/env tsx
/**
 * Weekly check for US listings that show another church's address (see
 * scripts/lib/wrong-church-audit.ts). Mails the admins only the listings that
 * are new since the previous run; the full set is kept in app_kv so a listing
 * is reported once. Never changes church data.
 *
 * Usage:
 *   pnpm exec tsx scripts/audit-wrong-church.ts            # report new findings, save the set
 *   pnpm exec tsx scripts/audit-wrong-church.ts --seed     # save the current set without mailing
 *   pnpm exec tsx scripts/audit-wrong-church.ts --dry-run  # print only
 */
import { createD1Client } from "./lib/cloudflare-d1.mjs";
import { loadLocalEnv } from "./lib/local-env.mjs";
import { auditListings, type AuditFinding, type AuditRow } from "./lib/wrong-church-audit";

loadLocalEnv(process.cwd());
const SEED = process.argv.includes("--seed");
const DRY = process.argv.includes("--dry-run");
const KV_KEY = "wrong_church_audit";
const SITE = "https://gospelchannel.com";
const db = createD1Client(process.env);

async function loadRows(): Promise<AuditRow[]> {
  const rows: AuditRow[] = [];
  for (let last = ""; ;) {
    const page = (await db.query(
      `SELECT c.slug, c.name, c.location, e.street_address AS addr, e.latitude AS lat, e.longitude AS lng,
              json_extract(e.sources, '$.psalmlog.slug') AS pslug
       FROM churches c LEFT JOIN church_enrichments e ON e.church_slug = c.slug
       WHERE c.status = 'approved' AND c.country = 'United States' AND c.slug > ?
       ORDER BY c.slug LIMIT 4000`,
      [last],
    )) as AuditRow[];
    if (!page.length) break;
    rows.push(...page);
    last = page[page.length - 1].slug;
  }
  return rows;
}

const escape = (s: string | null | undefined) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function emailHtml(fresh: AuditFinding[], total: number, hidden: number): string {
  const rows = fresh.slice(0, 60).map((f) => `
    <tr>
      <td style="padding:6px 8px;border-bottom:1px solid #eee"><a href="${SITE}/church/${f.slug}">${escape(f.name)}</a><br><span style="color:#777">${escape(f.location)}</span></td>
      <td style="padding:6px 8px;border-bottom:1px solid #eee">${escape(f.addr) || "<span style=\"color:#999\">ingen adress</span>"}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #eee">${f.reasons.map(escape).join("<br>")}</td>
    </tr>`).join("");
  return `
<div style="font-family:-apple-system,Segoe UI,sans-serif;font-size:14px;color:#222;max-width:860px">
  <p><strong>${fresh.length}</strong> nya kyrkor i USA kan visa en annan kyrkas adress sedan förra veckan.
  Totalt flaggade: ${total}, varav ${hidden} redan döljs på sajten för att adressen ligger i fel delstat.</p>
  <p>Inget har ändrats automatiskt. Be Claude granska listan mot Google och rätta de som är fel, på samma sätt som 1 december.</p>
  <table style="border-collapse:collapse;width:100%">
    <tr style="text-align:left;background:#f6f3ef"><th style="padding:6px 8px">Kyrka</th><th style="padding:6px 8px">Adress på sidan</th><th style="padding:6px 8px">Varför</th></tr>
    ${rows}
  </table>
  ${fresh.length > 60 ? `<p>…och ${fresh.length - 60} till.</p>` : ""}
</div>`.trim();
}

async function sendEmail(to: string, subject: string, html: string) {
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": process.env.BREVO_API_KEY!, "Content-Type": "application/json" },
    body: JSON.stringify({
      sender: { name: "GospelChannel Reports", email: process.env.NOTIFY_FROM_EMAIL || "noreply@gospelchannel.com" },
      to: [{ email: to }],
      subject,
      htmlContent: html,
    }),
  });
  if (!res.ok) throw new Error(`Brevo error ${res.status}: ${await res.text().catch(() => "")}`);
}

async function main() {
  const rows = await loadRows();
  const findings = auditListings(rows);
  const hidden = findings.filter((f) => f.reasons.some((r) => r.startsWith("annan delstat"))).length;
  const stored = (await db.query("SELECT value FROM app_kv WHERE key = ?", [KV_KEY])) as Array<{ value: string }>;
  const previous = new Set<string>(stored[0] ? JSON.parse(stored[0].value).slugs ?? [] : []);
  const fresh = findings.filter((f) => !previous.has(f.slug));
  console.log(`US listings ${rows.length} | flagged ${findings.length} (hidden on site ${hidden}) | new since last run ${fresh.length}`);
  for (const f of fresh.slice(0, 20)) console.log(`  ${f.slug} | ${f.addr ?? "-"} | ${f.reasons.join("; ")}`);
  if (DRY) return;

  if (!SEED && fresh.length > 0) {
    if (!process.env.BREVO_API_KEY) throw new Error("Missing BREVO_API_KEY");
    const admins = (await db.query(`SELECT email FROM "user" WHERE role = 'admin' ORDER BY email`)) as Array<{ email: string }>;
    if (!admins.length) throw new Error("No admin users found in database");
    const subject = `GospelChannel: ${fresh.length} ${fresh.length === 1 ? "kyrka" : "kyrkor"} kan visa fel kyrkas adress`;
    for (const { email } of admins) await sendEmail(email, subject, emailHtml(fresh, findings.length, hidden));
    console.log(`Mailed ${admins.length} admin(s).`);
  }

  const value = JSON.stringify({ date: new Date().toISOString(), slugs: findings.map((f) => f.slug) });
  await db.query(
    "INSERT INTO app_kv (key, value, updated_at) VALUES (?, ?, unixepoch() * 1000) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    [KV_KEY, value],
  );
  console.log(`Saved ${findings.length} flagged listings as the new baseline.`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
