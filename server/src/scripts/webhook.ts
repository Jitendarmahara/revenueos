// Manage the Aircall webhook subscription for the live coach.
//   npm run webhook list
//   npm run webhook create https://api.jitendar.xyz/webhooks/aircall
//   npm run webhook delete <webhook_id>
// create/delete WRITE to the Aircall account — run deliberately.
// Load server/.env natively (no dotenv dependency); harmless if already in the shell env.
try { (process as any).loadEnvFile?.(); } catch {}
import { aircallConfig } from "../services/aircall/config.js";

const EVENTS = ["realtime_transcription.utterances_received", "call.created", "call.ended", "call.hungup"];

async function api(path: string, init?: RequestInit) {
  const { baseUrl, authHeader } = aircallConfig();
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(authHeader ? { Authorization: authHeader } : {}), ...(init?.headers ?? {}) },
  });
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: res.status, body };
}

async function main() {
  const [cmd, arg] = process.argv.slice(2);

  if (cmd === "list" || !cmd) {
    const { status, body } = await api("/webhooks");
    console.log("status", status);
    for (const w of body?.webhooks ?? []) {
      console.log(`- ${w.webhook_id ?? w.id}  ${w.url}`);
      console.log(`    events: ${(w.events ?? []).join(", ")}`);
    }
    return;
  }

  if (cmd === "create") {
    if (!arg) return console.error("usage: webhook create <https-url>");
    const { status, body } = await api("/webhooks", {
      method: "POST",
      body: JSON.stringify({ url: arg, events: EVENTS, custom_name: "RevenueOS live coach" }),
    });
    console.log("status", status);
    console.log(JSON.stringify(body, null, 2));
    const token = body?.webhook?.token ?? body?.token;
    if (token) console.log(`\n>>> Put this in server/.env:\nAIRCALL_WEBHOOK_TOKEN=${token}`);
    return;
  }

  if (cmd === "delete") {
    if (!arg) return console.error("usage: webhook delete <webhook_id>");
    const { status, body } = await api(`/webhooks/${arg}`, { method: "DELETE" });
    console.log("status", status, body ?? "");
    return;
  }

  console.error("commands: list | create <url> | delete <id>");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
