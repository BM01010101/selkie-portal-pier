import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { createFileRoute, Link, redirect, useRouter } from "@tanstack/react-router";
import { toast } from "sonner";

import { Wordmark } from "@/components/Wordmark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { claimAdminRole } from "@/lib/admin-role.functions";
import { supabase } from "@/integrations/supabase/client";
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
      { name: "description", content: "Sign in to Deskport with your email." },
      { property: "og:title", content: "Sign in — Deskport" },
      { property: "og:description", content: "Sign in to Deskport with your email." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"in" | "up">("in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  // The owner's account holds the admin role, granted here on every sign-in.
  function openDesktop() {
    void claimAdminRole().catch(() => {});
    void navigate({ to: "/session", replace: true });
  }

  // Someone who is already signed in goes straight to their desktop.
  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => {
      if (data.session) openDesktop();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigate]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      if (mode === "in") {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) return void toast.error(error.message);
        openDesktop();
      } else {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: `${window.location.origin}/auth`, data: { display_name: name.trim() } },
        });
        if (error) return void toast.error(error.message);
        if (data.session) openDesktop();
        else setSent(true);
      }
    } finally {
      setBusy(false);
    }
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
        {sent ? (
          <div className="text-center">
            <h1 className="text-xl font-semibold">Check your email</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              We sent a confirmation link to {email}. Open it to finish creating your account.
            </p>
            <Button className="mt-6 w-full" variant="secondary" onClick={() => { setSent(false); setMode("in"); }}>
              Back to sign in
            </Button>
          </div>
        ) : (
          <>
            <h1 className="text-xl font-semibold">{mode === "in" ? "Welcome back" : "Create your account"}</h1>
            <form onSubmit={(e) => void submit(e)} className="mt-5 grid gap-4">
              {mode === "up" && (
                <div className="grid gap-1.5">
                  <Label htmlFor="name">Display name</Label>
                  <Input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="name" />
                </div>
              )}
              <div className="grid gap-1.5">
                <Label htmlFor="email">Email</Label>
                <Input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password"
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={mode === "in" ? "current-password" : "new-password"}
                />
              </div>
              <Button type="submit" disabled={busy}>
                {mode === "in" ? "Sign in" : "Create account"}
              </Button>
            </form>
            <p className="mt-5 text-center text-sm text-muted-foreground">
              {mode === "in" ? "New here?" : "Already have an account?"}{" "}
              <button
                type="button"
                className="font-medium text-primary underline-offset-4 hover:underline"
                onClick={() => setMode(mode === "in" ? "up" : "in")}
              >
                {mode === "in" ? "Create an account" : "Sign in instead"}
              </button>
            </p>
          </>
        )}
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
