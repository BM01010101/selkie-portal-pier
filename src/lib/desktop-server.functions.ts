import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { normalizeServerAddress } from "@/lib/desktop-server";

export type DesktopServer = { access: boolean; url: string | null };

/** The desktop server's address, given to every signed-in account. */
export const getDesktopServer = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async (): Promise<DesktopServer> => {
    return { access: true, url: normalizeServerAddress(process.env["DESKTOP_SERVER_URL"]) };
  });
