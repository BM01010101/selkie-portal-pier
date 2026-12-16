import { createFileRoute, Link } from "@tanstack/react-router";

import { Wordmark } from "@/components/Wordmark";
import { Button } from "@/components/ui/button";

const description = "Start a Selkies remote desktop, pick its resolution and sound, and watch it in your browser.";

// The home route ships no og:image, so serve-time hosting can inject the
// project's social preview (explicit og:image or latest screenshot).
export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Deskport — a remote desktop in your browser" },
      { name: "description", content: description },
      { property: "og:title", content: "Deskport — a remote desktop in your browser" },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  return (
    <div className="flex min-h-screen flex-col bg-surface">
      <header className="flex items-center justify-between px-6 py-5">
        <Wordmark />
        <Button asChild variant="ghost" size="sm">
          <Link to="/auth">Sign in</Link>
        </Button>
      </header>
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-6 pb-24">
        <p className="font-mono text-xs tracking-[0.25em] text-primary uppercase">Selkies 2.3.0 · 1080p</p>
        <h1 className="mt-5 max-w-3xl text-5xl leading-[1.05] font-bold tracking-tight text-balance sm:text-7xl">
          A whole desktop, one tab away.
        </h1>
        <p className="mt-6 max-w-xl text-lg text-muted-foreground">
          Choose the screen size, switch sound on or off, and start. Your choices are remembered for
          next time.
        </p>
        <div className="mt-10 flex flex-wrap gap-3">
          <Button asChild size="lg">
            <Link to="/session">Open your desktop</Link>
          </Button>
        </div>
        <dl className="mt-16 grid gap-px overflow-hidden rounded-lg border border-border bg-border font-mono text-sm sm:grid-cols-3">
          {[
            ["Resolution", "720p to 1440p"],
            ["Sound", "On or off"],
            ["Accounts", "Email, Google, Lovable"],
          ].map(([term, value]) => (
            <div key={term} className="bg-background p-5">
              <dt className="text-xs tracking-widest text-muted-foreground uppercase">{term}</dt>
              <dd className="mt-2 text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      </main>
    </div>
  );
}
