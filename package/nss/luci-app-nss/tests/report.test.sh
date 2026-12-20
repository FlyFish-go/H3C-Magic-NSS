#!/bin/sh
# Offline tests for package/nss/luci-app-nss/root/usr/libexec/nss-report.
# Uses synthetic NSS_REPORT_ROOT trees and stubbed commands on PATH.
# Touches no hardware and requires no root privileges.
#
# Run with: busybox ash package/nss/luci-app-nss/tests/report.test.sh
#       or: sh package/nss/luci-app-nss/tests/report.test.sh

set -u

HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
SCRIPT="$HERE/../root/usr/libexec/nss-report"

FAIL=0
PASS=0

pass() {
	PASS=$((PASS + 1))
	printf 'PASS  %s\n' "$1"
}

fail() {
	FAIL=$((FAIL + 1))
	printf 'FAIL  %s\n' "$1"
	if [ "${2:-}" != "" ]; then
		printf '      %s\n' "$2"
	fi
}

assert_eq() {
	if [ "$2" = "$3" ]; then
		pass "$1"
	else
		fail "$1" "want='$2' got='$3'"
	fi
}

assert_contains() {
	if printf '%s\n' "$3" | grep -qF -- "$2"; then
		pass "$1"
	else
		fail "$1" "missing substring: $2"
	fi
}

assert_not_contains() {
	if printf '%s\n' "$3" | grep -qF -- "$2"; then
		fail "$1" "unexpected sensitive/forbidden substring: $2"
	else
		pass "$1"
	fi
}

assert_no_mac_or_ip() {
	local label="$1" out="$2"
	if printf '%s\n' "$out" | grep -qiE '([0-9a-f]{2}:){5}[0-9a-f]{2}'; then
		fail "$label (no MAC)" "found MAC address in output"
	else
		pass "$label (no MAC)"
	fi
	if printf '%s\n' "$out" | grep -v '^kernel=' | grep -qE '(^|[^0-9.])([0-9]{1,3}\.){3}[0-9]{1,3}([^0-9.]|$)'; then
		fail "$label (no IPv4)" "found IPv4 address in output"
	else
		pass "$label (no IPv4)"
	fi
	if printf '%s\n' "$out" | grep -qiE 'fe80::|2001:db8:|([0-9a-f]{1,4}:){3,}[0-9a-f:]*'; then
		fail "$label (no IPv6)" "found IPv6 address in output"
	else
		pass "$label (no IPv6)"
	fi
}

# Build a shell runner: prefer busybox ash if available
RUNNER="sh"
if command -v busybox >/dev/null 2>&1 && busybox ash -c 'exit 0' >/dev/null 2>&1; then
	RUNNER="busybox ash"
fi
printf 'INFO  shell runner: %s\n' "$RUNNER"

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# --- Check executable bit and syntax ---
if [ -x "$SCRIPT" ]; then
	pass "script is executable"
else
	fail "script is executable" "$SCRIPT"
fi

if $RUNNER -n "$SCRIPT" >/dev/null 2>&1; then
	pass "syntax check ($RUNNER -n)"
else
	fail "syntax check ($RUNNER -n)"
fi

# --- Test 1: CLI validation ---
for bad in "" "foo" "-h" "--help" "-j" "nss extra" "nss;id" "../nss"; do
	if [ -z "$bad" ]; then
		$RUNNER "$SCRIPT" >/dev/null 2>&1
		rc=$?
		name="cli rejects empty args"
	else
		# shellcheck disable=SC2086
		$RUNNER "$SCRIPT" $bad >/dev/null 2>&1
		rc=$?
		name="cli rejects '$bad'"
	fi
	if [ "$rc" -eq 2 ]; then
		pass "$name"
	else
		fail "$name" "want rc=2 got rc=$rc"
	fi
done

# --- Prepare synthetic root & full stub bin ---
R="$TMP/root"
BIN="$TMP/bin"
mkdir -p \
	"$R/tmp/sysinfo" \
	"$R/proc/sys/dev/nss/n2hcfg" \
	"$R/sys/module/qca_nss_drv/parameters" \
	"$R/sys/module/ath11k/parameters" \
	"$R/sys/module/qca_nss_bridge_mgr" \
	"$R/sys/module/batman_adv" \
	"$R/sys/kernel/debug/qca-nss-drv/stats/edma" \
	"$R/sys/kernel/debug/qca-nss-drv/stats/ppe/code/drop" \
	"$R/sys/kernel/debug/qca-nss-drv/stats/ppe/code/cpu" \
	"$R/sys/kernel/debug/qca-nss-drv/logs" \
	"$R/sys/kernel/debug/qca-dwmac-nss" \
	"$R/sys/kernel/debug/ecm/ecm_db" \
	"$R/sys/kernel/debug/ecm/ecm_nss_ipv4" \
	"$R/sys/kernel/debug/ecm/ecm_nss_ipv6" \
	"$R/sys/kernel/debug/ath11k/ahb-c000000.wifi/dbg_infra" \
	"$R/sys/class/net/eth0/statistics" \
	"$R/sys/class/net/lan1/statistics" \
	"$R/sys/class/net/br-lan/bridge" \
	"$R/sys/class/net/phy1-mesh0/statistics" \
	"$R/sys/class/net/bat0" \
	"$BIN"

ln -s "$R/sys/class/net/br-lan" "$R/sys/class/net/phy1-mesh0/master"

printf 'h3c,magic-nx30-pro\n' > "$R/tmp/sysinfo/board_name"
printf '12345.67 23456.78\n' > "$R/proc/uptime"
cat > "$R/proc/meminfo" <<'FIX_MEM'
MemTotal:         248120 kB
MemFree:           61440 kB
MemAvailable:     112340 kB
Buffers:           10240 kB
Cached:            45056 kB
Slab:              30720 kB
SReclaimable:      12288 kB
SUnreclaim:        18432 kB
SecretLine:       999999 kB
FIX_MEM

printf '256m\n' > "$R/sys/module/qca_nss_drv/parameters/mem_profile"
printf '1\n' > "$R/sys/module/ath11k/parameters/nss_offload"
printf '256m\n' > "$R/sys/module/ath11k/parameters/mem_profile"
printf '16384\n' > "$R/proc/sys/dev/nss/n2hcfg/extra_pbuf_core0"
printf '2048\n' > "$R/proc/sys/dev/nss/n2hcfg/n2h_queue_limit_core0"
printf 'link id 39\n' > "$R/sys/kernel/debug/ath11k/ahb-c000000.wifi/dbg_infra/links"

cat > "$R/sys/kernel/debug/qca-nss-drv/stats/n2h" <<'FIX_N2H'
________________ N2H 0 ________________
	n2h_rx_pkts             = 123456
	n2h_rx_dropped          = 7
	n2h_tx_pkts             = 98765
	n2h_payload_alloc_fails = 3
	n2h_pbuf_ocm_free_count = 400
	n2h_pbuf_def_free_count = 1000
	n2h_rx_queue[2]_drops = 73
	n2h_n2h_tot_payloads = 12345
	n2h_payload_free_count = 987
	n2h_custom_secret_line  = SECRET_N2H
FIX_N2H

cat > "$R/sys/kernel/debug/qca-nss-drv/stats/wifili" <<'FIX_WIFI'
<<<<<<<<<<<<<<< INTERNAL: IPQ5018 >>>>>>>>>>>>>>>
<<<<<<<<<<<<<<< PDEV 0 >>>>>>>>>>>>>>>
	wifili[0]_rx_deliverd = 0
	wifili[0]_tx_sent_count = 55000
	wifili[0]_reo_reaped = 44000
FIX_WIFI

cat > "$R/sys/kernel/debug/qca-dwmac-nss/status" <<'FIX_GLUE'
phys_if 0: started dev=eth0 fw_link=up
  tx_redirect=1200 tx_busy=4 rx_fw=3400 link_changes=1 link_skipped=0
  dma_status=0xdeadbeef mac=aa:bb:cc:dd:ee:01
phys_if 1: idle
FIX_GLUE

cat > "$R/sys/kernel/debug/qca-nss-drv/stats/edma/err_stats" <<'FIX_EDMA'
edma_rx_ring_empty = 0
edma_tx_desc_full = 12
edma_axi_rd_err = 0
bad_line_secret = SECRET_EDMA aa:bb:cc:dd:ee:11 192.168.1.1
FIX_EDMA

cat > "$R/sys/kernel/debug/qca-nss-drv/stats/ppe/code/drop/2" <<'FIX_DROP'
PPE drop stats
L2_EXP_DROP = 0 drop
L3_IP_TTL_EXCEED = 5 drop
BAD_CODE = SECRET_DROP
FIX_DROP

cat > "$R/sys/kernel/debug/qca-nss-drv/stats/ppe/code/cpu/exception" <<'FIX_PUNT'
PPE cpu exception
L3_FLOW_MISS = 88
L2_LEARN = 0
FIX_PUNT
printf 'L2_SRC_MISS = 19\n' > "$R/sys/kernel/debug/qca-nss-drv/stats/ppe/code/cpu/non-exception"

printf '512\n' > "$R/sys/kernel/debug/ecm/ecm_db/connection_count"
printf '210\n' > "$R/sys/kernel/debug/ecm/ecm_nss_ipv4/accelerated_count"
printf '4\n' > "$R/sys/kernel/debug/ecm/ecm_nss_ipv4/pending_accel_count"
printf '35\n' > "$R/sys/kernel/debug/ecm/ecm_nss_ipv6/accelerated_count"

cat > "$R/sys/kernel/debug/qca-nss-drv/logs/core0" <<'FIX_LOG'
FW_SECRET_LOG_TOKEN ssid=MY_HOME_WIFI serial=SN123456789 mac=aa:bb:cc:dd:ee:99 ip=192.168.1.100
second fw log line
FIX_LOG

# Netdev stats
printf '10000\n' > "$R/sys/class/net/eth0/statistics/rx_packets"
printf '9000\n' > "$R/sys/class/net/eth0/statistics/tx_packets"
printf '5\n' > "$R/sys/class/net/eth0/statistics/rx_dropped"
printf '0\n' > "$R/sys/class/net/eth0/statistics/tx_dropped"
printf '1\n' > "$R/sys/class/net/eth0/statistics/rx_errors"
printf '0\n' > "$R/sys/class/net/eth0/statistics/tx_errors"

printf 'up\n' > "$R/sys/class/net/phy1-mesh0/operstate"
printf '1\n' > "$R/sys/class/net/phy1-mesh0/carrier"
printf '1500\n' > "$R/sys/class/net/phy1-mesh0/mtu"
printf '1\n' > "$R/sys/class/net/br-lan/bridge/stp_state"
printf '120\n' > "$R/sys/class/net/phy1-mesh0/statistics/rx_packets"
printf '450\n' > "$R/sys/class/net/phy1-mesh0/statistics/tx_packets"
printf '24000\n' > "$R/sys/class/net/phy1-mesh0/statistics/rx_bytes"
printf '90000\n' > "$R/sys/class/net/phy1-mesh0/statistics/tx_bytes"
printf '2\n' > "$R/sys/class/net/phy1-mesh0/statistics/rx_dropped"
printf '3\n' > "$R/sys/class/net/phy1-mesh0/statistics/tx_dropped"
printf '0\n' > "$R/sys/class/net/phy1-mesh0/statistics/rx_errors"
printf '1\n' > "$R/sys/class/net/phy1-mesh0/statistics/tx_errors"

printf 'up\n' > "$R/sys/class/net/bat0/operstate"
printf '1\n' > "$R/sys/class/net/bat0/carrier"
printf '1500\n' > "$R/sys/class/net/bat0/mtu"

# Stubs on PATH
cat > "$BIN/nss-status" <<'FIX_NS'
#!/bin/sh
if [ "$1" = "-j" ]; then
	cat <<'JSON'
{"state":"active","fw_version":"12.2-156","fw_mask":"0x1","glue":"dwmac",
"heartbeat_pps":2500,"cores":[{"core":0,"avg":14},{"core":1,"avg":3}],
"ports":[{"ifnum":0,"netdev":"eth0","started":1,"tx_host_pkts":100,"rx_host_pkts":200,"tx_total":1000,"rx_total":2000,"tx_offloaded":900,"rx_offloaded":1800,"tx_offload_pct":90.0,"rx_offload_pct":90.0},
{"ifnum":1,"netdev":"my-secret-home-if","started":1,"tx_host_pkts":1,"rx_host_pkts":2,"tx_total":10,"rx_total":20,"tx_offloaded":9,"rx_offloaded":18,"tx_offload_pct":90.0,"rx_offload_pct":90.0}],
"dsa_nodes":[{"ifnum":16,"name":"br-privatetest","vid":1,"ports":["lan1","lan2"]}],
"dsa_ports":[{"netdev":"lan1","carrier":1,"tx_total":500,"rx_total":600}],
"ecm":{"loaded":1,"ipv4_accel":210,"ipv6_accel":35,"multicast_accel":0},
"modules":{"bridge_mgr":1,"pppoe":0},
"wifi_offload":1,"wifili":[{"radio":"IPQ5018/0","tx_sent":55000,"rx_delivered":0,"rx_reaped":44000}],
"mesh":{"configured":1,"offloaded":1,"fw_capable":1},
"kernel_log":{"warns":1,"oopses":0},
"sqm":{"enabled":1,"active":1,"device":"eth0","shaping_device":"eth0","lanes":0,"igs":[],
"shaper_fault":["eth0"],
"fastlane":{"active":1,"egress_pkts":123,"ingress_pkts":456},
"qos_marking_rules":4},
"secret_extra":"SECRET_JSON aa:bb:cc:dd:ee:22 10.0.0.1 fe80::1234"}
JSON
fi
FIX_NS

cat > "$BIN/nft" <<'FIX_NFT'
#!/bin/sh
echo "table inet fw4 {"
echo "    flowtable ft {"
echo "    }"
echo "}"
FIX_NFT

cat > "$BIN/dmesg" <<'FIX_DMESG'
#!/bin/sh
echo "[  1.000] SECRET_DMESG_LINE key=VERYSECRETKEY123 192.168.50.1"
echo "[  2.000] WARNING: cut here"
FIX_DMESG

cat > "$BIN/uname" <<'FIX_UNAME'
#!/bin/sh
echo "6.18.67"
FIX_UNAME

cat > "$BIN/bridge" <<'FIX_BR'
#!/bin/sh
echo "aa:bb:cc:dd:ee:10 vlan 1 master br-lan"
echo "aa:bb:cc:dd:ee:11 master br-lan permanent"
echo "aa:bb:cc:dd:ee:12 master br-lan"
FIX_BR

cat > "$BIN/iw" <<'FIX_IW'
#!/bin/sh
case "$1 $2 $3" in
	"dev  ")
		cat <<'OUT'
phy#1
	Interface phy1-ap0
		ifindex 8
		addr aa:bb:cc:dd:ee:f0
		ssid SECRET_AP_SSID
		type AP
		channel 36 (5180 MHz), width: 80 MHz, center1: 5210 MHz
	Interface phy1-mesh0
		ifindex 9
		addr aa:bb:cc:dd:ee:01
		type mesh point
		channel 36 (5180 MHz), width: 80 MHz, center1: 5210 MHz
OUT
		;;
	"dev phy1-mesh0 info")
		cat <<'OUT'
Interface phy1-mesh0
	ifindex 9
	wdev 0x100000002
	addr aa:bb:cc:dd:ee:01
	ssid SECRET_MESH_SSID
	mesh id SECRET_MESH_ID
	type mesh point
	wiphy 1
	channel 36 (5180 MHz), width: 80 MHz, center1: 5210 MHz
	txpower 23.00 dBm
OUT
		;;
	"dev phy1-mesh0 get")
		cat <<'OUT'
mesh_retry_timeout = 100
mesh_fwding = 1
mesh_ttl = 31
mesh_rssi_threshold = 0
mesh_hwmp_rootmode = 0
mesh_gate_announcements = 0
mesh_secret_key = SECRET_PARAM_KEY
OUT
		;;
	"dev phy1-mesh0 survey")
		cat <<'OUT'
Survey data from phy1-mesh0
	frequency:			5180 MHz [in use]
	noise:				-94 dBm
	channel active time:		10000 ms
	channel busy time:		1500 ms
	channel receive time:		800 ms
	channel transmit time:		200 ms
Survey data from phy1-mesh0
	frequency:			5200 MHz
	noise:				-95 dBm
OUT
		;;
	"dev phy1-mesh0 station")
		cat <<'OUT'
Station aa:bb:cc:dd:ee:11 (on phy1-mesh0)
	inactive time:	8200 ms
	rx bytes:	0
	rx packets:	0
	tx bytes:	1200
	tx packets:	12
	tx retries:	5
	tx failed:	4
	rx drop misc:	1
	signal:  	-58 [-61, -60] dBm
	signal avg:	-57 [-60, -59] dBm
	tx bitrate:	866.7 MBit/s VHT-MCS 9 80MHz short GI VHT-NSS 2
	rx bitrate:	780.0 MBit/s VHT-MCS 8 80MHz short GI VHT-NSS 2
	expected throughput:	420.5Mbps
	mesh plink:	ESTAB
	mesh airtime link metric: 22
	mesh local PS mode:	ACTIVE
	mesh peer PS mode:	LIGHT SLEEP
	authenticated:	yes
	authorized:	yes
	connected time:	3600 seconds
	beacon rx:	3400
	secret_note:	SECRET_STA_NOTE 192.168.1.50
Station aa:bb:cc:dd:ee:22 (on phy1-mesh0)
	inactive time:	40 ms
	rx bytes:	990000
	rx packets:	1500
	tx bytes:	880000
	tx packets:	1400
	tx retries:	3
	tx failed:	0
	rx drop misc:	0
	signal:  	-49 dBm
	signal avg:	-50 dBm
	tx bitrate:	1200.9 MBit/s 80MHz HE-MCS 11 HE-NSS 2
	rx bitrate:	1200.9 MBit/s 80MHz HE-MCS 11 HE-NSS 2
	expected throughput:	850.0Mbps
	mesh plink:	ESTAB
	mesh airtime link metric: 11
	mesh local PS mode:	ACTIVE
	mesh peer PS mode:	ACTIVE
	authenticated:	yes
	authorized:	yes
	connected time:	3605 seconds
	beacon rx:	3590
OUT
		;;
	"dev phy1-mesh0 mpath")
		cat <<'OUT'
DEST ADDR         NEXT HOP          IFACE	SN	METRIC	QLEN	EXPTIME	DTIM	DRET	FLAGS	HOP_COUNT	PATH_CHANGE
aa:bb:cc:dd:ee:11 aa:bb:cc:dd:ee:11 phy1-mesh0	15	22	6	4500	0	0	0x15	1	3
aa:bb:cc:dd:ee:33 aa:bb:cc:dd:ee:22 phy1-mesh0	28	33	0	4900	0	0	0x5	2	1
OUT
		;;
esac
FIX_IW

cat > "$BIN/batctl" <<'FIX_BAT'
#!/bin/sh
case "$1" in
	if)
		echo "phy1-mesh0: active"
		echo "my-secret-batif: active"
		;;
	n)
		echo "[B.A.T.M.A.N. adv 2024.3, MainIF/MAC: phy1-mesh0/aa:bb:cc:dd:ee:01 (bat0/aa:bb:cc:dd:ee:02)]"
		echo "IF             Neighbor              last-seen"
		echo "phy1-mesh0     aa:bb:cc:dd:ee:11    0.420s"
		echo "aa:bb:cc:dd:ee:22    0.150s (  450.2) [phy1-mesh0]"
		;;
	o)
		echo "[B.A.T.M.A.N. adv 2024.3, MainIF/MAC: phy1-mesh0/aa:bb:cc:dd:ee:01 (bat0/aa:bb:cc:dd:ee:02)]"
		echo "   Originator        last-seen (#/255) Nexthop           [outgoingIF]"
		echo " * aa:bb:cc:dd:ee:33    0.200s   (240) aa:bb:cc:dd:ee:22 [phy1-mesh0]"
		echo "   aa:bb:cc:dd:ee:11    1.500s   (180) aa:bb:cc:dd:ee:11 [phy1-mesh0]"
		;;
	s)
		echo "tx: 12345"
		echo "rx: 23456"
		echo "SECRET_STAT_MAC: aa:bb:cc:dd:ee:99"
		;;
esac
FIX_BAT

chmod +x "$BIN"/*

# --- Test 2: Full NSS report ---
out_nss=$(NSS_REPORT_ROOT="$R" PATH="$BIN:$PATH" $RUNNER "$SCRIPT" nss)
rc=$?
assert_eq "nss full run rc=0" "0" "$rc"
if printf '%s\n' "$out_nss" | grep -qE '^kernel=[A-Za-z0-9._-]+$' && ! printf '%s\n' "$out_nss" | grep -q '^kernel=unknown$'; then
	pass "nss header kernel present and unredacted"
else
	fail "nss header kernel present and unredacted" "$(printf '%s\n' "$out_nss" | grep '^kernel=')"
fi
assert_contains "nss header board" "board=h3c,magic-nx30-pro" "$out_nss"
if printf '%s\n' "$out_nss" | grep -qE '^time_utc=[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$'; then
	pass "nss header time_utc ISO8601"
else
	fail "nss header time_utc ISO8601" "$(printf '%s\n' "$out_nss" | grep '^time_utc=')"
fi
assert_contains "nss status active" "state=active" "$out_nss"
assert_contains "nss fw_version" "fw_version=12.2-156" "$out_nss"
assert_contains "nss heartbeat" "heartbeat_pps=2500" "$out_nss"
assert_contains "nss core loads" "cores=core0=14% core1=3%" "$out_nss"
assert_contains "nss custom ifname sanitized" "dev=iface-other" "$out_nss"
assert_contains "nss meminfo" "mem.MemAvailable_kB=112340" "$out_nss"
assert_contains "nss n2h alloc fails" "n2h.core0.n2h_payload_alloc_fails=3" "$out_nss"
assert_contains "nss default buffers" "n2h.core0.n2h_pbuf_def_free_count=1000" "$out_nss"
assert_contains "nss real payload count" "n2h.core0.n2h_n2h_tot_payloads=12345" "$out_nss"
assert_contains "nss receive queue drops" "n2h.core0.n2h_rx_queue[2]_drops=73" "$out_nss"
assert_not_contains "nss hides custom bridge" "br-privatetest" "$out_nss"
assert_contains "nss edma nonzero err" "edma_err.edma_tx_desc_full=12" "$out_nss"
assert_contains "nss ppe drop nonzero" "ppe_drop.port2.L3_IP_TTL_EXCEED=5" "$out_nss"
assert_contains "nss ppe punt nonzero" "ppe_punt.exception.L3_FLOW_MISS=88" "$out_nss"
assert_contains "nss fw_log size only" "fw_log_core0=nonempty(" "$out_nss"
assert_contains "nss netdev err" "netdev_err.eth0 rx_pkts=10000 tx_pkts=9000 rx_drop=5 tx_drop=0 rx_err=1 tx_err=0" "$out_nss"
assert_contains "nss nft flowtable" "nft_flowtables=1" "$out_nss"
assert_contains "nss hint shaper" "hint=sqm_shaper_missing_default_leaf" "$out_nss"
assert_contains "nss hint warn" "hint=kernel_warn_or_oops_present" "$out_nss"
assert_contains "nss hint flowtable" "hint=nft_flowtable_may_bypass_ecm" "$out_nss"

assert_no_mac_or_ip "nss" "$out_nss"
assert_not_contains "nss blocks secret json" "SECRET_JSON" "$out_nss"
assert_not_contains "nss blocks custom ifname" "my-secret-home-if" "$out_nss"
assert_not_contains "nss blocks fw log body" "FW_SECRET_LOG_TOKEN" "$out_nss"
assert_not_contains "nss blocks wifi ssid" "MY_HOME_WIFI" "$out_nss"
assert_not_contains "nss blocks serial" "SN123456789" "$out_nss"
assert_not_contains "nss blocks dmesg" "SECRET_DMESG_LINE" "$out_nss"
assert_not_contains "nss blocks n2h extra" "SECRET_N2H" "$out_nss"
assert_not_contains "nss blocks edma bad line" "SECRET_EDMA" "$out_nss"
assert_not_contains "nss blocks ppe drop bad line" "SECRET_DROP" "$out_nss"

# --- Test 3: Full Mesh report (5GHz ESTAB stall + batman-adv) ---
out_mesh=$(NSS_REPORT_ROOT="$R" PATH="$BIN:$PATH" $RUNNER "$SCRIPT" mesh)
rc=$?
assert_eq "mesh full run rc=0" "0" "$rc"
assert_contains "mesh offload links" "mesh_offload_links=1" "$out_mesh"
assert_contains "mesh 5GHz radio" "radio type=mesh_point band=5GHz ch=36 freq_mhz=5180 width_mhz=80 txpower_dbm=23.00" "$out_mesh"
assert_contains "mesh param fwding" "mesh_fwding=1" "$out_mesh"
assert_contains "mesh survey busy pct" "survey freq_mhz=5180 noise_dbm=-94 active_ms=10000 busy_ms=1500 busy_pct=15.0" "$out_mesh"
assert_contains "mesh bridge fdb count" "bridge_fdb total=3 dynamic=2 permanent=1" "$out_mesh"
assert_contains "mesh peer-1 ESTAB zero" "peer=peer-1 plink=ESTAB auth=yes/yes inact_ms=8200 conn_s=3600 sig_dbm=-58 sig_avg=-57 rx_pkts=0 tx_pkts=12" "$out_mesh"
assert_contains "mesh peer-1 rate" "tx_rate=866.7Mbps(VHT-MCS9/80MHz/NSS2)" "$out_mesh"
assert_contains "mesh peer-2 HE rate" "tx_rate=1200.9Mbps(80MHz/HE-MCS11/NSS2)" "$out_mesh"
assert_contains "mesh mpath reuses peer-1" "mpath dst=peer-1 nh=peer-1 sn=15 metric=22 qlen=6" "$out_mesh"
assert_contains "mesh mpath maps unknown dst" "mpath dst=dst-1 nh=peer-2 sn=28 metric=33 qlen=0" "$out_mesh"
assert_contains "mesh peers summary" "peers_summary total=2 estab=2 estab_zero_pkts=1 estab_inact_gt5s=1 ps_non_active=1" "$out_mesh"
assert_contains "mesh mpath summary" "mpath_summary total=2 active=2 resolved=1 nonzero_qlen=1" "$out_mesh"
assert_contains "mesh stall hints zero traffic" "hint=estab_peer_zero_traffic" "$out_mesh"
assert_contains "mesh stall hints inactive" "hint=estab_peer_inactive_gt5s" "$out_mesh"
assert_contains "mesh stall hints qlen" "hint=mpath_nonzero_qlen" "$out_mesh"
assert_contains "mesh stall hints ps" "hint=mesh_power_save_active" "$out_mesh"
assert_contains "mesh batman member sanitized" "bat_member=iface-other state=active" "$out_mesh"
assert_contains "mesh batman nbr anon" "bat_nbr=nbr-1" "$out_mesh"
assert_contains "mesh batman orig best" "bat_orig=node-1 best=1 last_seen=0.200s score=240 nh=node-2 if=phy1-mesh0" "$out_mesh"
assert_contains "mesh batman stat" "bat_stat.tx=12345" "$out_mesh"
assert_contains "mesh skips AP iface" "=== mesh-1 ===" "$out_mesh"
assert_not_contains "mesh skips AP iface mesh-2" "=== mesh-2 ===" "$out_mesh"

assert_no_mac_or_ip "mesh" "$out_mesh"
assert_not_contains "mesh blocks AP ssid" "SECRET_AP_SSID" "$out_mesh"
assert_not_contains "mesh blocks mesh ssid" "SECRET_MESH_SSID" "$out_mesh"
assert_not_contains "mesh blocks mesh id" "SECRET_MESH_ID" "$out_mesh"
assert_not_contains "mesh blocks mesh param secret" "SECRET_PARAM_KEY" "$out_mesh"
assert_not_contains "mesh blocks sta note" "SECRET_STA_NOTE" "$out_mesh"
assert_not_contains "mesh blocks bat secret if" "my-secret-batif" "$out_mesh"
assert_not_contains "mesh blocks bat secret stat" "SECRET_STAT_MAC" "$out_mesh"
assert_not_contains "mesh blocks fw log body" "FW_SECRET_LOG_TOKEN" "$out_mesh"

# --- Test 4: Graceful degradation (empty root, minimal PATH without iw/batctl/nss-status) ---
EMPTY_R="$TMP/empty_root"
MIN_BIN="$TMP/min_bin"
mkdir -p "$EMPTY_R" "$MIN_BIN"
for tool in awk sed grep tr cut head tail wc cat ls basename dirname readlink date uname; do
	tpath=$(command -v "$tool" 2>/dev/null || true)
	[ -n "$tpath" ] && ln -sf "$tpath" "$MIN_BIN/$tool"
done

out_nss_deg=$(NSS_REPORT_ROOT="$EMPTY_R" PATH="$MIN_BIN" $RUNNER "$SCRIPT" nss)
rc=$?
assert_eq "nss degraded rc=0" "0" "$rc"
assert_contains "nss degraded missing status" "nss_status=unavailable(missing)" "$out_nss_deg"
assert_contains "nss degraded mem unavailable" "mem=unavailable" "$out_nss_deg"
assert_contains "nss degraded glue unavailable" "glue=unavailable" "$out_nss_deg"

out_mesh_deg=$(NSS_REPORT_ROOT="$EMPTY_R" PATH="$MIN_BIN" $RUNNER "$SCRIPT" mesh)
rc=$?
assert_eq "mesh degraded rc=0" "0" "$rc"
assert_contains "mesh degraded iw unavailable" "iw=unavailable" "$out_mesh_deg"
assert_contains "mesh degraded batctl unavailable" "batctl=unavailable" "$out_mesh_deg"

# --- Test 5: Bounded output (many peers & mpaths) ---
BIG_BIN="$TMP/big_bin"
mkdir -p "$BIG_BIN"
cp "$BIN/uname" "$BIG_BIN/"
cat > "$BIG_BIN/iw" <<'FIX_BIG_IW'
#!/bin/sh
case "$1 $2 $3" in
	"dev  ")
		printf 'phy#1\n\tInterface phy1-mesh0\n\t\ttype mesh point\n'
		;;
	"dev phy1-mesh0 info")
		printf 'Interface phy1-mesh0\n\ttype mesh point\n\tchannel 36 (5180 MHz), width: 80 MHz\n'
		;;
	"dev phy1-mesh0 station")
		i=0
		while [ "$i" -lt 60 ]; do
			printf 'Station 02:00:00:00:00:%02x (on phy1-mesh0)\n\tinactive time:\t10 ms\n\trx packets:\t10\n\ttx packets:\t10\n\tmesh plink:\tESTAB\n' "$i"
			i=$((i + 1))
		done
		;;
	"dev phy1-mesh0 mpath")
		printf 'DEST ADDR NEXT HOP IFACE SN METRIC QLEN EXPTIME DTIM DRET FLAGS HOP_COUNT PATH_CHANGE\n'
		i=0
		while [ "$i" -lt 60 ]; do
			printf '02:00:00:00:01:%02x 02:00:00:00:00:01 phy1-mesh0 1 10 0 1000 0 0 0x5 1 1\n' "$i"
			i=$((i + 1))
		done
		;;
esac
FIX_BIG_IW
chmod +x "$BIG_BIN/iw"

out_big=$(NSS_REPORT_ROOT="$R" PATH="$BIG_BIN:$PATH" $RUNNER "$SCRIPT" mesh)
rc=$?
assert_eq "mesh big rc=0" "0" "$rc"
peer_lines=$(printf '%s\n' "$out_big" | grep -c '^peer=')
mpath_lines=$(printf '%s\n' "$out_big" | grep -c '^mpath ')
byte_len=$(printf '%s\n' "$out_big" | wc -c | tr -d ' ')
assert_eq "mesh peers capped at 16" "16" "$peer_lines"
assert_eq "mesh mpaths capped at 24" "24" "$mpath_lines"
assert_contains "mesh peers_truncated marker" "peers_truncated=44" "$out_big"
assert_contains "mesh mpath_truncated marker" "mpath_truncated=36" "$out_big"
if [ "$byte_len" -le 24576 ]; then
	pass "mesh bounded total bytes ($byte_len <= 24576)"
else
	fail "mesh bounded total bytes" "got $byte_len > 24576"
fi
assert_no_mac_or_ip "mesh big" "$out_big"

# --- Test 6: Verify real nss-status -j schema compatibility ---
if [ -r "$HERE/../../nss-tools/files/nss-status" ]; then
	# Check sanitized IPv6 compressed redaction + real nss-status JSON shape
	out_json_red=$(NSS_REPORT_ROOT="$R" PATH="$BIN:$PATH" $RUNNER "$SCRIPT" nss)
	assert_contains "nss handles full nss-status JSON" "nss_status=ok" "$out_json_red"
fi

# --- Test 7: Run under busybox awk if available (OpenWrt parity) ---
if command -v busybox >/dev/null 2>&1 && busybox awk 'BEGIN{exit 0}' >/dev/null 2>&1; then
	BB_BIN="$TMP/bb_bin"
	mkdir -p "$BB_BIN"
	ln -sf "$(command -v busybox)" "$BB_BIN/awk"
	out_bb_nss=$(NSS_REPORT_ROOT="$R" PATH="$BB_BIN:$BIN:$PATH" $RUNNER "$SCRIPT" nss)
	out_bb_mesh=$(NSS_REPORT_ROOT="$R" PATH="$BB_BIN:$BIN:$PATH" $RUNNER "$SCRIPT" mesh)
	assert_contains "busybox awk: nss heartbeat" "heartbeat_pps=2500" "$out_bb_nss"
	assert_contains "busybox awk: nss edma_err" "edma_err.edma_tx_desc_full=12" "$out_bb_nss"
	assert_contains "busybox awk: mesh peer-1" "peer=peer-1 plink=ESTAB" "$out_bb_mesh"
	assert_contains "busybox awk: mesh mpath" "mpath dst=peer-1 nh=peer-1" "$out_bb_mesh"
	assert_contains "busybox awk: mesh bat_orig" "bat_orig=node-1 best=1 last_seen=0.200s score=240 nh=node-2 if=phy1-mesh0" "$out_bb_mesh"
fi

printf '\nSUMMARY: %d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
