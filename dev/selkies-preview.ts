// Dev-server-only plugin: runs the desktop from the owner's desktop server repository (XFCE with the
// Linux Mint or Tiny 11 look, see dev/server-desktop) inside the workspace, streamed by Selkies.
// Every signed-in account gets a desktop of its own: its own XFCE session, display, sound server,
// home directory and streaming port, so one account never sees another's windows or files.
// It never ships in the published app. It serves:
//   /desktop-control/{status,start,stop,terminal}  (signed-in accounts only, always their own desktop)
//   /desktop/<secret token>/...           (HTTP + WebSocket pass-through to that account's Selkies)
import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  accessSync,
  chmodSync,
  chownSync,
  constants,
  copyFileSync,
  cpSync,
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
  desktopHomePath,
  desktopLoginName,
  desktopLoginUid,
  verifyBridgeAccount,
  type BridgeAccount,
  type DesktopAccount,
} from "../src/lib/desktop-bridge";
import { normalizeSessionSettings, type SessionSettings } from "../src/lib/session-settings";

const run = promisify(execFile);
// The Selkies package is shared by every desktop; each account gets its own session and home below.
const ROOT = "/tmp/selkies-preview";
const BIN = `${ROOT}/root/opt/selkies/bin/selkies`;
const SESSIONS_DIR = `${ROOT}/sessions`;
// Each account's home lives outside the session root (a named volume in compose), so its settings
// and files outlive a restart of its desktop, of the dev server and of the container.
const HOMES_DIR = process.env["DESKTOP_HOMES_DIR"] || `${ROOT}/homes`;
const DEB_URL =
  "https://github.com/selkies-project/selkies/releases/download/2.3.0/selkies-2.3.0-amd64.deb";
// One streaming port per running desktop, and a cap so a crowd cannot exhaust the workspace.
const BASE_PORT = 8090;
const MAX_DESKTOPS = 6;
const AUTH_USER = "desk";
const DESKTOP_DIR = path.resolve(process.cwd(), "dev/server-desktop");

type State = {
  key: string;
  child: ChildProcess;
  port: number;
  dir: string;
  home: string;
  envFile: string;
  token: string;
  password: string;
  settings: SessionSettings;
  cookies: Map<string, string>;
  /** The unprivileged account the session and its terminals run as; null when already unprivileged. */
  owner: DesktopAccount | null;
};
// Keyed by the signed-in account, so a person only ever reaches their own desktop.
const sessions = new Map<string, State>();
const starting = new Map<string, Promise<void>>();
let installing: Promise<void> | null = null;

/** A failure the account can read, with the status the bridge answers with. */
class BridgeError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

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

/** One fetch of the streaming package, shared by every desktop that starts at the same time. */
function install(): Promise<void> {
  installing ??= (async () => {
    if (existsSync(BIN)) return;
    mkdirSync(ROOT, { recursive: true });
    await run("curl", ["-fsSL", "-o", `${ROOT}/selkies.deb`, DEB_URL], { timeout: 180_000 });
    await run("ar", ["x", "selkies.deb"], { cwd: ROOT });
    mkdirSync(`${ROOT}/root`, { recursive: true });
    await run("tar", ["-xf", "data.tar.xz", "-C", "root"], { cwd: ROOT });
  })().finally(() => {
    installing = null;
  });
  return installing;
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

function passwdText(): string {
  try {
    return readFileSync("/etc/passwd", "utf8");
  } catch {
    return "";
  }
}

/**
 * The unprivileged account this desktop runs as. Each signed-in account gets its own, created on
 * first use with a uid derived from the account, so one desktop's terminal cannot read another
 * desktop's home. Started unprivileged, the session keeps the account the dev server runs as.
 */
function accountOwner(key: string, home: string): DesktopAccount | null {
  const base = desktopOwner();
  if (!base) return null;
  const name = desktopLoginName(key);
  const existing = desktopAccount(passwdText(), name);
  if (existing) return existing;
  try {
    execFileSync(
      "useradd",
      [
        "--uid",
        String(desktopLoginUid(key)),
        "--gid",
        String(base.gid),
        "--home-dir",
        home,
        "--no-create-home",
        "--shell",
        "/bin/bash",
        name,
      ],
      { stdio: "ignore" },
    );
  } catch {
    // An account that cannot be created (its uid already taken) falls back to the shared account.
    return base;
  }
  return desktopAccount(passwdText(), name) ?? base;
}

/** One account's home: created once, private to that account, never cleared by a restart. */
function ensureHome(key: string, owner: DesktopAccount | null): string {
  const home = desktopHomePath(HOMES_DIR, key);
  // The folder that holds every home must let each desktop's account step through to its own
  // home (but not list the others): created private to root, the desktop could not write its
  // settings and came up as a black screen.
  mkdirSync(HOMES_DIR, { recursive: true });
  chmodSync(HOMES_DIR, 0o711);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  chmodSync(home, 0o700);
  if (owner) chownSync(home, owner.uid, owner.gid);
  adoptLegacyHome(key, home, owner);
  return home;
}

// A home kept in the session root before homes moved out of it is carried over once.
function adoptLegacyHome(key: string, home: string, owner: DesktopAccount | null) {
  const legacy = `${ROOT}/homes/${key}`;
  if (home === legacy || !existsSync(legacy)) return;
  if (readdirSync(home).length > 0) return;
  cpSync(legacy, home, { recursive: true });
  if (owner) own(home, owner);
}

/** The account id as a directory name: fixed-length and safe, whatever the id holds. */
function accountKey(id: string): string {
  return createHash("sha256").update(id).digest("hex").slice(0, 16);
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
function stageDesktop(
  dir: string,
  owner: DesktopAccount | null,
): { session: string; wallpapers: string } {
  const staged = `${dir}/desktop`;
  mkdirSync(`${staged}/wallpapers`, { recursive: true });
  for (const script of ["session.sh", "desktop-theme.sh"]) {
    copyFileSync(`${DESKTOP_DIR}/${script}`, `${staged}/${script}`);
    chmodSync(`${staged}/${script}`, 0o755);
  }
  for (const name of readdirSync(`${DESKTOP_DIR}/wallpapers`)) {
    copyFileSync(`${DESKTOP_DIR}/wallpapers/${name}`, `${staged}/wallpapers/${name}`);
  }
  // The launchers the session puts in its menu and on its taskbar.
  mkdirSync(`${staged}/apps`, { recursive: true });
  for (const name of readdirSync(`${DESKTOP_DIR}/apps`)) {
    copyFileSync(`${DESKTOP_DIR}/apps/${name}`, `${staged}/apps/${name}`);
  }
  // A flavour's own panel layout (panel-tiny11.xml).
  for (const name of readdirSync(DESKTOP_DIR).filter((file) => /^panel-.*\.xml$/.test(file))) {
    copyFileSync(`${DESKTOP_DIR}/${name}`, `${staged}/${name}`);
  }
  if (owner) own(staged, owner);
  return { session: `${staged}/session.sh`, wallpapers: `${staged}/wallpapers` };
}

// The desktop gets a small, fixed environment: the dev server's own variables hold backend
// secrets that must never reach a remote desktop or its terminal.
function desktopEnv(
  extra: Record<string, string>,
  apps: string[],
  owner: DesktopAccount | null,
  home: string,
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
    // Each account's desktop keeps its own settings, files and launchers in its own home.
    HOME: home,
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
let fetching: Promise<{ all: string[] }> | null = null;
function fetchApps(): Promise<{ all: string[] }> {
  // Without nix the session runs the image's own XFCE packages, which are already on PATH.
  if (!hasBinary("nix")) return Promise.resolve({ all: [] });
  fetching ??= (async () => {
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
  })().finally(() => {
    fetching = null;
  });
  return fetching;
}

// Opens a terminal window on the running desktop of that account. Its shell gets the session's own
// display, sound and message bus (written by dev/server-desktop/session.sh), so whatever is typed
// there runs inside that desktop.
function openTerminal(key: string): boolean {
  const fromNix = appPaths.get("xfce.xfce4-terminal");
  const term = fromNix ? `${fromNix}/bin/xfce4-terminal` : binaryPath("xfce4-terminal");
  const current = sessions.get(key);
  if (!current || !term || !existsSync(current.envFile)) return false;
  const session = Object.fromEntries(
    readFileSync(current.envFile, "utf8")
      .split("\n")
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)] as const)
      .filter(([name]) =>
        /^(DISPLAY|XAUTHORITY|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS|PULSE_SERVER)$/.test(name),
      ),
  );
  if (!session["DISPLAY"]) return false;
  const apps = [...appPaths.values()].filter((path): path is string => path !== null);
  const env = desktopEnv(session, apps, current.owner, current.home);
  spawn(term, [], {
    cwd: current.home,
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

function ping(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

// Ports handed out to a desktop that is still starting, so two starts at once never take the same one.
const reservedPorts = new Set<number>();

/** A streaming port no other desktop holds and nothing else in the workspace listens on. */
async function freePort(): Promise<number> {
  const taken = new Set([...sessions.values()].map((current) => current.port));
  for (let port = BASE_PORT; port < BASE_PORT + MAX_DESKTOPS; port++) {
    if (taken.has(port) || reservedPorts.has(port)) continue;
    const free = await new Promise<boolean>((resolve) => {
      const server = net.createServer();
      server.once("error", () => resolve(false));
      server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
    });
    if (free) {
      reservedPorts.add(port);
      return port;
    }
  }
  throw new BridgeError(409, "Every desktop is in use. Stop another one first.");
}

/** Ends the session and everything it started (X, XFCE, sound, bus) in its own process group. */
async function stop(key: string) {
  const current = sessions.get(key);
  if (!current) return;
  sessions.delete(key);
  try {
    if (current.child.pid !== undefined) process.kill(-current.child.pid, "SIGTERM");
    else current.child.kill("SIGTERM");
  } catch {
    current.child.kill("SIGTERM");
  }
  for (let i = 0; i < 20 && (await ping(current.port)); i++) {
    await new Promise((r) => setTimeout(r, 250));
  }
}

// The page that starts the desktop is the one allowed to open its streaming WebSocket: the
// preview host is not known ahead of time, and a wildcard would drop Selkies' cross-site guard.
function allowedOrigins(origin: string | undefined): string {
  const list: string[] = [];
  if (origin && /^https?:\/\/[^\s,]+$/.test(origin)) list.push(origin);
  list.push("http://localhost:3000", "http://127.0.0.1:3000");
  return list.join(",");
}

async function start(
  key: string,
  settings: SessionSettings,
  turnEnv: Record<string, string>,
  origin?: string,
) {
  if (sessions.has(key)) await stop(key);
  else if (sessions.size >= MAX_DESKTOPS) {
    throw new BridgeError(409, "Every desktop is in use. Stop another one first.");
  }
  await install();
  // The whole session runs as an unprivileged account: root would put a root shell on the workspace.
  const owner = runningAsRoot() ? accountOwner(key, desktopHomePath(HOMES_DIR, key)) : null;
  if (runningAsRoot() && !owner) {
    throw new Error("The desktop needs an unprivileged account to run as");
  }
  const dir = `${SESSIONS_DIR}/${key}`;
  const envFile = `${dir}/session-env`;
  // The home belongs to that account and outlives the session, so it is created, never cleared.
  const home = ensureHome(key, owner);
  // The session's own runtime directory is thrown away and rebuilt for every start.
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  if (owner) chownSync(dir, owner.uid, owner.gid);
  const desktop = stageDesktop(dir, owner);
  const { all: apps } = await fetchApps();
  const port = await freePort();
  const token = randomBytes(16).toString("hex");
  const password = randomBytes(18).toString("base64url");
  const log = openSync(`${dir}/selkies.log`, "w");
  // "selkies session" brings up this session's own display, sound and message bus in its runtime
  // directory, then runs the server's XFCE session on it.
  const child = spawn(
    BIN,
    ["session", "--runtime-dir", `${dir}/run`, "--session", desktop.session],
    {
      cwd: dir,
      stdio: ["ignore", log, log],
      // Its own process group, so stopping this account's desktop leaves every other one running.
      detached: true,
      ...(owner ? { uid: owner.uid, gid: owner.gid } : {}),
      env: desktopEnv(
        {
          OSBOOT_WALLPAPERS: desktop.wallpapers,
          SELKIES_PORT: String(port),
          SELKIES_ENABLE_HTTPS: "false",
          SELKIES_SUBFOLDER: `desktop/${token}`,
          SELKIES_MANUAL_WIDTH: String(settings.width),
          SELKIES_MANUAL_HEIGHT: String(settings.height),
          SELKIES_AUDIO_ENABLED: String(settings.audio),
          SELKIES_AUDIO_ON_START: String(settings.audio),
          // Without this the session's only capture device is a null sink's monitor, so calls carry
          // silence. Selkies forwards the browser's own microphone into a virtual source, and asks
          // for the device as soon as the desktop connects, so apps in the session list it.
          SELKIES_MICROPHONE_ENABLED: "true",
          SELKIES_MICROPHONE_ON_START: "true",
          SELKIES_BASIC_AUTH_USER: AUTH_USER,
          SELKIES_BASIC_AUTH_PASSWORD: password,
          SELKIES_ALLOWED_ORIGINS: allowedOrigins(origin),
          SELKIES_WAYLAND: "false",
          SELKIES_ENCODER: "h264enc",
          // The desktop encodes in software on the workspace's few shared cores, so it opens at
          // 30 fps instead of coding frames nobody sees; the client's video menu can still raise
          // it to 60. Fewer encoded frames means the picture keeps up under load.
          SELKIES_FRAMERATE: "30,8-60",
          SELKIES_VIDEO_ON_START: "true",
          DESKTOP_FLAVOUR: settings.desktop,
          SESSION_ENV_FILE: envFile,
          ...transportEnv(settings, turnEnv),
        },
        apps,
        owner,
        home,
      ),
    },
  );
  const current: State = {
    key,
    child,
    port,
    dir,
    home,
    envFile,
    token,
    password,
    settings,
    cookies: new Map(),
    owner,
  };
  sessions.set(key, current);
  reservedPorts.delete(port);
  child.once("exit", () => {
    if (sessions.get(key) === current) sessions.delete(key);
  });
  for (let i = 0; i < 120; i++) {
    if (sessions.get(key) !== current) throw new Error("Selkies stopped while starting");
    if (await ping(port)) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  await stop(key);
  throw new Error("Selkies did not start in time");
}

function describeState(key: string) {
  if (!runtimeAvailable()) return { available: false };
  const current = sessions.get(key);
  return current
    ? {
        available: true,
        running: true,
        path: `/desktop/${current.token}/`,
        settings: current.settings,
      }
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

/** The desktop whose streaming token the request carries; each account has its own. */
function sessionFor(url: string | undefined): State | null {
  for (const current of sessions.values()) {
    if (url?.startsWith(`/desktop/${current.token}/`)) return current;
  }
  return null;
}

export function selkiesPreview(): Plugin {
  let supabaseUrl = "";
  let supabaseKey = "";
  let turnEnv: Record<string, string> = {};

  // Any signed-in account may control its own desktop, whatever its role; there is no admin check.
  function access(req: IncomingMessage): Promise<BridgeAccount | "signed-out"> {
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
      // A restarted dev server cannot reach the desktops an earlier one started, so their session
      // runtimes are cleared. Only those: each account's home lives outside the session root and is
      // kept, so its desktop comes back with its settings, files and launchers.
      void run("pkill", ["-f", `${ROOT}/root/opt/selkies/bin/selkies`]).catch(() => undefined);
      rmSync(SESSIONS_DIR, { recursive: true, force: true });
      sessions.clear();
      reservedPorts.clear();

      server.middlewares.use((req, res, next) => {
        const url = req.url ?? "";
        if (url.startsWith("/desktop-control/")) {
          void (async () => {
            const account = await access(req);
            if (account === "signed-out") return json(res, 401, { error: "Sign in first" });
            const key = accountKey(account.id);
            const action = url.slice("/desktop-control/".length).split("?")[0];
            if (action === "status" && req.method === "GET")
              return json(res, 200, describeState(key));
            if (action === "stop" && req.method === "POST") {
              await stop(key);
              return json(res, 200, describeState(key));
            }
            if (action === "terminal" && req.method === "POST") {
              if (!openTerminal(key))
                return json(res, 409, { error: "The desktop is not running" });
              return json(res, 200, describeState(key));
            }
            if (action === "start" && req.method === "POST") {
              if (!runtimeAvailable())
                return json(res, 503, { error: "The desktop runtime is not installed here" });
              const settings = normalizeSessionSettings(await readBody(req));
              let pending = starting.get(key);
              if (!pending) {
                pending = start(key, settings, turnEnv, req.headers["origin"]).finally(() => {
                  starting.delete(key);
                });
                starting.set(key, pending);
              }
              await pending;
              return json(res, 200, describeState(key));
            }
            return json(res, 404, { error: "Unknown action" });
          })().catch((error: unknown) => {
            console.error("[selkies-preview]", error);
            const status = error instanceof BridgeError ? error.status : 500;
            const message =
              error instanceof BridgeError ? error.message : "The desktop could not be started";
            json(res, status, { error: message });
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
              port: current.port,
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
        // This socket carries input events (mouse moves, keystrokes) as tiny frames, so Nagle's
        // algorithm would hold each one back by up to 40 ms; the desktop feels immediate only when
        // both hops send them straight away.
        socket.setNoDelay(true);
        const upstream = net.connect(current.port, "127.0.0.1", () => {
          upstream.setNoDelay(true);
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
