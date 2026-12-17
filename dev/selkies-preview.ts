// Dev-server-only plugin: runs the desktop from the owner's desktop server repository (XFCE with the
// Linux Mint or Tiny 11 look, see dev/server-desktop) inside the workspace, streamed by Selkies.
// It never ships in the published app. It serves:
//   /desktop-control/{status,start,stop,terminal}  (signed-in accounts only)
//   /desktop/<secret token>/...           (HTTP + WebSocket pass-through to Selkies on 127.0.0.1)
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { accessSync, chmodSync, constants, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import net from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import { loadEnv, type Plugin } from "vite";

import { normalizeSessionSettings, type SessionSettings } from "../src/lib/session-settings";

const run = promisify(execFile);
const DIR = "/tmp/selkies-preview";
const BIN = `${DIR}/root/opt/selkies/bin/selkies`;
const DEB_URL =
  "https://github.com/selkies-project/selkies/releases/download/2.3.0/selkies-2.3.0-amd64.deb";
const PORT = 8090;
const AUTH_USER = "desk";
const DESKTOP_DIR = path.resolve(process.cwd(), "dev/server-desktop");
const SESSION_ENV_FILE = `${DIR}/session-env`;

type State = {
  child: ChildProcess;
  token: string;
  password: string;
  settings: SessionSettings;
  cookies: Map<string, string>;
};
let state: State | null = null;
let starting: Promise<void> | null = null;

// Starting the desktop needs these on PATH: the package is fetched with curl and unpacked with
// ar/tar, nix provides the XFCE apps, and pkill clears a session left behind. Where they are
// missing (a plain Node image), the bridge reports the desktop as unavailable instead of failing.
const RUNTIME_BINARIES = ["curl", "ar", "tar", "pkill", "nix"];
function runtimeAvailable(): boolean {
  const dirs = (process.env["PATH"] ?? "/usr/bin:/bin").split(":");
  return RUNTIME_BINARIES.every((name) =>
    dirs.some((dir) => {
      try {
        accessSync(path.join(dir, name), constants.X_OK);
        return true;
      } catch {
        return false;
      }
    }),
  );
}

async function install() {
  if (existsSync(BIN)) return;
  mkdirSync(DIR, { recursive: true });
  await run("curl", ["-fsSL", "-o", `${DIR}/selkies.deb`, DEB_URL], { timeout: 180_000 });
  await run("ar", ["x", "selkies.deb"], { cwd: DIR });
  mkdirSync(`${DIR}/root`, { recursive: true });
  await run("tar", ["-xf", "data.tar.xz", "-C", "root"], { cwd: DIR });
}

// The desktop gets a small, fixed environment: the dev server's own variables hold backend
// secrets that must never reach a remote desktop or its terminal.
function desktopEnv(extra: Record<string, string>, apps: string[]): Record<string, string> {
  const base = process.env["PATH"] ?? "/usr/bin:/bin";
  // Only what programs need to load and draw: the nix loader, fonts, locale and certificates.
  const passthrough = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined && entry[1] !== "" && /^(NIX_LD|NIX_LD_LIBRARY_PATH|LD_LIBRARY_PATH|FONTCONFIG_FILE|FONTCONFIG_PATH|LOCALE_ARCHIVE|SSL_CERT_FILE|TZ)$/.test(entry[0]),
    ),
  );
  return {
    ...passthrough,
    PATH: [...apps.map((app) => `${app}/bin`), base].join(":"),
    HOME: process.env["HOME"] ?? "/root",
    USER: "root",
    LANG: "C.UTF-8",
    TERM: "xterm-256color",
    SHELL: "/bin/bash",
    // XFCE finds its themes, icons, menus and settings schemas through these.
    XDG_DATA_DIRS: [
      ...apps.flatMap((app) => [`${app}/share`, ...schemaDirs(app)]),
      "/usr/local/share",
      "/usr/share",
    ].join(":"),
    XDG_CONFIG_DIRS: [...apps.map((app) => `${app}/etc/xdg`).filter((dir) => existsSync(dir)), "/etc/xdg"].join(":"),
    OSBOOT_WALLPAPERS: `${DESKTOP_DIR}/wallpapers`,
    ...extra,
  };
}

function schemaDirs(app: string): string[] {
  const root = `${app}/share/gsettings-schemas`;
  return existsSync(root) ? readdirSync(root).map((name) => `${root}/${name}`) : [];
}

// What the server's desktop image installs, fetched once each with nix: XFCE, its terminal and file
// manager, the Greybird themes the two looks use, and Firefox. One that cannot be fetched is left out.
const APPS = [
  "xfce.xfce4-session",
  "xfce.xfce4-panel",
  "xfce.xfwm4",
  "xfce.xfdesktop",
  "xfce.xfce4-terminal",
  "xfce.thunar",
  "xfce.xfconf",
  "xfce.xfce4-settings",
  "xfce.garcon",
  "xfce.exo",
  "xfce.tumbler",
  "greybird",
  "adwaita-icon-theme",
  "hicolor-icon-theme",
  "shared-mime-info",
  "gsettings-desktop-schemas",
  "gtk3",
  "dbus",
  "xrandr",
  "firefox",
] as const;
const appPaths = new Map<string, string | null>();
async function fetchApps(): Promise<{ all: string[] }> {
  for (const app of APPS) {
    if (appPaths.has(app)) continue;
    const path = await run("nix", ["build", `nixpkgs#${app}`, "--no-link", "--print-out-paths"], { timeout: 600_000 })
      .then((out) => out.stdout.trim().split("\n").pop() || null)
      .catch(() => null);
    appPaths.set(app, path);
  }
  const all = [...appPaths.values()].filter((path): path is string => path !== null);
  return { all };
}

// Opens a terminal window on the running desktop. Its shell gets the session's own display, sound
// and message bus (written by dev/server-desktop/session.sh), so whatever is typed there runs
// inside the desktop.
function openTerminal(): boolean {
  const term = appPaths.get("xfce.xfce4-terminal");
  if (!state || !term || !existsSync(SESSION_ENV_FILE)) return false;
  const session = Object.fromEntries(
    readFileSync(SESSION_ENV_FILE, "utf8")
      .split("\n")
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)] as const)
      .filter(([key]) => /^(DISPLAY|XAUTHORITY|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS|PULSE_SERVER)$/.test(key)),
  );
  if (!session["DISPLAY"]) return false;
  const apps = [...appPaths.values()].filter((path): path is string => path !== null);
  const env = desktopEnv(session, apps);
  spawn(`${term}/bin/xfce4-terminal`, [], { cwd: env["HOME"], env, stdio: "ignore", detached: true }).unref();
  return true;
}

// WebRTC sends the picture straight to the browser over UDP. A public STUN server lets both sides
// find a path through their routers; where that fails, a TURN relay set in the dev server's
// environment (DESKTOP_TURN_HOST, _PORT, _USERNAME, _PASSWORD, optional _PROTOCOL and _TLS) carries it.
function transportEnv(settings: SessionSettings, env: Record<string, string>): Record<string, string> {
  if (settings.transport !== "webrtc") return { SELKIES_MODE: "websockets" };
  const out: Record<string, string> = { SELKIES_MODE: "webrtc" };
  const turn = ["HOST", "PORT", "USERNAME", "PASSWORD"].map((key) => [key, env[`DESKTOP_TURN_${key}`] ?? ""] as const);
  if (turn.every(([, value]) => value !== "")) {
    for (const [key, value] of turn) out[`SELKIES_TURN_${key}`] = value;
    out["SELKIES_TURN_PROTOCOL"] = env["DESKTOP_TURN_PROTOCOL"] === "tcp" ? "tcp" : "udp";
    out["SELKIES_TURN_TLS"] = env["DESKTOP_TURN_TLS"] === "true" ? "true" : "false";
  }
  return out;
}

function ping(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(PORT, "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

async function stop() {
  state?.child.kill("SIGTERM");
  state = null;
  // Also clears a session left behind by an earlier dev-server run.
  await run("pkill", ["-f", `${DIR}/root`]).catch(() => undefined);
  for (let i = 0; i < 20 && (await ping()); i++) await new Promise((r) => setTimeout(r, 250));
}

async function start(settings: SessionSettings, turnEnv: Record<string, string>) {
  await install();
  await stop();
  const { all: apps } = await fetchApps();
  const token = randomBytes(16).toString("hex");
  const password = randomBytes(18).toString("base64url");
  const log = openSync(`${DIR}/selkies.log`, "w");
  rmSync(SESSION_ENV_FILE, { force: true });
  // A fresh checkout may not keep the script runnable, and Selkies runs it directly.
  chmodSync(`${DESKTOP_DIR}/session.sh`, 0o755);
  // "selkies session" brings up the display, sound and message bus, then runs the server's XFCE session on it.
  const child = spawn(BIN, ["session", "--session", `${DESKTOP_DIR}/session.sh`], {
    cwd: DIR,
    stdio: ["ignore", log, log],
    env: desktopEnv({
      SELKIES_PORT: String(PORT),
      SELKIES_ENABLE_HTTPS: "false",
      SELKIES_SUBFOLDER: `desktop/${token}`,
      SELKIES_MANUAL_WIDTH: String(settings.width),
      SELKIES_MANUAL_HEIGHT: String(settings.height),
      SELKIES_AUDIO_ENABLED: String(settings.audio),
      SELKIES_AUDIO_ON_START: String(settings.audio),
      SELKIES_BASIC_AUTH_USER: AUTH_USER,
      SELKIES_BASIC_AUTH_PASSWORD: password,
      SELKIES_WAYLAND: "false",
      SELKIES_ENCODER: "h264enc",
      SELKIES_VIDEO_ON_START: "true",
      DESKTOP_FLAVOUR: settings.desktop,
      SESSION_ENV_FILE,
      ...transportEnv(settings, turnEnv),
    }, apps),
  });
  const current: State = { child, token, password, settings, cookies: new Map() };
  state = current;
  child.once("exit", () => {
    if (state === current) state = null;
  });
  for (let i = 0; i < 120; i++) {
    if (state !== current) throw new Error("Selkies stopped while starting");
    if (await ping()) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  await stop();
  throw new Error("Selkies did not start in time");
}

function describeState() {
  if (!runtimeAvailable()) return { available: false };
  return state
    ? { available: true, running: true, path: `/desktop/${state.token}/`, settings: state.settings }
    : { available: true, running: false, path: null, settings: null };
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (chunk: Buffer) => {
      if (data.length < 10_000) data += chunk.toString();
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(data || "{}"));
      } catch {
        resolve({});
      }
    });
  });
}

function upstreamHeaders(req: IncomingMessage, current: State) {
  const headers: Record<string, string | string[]> = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (value !== undefined && key !== "cookie" && key !== "authorization") headers[key] = value;
  }
  headers["authorization"] =
    "Basic " + Buffer.from(`${AUTH_USER}:${current.password}`).toString("base64");
  // The preview strips cookies, so Selkies' own session cookies are kept here and replayed.
  if (current.cookies.size > 0) {
    headers["cookie"] = [...current.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  return headers;
}

function sessionFor(url: string | undefined): State | null {
  return state && url?.startsWith(`/desktop/${state.token}/`) ? state : null;
}

export function selkiesPreview(): Plugin {
  let supabaseUrl = "";
  let supabaseKey = "";
  let turnEnv: Record<string, string> = {};

  // The desktop is a root session on the workspace, so every account that controls it must be signed in.
  async function access(req: IncomingMessage): Promise<"ok" | "signed-out"> {
    const auth = req.headers["authorization"];
    if (!auth?.startsWith("Bearer ") || !supabaseUrl) return "signed-out";
    const headers = { authorization: auth, apikey: supabaseKey, "content-type": "application/json" };
    const who = await fetch(`${supabaseUrl}/auth/v1/user`, { headers }).catch(() => null);
    return who?.ok === true ? "ok" : "signed-out";
  }

  return {
    name: "selkies-preview",
    apply: "serve",
    enforce: "pre",
    config(_config, { mode }) {
      const env = loadEnv(mode, process.cwd(), "");
      supabaseUrl = (env["SUPABASE_URL"] ?? env["VITE_SUPABASE_URL"] ?? "").replace(/\/+$/, "");
      supabaseKey = env["SUPABASE_PUBLISHABLE_KEY"] ?? env["VITE_SUPABASE_PUBLISHABLE_KEY"] ?? "";
      turnEnv = Object.fromEntries(
        Object.entries({ ...env, ...process.env }).filter(
          (entry): entry is [string, string] => entry[0].startsWith("DESKTOP_TURN_") && typeof entry[1] === "string",
        ),
      );
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? "";
        if (url.startsWith("/desktop-control/")) {
          void (async () => {
            const allowed = await access(req);
            if (allowed === "signed-out") return json(res, 401, { error: "Sign in first" });
            const action = url.slice("/desktop-control/".length).split("?")[0];
            if (action === "status" && req.method === "GET") return json(res, 200, describeState());
            if (action === "stop" && req.method === "POST") {
              await stop();
              return json(res, 200, describeState());
            }
            if (action === "terminal" && req.method === "POST") {
              if (!openTerminal()) return json(res, 409, { error: "The desktop is not running" });
              return json(res, 200, describeState());
            }
            if (action === "start" && req.method === "POST") {
              if (!runtimeAvailable()) return json(res, 503, { error: "The desktop runtime is not installed here" });
              const settings = normalizeSessionSettings(await readBody(req));
              starting ??= start(settings, turnEnv).finally(() => {
                starting = null;
              });
              await starting;
              return json(res, 200, describeState());
            }
            return json(res, 404, { error: "Unknown action" });
          })().catch((error: unknown) => {
            console.error("[selkies-preview]", error);
            json(res, 500, { error: "The desktop could not be started" });
          });
          return;
        }
        if (url.startsWith("/desktop/")) {
          const current = sessionFor(url);
          if (!current) {
            res.statusCode = 404;
            res.end("No desktop session");
            return;
          }
          const upstream = http.request(
            { host: "127.0.0.1", port: PORT, path: url, method: req.method, headers: upstreamHeaders(req, current) },
            (up) => {
              for (const cookie of up.headers["set-cookie"] ?? []) {
                const [pair] = cookie.split(";");
                const eq = pair?.indexOf("=") ?? -1;
                if (pair && eq > 0) current.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1));
              }
              const { "set-cookie": _drop, ...headers } = up.headers;
              res.writeHead(up.statusCode ?? 502, headers);
              up.pipe(res);
            },
          );
          upstream.on("error", () => {
            if (!res.headersSent) res.statusCode = 502;
            res.end();
          });
          req.pipe(upstream);
          return;
        }
        next();
      });

      server.httpServer?.on("upgrade", (req: IncomingMessage, socket: net.Socket, head: Buffer) => {
        if (!req.url?.startsWith("/desktop/")) return;
        const current = sessionFor(req.url);
        if (!current) {
          socket.destroy();
          return;
        }
        const upstream = net.connect(PORT, "127.0.0.1", () => {
          const lines = [`${req.method} ${req.url} HTTP/1.1`];
          for (const [key, value] of Object.entries(upstreamHeaders(req, current))) {
            for (const v of Array.isArray(value) ? value : [value]) lines.push(`${key}: ${v}`);
          }
          upstream.write(lines.join("\r\n") + "\r\n\r\n");
          if (head.length > 0) upstream.write(head);
          upstream.pipe(socket);
          socket.pipe(upstream);
        });
        upstream.on("error", () => socket.destroy());
        socket.on("error", () => upstream.destroy());
      });
    },
  };
}
