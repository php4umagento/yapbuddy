const PRIVATE = /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd])/i;

/**
 * Real client address. When the socket peer is a private proxy (Caddy, nginx) the client is the
 * right-most X-Forwarded-For hop that is not itself private: proxies append on the right, so
 * entries a client forged sit further left and are never reached. A public peer is used as is.
 * All hops private (LAN/dev): the last hop, else the peer.
 */
export function clientIp(remote: string | undefined, forwarded: string | string[] | undefined): string {
  const peer = (remote ?? "unknown").replace(/^::ffff:/, "");
  if (!PRIVATE.test(peer)) return peer;
  const hops = (Array.isArray(forwarded) ? forwarded.join(",") : forwarded ?? "")
    .split(",")
    .map((h) => h.trim().replace(/^::ffff:/, ""))
    .filter(Boolean);
  return [...hops].reverse().find((h) => !PRIVATE.test(h)) ?? hops.at(-1) ?? peer;
}
