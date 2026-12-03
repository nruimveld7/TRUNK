# TRUNK Hyper-V networking migration

## Reference and baseline

| | ELM | TRUNK |
| --- | --- | --- |
| OS | Ubuntu 24.04.3 LTS | Debian 13.7 |
| Network manager | Netplan 1.1.2 with enabled, active `systemd-networkd` | ifupdown 0.8.44 and enabled, active `networking.service`. `systemd-networkd` and its socket are installed, disabled, and inactive. |
| Internal interface | `eth1`, MAC `00:15:5d:40:0b:04`, `192.168.0.198/24` | `eth1`, permanent MAC `00:15:5d:40:0b:08`, `192.168.0.196/24` |
| External interface | No external interface present | `eth0`, permanent MAC `00:15:5d:40:0b:07`, DHCP `172.28.64.54/24` |
| Default route | Static via `192.168.0.250` on `eth1` | DHCP via `172.28.64.1` on `eth0`, metric 1002 |
| DNS | Enabled, active `systemd-resolved`. `/etc/resolv.conf` points to its stub at `127.0.0.53`. Upstreams `172.28.69.101` and `172.28.69.102`, search domain `col.sdi.local`, on `eth1`. | dhcpcd-base 10.1.0 writes a regular `/etc/resolv.conf` from the `eth0` lease with the same upstreams and domain. |

ELM reaches both its corporate DNS subnet and the internet through `192.168.0.250` over the Hyper-V internal switch. ELM resolved `col.sdi.local` and returned HTTP 200 from `https://www.debian.org/` with source `192.168.0.198` and proxy use disabled. The Windows-side WinNAT configuration was supplied by the operator. The Linux checks verify the gateway path and working outbound HTTPS from ELM.

ELM's `/etc/netplan/50-cloud-init.yaml` and generated `/run/systemd/network/10-netplan-eth1.network` are root-readable. The read-only SSH account cannot read them with its current privileges. `networkctl`, the routing table, and `resolvectl` expose the effective settings above. ELM has cloud-init installed and its boot units enabled, and has no local `/etc/systemd/network` or resolver drop-ins. No ELM changes were made. BIRCH was outside the inspection scope.

TRUNK's `/etc/network/interfaces` sources `/etc/network/interfaces.d/*`, declares `auto lo` with the loopback method, and declares `allow-hotplug eth0` with DHCP. The only sourced file is `interfaces.d/eth1`, declaring `auto eth1` with static address `192.168.0.196/24`. Its stanza has no gateway or DNS. The udev ifupdown hook can launch `ifup@eth0.service`, which is currently active. The network hooks are `if-up.d/resolved` and `if-down.d/resolved`. No Netplan, NetworkManager, cloud-init, or systemd-resolved package is installed. There are no custom systemd-networkd profiles or local udev rules. There is no IPv6 default route on either VM.

TRUNK currently has six running application containers and four Compose bridge networks across production and development, in addition to Docker's defaults. Docker depends on `network-online.target` at startup. Both Apache proxy health endpoints at `https://172.28.64.11/TRUNK/healthz` and `https://172.28.64.11:444/TRUNK/healthz` returned HTTP 200 with status `ok`. SSH listens on all addresses, and the current administration session entered through `172.28.64.54`.

## Proposed configuration

Use [trunk-netplan.yaml](trunk-netplan.yaml) with `systemd-networkd` and `systemd-resolved`. It matches the verified permanent MAC of the internal Hyper-V adapter, with no interface rename. It keeps `192.168.0.196/24`, adds the default route via `192.168.0.250`, and assigns the corporate resolvers and search domain to the internal link. It retains IPv6 link-local addressing and disables DHCP and router advertisements for that link. Netplan's Debian 13 generator accepted the file in a temporary root and produced a single MAC-matched networkd profile.

A private backup and live baseline were captured in `/tmp/trunk-network-backup.7k7zUO/`. The archive contains the ifupdown tree, `/etc/default/networking`, dhcpcd settings, resolver and NSS files, and the local systemd-networkd and udev directories. Keep a fresh root-owned copy under `/root/trunk-network-recovery` for the cutover.

## Approval and recovery prerequisites

- Confirm that a Hyper-V VM console is open and a TRUNK account can obtain a root shell there. This session requires a password for sudo.
- Confirm SSH from the Hyper-V host to `192.168.0.196` and test any existing host-side SSH forwarding from the actual administrator client. The guest's SSH listener alone does not verify the host-side path. Keep the console open for the full change.
- Confirm the internal adapter will keep MAC `00:15:5d:40:0b:08` in Hyper-V. Recreating that adapter or changing its MAC would require updating the Netplan match.
- Obtain explicit approval for the guest network cutover. Keep the external virtual NIC physically attached during the cutover and rollback window. Its current DHCP address and the existing external SSH session will drop when ifupdown stops. Any later virtual NIC removal is a separate Hyper-V action requiring approval.
- Debian's `systemd-resolved` package changes `/etc/resolv.conf` and starts the resolver during installation. Its NSS dependency also changes `/etc/nsswitch.conf`. Install it during the approved window with the rollback timer armed. The package simulation requested 17 new packages and no removals or upgrades.

## Cutover from the Hyper-V console

For the automated handoff, run `sudo /home/hmelec/TRUNK/scripts/MigrateTrunkNetwork.sh` from the guest console after confirming host-side SSH. The script prints the private recovery directory and leaves its 15-minute rollback timer armed for the validation in step 5. Steps 1–4 below document the equivalent manual handoff.

1. Enter a root shell. Confirm the internal NIC still has permanent MAC `00:15:5d:40:0b:08` and repeat the SSH, Apache, and Docker baselines. Save the current lease, routes, and service state if they differ from the inspection.
2. Stage the files and prefetch packages while the existing network is up. Run the following from the TRUNK checkout.

   ```sh
   recovery=/root/trunk-network-recovery
   install -d -m 0700 "$recovery"
   tar -C / -cpf "$recovery/network-config.tar" \
     etc/network etc/default/networking etc/dhcpcd.conf \
     etc/resolv.conf etc/nsswitch.conf etc/systemd/network etc/udev/rules.d
   chmod 0600 "$recovery/network-config.tar"
   tar -tf "$recovery/network-config.tar"
   install -m 0600 docs/trunk-netplan.yaml "$recovery/01-trunk-internal.yaml"
   apt-get --download-only install netplan.io systemd-resolved
   ```

3. Save the rollback script below as `/root/trunk-network-recovery/rollback.sh`. Check its syntax with `sh -n`. Make it root-owned and executable with mode `0700`. Arm the unattended rollback and confirm the timer is running before proceeding.

   ```sh
   systemd-run --unit=trunk-network-rollback --on-active=15m \
     /root/trunk-network-recovery/rollback.sh
   systemctl list-timers trunk-network-rollback.timer
   ```

4. From the console, run the handoff in order and stop on any error. If it fails or validation fails, run the rollback script from the console. Wait for the timer only if the console is unavailable.

   ```sh
   (
     set -eu
     recovery=/root/trunk-network-recovery
     apt-get --no-download -y install netplan.io systemd-resolved
     systemctl stop ifup@eth0.service
     systemctl stop networking.service
     systemctl disable networking.service
     systemctl mask networking.service ifup@.service
     touch "$recovery/ifupdown-stopped"
     install -D -m 0600 "$recovery/01-trunk-internal.yaml" /etc/netplan/01-trunk-internal.yaml
     netplan generate
     systemctl daemon-reload
     systemctl enable --now systemd-resolved.service systemd-networkd.service
     systemctl enable systemd-networkd-wait-online.service
   )
   ```

   The handoff stops both ifupdown entry points before starting networkd. There is no Docker restart, Compose restart, firewall reload, or adapter detach in this procedure. The brief interface interruption can still break active client sessions.

5. Validate while rollback remains armed.

   - Run `networkctl list` and `networkctl status eth1`, or use the name associated with the internal MAC. Check for the generated Netplan profile, `192.168.0.196/24`, and an unmanaged external adapter and Docker bridges. Check that ifupdown units are inactive and there is no leftover `dhcpcd` process on `eth0`.
   - Run `ip -4 route show default` and `ip -4 route get 1.1.1.1`. Require a default via `192.168.0.250` and source `192.168.0.196`. Check that no unwanted IPv6 default exists.
   - Check `readlink /etc/resolv.conf` and `resolvectl status`. Resolve both `col.sdi.local` and `www.debian.org` using `getent ahostsv4` and confirm the resolver's DNS is on the internal link. Test direct outbound HTTPS with `curl --noproxy '*' --interface 192.168.0.196 -fsS -o /dev/null --max-time 10 -w '%{http_code}\n' https://www.debian.org/`.
   - Compare `docker ps` and `docker network ls` with the baseline. Check SQL health. From each running TRUNK application container, use Node to resolve both DNS names and make an outbound HTTPS request without a proxy. Host DNS can succeed while container DNS or egress fails.
   - Request both existing Apache proxy health URLs from a client on the Hyper-V host or corporate network. Require HTTP 200 and a healthy response. Open a fresh SSH session through the existing Hyper-V host access path and confirm it lands on TRUNK's internal IP.
   - After all checks succeed, stop `trunk-network-rollback.timer`. If a check fails or the DHCP lease changes during rollback, use the console and recheck the current address before reconnecting. Keep the backup until the migration and any separately approved NIC removal are complete.

## Rollback script

Run this from the Hyper-V console as root, or let the armed timer run it. Keep the respective adapter attached so DHCP and ifupdown can recover the original path.

```sh
#!/bin/sh
set -eu

recovery=/root/trunk-network-recovery
exec 9>"$recovery/rollback.lock"
flock -n 9
systemctl stop trunk-network-rollback.timer
systemctl disable --now systemd-networkd.socket systemd-networkd.service
systemctl disable systemd-networkd-wait-online.service
if systemctl cat systemd-resolved.service >/dev/null 2>&1; then
    systemctl disable --now systemd-resolved.service
fi

if [ -f /etc/netplan/01-trunk-internal.yaml ]; then
    mv /etc/netplan/01-trunk-internal.yaml "$recovery/01-trunk-internal.disabled"
    netplan generate
fi
systemctl daemon-reload

if [ -f "$recovery/ifupdown-stopped" ]; then
    # networkd can leave addresses and routes on the interface at exit.
    ip -4 route del default via 192.168.0.250 dev eth1 2>/dev/null || true
    ip -4 addr del 192.168.0.196/24 dev eth1 2>/dev/null || true
    rm -f "$recovery/ifupdown-stopped"
fi

# Remove the stub symlink before extracting the original regular file.
rm -f /etc/resolv.conf
tar -C / -xpf "$recovery/network-config.tar"
systemctl unmask networking.service ifup@.service
systemctl enable --now networking.service
systemctl start ifup@eth0.service
ip -br address
ip -4 route show default
getent ahostsv4 col.sdi.local
```

The rollback leaves the newly installed packages on disk and restores the original management and resolver configuration. Verify the external DHCP default, internal static address, DNS, SSH, and both Apache endpoints from the console before closing it. The timer and handoff have yet to be exercised on the live host.
