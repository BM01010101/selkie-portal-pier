import { useQueryClient, useSuspenseQuery, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, Outlet, redirect, useRouter } from "@tanstack/react-router";
import { toast } from "sonner";

import { Wordmark } from "@/components/Wordmark";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { getAdminAccess } from "@/lib/admin.functions";
import { lovable } from "@/integrations/lovable-client";
import { avatarQuery, profileQuery } from "@/lib/profile";

// Everything under this layout needs a signed-in person. Profile data is read in the browser as
// that person, so the layout renders there only.
export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: ({ context }) => {
    if (!context.session) throw redirect({ to: "/auth" });
    return { userId: context.session.user.id, email: context.session.user.email ?? "" };
  },
  loader: ({ context }) => context.queryClient.ensureQueryData(profileQuery(context.userId)),
  component: SignedInLayout,
});

function SignedInLayout() {
  const { userId, email } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const router = useRouter();
  const { data: profile } = useSuspenseQuery(profileQuery(userId));
  const { data: avatar } = useQuery(avatarQuery(profile.avatar_url));
  // The Admin tab appears for accounts that hold the admin role.
  const { data: access } = useQuery({
    queryKey: ["admin", "access"],
    queryFn: () => getAdminAccess(),
    staleTime: 60_000,
  });
  const navItems: { to: "/session" | "/profile" | "/admin"; label: string }[] = [
    { to: "/session", label: "Desktop" },
    { to: "/profile", label: "Profile" },
  ];
  if (access?.admin) navItems.push({ to: "/admin", label: "Admin" });
  const name = profile.display_name || email;

  function signOut() {
    // Started straight from the click so the browser allows the sign-out window.
    void lovable.auth.signOut({ callbackURL: "/" }).then(async (result) => {
      if (result?.error) return void toast.error("Sign-out did not go through. Please try again.");
      await queryClient.cancelQueries();
      queryClient.clear();
      void router.invalidate();
    });
  }

  function manageAccount() {
    const { error } = lovable.auth.openAccount({ locale: "en" });
    if (error) toast.error("Your account page could not be opened.");
  }

  return (
    <div className="flex min-h-screen flex-col bg-surface">
      <header className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 border-b border-border px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-6">
          <Link to="/session" className="shrink-0">
            <Wordmark />
          </Link>
          <nav className="flex gap-1 text-sm">
            {navItems.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className="rounded-md px-3 py-1.5 text-muted-foreground hover:text-foreground"
                activeProps={{ className: "bg-secondary text-foreground" }}
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden max-w-40 truncate text-sm text-muted-foreground sm:block">{name}</span>
          <Avatar className="size-8 shrink-0">
            {avatar ? <AvatarImage src={avatar} alt="" /> : null}
            <AvatarFallback className="bg-secondary text-xs">{name.slice(0, 2).toUpperCase()}</AvatarFallback>
          </Avatar>
          <Button variant="ghost" size="sm" onClick={manageAccount}>
            Manage account
          </Button>
          <Button variant="ghost" size="sm" onClick={signOut}>
            Sign out
          </Button>
        </div>
      </header>
      <main className="flex-1">
        <Outlet />
      </main>
    </div>
  );
}
