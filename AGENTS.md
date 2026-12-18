<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project rules

- The Selkies desktop bridge lives in `dev/selkies-preview.ts` as a dev-server-only Vite plugin (`apply: "serve"`); keep process spawning and Node-only code there, never in `src/`, because the published Worker cannot run it.
- The plugin spawns the desktop and its apps with an allowlisted environment (`desktopEnv`), never `process.env`: the dev server's variables hold backend secrets.
- The preview desktop is the owner's desktop server session (XFCE, Linux Mint or Tiny 11 look): `dev/server-desktop/session.sh` and `desktop-theme.sh` mirror that repository's scripts, run by `selkies session` on X11. Programs opened by the plugin (`openTerminal`) take the display, bus and sound addresses from the session-env file that script writes; add desktop launchers the same way.
- WebRTC relay settings reach Selkies only through `transportEnv` from `DESKTOP_TURN_*` variables (HOST, PORT, USERNAME, PASSWORD, optional PROTOCOL, TLS); never pass other dev-server variables to the desktop.
- `/desktop-control/*` checks the caller's bearer token, so any signed-in account may control its own desktop; each account gets an isolated session (its own display, home, streaming port and random token) and one account's session is never reachable from another's. Keep both checks when changing the bridge.
- The desktop never runs as root: the bridge starts Selkies and its terminals as an unprivileged account (`DESKTOP_USER`, default `node`), and `dev/server-desktop/session.sh` refuses to run as root. Keep it that way when changing the bridge.
- Sign-in is Lovable Auth (`lovable.auth`, hosted pages); never call `supabase.auth` (it is switched off and every call fails). `profiles.id` and `user_roles.user_id` hold the Lovable Auth user id with no link to `auth.users`; profiles are created by the sign-in hook in `src/integrations/auth/auth.server.ts`. The desktop bridge identifies the caller by reading its own `profiles` row with the bearer token; the Admin page lists accounts from `profiles` through the service-role client (no external identity-service credentials needed).
- Session setting rules (offered resolutions, defaults) live in `src/lib/session-settings.ts` and are shared by the app and the plugin; change them there only.
- Avatars are stored in the private `avatars` bucket under `<user id>/…`; `profiles.avatar_url` holds either a provider URL or that storage path.
- The owner's desktop server (Guacamole + Selkies Docker stack, a separate repository) is reached only by address: `DESKTOP_SERVER_URL` is read in `src/lib/desktop-server.functions.ts`, returned to every signed-in account, and validated by `normalizeServerAddress` (https required, because the app cannot embed http). When set, the Desktop page embeds it instead of the dev-only bridge.
