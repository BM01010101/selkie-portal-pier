// Shared by the app and the dev-only Selkies preview plugin: the only resolutions a session may start with.
export const RESOLUTIONS = [
  { id: "720p", label: "1280 × 720 (720p)", width: 1280, height: 720 },
  { id: "900p", label: "1600 × 900", width: 1600, height: 900 },
  { id: "1080p", label: "1920 × 1080 (1080p)", width: 1920, height: 1080 },
  { id: "1440p", label: "2560 × 1440 (1440p)", width: 2560, height: 1440 },
] as const;

/** How the picture travels: through the page's own connection (websockets) or straight to the browser (webrtc). */
export const TRANSPORTS = ["websockets", "webrtc"] as const;
export type Transport = (typeof TRANSPORTS)[number];

/** The two looks the desktop server gives every account. */
export const DESKTOPS = [
  { id: "mint", label: "Linux Mint" },
  { id: "tiny11", label: "Tiny 11" },
] as const;
export type Desktop = (typeof DESKTOPS)[number]["id"];

export type SessionSettings = { audio: boolean; width: number; height: number; transport: Transport; desktop: Desktop };

export const DEFAULT_SESSION_SETTINGS: SessionSettings = {
  audio: true,
  width: 1920,
  height: 1080,
  transport: "websockets",
  desktop: "tiny11",
};

/** Anything that is not one of the offered resolutions falls back to 1080p; audio defaults to on, streaming to websockets, the desktop to Tiny 11. */
export function normalizeSessionSettings(input: unknown): SessionSettings {
  const raw = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const match = RESOLUTIONS.find((r) => r.width === raw["width"] && r.height === raw["height"]);
  return {
    audio: typeof raw["audio"] === "boolean" ? raw["audio"] : DEFAULT_SESSION_SETTINGS.audio,
    width: match?.width ?? DEFAULT_SESSION_SETTINGS.width,
    height: match?.height ?? DEFAULT_SESSION_SETTINGS.height,
    transport: raw["transport"] === "webrtc" ? "webrtc" : DEFAULT_SESSION_SETTINGS.transport,
    desktop: DESKTOPS.find((d) => d.id === raw["desktop"])?.id ?? DEFAULT_SESSION_SETTINGS.desktop,
  };
}

export function resolutionId(settings: SessionSettings): string {
  return RESOLUTIONS.find((r) => r.width === settings.width && r.height === settings.height)?.id ?? "1080p";
}
