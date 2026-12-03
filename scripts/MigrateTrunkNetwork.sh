#!/bin/sh
set -eu

if [ "$(id -u)" -ne 0 ]; then
    printf '%s\n' 'Run this script with sudo from the TRUNK Hyper-V console.' >&2
    exit 1
fi

proposal=$(dirname "$0")/../docs/trunk-netplan.yaml
test -r "$proposal"
test "$(cat /sys/class/net/eth1/address)" = 00:15:5d:40:0b:08
ip -4 -o address show dev eth1 | grep -Fq '192.168.0.196/24'
systemctl is-active --quiet networking.service
for unit in systemd-networkd.service systemd-networkd.socket systemd-resolved.service; do
    if systemctl is-active --quiet "$unit"; then
        printf 'Unexpected active unit %s\n' "$unit" >&2
        exit 1
    fi
done
if [ -e /etc/netplan/01-trunk-internal.yaml ]; then
    printf '%s\n' 'The proposed Netplan destination already exists.' >&2
    exit 1
fi

umask 077
recovery=$(mktemp -d /root/trunk-network-recovery.XXXXXX)
printf 'Recovery directory %s\n' "$recovery"
tar -C / -cpf "$recovery/network-config.tar" \
  etc/network etc/default/networking etc/dhcpcd.conf \
  etc/resolv.conf etc/nsswitch.conf etc/systemd/network etc/udev/rules.d
chmod 0600 "$recovery/network-config.tar"
tar -tf "$recovery/network-config.tar"
install -m 0600 "$proposal" "$recovery/01-trunk-internal.yaml"
apt-get --download-only -y install netplan.io systemd-resolved

cat > "$recovery/rollback.sh" <<'ROLLBACK'
#!/bin/sh
set -eu

recovery=$(dirname "$0")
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
ROLLBACK
chmod 0700 "$recovery/rollback.sh"
sh -n "$recovery/rollback.sh"

systemd-run --unit=trunk-network-rollback --on-active=15m "$recovery/rollback.sh"
trap 'status=$?; if [ "$status" -ne 0 ]; then "$recovery/rollback.sh"; fi' 0
systemctl is-active --quiet trunk-network-rollback.timer
systemctl list-timers trunk-network-rollback.timer

apt-get --no-download -y install netplan.io systemd-resolved
install -D -m 0600 "$recovery/01-trunk-internal.yaml" "$recovery/validation/etc/netplan/01-trunk-internal.yaml"
netplan generate --root-dir "$recovery/validation"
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

/usr/lib/systemd/systemd-networkd-wait-online --interface=eth1:routable --timeout=30
ip -4 -o address show dev eth1 | grep -Fq '192.168.0.196/24'
ip -4 route show default | grep -Eq '^default via 192\.168\.0\.250 dev eth1([[:space:]]|$)'
networkctl status eth1 --no-pager
ip -4 route show default
printf 'Rollback script %s/rollback.sh\n' "$recovery"
printf '%s\n' 'The rollback timer is armed. Validate SSH, DNS, outbound HTTPS, Docker and Apache.'
printf '%s\n' 'After validation, cancel rollback with sudo systemctl stop trunk-network-rollback.timer'
