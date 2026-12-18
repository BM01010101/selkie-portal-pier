import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { supabase } from "@/integrations/supabase/client";
import { getDesktopServer } from "@/lib/desktop-server.functions";
import { getDesktopStatus, openDesktopTerminal, runningDesktop, startDesktop, stopDesktop } from "@/lib/desktop-control";
import { profileQuery } from "@/lib/profile";
import { DESKTOPS, normalizeSessionSettings, RESOLUTIONS, resolutionId, type SessionSettings } from "@/lib/session-settings";

export const Route = createFileRoute("/_authenticated/session")({
  head: () => ({
    meta: [
      { title: "Desktop — Deskport" },
      { name: "description", content: "Start your remote desktop and choose its resolution and sound." },
      { property: "og:title", content: "Desktop — Deskport" },
      { property: "og:description", content: "Start your remote desktop and choose its resolution and sound." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SessionPage,
});

const layout = getRouteApi("/_authenticated");
const STATUS_KEY = ["desktop-status"];

function SessionPage() {
  const { userId } = layout.useRouteContext();
  const queryClient = useQueryClient();
  const { data: profile } = useSuspenseQuery(profileQuery(userId));
  // Checking the status verifies the token against the backend, so it is not repeated every time
  // the tab regains focus; starting and stopping write the fresh status into the cache.
  const { data: status } = useQuery({
    queryKey: STATUS_KEY,
    queryFn: getDesktopStatus,
    staleTime: 15_000,
  });
  const fetchServer = useServerFn(getDesktopServer);
  const { data: server } = useQuery({ queryKey: ["desktop-server"], queryFn: () => fetchServer() });

  const saved = normalizeSessionSettings({
    audio: profile.session_audio,
    width: profile.session_width,
    height: profile.session_height,
    transport: profile.session_transport,
    desktop: profile.session_desktop,
  });

  // Each change is saved to the person's profile right away, so it is there next time.
  const save = useMutation({
    mutationFn: async (next: SessionSettings) => {
      const { error } = await supabase
        .from("profiles")
        .update({
          session_audio: next.audio,
          session_width: next.width,
          session_height: next.height,
          session_transport: next.transport,
          session_desktop: next.desktop,
        })
        .eq("id", userId);
      if (error) throw error;
    },
    onMutate: (next) => {
      queryClient.setQueryData(profileQuery(userId).queryKey, (old) =>
        old
          ? {
              ...old,
              session_audio: next.audio,
              session_width: next.width,
              session_height: next.height,
              session_transport: next.transport,
              session_desktop: next.desktop,
            }
          : old,
      );
    },
    onError: () => toast.error("Your settings could not be saved."),
    onSettled: () => queryClient.invalidateQueries({ queryKey: profileQuery(userId).queryKey }),
  });

  const start = useMutation({
    mutationFn: () => startDesktop(saved),
    onSuccess: (next) => queryClient.setQueryData(STATUS_KEY, next),
    onError: () => toast.error("The desktop could not be started."),
  });
  const stop = useMutation({
    mutationFn: stopDesktop,
    onSuccess: (next) => queryClient.setQueryData(STATUS_KEY, next),
    onError: () => toast.error("The desktop could not be stopped."),
  });
  const terminal = useMutation({
    mutationFn: openDesktopTerminal,
    onSuccess: () => toast.success("Terminal opened on the desktop."),
    onError: () => toast.error("The terminal could not be opened."),
  });

  const running = runningDesktop(status);
  const forbidden = (status !== undefined && "forbidden" in status) || server?.access === false;
  const unavailable = status?.available === false && !forbidden;
  const changed =
    running !== null &&
    (running.settings.audio !== saved.audio ||
      running.settings.width !== saved.width ||
      running.settings.transport !== saved.transport ||
      running.settings.desktop !== saved.desktop ||
      running.settings.height !== saved.height);

  // When the owner's desktop server is connected, it replaces the workspace test desktop.
  if (server?.url) return <ServerDesktop url={server.url} />;

  return (
    <div className="grid gap-6 p-4 sm:p-6 xl:grid-cols-[20rem_minmax(0,1fr)]">
      <section className="h-fit rounded-lg border border-border bg-card p-5">
        <h1 className="text-lg font-semibold">Session settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">Saved to your account as you change them.</p>

        <div className="mt-6 grid gap-2">
          <Label htmlFor="desktop">Desktop</Label>
          <Select
            value={saved.desktop}
            onValueChange={(value) => save.mutate({ ...saved, desktop: value === "tiny11" ? "tiny11" : "mint" })}
          >
            <SelectTrigger id="desktop" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DESKTOPS.map((d) => (
                <SelectItem key={d.id} value={d.id}>
                  {d.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="mt-5 grid gap-2">
          <Label htmlFor="resolution">Desktop resolution</Label>
          <Select
            value={resolutionId(saved)}
            onValueChange={(id) => {
              const r = RESOLUTIONS.find((item) => item.id === id);
              if (r) save.mutate({ ...saved, width: r.width, height: r.height });
            }}
          >
            <SelectTrigger id="resolution" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {RESOLUTIONS.map((r) => (
                <SelectItem key={r.id} value={r.id}>
                  {r.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="mt-5 flex items-center justify-between gap-4">
          <div>
            <Label htmlFor="audio">Audio</Label>
            <p className="text-sm text-muted-foreground">Play the desktop's sound in this tab.</p>
          </div>
          <Switch id="audio" checked={saved.audio} onCheckedChange={(audio) => save.mutate({ ...saved, audio })} />
        </div>

        <div className="mt-5 grid gap-2">
          <Label htmlFor="transport">Streaming</Label>
          <Select
            value={saved.transport}
            onValueChange={(value) => save.mutate({ ...saved, transport: value === "webrtc" ? "webrtc" : "websockets" })}
          >
            <SelectTrigger id="transport" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="websockets">WebSocket (works everywhere)</SelectItem>
              <SelectItem value="webrtc">WebRTC (lower delay)</SelectItem>
            </SelectContent>
          </Select>
          {saved.transport === "webrtc" && (
            <p className="text-sm text-muted-foreground">
              Needs a direct connection between your browser and the desktop. If the picture stays black, switch back to
              WebSocket.
            </p>
          )}
        </div>

        <div className="mt-6 grid gap-2">
          <Button onClick={() => start.mutate()} disabled={start.isPending || unavailable || forbidden || status === undefined}>
            {start.isPending ? "Starting…" : running ? "Restart with these settings" : "Start desktop"}
          </Button>
          {running && (
            <Button variant="outline" onClick={() => terminal.mutate()} disabled={terminal.isPending || start.isPending}>
              Open terminal
            </Button>
          )}
          {running && (
            <Button variant="secondary" onClick={() => stop.mutate()} disabled={stop.isPending || start.isPending}>
              Stop desktop
            </Button>
          )}
        </div>
        {changed && !start.isPending && (
          <p className="mt-3 text-sm text-muted-foreground">Restart to apply your new settings.</p>
        )}
        <p className="mt-6 border-t border-border pt-4 font-mono text-xs text-muted-foreground">
          {running
            ? `Running · ${DESKTOPS.find((d) => d.id === running.settings.desktop)?.label ?? "Tiny 11"} · ${running.settings.width}×${running.settings.height} · audio ${running.settings.audio ? "on" : "off"} · ${running.settings.transport === "webrtc" ? "WebRTC" : "WebSocket"}`
            : unavailable
              ? "Not available here"
              : forbidden
                ? "No desktop access"
                : "Stopped"}
        </p>
      </section>

      <section className="min-w-0">
        <div
          className="relative w-full overflow-hidden rounded-lg border border-border bg-background"
          style={{ aspectRatio: `${(running?.settings ?? saved).width} / ${(running?.settings ?? saved).height}` }}
        >
          {running && !start.isPending ? (
            <iframe
              key={running.path}
              src={running.path}
              title="Remote desktop"
              className="absolute inset-0 size-full"
              allow="autoplay; fullscreen; clipboard-read; clipboard-write; gamepad; microphone"
            />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
              <p className="font-mono text-xs tracking-[0.25em] text-primary uppercase">
                {start.isPending ? "Starting" : unavailable ? "Unavailable" : forbidden ? "No access" : "No signal"}
              </p>
              <p className="max-w-md text-sm text-muted-foreground">
                {start.isPending
                  ? "Bringing the desktop up. The first start can take up to a minute."
                  : unavailable
                    ? "This test desktop only runs inside the workspace preview, so it cannot be started from here."
                    : forbidden
                      ? "Your account has not been given desktop access. Ask the owner to turn it on for you."
                      : "Choose your settings and start the desktop to see it here."}
              </p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function ServerDesktop({ url }: { url: string }) {
  return (
    <div className="grid gap-6 p-4 sm:p-6 xl:grid-cols-[20rem_minmax(0,1fr)]">
      <section className="h-fit rounded-lg border border-border bg-card p-5">
        <h1 className="text-lg font-semibold">Desktop server</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Sign in with your desktop account, then use the power button in the top-right corner to pick Linux Mint or
          Tiny 11.
        </p>
        <Button asChild variant="outline" className="mt-6 w-full">
          <a href={url} target="_blank" rel="noreferrer">
            Open in a new tab
          </a>
        </Button>
        <p className="mt-6 border-t border-border pt-4 font-mono text-xs text-muted-foreground">
          Connected · 1920×1080
        </p>
      </section>
      <section className="min-w-0">
        <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-border bg-background">
          <iframe
            src={url}
            title="Remote desktop"
            className="absolute inset-0 size-full"
            allow="autoplay; fullscreen; clipboard-read; clipboard-write; gamepad"
          />
        </div>
      </section>
    </div>
  );
}
