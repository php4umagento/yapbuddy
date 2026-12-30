# Private home or office network

**Your server can stay entirely inside your LAN.** Run YapBuddy on a computer that stays on. Connect the Stick to 2.4 GHz Wi-Fi on the same network. The server can use Ethernet. No public server, router port forwarding or YapBuddy subscription is required.

The bundled firmware requires a trusted HTTPS hostname even on Wi-Fi. Joining the network alone is insufficient. This guide uses a domain you control, private DNS and an HTTPS proxy on the server. If you only want to try a browser on that computer, [local mode](../README.md#start-on-this-computer) needs none of these.

## Prepare the network

1. Reserve a private address for the server, for example `192.168.1.20`. Replace that address and `buddy.example.org` throughout with your own values. At work, ask the network administrator for an approved internal DNS record and certificate.
2. In your router or internal DNS, point the hostname to that private address. Have both server and Stick use this DNS resolver. Leave the service address out of public DNS. Avoid guest Wi-Fi or client isolation that blocks access to the server.
3. Obtain a certificate for the hostname with a chain trusted by the [Stick firmware](DAY1_STICK.md#flash-and-pair). For example, [Let’s Encrypt DNS-01](https://letsencrypt.org/docs/challenge-types/#dns-01-challenge) proves domain control with a public DNS TXT record while the server stays private. Configure renewal and proxy reload. Keep DNS credentials outside the repository. A certificate can disclose its hostname in public certificate logs, so choose a nonsensitive name. Self-signed certificates, raw home IPs and `.local` names will not work with this firmware.
4. Allow TCP 443 only from trusted LAN clients. Block outside access over both IPv4 and IPv6. Keep router forwarding, public tunnels and public reverse proxies off. The Stick needs DNS and network time.

## Set up HTTPS

Use an existing reverse proxy on the same host. Forward the whole site, including `/api` and WebSocket upgrades at `/ws`, to `http://127.0.0.1:8080`. Preserve the hostname and original HTTPS scheme. Restrict the listener to the LAN.

For example, this is a standalone [Caddy](https://caddyserver.com/docs/caddyfile/directives/bind) configuration for a proxy running directly on the host. Leave the repository’s Docker Caddyfile unchanged. Replace the [certificate paths](https://caddyserver.com/docs/caddyfile/directives/tls) with the full chain and private key readable by your proxy.

```caddyfile
{
    auto_https off
}
https://buddy.example.org {
    bind 192.168.1.20
    tls /etc/caddy/certs/fullchain.pem /etc/caddy/certs/privkey.pem
    reverse_proxy 127.0.0.1:8080
}
```

## Start and verify

Follow the [prerequisites](../README.md#start-on-this-computer). For a fresh Git checkout, run the following from the repository root. Prefix the command with `bash` if you extracted the ZIP.

```bash
./yapbuddy setup lan buddy.example.org
```

LAN mode configures the app for HTTPS and keeps Docker on loopback. You supply the proxy, certificate and network restrictions. The installer cannot determine who can reach your proxy.

**Moving an existing installation** — run `./yapbuddy backup` and `./yapbuddy stop`. Remove any previous public forwarding, public DNS and outside proxy routes. In `deploy/.env`, set the values below, preserving credentials and project name. Run `./yapbuddy start`.

```dotenv
APP_URL=https://buddy.example.org
CORE_URL=wss://buddy.example.org/ws
EDGE_BIND=127.0.0.1:8080
CADDY_SITE=:80
SELFHOST_INSTALL_MODE=lan
```

1. On the LAN, open `https://buddy.example.org/account` without certificate warnings. For a new installation [create and seal the owner](SELF_HOSTING.md#first-login). Run `./yapbuddy doctor` and check for one owner.
2. With Wi-Fi and VPN off, check from a phone using mobile data. The site should be unreachable. If it loads, stop the installation and check DNS, firewall, router and proxy settings.
3. [Configure providers](SELF_HOSTING.md#providers), test Talk and [pair the Stick](DAY1_STICK.md). Use the same hostname and port 443. Reconfigure previously paired devices if their server address changed.

## What leaves the network?

Private access controls who can connect. Cloud AI can still receive speech and transcripts. Search, integrations, downloads, time synchronization and certificate renewal can also require outbound connections. Review [data destinations](SECURITY.md) and [local AI options](SELF_HOSTING.md#providers).

For access away from home, use a private network route such as a VPN-capable router that also provides internal DNS, or deliberately configure [public HTTPS](SELF_HOSTING.md#choose-a-deployment). A VPN on your phone alone does not connect a separate Stick.
