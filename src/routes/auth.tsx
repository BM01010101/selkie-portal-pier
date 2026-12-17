import { createFileRoute, Link, redirect, useRouter } from "@tanstack/react-router";
import { toast } from "sonner";

import { Wordmark } from "@/components/Wordmark";
import { Button } from "@/components/ui/button";
import { lovable } from "@/integrations/lovable-client";

type AuthSearch = { error?: string; error_description?: string };

export const Route = createFileRoute("/auth")({
  validateSearch: (search: Record<string, unknown>): AuthSearch => ({
    ...(typeof search["error"] === "string" ? { error: search["error"] } : {}),
    ...(typeof search["error_description"] === "string" ? { error_description: search["error_description"] } : {}),
  }),
  // Someone who is already signed in goes straight to their desktop.
  beforeLoad: ({ context }) => {
    if (context.session) throw redirect({ to: "/session" });
  },
  head: () => ({
    meta: [
      { title: "Sign in — Deskport" },
      { name: "description", content: "Sign in to Deskport with email, Google or Lovable." },
      { property: "og:title", content: "Sign in — Deskport" },
      { property: "og:description", content: "Sign in to Deskport with email, Google or Lovable." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

const OPTIONS = { callbackURL: "/session", errorCallbackURL: "/auth", locale: "en" };

function AuthPage() {
  const router = useRouter();
  const { error, error_description: description } = Route.useSearch();

  function finish(result: { error?: unknown } | undefined | void) {
    if (result?.error) return void toast.error("That sign-in did not go through. Please try again.");
    void router.invalidate();
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-surface px-4 py-12">
      <Link to="/" className="mb-8">
        <Wordmark />
      </Link>
      <div className="w-full max-w-sm rounded-lg border border-border bg-card p-6">
        <h1 className="text-xl font-semibold">Welcome to Deskport</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Sign in with Google, Lovable or your email on the next page.
        </p>
        {error ? (
          <p role="alert" className="mt-4 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
            {error === "access_denied" ? "This account is not allowed in." : "Sign-in did not complete."}
            {description ? ` ${description}` : ""} Please try again.
          </p>
        ) : null}
        <div className="mt-6 grid gap-2">
          <Button type="button" onClick={() => void lovable.auth.signIn(OPTIONS).then(finish)}>
            Sign in
          </Button>
          <Button type="button" variant="outline" onClick={() => void lovable.auth.signUp(OPTIONS).then(finish)}>
            Create account
          </Button>
        </div>
      </div>
    </div>
  );
}
