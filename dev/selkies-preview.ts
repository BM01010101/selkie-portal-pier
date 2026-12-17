// Dev-server-only plugin: runs the desktop from the owner's desktop server repository (XFCE with the
// Linux Mint or Tiny 11 look, see dev/server-desktop) inside the workspace, streamed by Selkies.
// It never ships in the published app. It serves:
//   /desktop-control/{status,start,stop,terminal}  (signed-in accounts only)
//   /desktop/<secret token>/...           (HTTP + WebSocket pass-through to Selkies on 127.0.0.1)
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  accessSync,
  chmodSync,
  chownSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import net from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import { loadEnv, type Plugin } from "vite";

import {
  desktopAccount,
  verifyBridgeAccount,
  type DesktopAccount,
} from "../src/lib/desktop-bridge";
import { normalizeSessionSettings, type SessionSettings } from "../src/lib/session-settings";

const run = promisify(execFile);
const DIR = "/tmp/selkies-preview";
const BIN = `${DIR}/root/opt/selkies/bin/selkies`;
const DEB_URL =
  "https://github.com/selkies-project/selkies/releases/download/2.3.0/selkies-2.3.0-amd64.deb";
const PORT = 8090;
const AUTH_USER = "desk";
const DESKTOP_DIR = path.resolve(process.cwd(), "dev/server-desktop");
const STAGED_DIR = `${DIR}/desktop`;
const SESSION_ENV_FILE = `${DIR}/session-env`;

type State = {
  child: ChildProcess;
  token: string;
  password: string;
  settings: SessionSettings;
  cookies: Map<string, string>;
  /** The unprivileged account the session and its terminals run as; null when already unprivileged. */
  owner: DesktopAccount | null;
};
let state: State | null = null;
let starting: Promise<void> | null = null;

// Starting the desktop needs these on PATH: the package is fetched with curl and unpacked with
// ar/tar, pkill clears a session left behind, and the session itself is XFCE, either fetched with
// nix or installed in the image. Where they are missing (a plain Node image), the bridge reports
// the desktop as unavailable instead of failing.
const RUNTIME_BINARIES = ["curl", "ar", "tar", "pkill"];
function runtimeAvailable(): boolean {
  // Root cannot run the desktop, and without an unprivileged account there is nothing to drop to.
  if (runningAsRoot() && desktopOwner() === null) return false;
  return RUNTIME_BINARIES.every(hasBinary) && (hasBinary("nix") || hasBinary("xfce4-session"));
}

function binaryPath(name: string): string | null {
  for (const dir of (process.env["PATH"] ?? "/usr/bin:/bin").split(":")) {
    const full = path.join(dir, name);
    try {
      accessSync(full, constants.X_OK);
      return full;
    } catch {
      // keep looking
    }
  }
  return null;
}

function hasBinary(name: string): boolean {
  return binaryPath(name) !== null;
}

async function install() {
  if (existsSync(BIN)) return;
  mkdirSync(DIR, { recursive: true });
  await run("curl", ["-fsSL", "-o", `${DIR}/selkies.deb`, DEB_URL], { timeout: 180_000 });
  await run("ar", ["x", "selkies.deb"], { cwd: DIR });
  mkdirSync(`${DIR}/root`, { recursive: true });
  await run("tar", ["-xf", "data.tar.xz", "-C", "root"], { cwd: DIR });
}

function runningAsRoot(): boolean {
  return typeof process.getuid === "function" && process.getuid() === 0;
}

/** The account the desktop runs as; never root (see desktopAccount). */
function desktopOwner(): DesktopAccount | null {
  try {
    return desktopAccount(readFileSync("/etc/passwd", "utf8"), process.env["DESKTOP_USER"]);
  } catch {
    return null;
  }
}

function own(target: string, owner: DesktopAccount) {
  chownSync(target, owner.uid, owner.gid);
  for (const entry of readdirSync(target, { withFileTypes: true })) {
    const full = `${target}/${entry.name}`;
    if (entry.isDirectory()) own(full, owner);
    else chownSync(full, owner.uid, owner.gid);
  }
}

// The session runs from a copy: a non-root account cannot read the workspace checkout, and
// dev/server-desktop stays the source of truth for the session and its theme.
function stageDesktop(owner: DesktopAccount | null): { session: string; wallpapers: string } {
  rmSync(STAGED_DIR, { recursive: true, force: true });
  mkdirSync(`${STAGED_DIR}/wallpapers`, { recursive: true });
  for (const script of ["session.sh", "desktop-theme.sh"]) {
    copyFileSync(`${DESKTOP_DIR}/${script}`, `${STAGED_DIR}/${script}`);
    chmodSync(`${STAGED_DIR}/${script}`, 0o755);
  }
  for (const name of readdirSync(`${DESKTOP_DIR}/wallpapers`)) {
    copyFileSync(`${DESKTOP_DIR}/wallpapers/${name}`, `${STAGED_DIR}/wallpapers/${name}`);
  }
  // The launchers the session puts in its menu and on its taskbar.
  mkdirSync(`${STAGED_DIR}/apps`, { recursive: true });
  for (const name of readdirSync(`${DESKTOP_DIR}/apps`)) {
    copyFileSync(`${DESKTOP_DIR}/apps/${name}`, `${STAGED_DIR}/apps/${name}`);
  }
  // A flavour's own panel layout (panel-tiny11.xml).
  for (const name of readdirSync(DESKTOP_DIR).filter((file) => /^panel-.*\.xml$/.test(file))) {
    copyFileSync(`${DESKTOP_DIR}/${name}`, `${STAGED_DIR}/${name}`);
  }
  if (owner) own(STAGED_DIR, owner);
  return { session: `${STAGED_DIR}/session.sh`, wallpapers: `${STAGED_DIR}/wallpapers` };
}

// The desktop gets a small, fixed environment: the dev server's own variables hold backend
// secrets that must never reach a remote desktop or its terminal.
function desktopEnv(
  extra: Record<string, string>,
  apps: string[],
  owner: DesktopAccount | null,
): Record<string, string> {
  const base = process.env["PATH"] ?? "/usr/bin:/bin";
  // Only what programs need to load and draw: the nix loader, fonts, locale and certificates.
  const passthrough = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined &&
        entry[1] !== "" &&
        /^(NIX_LD|NIX_LD_LIBRARY_PATH|LD_LIBRARY_PATH|FONTCONFIG_FILE|FONTCONFIG_PATH|LOCALE_ARCHIVE|SSL_CERT_FILE|TZ)$/.test(
          entry[0],
        ),
    ),
  );
  return {
    ...passthrough,
    PATH: [...apps.map((app) => `${app}/bin`), base].join(":"),
    HOME: owner?.home ?? process.env["HOME"] ?? "/tmp",
    USER: owner?.name ?? process.env["USER"] ?? "user",
    LOGNAME: owner?.name ?? process.env["USER"] ?? "user",
    LANG: "C.UTF-8",
    TERM: "xterm-256color",
    SHELL: "/bin/bash",
    // XFCE finds its themes, icons, menus and settings schemas through these.
    XDG_DATA_DIRS: [
      ...apps.flatMap((app) => [`${app}/share`, ...schemaDirs(app)]),
      "/usr/local/share",
      "/usr/share",
    ].join(":"),
    XDG_CONFIG_DIRS: [
      ...apps.map((app) => `${app}/etc/xdg`).filter((dir) => existsSync(dir)),
      "/etc/xdg",
    ].join(":"),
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
  // Without nix the session runs the image's own XFCE packages, which are already on PATH.
  if (!hasBinary("nix")) return { all: [] };
  for (const app of APPS) {
    if (appPaths.has(app)) continue;
    const path = await run("nix", ["build", `nixpkgs#${app}`, "--no-link", "--print-out-paths"], {
      timeout: 600_000,
    })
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
  const fromNix = appPaths.get("xfce.xfce4-terminal");
  const term = fromNix ? `${fromNix}/bin/xfce4-terminal` : binaryPath("xfce4-terminal");
  const current = state;
  if (!current || !term || !existsSync(SESSION_ENV_FILE)) return false;
  const session = Object.fromEntries(
    readFileSync(SESSION_ENV_FILE, "utf8")
      .split("\n")
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)] as const)
      .filter(([key]) =>
        /^(DISPLAY|XAUTHORITY|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS|PULSE_SERVER)$/.test(key),
      ),
  );
  if (!session["DISPLAY"]) return false;
  const apps = [...appPaths.values()].filter((path): path is string => path !== null);
  const env = desktopEnv(session, apps, current.owner);
  spawn(term, [], {
    cwd: env["HOME"],
    env,
    stdio: "ignore",
    detached: true,
    // A terminal on the desktop is never a root shell.
    ...(current.owner ? { uid: current.owner.uid, gid: current.owner.gid } : {}),
  }).unref();
  return true;
}

// WebRTC sends the picture straight to the browser over UDP. A public STUN server lets both sides
// find a path through their routers; where that fails, a TURN relay set in the dev server's
// environment (DESKTOP_TURN_HOST, _PORT, _USERNAME, _PASSWORD, optional _PROTOCOL and _TLS) carries it.
function transportEnv(
  settings: SessionSettings,
  env: Record<string, string>,
): Record<string, string> {
  if (settings.transport !== "webrtc") return { SELKIES_MODE: "websockets" };
  const out: Record<string, string> = { SELKIES_MODE: "webrtc" };
  const turn = ["HOST", "PORT", "USERNAME", "PASSWORD"].map(
    (key) => [key, env[`DESKTOP_TURN_${key}`] ?? ""] as const,
  );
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

// The page that starts the desktop is the one allowed to open its streaming WebSocket: the
// preview host is not known ahead of time, and a wildcard would drop Selkies' cross-site guard.
function allowedOrigins(origin: string | undefined): string {
  const list: string[] = [];
  if (origin && /^https?:\/\/[^\s,]+$/.test(origin)) list.push(origin);
  list.push("http://localhost:3000", "http://127.0.0.1:3000");
  return list.join(",");
}

async function start(settings: SessionSettings, turnEnv: Record<string, string>, origin?: string) {
  await install();
  await stop();
  // The whole session runs as an unprivileged account: root would put a root shell on the workspace.
  const owner = runningAsRoot() ? desktopOwner() : null;
  if (runningAsRoot() && !owner) {
    throw new Error("The desktop needs an unprivileged account to run as");
  }
  // The session writes its environment file into DIR, so the account owns it.
  if (owner) chownSync(DIR, owner.uid, owner.gid);
  const desktop = stageDesktop(owner);
  const { all: apps } = await fetchApps();
  const token = randomBytes(16).toString("hex");
  const password = randomBytes(18).toString("base64url");
  const log = openSync(`${DIR}/selkies.log`, "w");
  rmSync(SESSION_ENV_FILE, { force: true });
  // "selkies session" brings up the display, sound and message bus, then runs the server's XFCE session on it.
  const child = spawn(BIN, ["session", "--session", desktop.session], {
    cwd: DIR,
    stdio: ["ignore", log, log],
    ...(owner ? { uid: owner.uid, gid: owner.gid } : {}),
    env: desktopEnv(
      {
        OSBOOT_WALLPAPERS: desktop.wallpapers,
        SELKIES_PORT: String(PORT),
        SELKIES_ENABLE_HTTPS: "false",
        SELKIES_SUBFOLDER: `desktop/${token}`,
        SELKIES_MANUAL_WIDTH: String(settings.width),
        SELKIES_MANUAL_HEIGHT: String(settings.height),
        SELKIES_AUDIO_ENABLED: String(settings.audio),
        SELKIES_AUDIO_ON_START: String(settings.audio),
        SELKIES_BASIC_AUTH_USER: AUTH_USER,
        SELKIES_BASIC_AUTH_PASSWORD: password,
        SELKIES_ALLOWED_ORIGINS: allowedOrigins(origin),
        SELKIES_WAYLAND: "false",
        SELKIES_ENCODER: "h264enc",
        SELKIES_VIDEO_ON_START: "true",
        DESKTOP_FLAVOUR: settings.desktop,
        SESSION_ENV_FILE,
        ...transportEnv(settings, turnEnv),
      },
      apps,
      owner,
    ),
  });
  const current: State = { child, token, password, settings, cookies: new Map(), owner };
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

  // Any signed-in account may control the desktop, whatever its role; there is no admin check.
  function access(req: IncomingMessage): Promise<"ok" | "signed-out"> {
    return verifyBridgeAccount({ supabaseUrl, supabaseKey }, req.headers["authorization"]);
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
          (entry): entry is [string, string] =>
            entry[0].startsWith("DESKTOP_TURN_") && typeof entry[1] === "string",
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
              if (!runtimeAvailable())
                return json(res, 503, { error: "The desktop runtime is not installed here" });
              const settings = normalizeSessionSettings(await readBody(req));
              starting ??= start(settings, turnEnv, req.headers["origin"]).finally(() => {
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
            {
              host: "127.0.0.1",
              port: PORT,
              path: url,
              method: req.method,
              headers: upstreamHeaders(req, current),
            },
            (up) => {
              for (const cookie of up.headers["set-cookie"] ?? []) {
                const [pair] = cookie.split(";");
                const eq = pair?.indexOf("=") ?? -1;
                if (pair && eq > 0)
                  current.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1));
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
