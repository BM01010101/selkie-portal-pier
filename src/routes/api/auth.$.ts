import { createFileRoute } from "@tanstack/react-router";

// The preview proxy reaches the dev server as <port>-<sandbox id>.$BASE44_SANDBOX_HOST_DOMAIN and
// forwards the browser's Origin, but not the address the browser is on. The auth server builds its
// OAuth callback from the request host, so in the Base44 preview it is told the public address the
// browser actually uses. Anywhere else the request passes through untouched.
async function withPreviewOrigin(request: Request): Promise<Request> {
  const publicOrigin =
    process.env["BASE44_PREVIEW_MODE"] === "1" ? process.env["BASE44_PUBLIC_ORIGIN"] : undefined;
  if (!publicOrigin) return request;
  let origin: URL;
  try {
    origin = new URL(publicOrigin);
  } catch {
    return request;
  }
  const headers = new Headers(request.headers);
  headers.set("x-forwarded-host", origin.host);
  headers.set("x-forwarded-proto", origin.protocol.replace(":", ""));
  const body =
    request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
  return new Request(request.url, { method: request.method, headers, body: body ?? null });
}

async function handle(request: Request) {
  const { lovable } = await import("@/integrations/lovable.server");
  const routes = lovable.auth.routes();
  const handler =
    request.method === "GET" ? routes.server.handlers.GET : routes.server.handlers.POST;
  return handler({ request: await withPreviewOrigin(request) });
}

export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: ({ request }) => handle(request),
      POST: ({ request }) => handle(request),
    },
  },
});
