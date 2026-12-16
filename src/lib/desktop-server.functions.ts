import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { normalizeServerAddress } from "@/lib/desktop-server";

export type DesktopServer = { access: boolean; url: string | null };

/** The desktop server's address, given only to accounts the owner made admins. */
export const getDesktopServer = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<DesktopServer> => {
    const { data, error } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (error || data !== true) return { access: false, url: null };
    return { access: true, url: normalizeServerAddress(process.env["DESKTOP_SERVER_URL"]) };
  });
