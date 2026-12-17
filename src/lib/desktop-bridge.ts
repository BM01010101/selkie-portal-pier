// Who may use the preview desktop bridge (dev/selkies-preview.ts), and which account the desktop
// runs as. Every signed-in account gets a desktop of its own, so it never runs as root, and there
// is no admin role: a signed-in account is enough, and it only ever reaches its own desktop.

export type BridgeAuth = { supabaseUrl: string; supabaseKey: string };

/** The signed-in account a request belongs to. */
export type BridgeAccount = { id: string };

/** The account the bearer token belongs to, whatever its role, or "signed-out". */
export async function verifyBridgeAccount(
  auth: BridgeAuth,
  authorization: string | undefined,
): Promise<BridgeAccount | "signed-out"> {
  if (!authorization?.startsWith("Bearer ") || auth.supabaseUrl === "") return "signed-out";
  // The backend checks the token and returns only the caller's own profile row, whose id is the
  // account id. Anything but exactly one row is refused, so a wider read rule could never let
  // one account in as another.
  const who = await fetch(`${auth.supabaseUrl}/rest/v1/profiles?select=id&limit=2`, {
    headers: { authorization, apikey: auth.supabaseKey, "content-type": "application/json" },
  }).catch(() => null);
  if (who?.ok !== true) return "signed-out";
  const rows = (await who.json().catch(() => null)) as { id?: unknown }[] | null;
  if (!Array.isArray(rows) || rows.length !== 1) return "signed-out";
  const id = typeof rows[0]?.id === "string" ? rows[0].id.trim() : "";
  return id === "" ? "signed-out" : { id };
}

export type DesktopAccount = { name: string; uid: number; gid: number; home: string };

const NOBODY_UID = 65534;

/** The home of one account's desktop: keyed by the account, so it is the same on every restart. */
export function desktopHomePath(homesRoot: string, key: string): string {
  return `${homesRoot}/${key}`;
}

/** The unix account one signed-in account's desktop runs as, so no desktop reads another's home. */
export function desktopLoginName(key: string): string {
  return `desk-${key.slice(0, 12)}`;
}

/**
 * That account's uid: derived from the key, inside the regular-account range desktopAccount
 * accepts, so it stays the same after a restart and its home keeps its owner.
 */
export function desktopLoginUid(key: string): number {
  return 20000 + (parseInt(key.slice(0, 8), 16) % 40000);
}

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
