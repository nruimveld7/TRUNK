You are working on the physical Windows host (Windows Server 2019) that runs the "Logbook Apache" server from XAMPP. You already audited this Apache, upgraded it to Apache Lounge 2.4.71, enabled HTTP/2 on 443, and reviewed a first draft of this plan. Your 13-tab test showed mod_http2's per-connection limit holding normal requests behind long-lived live-update streams (SSE). It starts at 6 concurrent streams per connection and rises only as streams finish. No directive changes it.

The decision: **keep XAMPP for the PHP apps, but put Caddy in front as the reverse proxy and TLS terminator.**
- Caddy takes over ports 443, 444, 80 and 81.
- It proxies the VM apps (TRUNK .196, ROWAN .197, ELM .198, BIRCH .199) **directly to the VMs, not through Apache**, so live streams no longer hold Apache threads or pass through mod_http2.
- It forwards everything else to Apache, which moves to `127.0.0.1:8080` and serves only the XAMPP PHP apps.

```
Browser ──► Caddy :80 / :81 ──► 308 redirect to https :443 / :444 (nothing proxied)
Browser ──► Caddy :443 / :444 (TLS, HTTP/2)
              ├── VM app paths ──► backend VMs on 443 / 444 (same targets as today)
              └── everything else ──► Apache on 127.0.0.1:8080 (XAMPP PHP apps)
```

**Scope:**
- **HTTPS only, for everything.** Plain HTTP is being dropped. Caddy redirects every request on 80 to 443 and on 81 to 444, for the VM apps and the PHP apps alike, and nothing is proxied over plain HTTP anymore. Today the host serves TRUNK's guest portal pages over plain HTTP (TRUNK forces HTTPS only for sign-in), where they still hit the 6-connection limit, and form posts there fail TRUNK's origin check. This removes both.
- **The VM apps** use Entra ID sign-in, which requires HTTPS. HTTP/2 applies on 443 and 444.
- **Logbook will eventually move off this host** to become a VM app. Keep the Apache side simple, and don't invest in it beyond what this cutover needs.

Ports used in this plan (confirm each is free, and propose others if not):
- Apache: `127.0.0.1:8080`
- Trial Caddy: `127.0.0.1:8443`, `8444`, `8480`, `8481`, with admin API `localhost:2020`
- Production Caddy admin API: `localhost:2019` (the default)

## Approvals

- Parts 1–4 are report-only, apart from the trial in part 4. Do not install Caddy as a service, bind any port Apache uses, edit Apache's live config, change firewall rules or file permissions, or restart Apache.
- Back up before anything is applied, to `C:\xampp-backup\<date>-caddy\`.
- I will approve the cutover by name, with a time. If no time is given, ask for one. Anything not named is not approved.

## 1. Inventory (fill in what your review hasn't already covered)

You already confirmed most of this. Re-read the live config, and add:
- **Every route with its exact matching:**
  - the case-insensitive aliases (`/trunk`, `/Trunk`, `/birch`, …), with and without the trailing slash, on each port
  - the uppercase backend path each one maps to
- **Headers sent per port and app.** 443, 80 and 81 send only what mod_proxy adds. On 444, `X-Forwarded-Prefix` is set three times at vhost level, so every backend gets `/ROWAN`.
  - Say what each app should receive.
  - Check what each VM's own nginx overrides (TRUNK's nginx sets its own `X-Forwarded-Prefix`, `X-Forwarded-Proto` and `X-Forwarded-Host`).
  - Say whether Caddy's default `X-Forwarded-For`/`-Proto`/`-Host` are acceptable for each backend.
- **The `/Rowam` typo,** at `httpd-ssl.conf` lines 188 and 288 (443 and 444 only): today `/Rowan` without a trailing slash 404s there, and `/Rowam` is proxied.
- **Everything else Apache serves or exposes:**
  - `/server-info` and `/licenses`
  - `/examples` (AJP to 127.0.0.1:8009, where nothing runs)
  - `ScriptAlias /php-cgi/` with `php-cgi.exe` open to everyone (`httpd-xampp.conf:48`), the CVE-2024-4577 attack path
  - the `.htaccess` files under `DCPinchRollTracking\data`
  - anything else from `httpd -S` and the `Include` chain not yet listed
- **Who still uses 80/81,** because the redirect affects them:
  - Request counts by path and client IP.
  - Clients that have **only** ever used port 80. They may not trust the certificate and would get a certificate warning after the redirect: shared plant PCs, kiosks, wall displays. List them, with hostnames where resolvable.
  - Non-browser clients (scripts, devices, other servers, monitoring) by user agent. Redirects can break them if they don't follow 308s or don't trust the certificate.
  - Every hardcoded `http://172.28.64.11/...` reference in htdocs: file and line. Plain links still work through the redirect, at the cost of one extra hop. But `<script>`, `<link>`, `<img>`, `<iframe>`, form `action`, and fetch/XHR URLs on an HTTPS page become blocked mixed content. List those separately, and propose making them relative.
- **`/OrgChart`:** nothing serves it. Identify the client 172.28.4.53 (hostname, if resolvable) and report. No routing change.

## 2. Caddy version and security check (required)

- Use the latest stable Caddy v2 release for Windows amd64 from https://github.com/caddyserver/caddy/releases, verified against the release's checksums.
- Check https://github.com/caddyserver/caddy/security/advisories for advisories affecting that version, and report the Go version it was built with (`caddy version`, `caddy build-info`).
- Report and cite:
  - Caddy's HTTP/2 per-connection concurrent stream limit (Go's default is 250)
  - that nothing throttles long-lived streams the way mod_http2 does
  - whether Caddy's `path` matcher is case-insensitive in that version
  - whether its HTTP/2 server supports WebSockets over HTTP/2. If not, browsers open WebSockets on a separate HTTP/1.1 connection.
- Plain `caddy_windows_amd64`, no plugins.

## 3. Proposal

Propose all of the following without applying anything.

**Caddyfile:**
- **TLS:**
  - Set `auto_https off` (no ACME).
  - Use `tls "C:\TLS Certs\logbook-server.fullchain.pem" "<key path>"`, quoted because of the space. No conversion is needed.
  - TLS 1.2 minimum.
- **Matching:** use `handle`, never `handle_path`. The backends expect `/TRUNK/...` etc. to stay in the path. Reproduce Apache's case-insensitive aliases: match any case, with or without the trailing slash, then `rewrite` to the uppercase backend path. Do this on 443 and 444 (80 and 81 only redirect).
- **:443:**
  - VM apps to their 443 backends
  - everything else to `127.0.0.1:8080`
  - original `Host` preserved, as `ProxyPreserveHost On` does today
- **Fix the routing mistakes:**
  - route `/Rowan` (all cases) to ROWAN, and drop `/Rowam` unless the logs show real use
  - on :444, send each app its own correct `X-Forwarded-Prefix`
- **:444 (dev):** enable HTTP/2 there too. It is HTTP/1.1 today, so this is a deliberate change, and it lets dev handle many tabs. Vite live-reload WebSockets must keep working; verify in the trial. If they don't work with h2 enabled, fall back to HTTP/1.1 on 444 and report it.
- **:80 and :81: redirect everything, proxy nothing.**
  - `:80` → `redir https://{host}{uri} 308`
  - `:81` → the same to port 444
  - 308 keeps the method and body, so form posts to old `http://` URLs still arrive.
  - Disable Caddy's own automatic HTTP→HTTPS redirect (`auto_https off` already does), so only these explicit rules apply.
- **No HSTS:** browsers ignore HSTS for bare IP addresses, so the redirect is the only enforcement.
- **If the inventory finds clients at risk** (a device that can't follow redirects, PCs that don't trust the certificate, mixed content in a page), say so before the cutover, with the fix for each. Don't quietly keep plain HTTP for them; I'll decide.
- **Backend TLS:**
  - Match today's behavior: certificates not verified (`tls_insecure_skip_verify`).
  - Caddy's client requires TLS 1.2+, so the trial must confirm every backend supports it.
  - Propose verifying backend certificates against their CA as a later item.
- **Live-update streams:**
  - `flush_interval -1` on the VM app routes
  - no `encode` on those routes (or exclude `text/event-stream`)
  - Today Apache cuts any response idle for 60 s (`ProxyTimeout`/`Timeout`/`H2StreamTimeout` 60). Caddy has no response timeout by default. That's fine, because the apps send keep-alives every 25 s, but list it as a difference. Set sensible dial and header timeouts in the transport.
- **Blocked at Caddy for all clients:**
  - `/php-cgi/*` (and remove the ScriptAlias from Apache)
  - `/examples`
- **Blocked at Caddy for non-local clients:**
  - phpMyAdmin, webalizer, `/server-status`, `/server-info`, `/licenses`
  - Apache's `Require local` still applies as a second layer once `mod_remoteip` is on.
- **Logging:** an access log with request duration, with a location and rotation scheme suitable for this host.

**Apache changes:**
- Remove the `Include` lines for `httpd-ssl.conf` and `httpd-ajp.conf`. They hold the 443/444 vhosts, `Listen 443`/`Listen 444`, and the AJP `/examples` proxy. Then remove the :80/:81 vhosts and VM `ProxyPass` rules, and set `Listen 127.0.0.1:8080`.
- Enable `mod_remoteip`:
  - `RemoteIPHeader X-Forwarded-For`
  - `RemoteIPTrustedProxy 127.0.0.1`

  so `Require local`/`Require ip` and logs see real clients. Change `%h` to `%a` in the `LogFormat`s.
- No `SetEnvIf ... HTTPS=on`: no PHP code checks HTTPS.
- After the includes are removed, unload `mod_http2`, `mod_ssl`, `proxy_wstunnel`, `proxy_ajp`, `proxy_connect`, and any other proxy module no longer used. List each.
- Lower `ThreadsPerChild` from 500 to a size that fits the PHP apps alone, with the reasoning.
- Propose removing `info.php`, `test.php` and `Testing.php` as a separate item.

**Windows services:**
- **Caddy:** a Windows service (`sc.exe create`, or WinSW), start type Automatic, restart on failure. Propose the account: LocalService or a virtual service account rather than LocalSystem, if that account can bind the ports and read what it needs.
- **Apache:** use the existing `Apache2.4` service (LocalSystem, Automatic) from now on.
  - Close both `xampp-control.exe` instances.
  - Say how to keep the control panel from starting Apache outside the service.
  - Say whether LocalSystem should stay, or which lesser account to use.
  - Until the cutover, the service's Automatic start type means a reboot would start Apache with whatever config is live. Say whether to leave that as is until cutover.
- **Private key permissions:** `BUILTIN\Users` can read it today. Restrict it to Administrators, SYSTEM and the Caddy service account.
- **Windows Firewall:**
  - Add an inbound rule for Caddy's executable on TCP 80, 81, 443 and 444.
  - Narrow `HTTPD_In`, which allows `httpd.exe` on any port, so Apache isn't reachable from the network even if it's ever misconfigured.

**Cutover order:**
1. Install Caddy, its service (stopped) and the firewall rule.
2. Final `caddy validate`.
3. Stop Apache (control panel).
4. Swap Apache to its localhost config, and start it as the `Apache2.4` service.
5. Start Caddy.
6. Verify (part 5).

Estimate the outage length.

**Rollback**, with exact commands:
1. Stop and disable the Caddy service, and remove or disable its firewall rule.
2. Stop the `Apache2.4` service and restore Apache's config from the backup.
3. Start Apache, as the service with the restored config, or from the control panel as before cutover (say which you propose and why).
4. Restore the original `HTTPD_In` rule and key permissions only if they cause a problem.
5. Verify.

## 4. Trial (allowed without approval)

Run Caddy from a scratch folder, not as a service:
- Bind to `127.0.0.1:8443/8444/8480/8481`, with `admin localhost:2020` (or `admin off`) so it can't collide with the future service.
- Proxy to the real VM backends and to Apache's current port 80. In the trial, Apache stays where it is.

Test with `curl.exe -k --connect-to 172.28.64.11:443:127.0.0.1:8443 https://172.28.64.11/TRUNK/healthz`. `--resolve` doesn't apply to an IP-literal URL. Use the same pattern for the other ports. A browser pointed at 127.0.0.1 will show a certificate mismatch warning; that's expected.

Check:
- Every app path and case alias on 8443 and 8444, with the uppercase rewrite. On 8480 and 8481, every request gets a 308 to the matching https URL.
- The corrected `X-Forwarded-Prefix` on 444. Confirm the TRUNK, BIRCH and ELM dev servers still work with the right value instead of `/ROWAN`.
- Each backend negotiates TLS 1.2+ with Caddy.
- `/TRUNK/api/instance/events?portal&instanceId=1` delivers `event: ready` immediately over h2.
- Vite live reload on the 8444 trial port.
- The PHP apps through the trial, including a login and a form submit.
- `/php-cgi/` and `/examples` blocked, and the local-only paths blocked when requested with a non-local `X-Forwarded-For` (once remoteip is in place, or at Caddy).

Stop the trial instance afterwards, and report what worked and what didn't.

## 5. Verification after cutover

- `echo Q | openssl.exe s_client -connect 172.28.64.11:443 -alpn h2,http/1.1` shows `ALPN protocol: h2`, the same certificate, and Caddy answering. The same on 444.
- Every VM app, and its case aliases, loads on 443 and 444. Vite live reload works on 444.
- Every request to 80 and 81 gets a 308 to the same path on 443 and 444. Check `/`, a VM app path, a PHP app path, and a POST.
- The PHP apps work over HTTPS, reached through an old `http://` link: log in, submit a form, check the browser console for mixed-content errors, and check the Apache access log shows real client IPs.
- phpMyAdmin, webalizer, `/server-status`, `/server-info` and `/licenses` are blocked from another machine and work locally.
- `/php-cgi/` and `/examples` are blocked.
- From another machine, `172.28.64.11:8080` refuses the connection.
- Checks I'll do myself in a browser over **https**:
  - DevTools shows `h2` for TRUNK requests
  - `api/instance/events` shows its `ready` event immediately
  - the 13-tab test loads every tab without stalling
- The Caddy log and Apache's `error.log` are clean at the end. I will ask for a second check the next day.

Report the results, including anything that failed, was rolled back, or could not be checked.
