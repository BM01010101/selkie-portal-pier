// The owner's own desktop server (the Guacamole + Selkies stack from their "server" repository).
// Its address is server-side configuration; this turns what was entered into an address safe to embed.

/** Returns the address with a trailing slash, or null when it is missing or not safe to show inside the app. */
export function normalizeServerAddress(input: unknown): string | null {
  if (typeof input !== "string" || input.trim() === "") return null;
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  // The app is served over https, and browsers refuse to show an http page inside it.
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return null;
  if (url.username !== "" || url.password !== "") return null;
  return `${url.origin}${url.pathname.replace(/\/*$/, "/")}`;
}
