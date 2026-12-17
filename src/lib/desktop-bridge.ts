// Who may use the preview desktop bridge (dev/selkies-preview.ts), and which account the desktop
// runs as. The desktop is a workspace session anyone signed in can reach, so it never runs as
// root, and there is no admin role: a signed-in account is enough.

export type BridgeAuth = { supabaseUrl: string; supabaseKey: string };

/** "ok" when the bearer token belongs to a signed-in account, whatever its role. */
export async function verifyBridgeAccount(
  auth: BridgeAuth,
  authorization: string | undefined,
): Promise<"ok" | "signed-out"> {
  if (!authorization?.startsWith("Bearer ") || auth.supabaseUrl === "") return "signed-out";
  const who = await fetch(`${auth.supabaseUrl}/auth/v1/user`, {
    headers: { authorization, apikey: auth.supabaseKey, "content-type": "application/json" },
  }).catch(() => null);
  return who?.ok === true ? "ok" : "signed-out";
}

export type DesktopAccount = { name: string; uid: number; gid: number; home: string };

const NOBODY_UID = 65534;

/**
 * The unprivileged account the desktop runs as, read from /etc/passwd. Root is never returned, and
 * a requested account must be a regular one, so a misconfiguration cannot turn into a root session.
 */
export function desktopAccount(passwd: string, requested?: string): DesktopAccount | null {
  const accounts = passwd.split("\n").flatMap((line): DesktopAccount[] => {
    const [name, , uid, gid, , home] = line.split(":");
    const id = Number(uid);
    const group = Number(gid);
    if (!name || !uid || !gid || !home) return [];
    if (!Number.isInteger(id) || !Number.isInteger(group)) return [];
    if (id === 0 || id < 1000 || id >= NOBODY_UID) return [];
    if (!home.startsWith("/") || home === "/nonexistent") return [];
    return [{ name, uid: id, gid: group, home }];
  });
  if (requested !== undefined && requested !== "")
    return accounts.find((a) => a.name === requested) ?? null;
  return (
    accounts.find((a) => a.name === "node") ?? accounts.sort((a, b) => a.uid - b.uid)[0] ?? null
  );
}
