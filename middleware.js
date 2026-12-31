// EdgeOne routes API traffic to the existing Bun service without buffering media
// in a Cloud Function. Keep this origin aligned with the local Vite proxy.
const MOVIES_API_ORIGIN = "https://movies.go.altare.global";

export function middleware(context) {
  // Vercel Git builds may still detect this EdgeOne file. Let vercel.json route there.
  if (!context.request) return;
  const incoming = new URL(context.request.url);
  if (incoming.pathname === '/episode-markers') return context.rewrite('https://api.introdb.app/segments' + incoming.search);
  if (incoming.pathname !== "/api" && !incoming.pathname.startsWith("/api/")) {
    return context.next();
  }

  // Assign the pathname separately: a request path must never select an origin.
  const upstream = new URL(MOVIES_API_ORIGIN);
  upstream.pathname = incoming.pathname;
  upstream.search = incoming.search;
  return context.rewrite(upstream.href);
}

export const config = { matcher: ["/episode-markers", "/api", "/api/:path*"] };
