import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getAdminAccess, listAccounts, setAdminRole } from "@/lib/admin.functions";

export const Route = createFileRoute("/_authenticated/admin")({
  head: () => ({
    meta: [
      { title: "Accounts — Deskport" },
      { name: "description", content: "Every Deskport account and who holds the admin role." },
      { property: "og:title", content: "Accounts — Deskport" },
      {
        property: "og:description",
        content: "Every Deskport account and who holds the admin role.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AdminPage,
});

const ACCESS_KEY = ["admin", "access"] as const;
const ACCOUNTS_KEY = ["admin", "accounts"] as const;
const layout = getRouteApi("/_authenticated");

function AdminPage() {
  const { userId } = layout.useRouteContext();
  const queryClient = useQueryClient();
  const access = useQuery({
    queryKey: ACCESS_KEY,
    queryFn: () => getAdminAccess(),
    staleTime: 60_000,
  });

  const accounts = useQuery({
    queryKey: ACCOUNTS_KEY,
    queryFn: () => listAccounts(),
    enabled: access.data?.admin === true,
    // Two service-role reads per load; a focus change should not repeat them.
    staleTime: 30_000,
    retry: false,
  });

  const toggle = useMutation({
    mutationFn: (vars: { userId: string; admin: boolean }) => setAdminRole({ data: vars }),
    onSuccess: (_result, vars) => {
      toast.success(vars.admin ? "Admin role granted" : "Admin role removed");
      return queryClient.invalidateQueries({ queryKey: ACCOUNTS_KEY });
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "That change could not be saved."),
  });

  return (
    <div className="mx-auto max-w-3xl p-4 sm:p-6">
      <h1 className="text-lg font-semibold">Accounts</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Every account in this app, and who holds the admin role.
      </p>

      {access.isPending ? (
        <p className="mt-6 text-sm text-muted-foreground">Checking access…</p>
      ) : access.isError || !access.data?.admin ? (
        <div className="mt-6 rounded-lg border border-border bg-card p-6">
          <h2 className="font-medium">Admin access required</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            This area is only for accounts that hold the admin role.
          </p>
        </div>
      ) : (
        <div className="mt-6 overflow-hidden rounded-lg border border-border bg-card">
          {accounts.isPending ? (
            <p className="p-6 text-sm text-muted-foreground">Loading accounts…</p>
          ) : accounts.isError ? (
            <div className="p-6">
              <h2 className="font-medium">The accounts could not be loaded</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                The list of accounts did not load. Reload this page to try again.
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                {accounts.error instanceof Error ? accounts.error.message : "Unknown error"}
              </p>
            </div>
          ) : accounts.data.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">No accounts yet.</p>
          ) : (
            <ul className="divide-y divide-border">
              {accounts.data.map((account) => (
                <li
                  key={account.id}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-4 py-3 sm:px-6"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-xs">
                      {account.displayName.slice(0, 2).toUpperCase()}
                    </span>
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 truncate text-sm font-medium">
                        {account.displayName}
                        {account.isAdmin ? <Badge variant="secondary">Admin</Badge> : null}
                      </p>
                      {account.createdAt ? (
                        <p className="truncate text-xs text-muted-foreground">
                          First signed in{" "}
                          {new Date(account.createdAt).toLocaleDateString(undefined, {
                            day: "numeric",
                            month: "short",
                            year: "numeric",
                          })}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  {account.isAdmin ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={toggle.isPending || account.id === userId}
                      title={
                        account.id === userId ? "You cannot remove your own admin role." : undefined
                      }
                      onClick={() => toggle.mutate({ userId: account.id, admin: false })}
                    >
                      Remove admin
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={toggle.isPending}
                      onClick={() => toggle.mutate({ userId: account.id, admin: true })}
                    >
                      Make admin
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
