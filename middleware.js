// EdgeOne routes API traffic to the existing Bun service without buffering media
// in a Cloud Function. Keep this origin aligned with the local Vite proxy.
const MOVIES_API_ORIGIN = "https://movies-production-359442c6.up.railway.app";

export function middleware(context) {
  const incoming = new URL(context.request.url);
  if (incoming.pathname !== "/api" && !incoming.pathname.startsWith("/api/")) {
    return context.next();
  }

  // Assign the pathname separately: a request path must never select an origin.
  const upstream = new URL(MOVIES_API_ORIGIN);
  upstream.pathname = incoming.pathname;
  upstream.search = incoming.search;
  return context.rewrite(upstream.href);
}

export const config = { matcher: ["/api", "/api/:path*"] };
