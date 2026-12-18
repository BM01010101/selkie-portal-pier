import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type AdminAccount = {
  id: string;
  displayName: string;
  isAdmin: boolean;
  createdAt: string | null;
};

/** Whether the signed-in account holds the admin role — the gate for the admin screens. */
export const getAdminAccess = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ admin: boolean }> => {
    const { data, error } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (error) throw error;
    return { admin: data === true };
  });

/**
 * Admin only: every account with its roles, read through the service-role client.
 * Accounts are the app's own `profiles` rows — the sign-in hook creates one per account —
 * so the list needs no external identity service credentials.
 */
export const listAccounts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminAccount[]> => {
    const role = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (role.error) throw role.error;
    if (!role.data) throw new Error("Admin access is required.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [profiles, roles] = await Promise.all([
      supabaseAdmin.from("profiles").select("id,display_name,created_at"),
      supabaseAdmin.from("user_roles").select("user_id,role"),
    ]);
    if (profiles.error) throw profiles.error;
    if (roles.error) throw roles.error;

    const admins = new Set(
      (roles.data ?? []).filter((row) => row.role === "admin").map((row) => row.user_id),
    );

    return (profiles.data ?? [])
      .map((row) => ({
        id: row.id,
        displayName: row.display_name || "Account",
        isAdmin: admins.has(row.id),
        createdAt: row.created_at ?? null,
      }))
      .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  });

/** Admin only: grants or removes the admin role. `user_roles` is writable with the service key. */
export const setAdminRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) =>
    z.object({ userId: z.string().uuid(), admin: z.boolean() }).parse(input),
  )
  .handler(async ({ data, context }): Promise<{ admin: boolean }> => {
    const role = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (role.error) throw role.error;
    if (!role.data) throw new Error("Admin access is required.");
    if (data.userId === context.userId && !data.admin) {
      throw new Error("You cannot remove your own admin role.");
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    if (data.admin) {
      const { error } = await supabaseAdmin
        .from("user_roles")
        .upsert({ user_id: data.userId, role: "admin" }, { onConflict: "user_id,role" });
      if (error) throw error;
    } else {
      const { error } = await supabaseAdmin
        .from("user_roles")
        .delete()
        .eq("user_id", data.userId)
        .eq("role", "admin");
      if (error) throw error;
    }
    return { admin: data.admin };
  });
