import { getAuth } from "@/integrations/supabase/auth-factory";
import type { SessionSettings } from "@/lib/session-settings";

// Talks to the preview-only desktop bridge (dev/selkies-preview.ts). It does not exist in the
// published app, where every call reports the desktop as unavailable.
export type DesktopStatus =
  | { available: false }
  | { available: true; running: false; forbidden?: true }
  | { available: true; running: true; path: string; settings: SessionSettings };

export type RunningDesktop = Extract<DesktopStatus, { running: true }>;

export function runningDesktop(status: DesktopStatus | undefined): RunningDesktop | null {
  return status !== undefined && "path" in status && status.running ? (status as RunningDesktop) : null;
}

async function call(action: "status" | "start" | "stop" | "terminal", body?: SessionSettings): Promise<DesktopStatus> {
  const { data } = await (await getAuth()).getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Sign in first");
  const res = await fetch(`/desktop-control/${action}`, {
    method: action === "status" ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!(res.headers.get("content-type") ?? "").includes("application/json")) return { available: false };
  const payload = (await res.json()) as DesktopStatus & { error?: string };
  // Only accounts the owner made admins may use the desktop.
  if (res.status === 403) return { available: true, running: false, forbidden: true };
  if (!res.ok) throw new Error(payload.error ?? "The desktop did not respond");
  return payload;
}

export const getDesktopStatus = () => call("status").catch((): DesktopStatus => ({ available: false }));
export const startDesktop = (settings: SessionSettings) => call("start", settings);
export const stopDesktop = () => call("stop");
/** Opens another terminal window on the running desktop. */
export const openDesktopTerminal = () => call("terminal");
