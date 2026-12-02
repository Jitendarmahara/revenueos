// Swap AIRCALL_API_BASE + creds to switch sandbox -> real Aircall (Basic auth).
const SANDBOX_BASE = "https://app.isellforyou.com/api/public/sandbox/aircall/v1";

export interface AircallConfig {
  baseUrl: string;
  authHeader?: string;
}

export function aircallConfig(): AircallConfig {
  const baseUrl = (process.env.AIRCALL_API_BASE || SANDBOX_BASE).replace(/\/+$/, "");
  const id = process.env.AIRCALL_API_ID;
  const token = process.env.AIRCALL_API_TOKEN;
  const authHeader =
    id && token ? "Basic " + Buffer.from(`${id}:${token}`).toString("base64") : undefined;
  return { baseUrl, authHeader };
}

export function isRealAircall(): boolean {
  return aircallConfig().baseUrl.includes("api.aircall.io");
}
