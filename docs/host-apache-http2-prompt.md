You are working on the physical Windows host that runs the "Logbook Apache" server from an XAMPP stack. It terminates TLS for https://172.28.64.11 and reverse-proxies paths such as /TRUNK to backend VMs. It currently speaks only HTTP/1.1 to browsers. Browsers allow only 6 HTTP/1.1 connections per origin, shared by every app behind this address. We confirmed with a Chrome net-export capture that live-update streams (Server-Sent Events) from one app filled all 6 connections, and every other request on the origin waited about 120 seconds. That 120 s is TRUNK's own stream lifetime: its SSE stream closes itself after 120 s, which freed a connection. It is not an Apache or proxy timeout. More apps and live-updating features are coming. The goal is to serve HTTP/2 to browsers safely, and to make sure this Apache can carry many long-lived connections.

## Approvals

- Parts 1–3 are report-only. Do not change, reload, or restart Apache, and do not edit any live config file.
- You may make dated backup copies of the config and binaries now (copying only, nothing edited or moved), and list where they are. Put them outside `C:\xampp\apache\conf`, for example in `C:\xampp-backup\2026-12-01\`, so no `Include` wildcard can load a backup copy at the next restart.
- Do not start any Apache instance, including a test copy, without approval. If an upgrade needs a trial start (see part 2), propose it.
- Approvals are separate. Approving the HTTP/2 config change does not approve an Apache, PHP, OpenSSL, or XAMPP upgrade, and vice versa. I will approve each one by name.

## What XAMPP on Windows means here

- **Windows Update does not patch it.** Apache, OpenSSL, nghttp2 (the HTTP/2 library) and PHP are bundled inside XAMPP. They only change when XAMPP is replaced, or when its Apache is replaced with a separate build.
- **XAMPP releases lag upstream Apache,** sometimes by a long way, and Apache Friends positions XAMPP for development, not production. Expect the bundled Apache to be behind on security fixes.
- **Use XAMPP's own binaries and files.** That's `C:\xampp\apache\bin\httpd.exe` and `C:\xampp\apache\bin\openssl.exe`, not anything else on PATH. If XAMPP is not in `C:\xampp`, find the real install folder first.
- **Config files:**
  - `C:\xampp\apache\conf\httpd.conf`
  - `C:\xampp\apache\conf\extra\httpd-ssl.conf`
  - `C:\xampp\apache\conf\extra\httpd-vhosts.conf`
  - `C:\xampp\apache\conf\extra\httpd-mpm.conf`
  - any other file they `Include`
- **Modules** are in `C:\xampp\apache\modules\`.
- **HTTP/2 can run on Windows as is.** Apache on Windows uses the `mpm_winnt` MPM, which supports mod_http2, and PHP running as an Apache module does not block it, unlike prefork on Linux. Check whether `mod_http2.so` exists and is loaded or commented out.
- **Every connection holds a thread under `mpm_winnt`.** This MPM has no event-style keep-alive handling, and it runs a single child process.
  - Each open browser connection, HTTP/1.1 or HTTP/2, keeps one MPM thread for its whole life.
  - Under HTTP/2, each active stream (such as an SSE stream) also takes a worker from mod_http2's own pool, which is separate from the MPM threads.
  - So capacity is two caps, for all apps together: open connections ≤ `ThreadsPerChild` (in `httpd-mpm.conf`), and active h2 streams ≤ `H2MaxWorkers`. Total threads is the sum of both, and memory has to cover both.
  - When the single child recycles (`MaxConnectionsPerChild`), every open live stream for every app drops.
- **What restarts with Apache:** the PHP sites and phpMyAdmin served by this Apache go down with it. MySQL/MariaDB is a separate process and is only affected if XAMPP as a whole is replaced. Find out everything this Apache serves before proposing any change.

## 1. Inventory

Report each of these:
- Windows version and build, the XAMPP version (`C:\xampp\properties.ini` or the control panel), and whether Apache runs as a Windows service (`sc query Apache2.4`, or the control panel's service checkbox) or from the control panel.
- The bundled versions:
  - Apache: `httpd.exe -v` and `httpd.exe -V`, including the compiler (VC/VS) and architecture
  - OpenSSL: `openssl.exe version`
  - nghttp2: from `server-info` if enabled, or the file version of `nghttp2.dll` / `libnghttp2*.dll` in `apache\bin`, or the version `httpd.exe -V` / the error log reports
  - PHP: `C:\xampp\php\php.exe -v`, whether it is the thread-safe (TS) build, its architecture, and which `php*apache2_4.dll` is loaded
  - Which `libcrypto*.dll` / `libssl*.dll` files exist in `apache\bin` and `php`, with their file versions. Apache and PHP's `php_openssl` load into one process and must not load mismatched copies.
- Loaded modules: `httpd.exe -M`. Report http2, mpm, ssl, proxy (including proxy_http and proxy_wstunnel), deflate, php and reqtimeout.
- `ThreadsPerChild`, `ThreadLimit`, `MaxConnectionsPerChild`, and any `H2*` directives (including `H2ModernTLSOnly` and `H2OutputBuffering`).
- TLS settings: `SSLProtocol`, `SSLCipherSuite`, `SSLHonorCipherOrder`, per vhost. `H2ModernTLSOnly` is on by default, and TLS 1.0/1.1 or CBC-only ciphers cause `INADEQUATE_SECURITY` errors for some clients once h2 is on.
- The virtual host layout from `httpd.exe -S`, and which `*:443` vhost answers by default (the first one listed). Browsers send no SNI to a bare IP, so that default vhost is the one that serves https://172.28.64.11, and `Protocols` must apply there.
- The `Protocols` directive, if any.
- Every site and app this Apache serves.
- The proxy settings used for the backends: ProxyPass/ProxyPassReverse, `ProxyTimeout`, `Timeout`, `disablereuse`, keepalive, and anything affecting streamed responses (text/event-stream) such as mod_deflate filters. Report any `flushpackets` value, but note it only applies to AJP and FastCGI backends; `mod_proxy_http` already flushes whenever the backend pauses.
- Whether any app proxied here uses WebSockets (`proxy_wstunnel`, `upgrade=websocket`).
- Recent signs of thread exhaustion in `C:\xampp\apache\logs\error.log`, for example "Server ran out of threads to serve requests" or messages about `ThreadsPerChild`.
- The host's RAM and CPU count.

## 2. Vulnerability check (required)

- Fetch https://httpd.apache.org/security/vulnerabilities_24.html.
- List every advisory involving mod_http2 or HTTP/2, with its CVE, severity, affected versions and fixed version, exactly as listed.
- State for each whether the installed version is affected, and list any other advisory the installed version is still affected by.
- Report the latest 2.4.x release. Report the bundled OpenSSL version against https://openssl-library.org/news/vulnerabilities/ and say whether that OpenSSL release line is still supported. Report whether the bundled PHP version is still in security support (https://www.php.net/supported-versions.php).
- nghttp2 has its own advisories that the Apache page doesn't fully cover, for example Rapid Reset (CVE-2023-44487) and the CONTINUATION flood (CVE-2024-28182). Check the bundled nghttp2 version against https://github.com/nghttp2/nghttp2/security/advisories and its release notes, and say whether it is affected.
- Report the latest XAMPP for Windows release and the Apache, OpenSSL and PHP versions it bundles. Say whether upgrading XAMPP would actually fix the advisories.
- If the version is affected by any HTTP/2 advisory, propose the upgrade path first. Do not enable HTTP/2 on an affected version. Weigh the options:
  - a newer XAMPP, only if it actually bundles fixed versions
  - replacing only XAMPP's Apache with a current Apache Lounge build (https://www.apachelounge.com/download/). It must match XAMPP's architecture (x64). VS16 and VS17 builds share the VC14 runtime family and are compatible, so the exact compiler need not match. XAMPP's existing PHP module will usually load in the new Apache, because the Apache 2.4 module interface is stable. If PHP must change too, replace the whole PHP install with a matching thread-safe x64 build from windows.php.net, never just `php*apache2_4.dll`, because that DLL must come from the same build as `php8ts.dll` and the extensions. Either way, make sure Apache and `php_openssl` end up loading the same `libcrypto`/`libssl` DLLs, since mismatched copies in one process are a known cause of crashes after this kind of swap. `httpd.exe -t` cannot prove this, because it exits before PHP loads its extensions. Only a real start does, so include in the proposal a trial start of a second Apache from a copied folder, on another port, not installed as a service, with a PHP page that uses OpenSSL. That trial needs my approval like any other start.
  - moving the reverse proxy off XAMPP onto a separately maintained web server
- Treat XAMPP being development-oriented as a finding in its own right, whatever HTTP/2 decision is made.

## 3. Proposal

Propose all of the following without applying anything. Keep the HTTP/2 config change and any upgrade as separate proposals, each with its own steps and rollback.

- **The config change:** load mod_http2 and add `Protocols h2 http/1.1` so it applies to the default `*:443` vhost (globally, or in that vhost). If any TLS settings would trip `H2ModernTLSOnly`, propose tightening them, and say which old clients that could cut off. List which other apps share this Apache and would be affected by a restart.
- **Capacity for long-lived connections:**
  - Propose `ThreadsPerChild`, `H2MaxWorkers` and `H2MinWorkers` values that fit the host's RAM and CPU. If `ThreadsPerChild` would exceed 1920, include `ThreadLimit`, and note that changing `ThreadLimit` needs a full stop and start, not a graceful restart.
  - Recommend `MaxConnectionsPerChild 0` unless there is a known leak, since recycling the single child drops every live stream.
  - Estimate how many concurrent users and live streams across all apps that would support, from both caps. State your assumptions (tabs per user, streams per tab, how many apps use live updates) so the estimate can be checked. Note that the apps are being changed to release streams in hidden tabs.
  - Each proxied stream is also an open connection to a backend VM. Say what the backends will need to handle, so their owners can check their own limits.
- **Hardening:**
  - keep the `H2MaxSessionStreams` default, around 100
  - set `H2StreamTimeout`, `KeepAliveTimeout`, `Timeout` and `RequestReadTimeout` sensibly
  - do not propose per-IP connection limits (for example mod_qos) unless you can show users don't share IPs. Many plant users sit behind NAT, Citrix, or terminal servers, and under HTTP/2 each browser uses only one connection anyway.
  - do not enable WebSockets over HTTP/2 (`H2WebSockets`). Its advisories include CVE-2024-36387. WebSockets stay on HTTP/1.1, each holding an Apache thread for its whole life; report any app that uses them.
- **SSE compatibility:**
  - make sure proxied text/event-stream responses aren't compressed (exclude them from mod_deflate)
  - make sure proxy timeouts exceed the apps' keep-alive interval of about 25 s. Healthy streams send a keep-alive every 25 s, so the timeout never fires on them; the apps decide how long a stream lives. Keep timeouts modest anyway, so dead backends and stuck connections are dropped promptly.
  - keep `H2OutputBuffering` at its default, but include a test that SSE events arrive promptly over h2 (see verification)
- **Remaining HTTP/1.1 clients:** HTTP/2 only helps browsers that actually negotiate h2. A TLS-inspecting proxy or a client falling back to HTTP/1.1 keeps the 6-connection limit. Say whether anything on this network is likely to do that.
- **Rollback**, for each proposal: the exact steps to restore what was backed up and restart Apache, as a service or from the control panel. For an upgrade this includes `apache\bin`, `apache\modules`, and `php` if PHP changed, not just config.
- **Verification steps.** Use cmd syntax, and note that in a `.bat` file `%` must be doubled (`%%{http_version}`).
  - `C:\xampp\apache\bin\httpd.exe -t` should report "Syntax OK"
  - `echo Q | C:\xampp\apache\bin\openssl.exe s_client -connect 172.28.64.11:443 -alpn h2,http/1.1` should show "ALPN protocol: h2". This is the main server-side test.
  - `curl.exe -V`: if it lists HTTP2, `curl.exe -sk --http2 -o NUL -w "%{http_version}" https://172.28.64.11/TRUNK/healthz` should print 2. The `curl.exe` shipped with Windows Server 2019 likely lacks HTTP2; if so, say so and rely on the other checks. (`/TRUNK/healthz` exists and returns 200.)
  - SSE over h2: open TRUNK, and in DevTools find the `api/instance/events` request. Its Protocol column should show h2 and its EventStream tab should show a `ready` event immediately.
  - Open TRUNK in several tabs and confirm in DevTools (Network tab, Protocol column) that requests show h2 and no longer stall. Check the other apps behind this Apache still load.
  - Check `error.log` for thread exhaustion or crashes at the end of verification and report what you find. I will ask for a second check the next day.

## 4. After approval

Apply only what I approved by name, at the time I give in the approval. If I give no time, ask for one before applying. Run the verification and report the results, including anything that failed or could not be checked.
