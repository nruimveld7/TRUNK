You are working on the app in this repo, one of the web applications served to users through https://172.28.64.11/<path>. Every application behind that address shares one browser origin, and browsers speaking HTTP/1.1 allow only 6 simultaneous connections per origin, shared across every tab and every app on it. We confirmed with a Chrome net-export capture that another app's (TRUNK's) live-update streams, one Server-Sent Events stream per open tab, filled all 6 connections, so every other request on the origin, for every app, waited about 120 seconds. TRUNK is being fixed separately and its code is not in this repo; your job is this app. More apps and more live-updating features are coming, so each app must use connections sparingly. The edge must also eventually speak HTTP/2, which multiplexes many requests over one connection.

Known facts about the edge (verify, don't assume):
- 172.28.64.11:443 is a TLS-terminating Apache reverse proxy (certificate CN "Logbook Apache", issuer "TLS Termination"). It runs on the physical Windows host, not in any VM, and routes paths such as /TRUNK to backend VMs. At the time of writing it negotiates only http/1.1 (ALPN).
- You are in a backend VM. Do not try to change the host's Apache; enabling HTTP/2 there is handled separately. HTTP/2 on a backend does NOT help browsers. Only the host's front server decides what browsers get.
- You may verify these facts with read-only probes, for example `echo Q | openssl s_client -connect 172.28.64.11:443 -alpn h2,http/1.1` (look at "ALPN protocol" and the certificate subject/issuer). Nothing beyond read-only requests.

## Rules

- **Edit in this checkout, so dev shows changes immediately.** I want every change reviewable in dev right away. Dev typically mounts this checkout's source live, so edits to app code appear in dev as you make them.
  - First check how this checkout is used: compose volume mounts, build contexts, and systemd units or scripts that start the stacks. Report it, and confirm which edits will show up live in dev.
  - Create a new branch from the current HEAD with `git switch -c <branch>`, which keeps the working tree as it is. Do not stash, reset, check out or restore files, or clean anything; existing uncommitted changes may be what is deployed, and they stay as they are.
  - Keep the app working in dev between edits, since I may be looking at it. Avoid leaving it broken.
  - Do not edit files only prod uses, such as the prod nginx config. Put proposed prod changes in the report as a diff. Prod rebuilds from this checkout, so if a rebuild or reboot would pick up your uncommitted app changes, say so in the report.
  - Never stage `.env*`, TLS keys or certificates (for example `nginx/tls/`, `nginx/certs/`), or backup folders. Do not commit or push without my explicit approval.
- **sudo:** not allowed. Where a command needs root to show everything (for example process names in `ss -ltnp`), report what you could see and mark the rest unverified.
- **Services:** you may reload the **dev** nginx after editing its config, if `nginx -t` passes first, so the change is reviewable in dev. Do not reload, restart, rebuild, or redeploy anything else, and nothing in prod, without my explicit approval.
- **What needs approval:** parts 1, 3 and 4 are read-only. In part 2 you may edit app code and dev config and run tests without approval. Prod changes, commits and pushes need my approval.

## 1. Audit this app's long-lived connections

Search the client and server code for everything that holds a connection open or polls:
- EventSource / text/event-stream
- WebSocket
- long-polling
- streaming fetch (ReadableStream responses)
- setInterval/setTimeout polling loops, including refresh helpers
- iframes that reload or poll
- auto-refreshing pages (meta refresh, location.reload)

For each one, report:
- the file and line
- the URL it connects to
- whether it runs per tab, per widget, or per page
- whether it keeps running while the tab is hidden
- its reconnect behavior

## 2. Fix the app so it holds as few connections as possible

- **Release connections in hidden tabs.** On `visibilitychange`, close any EventSource or streaming request after a short grace period (about 15 s), and reconnect immediately when the tab becomes visible. Tabs opened in the background should not connect until first shown. Pause polling loops while `document.hidden` is true, and when the tab becomes visible again, resume them with an immediate refetch (with jitter).
- **Resync on reconnect.** Nothing missed while disconnected may be lost. Refetching current state on reconnect is the default. Use `Last-Event-ID` replay only if the server already assigns event ids and can replay. Add a small random delay (jitter) to reconnects and refetches, so many tabs or users coming back at once don't all hit the server together.
- **One stream per app per tab,** never one per widget, card, or feature. New live features become new event types on the existing stream.
- **Optionally, one stream per browser.** Where practical, share one stream across all tabs of the app with BroadcastChannel plus leader election (it works everywhere, including Chrome on Android, which lacks SharedWorker); a SharedWorker may be used where supported, with BroadcastChannel as the fallback. If you do this:
  - close the shared stream only when **all** tabs are hidden, not when the leader tab is hidden
  - when the leader tab closes, another tab takes over and resyncs
  - if this is too large for this task, skip it and say so in the report
- **Server side:** send keep-alives on SSE (about every 25 s), and detect client disconnects promptly so abandoned streams don't linger.
- **This VM's nginx config for SSE.** For the locations that serve streams, check: `proxy_buffering off` (or the app sends `X-Accel-Buffering: no`), `proxy_read_timeout` comfortably above the 25 s keep-alive, gzip off for `text/event-stream`, and `proxy_http_version 1.1`. Fix the dev config and reload dev nginx as allowed above; propose the same change for prod as a diff.
- **Backend capacity.** Once the edge speaks HTTP/2, browsers will no longer cap streams at 6, so each open stream becomes an open connection from the host's Apache to this VM. Report the limits that bound concurrent streams here (nginx `worker_connections` and `worker_processes`; the app runtime's own limits; any per-stream database or memory cost), and how many concurrent streams this VM could hold. Note that the host Apache's own connection and worker limits also cap streams once HTTP/2 is on, and that those can't be checked from here, so this VM's number is not the whole answer.
- **Tests.** Add tests where the codebase has a pattern for them. Run the existing unit test suites and the project's type check (its `check` script, usually `svelte-check`). Run browser test suites only if their browsers are already installed; otherwise report them as skipped. Do not install system packages.

## 3. Check web server versions for HTTP/2 vulnerabilities (required before any HTTP/2 change)

Cover every web server on this VM:
- every nginx instance, including both dev and prod stacks if there are two
- anything else listening on 80, 443, 444 or other web ports, inside or outside Docker (check with `ss -ltnp` and `docker ps`)
- the app's own Node server: report the Node version, and note it sits behind nginx and is not exposed to browsers

For each server:
- **nginx:** run `nginx -v` (or `docker exec <container> nginx -v`). Fetch https://nginx.org/en/security_advisories.html, list every advisory that mentions HTTP/2 or ngx_http_v2_module, and quote its "Vulnerable:" and "Not vulnerable:" lines verbatim. State for each whether this exact version is affected. Also list any other advisory this version is still vulnerable to. Report the current stable version from https://nginx.org/ and whether an upgrade is needed.
- **Apache httpd, if present:** run `httpd -v` or `apache2 -v`, and `apachectl -M | grep -E "http2|mpm"`. Fetch https://httpd.apache.org/security/vulnerabilities_24.html, list every advisory involving mod_http2 or HTTP/2 with its affected and fixed versions as listed, and state whether this version is affected. Report the MPM in use: mod_http2 needs event or worker, and prefork effectively disables HTTP/2.
- Check the actual installed version in the running container, not just the image tag. A floating tag like `nginx:stable` can be stale until the image is pulled again; a pinned tag should still be confirmed.
- Fetching the pages with your own web-fetch tool, even if it does not go through this VM, is fine. Say in the report which method you used. If you could not fetch them at all, say so. Do not present advisory details from memory as verified; list the versions found and mark the advisory check as not done, so I can run it elsewhere.
- Do not enable HTTP/2 on any server whose version has an unfixed HTTP/2 advisory. Upgrade first, with my approval.

## 4. HTTP/2 on this VM

Do not enable HTTP/2 on this VM's web servers as part of this task. It would not change what browsers get. Just report whether each server could support it, from the version and advisory findings in part 3.

## 5. Report back

Give a concise summary with these parts:
- the connection audit table from part 1
- what you changed in part 2 (files, tests and type checks run, their results, and anything skipped)
- the backend capacity estimate
- the version and advisory findings from part 3, with advisory IDs and the official pages' lines quoted verbatim, and whether the pages were actually fetched
- whether each server could support HTTP/2 (part 4)
- anything you could not verify
