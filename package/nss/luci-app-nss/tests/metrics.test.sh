#!/usr/bin/env bash
# Offline tests for /usr/libexec/nss-metrics and LuCI view status.js.
# Uses synthetic debugfs/procfs/sysfs trees via NSS_METRICS_ROOT. No hardware, no root.
#
# Run with: bash package/nss/luci-app-nss/tests/metrics.test.sh

set -euo pipefail

here="$(cd -- "$(dirname -- "$0")" && pwd)"
pkg="$(cd -- "$here/.." && pwd)"
script="$pkg/root/usr/libexec/nss-metrics"
status_js="$pkg/htdocs/luci-static/resources/view/nss/status.js"

fail=0
pass() { printf 'PASS  %s\n' "$1"; }
bad()  { printf 'FAIL  %s\n  %s\n' "$1" "$2"; fail=1; }
skip() { printf 'SKIP  %s (%s)\n' "$1" "$2"; }

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Prefer busybox ash when available (matches OpenWrt runtime).
if command -v busybox >/dev/null 2>&1 && busybox ash -c 'true' >/dev/null 2>&1; then
	ASH="busybox ash"
	# Also verify busybox awk/sed/tr compatibility on a restricted PATH.
	bb_bin="$tmp/bb-bin"
	mkdir -p "$bb_bin"
	for app in awk sed tr; do
		ln -sf "$(command -v busybox)" "$bb_bin/$app"
	done
	BB_PATH="$bb_bin:$PATH"
else
	ASH="sh"
	BB_PATH="$PATH"
fi

run_metrics() {
	local root="$1"
	shift || true
	PATH="$BB_PATH" NSS_METRICS_ROOT="$root" $ASH "$script" "$@"
}

# 1. Syntax check & executable bit
if [ -x "$script" ]; then
	pass "nss-metrics is executable"
else
	bad "nss-metrics is executable" "missing +x on $script"
fi

if $ASH -n "$script" 2>"$tmp/syntax.err"; then
	pass "nss-metrics syntax check ($ASH -n)"
else
	bad "nss-metrics syntax check ($ASH -n)" "$(cat "$tmp/syntax.err")"
fi

# 2. Argument & root validation
set +e
run_metrics "" --bad-arg >/dev/null 2>"$tmp/arg.err"
rc=$?
set -e
if [ "$rc" -eq 2 ] && [ -s "$tmp/arg.err" ]; then
	pass "nss-metrics rejects extra arguments (rc=2)"
else
	bad "nss-metrics rejects extra arguments" "rc=$rc err=$(cat "$tmp/arg.err")"
fi

set +e
run_metrics "relative/path" >/dev/null 2>"$tmp/root.err"
rc=$?
set -e
if [ "$rc" -eq 2 ] && [ -s "$tmp/root.err" ]; then
	pass "nss-metrics rejects relative NSS_METRICS_ROOT (rc=2)"
else
	bad "nss-metrics rejects relative NSS_METRICS_ROOT" "rc=$rc err=$(cat "$tmp/root.err")"
fi

# 3. Synthetic fixtures
# 3a. Empty root (NSS disabled / host mode)
mkdir -p "$tmp/empty"
run_metrics "$tmp/empty" > "$tmp/empty.json"

# 3b. Single-core IPQ50xx fixture (treewide "N2H 0" banner, no edma/err_stats)
r1="$tmp/ipq50xx"
mkdir -p "$r1/sys/kernel/debug/qca-nss-drv/stats" \
         "$r1/sys/kernel/debug/qca-dwmac-nss" \
         "$r1/proc/sys/dev/nss/stats" \
         "$r1/proc/sys/dev/nss/n2hcfg" \
         "$r1/sys/module/qca_nss_drv/parameters" \
         "$r1/sys/module/ath11k/parameters"

cat > "$r1/sys/kernel/debug/qca-nss-drv/stats/n2h" <<'EOF'
________________________________________________________________________________

<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<< N2H 0 >>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>
________________________________________________________________________________

	n2h_rx_pkts                     = 50000           common
	n2h_rx_queue[0]_drops           = 12              drop
	n2h_rx_queue[1]_drops           = 0               drop
	n2h_rx_queue[2]_drops           = 3               drop
	n2h_rx_queue[3]_drops           = 0               drop
	n2h_queue_drops                 = 15              drop
	n2h_pbuf_ocm_total_count        = 512             special
	n2h_pbuf_ocm_free_count         = 420             special
	n2h_pbuf_ocm_alloc_fail_payload = 1               special
	n2h_pbuf_ocm_alloc_fail_nopayload = 2             special
	n2h_pbuf_def_total_count        = 2048            special
	n2h_pbuf_def_free_count         = 1800            special
	n2h_pbuf_def_alloc_fail_payload = 4               special
	n2h_pbuf_def_alloc_fail_nopayload = 5             special
	n2h_payload_alloc_fails         = 7               special
	n2h_payload_free_count          = 3800            special
	n2h_n2h_tot_payloads            = 4096            special
	n2h_n2h_data_interface_invalid  = 6               special
	n2h_n2h_enqueue_retries         = 8               special
EOF

cat > "$r1/sys/kernel/debug/qca-nss-drv/stats/drv" <<'EOF'
________________________________________________________________________________

<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<< DRV >>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>
________________________________________________________________________________

	drv_nbuf_alloc_errors           = 9               error
	drv_paged_buf_alloc_errors      = 10              error
	drv_tx_queue_full[0]            = 11              error
	drv_tx_queue_full[1]            = 12              error
	drv_rx_bad_desciptor            = 13              error
	drv_invalid_interface           = 14              error
	drv_invalid_core_id             = 15              error
	drv_invalid_buffer_type         = 16              error
	drv_nss_skb_count               = 3250            special
	drv_tx_buffers_cmd_queue_full   = 17              error
EOF

cat > "$r1/sys/kernel/debug/qca-dwmac-nss/status" <<'EOF'
fw_mask: 0x3
rx_unexpected: 4
EOF

printf '0\n' > "$r1/proc/sys/dev/nss/stats/non_zero_stats"
printf '%s' '-1' > "$r1/proc/sys/dev/nss/n2hcfg/n2h_empty_pool_buf_core0"
printf '%s\n' '-1' > "$r1/proc/sys/dev/nss/n2hcfg/n2h_empty_paged_pool_buf_core0"
printf '256\n' > "$r1/proc/sys/dev/nss/n2hcfg/n2h_low_water_core0"
printf '16336\n' > "$r1/proc/sys/dev/nss/n2hcfg/n2h_high_water_core0"
printf '0\n' > "$r1/proc/sys/dev/nss/n2hcfg/n2h_paged_low_water_core0"
printf '0\n' > "$r1/proc/sys/dev/nss/n2hcfg/n2h_paged_high_water_core0"
printf '800000\n' > "$r1/proc/sys/dev/nss/n2hcfg/extra_pbuf_core0"
printf '2048\n' > "$r1/proc/sys/dev/nss/n2hcfg/n2h_queue_limit_core0"
printf '0\n' > "$r1/proc/sys/dev/nss/n2hcfg/n2h_wifi_pool_buf"
printf '1048576\n' > "$r1/proc/sys/dev/nss/n2hcfg/qos_mem_size"
printf '0\n' > "$r1/sys/module/qca_nss_drv/parameters/mem_profile"
printf '1\n' > "$r1/sys/module/qca_nss_drv/parameters/qos_mem_size"
printf '0\n' > "$r1/sys/module/qca_nss_drv/parameters/max_ipv4_conn"
printf '0\n' > "$r1/sys/module/qca_nss_drv/parameters/max_ipv6_conn"
printf '3\n' > "$r1/sys/module/ath11k/parameters/mem_profile"

run_metrics "$r1" > "$tmp/ipq50xx.json"

# 3c. Multi-core + EDMA + injection/edge-case fixture
r2="$tmp/multi"
mkdir -p "$r2/sys/kernel/debug/qca-nss-drv/stats/edma" \
         "$r2/proc/sys/dev/nss/stats" \
         "$r2/proc/sys/dev/nss/n2hcfg" \
         "$r2/sys/module/qca_nss_drv/parameters"

cat > "$r2/sys/kernel/debug/qca-nss-drv/stats/n2h" <<'EOF'
<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<< N2H >>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>
	n2h_pbuf_ocm_total_count        = 0               special
	n2h_pbuf_ocm_free_count         = 0               special
	n2h_pbuf_def_total_count        = 100             special
	n2h_pbuf_def_free_count         = 120             special
	n2h_n2h_tot_payloads            = 1000            special
	n2h_payload_free_count          = 18446744073709551615 special
<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<< N2H >>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>
	n2h_pbuf_ocm_total_count        = 256             special
	n2h_pbuf_ocm_free_count         = 200             special
	n2h_rx_queue[0]_drops           = 00042           drop
<<<<<<<<<<<<<<<<<<<<<<<<<<<< N2H [CORE 2] >>>>>>>>>>>>>>>>>>>>>>>>>>>>
	n2h_queue_drops                 = 5               drop
EOF

cat > "$r2/sys/kernel/debug/qca-nss-drv/stats/edma/err_stats" <<'EOF'
	edma_axi_rd_err                 = 2               error
	edma_qos_inval_dst_drops        = 3               drop
	<script>alert(1)</script>       = 99              drop
	bad"key                         = 88              error
EOF

printf '1\n' > "$r2/proc/sys/dev/nss/stats/non_zero_stats"
printf 'abc;rm -rf /\n' > "$r2/proc/sys/dev/nss/n2hcfg/extra_pbuf_core0"
printf '%s\n' '-0' > "$r2/proc/sys/dev/nss/n2hcfg/n2h_empty_pool_buf_core0"
printf '%s\n' '-1' > "$r2/proc/sys/dev/nss/n2hcfg/n2h_queue_limit_core0"
printf '512\n' > "$r2/proc/sys/dev/nss/n2hcfg/n2h_queue_limit_core1"
printf '0002\n' > "$r2/sys/module/qca_nss_drv/parameters/mem_profile"

run_metrics "$r2" > "$tmp/multi.json"

# 4. Validate JSON outputs with Python
python3 - "$tmp" <<'PY'
import json, sys, pathlib

tmp = pathlib.Path(sys.argv[1])
fail = 0
def check(name, cond, detail=''):
    global fail
    if cond:
        print(f'PASS  {name}')
    else:
        print(f'FAIL  {name}\n  {detail}')
        fail = 1

# Empty fixture
empty = json.loads((tmp / 'empty.json').read_text())
check('empty: schema==1', empty['schema'] == 1, empty)
check('empty: available is False', empty['available'] is False, empty)
check('empty: pools empty', empty['pools'] == [], empty['pools'])
check('empty: drv absent', empty['drv']['present'] is False, empty['drv'])
check('empty: edma absent', empty['drops']['edma_err']['present'] is False, empty['drops']['edma_err'])
check('empty: non_zero_stats null', empty['non_zero_stats'] is None, empty['non_zero_stats'])

# IPQ50xx fixture
d1 = json.loads((tmp / 'ipq50xx.json').read_text())
check('ipq50xx: available is True', d1['available'] is True, d1)
check('ipq50xx: 1 N2H core', len(d1['pools']) == 1 and d1['pools'][0]['core'] == 0, d1['pools'])
p0 = d1['pools'][0]
check('ipq50xx: ocm 420/512', (p0['ocm_free'], p0['ocm_total']) == (420, 512), p0)
check('ipq50xx: def 1800/2048', (p0['def_free'], p0['def_total']) == (1800, 2048), p0)
check('ipq50xx: payload 3800/4096', (p0['payload_free'], p0['payload_total']) == (3800, 4096), p0)
n0 = d1['drops']['n2h'][0]
check('ipq50xx: rx_queue_drops [12,0,3,0]', n0['rx_queue_drops'] == [12, 0, 3, 0], n0)
check('ipq50xx: queue_drops 15', n0['queue_drops'] == 15, n0)
check('ipq50xx: alloc fails & retries',
      (n0['payload_alloc_fails'], n0['pbuf_ocm_alloc_fail_payload'],
       n0['pbuf_ocm_alloc_fail_nopayload'], n0['pbuf_def_alloc_fail_payload'],
       n0['pbuf_def_alloc_fail_nopayload'], n0['data_interface_invalid'],
       n0['enqueue_retries']) == (7, 1, 2, 4, 5, 6, 8), n0)
dv = d1['drv']
check('ipq50xx: drv skb_count & errors (incl rx_bad_desciptor)',
      dv['present'] is True and dv['skb_count'] == 3250 and
      dv['nbuf_alloc_errors'] == 9 and dv['paged_buf_alloc_errors'] == 10 and
      dv['tx_queue_full'] == [11, 12] and dv['rx_bad_descriptor'] == 13 and
      dv['invalid_interface'] == 14 and dv['invalid_core_id'] == 15 and
      dv['invalid_buffer_type'] == 16 and dv['tx_cmd_queue_full'] == 17, dv)
check('ipq50xx: edma_err absent', d1['drops']['edma_err']['present'] is False, d1['drops']['edma_err'])
check('ipq50xx: dwmac_rx_unexpected == 4', d1['drops']['dwmac_rx_unexpected'] == 4, d1['drops'])
c0 = d1['config']['n2hcfg']['cores'][0]
check('ipq50xx: cached N2H settings only',
      c0 == {'core': 0, 'extra_pbuf_bytes': 800000, 'queue_limit': 2048}, c0)
check('ipq50xx: qos_mem bytes vs MiB',
      d1['config']['n2hcfg']['qos_mem_bytes'] == 1048576 and
      d1['config']['params']['qos_mem_mb'] == 1 and
      d1['config']['params']['ath11k_mem_profile'] == 3, d1['config'])

# Multi-core + injection + edge cases
raw_multi = (tmp / 'multi.json').read_text()
check('multi: exact 64-bit integer preserved in JSON',
      '"payload_free":18446744073709551615' in raw_multi, raw_multi)
d2 = json.loads(raw_multi)
check('multi: 3 cores parsed (0, 1, 2)', [p['core'] for p in d2['pools']] == [0, 1, 2], d2['pools'])
check('multi: omitted fields are null under non_zero_stats=1',
      d2['non_zero_stats'] == 1 and d2['pools'][1]['def_total'] is None and
      d2['drops']['n2h'][0]['queue_drops'] is None, d2)
check('multi: leading zero normalized (00042 -> 42)',
      d2['drops']['n2h'][1]['rx_queue_drops'][0] == 42, d2['drops']['n2h'][1])
check('multi: all-invalid core omitted, valid core kept',
      d2['config']['n2hcfg']['cores'] == [{'core': 1, 'extra_pbuf_bytes': None, 'queue_limit': 512}],
      d2['config']['n2hcfg'])
check('multi: no synchronous firmware queries',
      not any('empty_pool_buf' in c or 'low_water' in c for c in d2['config']['n2hcfg']['cores']))
check('multi: mem_profile leading zero normalized',
      d2['config']['params']['mem_profile'] == 2, d2['config']['params'])
check('multi: edma malicious names dropped',
      d2['drops']['edma_err']['present'] is True and
      [it['name'] for it in d2['drops']['edma_err']['items']] == ['edma_axi_rd_err', 'edma_qos_inval_dst_drops'],
      d2['drops']['edma_err'])

sys.exit(fail)
PY

# 5. Test status.js with Node.js (if available)
if command -v node >/dev/null 2>&1; then
	node - "$status_js" "$tmp/ipq50xx.json" "$tmp/empty.json" "$tmp/multi.json" <<'JS'
'use strict';
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const [statusPath, ipqPath, emptyPath, multiPath] = process.argv.slice(2);
const code = fs.readFileSync(statusPath, 'utf8');

function runViewTest(name, metricsRes, statusObj, checkFn) {
	const bareStrings = [];
	const pollCalls = [];
	const execCalls = [];
	const domUpdates = [];

	function nodeToText(n) {
		if (n == null) return '';
		if (typeof n === 'string' || typeof n === 'number') return String(n);
		if (Array.isArray(n)) return n.map(nodeToText).join(' ');
		if (n && n._tag) return n._children.map(nodeToText).join(' ');
		return '';
	}

	function E(tag, attrs, children) {
		const isArr = Array.isArray(children);
		if (typeof children === 'string') {
			bareStrings.push(children);
		}
		const c = isArr ? children : (children == null ? [] : [children]);
		return { _tag: tag, _attrs: attrs || {}, _children: c };
	}

	const mockFs = {
		exec(cmd, args) {
			execCalls.push([cmd, args]);
			if (cmd === '/usr/sbin/nss-status') {
				return Promise.resolve({ code: 0, stdout: JSON.stringify(statusObj), stderr: '' });
			}
			if (cmd === '/usr/libexec/nss-metrics') {
				if (metricsRes instanceof Error) return Promise.reject(metricsRes);
				return Promise.resolve(metricsRes);
			}
			return Promise.reject(new Error('unexpected exec: ' + cmd));
		}
	};
	const mockPoll = { add(fn, iv) { pollCalls.push({ fn, iv }); } };
	const mockDom = { content(container, nodes) { domUpdates.push(nodeToText(nodes)); } };
	const mockView = { extend(obj) { return obj; } };

	const ctx = {
		E,
		view: mockView,
		fs: mockFs,
		poll: mockPoll,
		dom: mockDom
	};
	const sandbox = vm.createContext(ctx);
	vm.runInContext("String.prototype.format = function() { var i = 0, a = arguments; return this.replace(/%s/g, function() { return String(a[i++]); }); }; function _(s) { return String(s); }", sandbox);
	const mod = vm.runInContext("(function() {\n" + code + "\n})()", sandbox, { filename: statusPath });
	return mod.load().then(data => {
		const tree = mod.render(data);
		const text = nodeToText(tree);
		assert.strictEqual(pollCalls.length, 1, name + ': poll.add called once');
		assert.strictEqual(pollCalls[0].iv, 10, name + ': poll interval is 10');
		const metricCall = execCalls.find(c => c[0] === '/usr/libexec/nss-metrics');
		assert.ok(metricCall, name + ': calls nss-metrics');
		assert.strictEqual(metricCall[1].length, 0, name + ': nss-metrics takes no args');
		return pollCalls[0].fn().then(() => {
			assert.strictEqual(domUpdates.length, 1, name + ': poll updated dom');
			checkFn({ text, bareStrings, domText: domUpdates[0] });
			console.log('PASS  status.js: ' + name);
		});
	});
}

const baseStatus = {
	state: 'active',
	fw_version: '12.5-210',
	fw_mask: '0x3',
	heartbeat_pps: 42,
	cores: [{ core: 0, avg: 5 }],
	ecm: { loaded: true, ipv4_accel: 10, ipv6_accel: 2, multicast_accel: 0 },
	modules: { bridge_mgr: 1, pppoe: 0 },
	wifi_offload: 1,
	mesh: { configured: false, offloaded: false, fw_capable: true },
	sqm: { enabled: false, active: false, igs: [] },
	ports: [{ netdev: 'eth0', ifnum: 1, started: 1, tx_offloaded: 100, tx_offload_pct: 90, tx_host_pkts: 10, rx_offloaded: 200, rx_offload_pct: 95, rx_host_pkts: 10 }],
	wifili: [],
	dsa_nodes: [],
	dsa_ports: []
};

const ipqJson = fs.readFileSync(ipqPath, 'utf8');
const emptyJson = fs.readFileSync(emptyPath, 'utf8');
const multiJson = fs.readFileSync(multiPath, 'utf8');

Promise.all([
	...[
		[ 'active', 1, 1, 1, 'Matches runtime' ],
		[ 'host', 0, 0, 1, 'Matches runtime' ],
		[ 'active', 0, 1, 1, 'Runtime differs' ],
		[ 'host', 0, 1, 0, 'Runtime differs' ],
		[ 'stalled', 0, 1, 0, 'NSS heartbeat missing' ],
		[ 'active', -1, 1, 1, 'Wi-Fi state unavailable' ]
	].map(([state, wifi_offload, nss, wifi, expected]) => runViewTest(
		state + ': ' + expected, { code: 1 }, { ...baseStatus, state, wifi_offload, requested: { nss, wifi } },
		({ text, domText }) => { assert.ok(text.includes(expected) && domText.includes(expected)); })),
	runViewTest('normal ipq50xx metrics', { code: 0, stdout: ipqJson, stderr: '' }, baseStatus, ({ text, bareStrings }) => {
		assert.ok(text.includes('18.0%'), 'ocm usage pct 18.0%');
		assert.ok(text.includes('3250'), 'drv_nss_skb_count shown');
		assert.ok(text.includes('no percentage is computed'), 'explicit no-pct note for skb count');
		assert.ok(text.includes('800000 B (781.3 KiB)'), 'extra_pbuf formatted in bytes + KiB');
		assert.ok(text.includes('1048576 B (1.0 MiB)'), 'qos_mem sysctl in bytes + MiB');
		assert.ok(text.includes('1 MiB'), 'qos_mem module param in MiB');
		assert.ok(!text.includes('n2h_empty_pool_buf'), 'no synchronous firmware queries');
		assert.ok(text.includes('0 (unset)'), 'wifi_pool_buf 0 labeled');
		assert.ok(text.includes('0 (profile default)'), 'max_ipv4_conn 0 labeled');
		assert.ok(text.includes('rx_bad_desciptor'), 'shows exact kernel stat name');
		assert.ok(!text.includes('NaN') && !text.includes('Infinity'), 'no NaN/Infinity');
		assert.ok(!bareStrings.some(s => s.includes('3250') || s.includes('800000')), 'no device numbers passed bare to E()');
	}),
	runViewTest('empty/host-mode graceful degradation', { code: 0, stdout: emptyJson, stderr: '' }, Object.assign({}, baseStatus, { state: 'host', ports: [] }), ({ text }) => {
		assert.ok(text.includes('Host stack'), 'existing status kept');
		assert.ok(text.includes('No NSS memory, buffer pool, drop, or configuration nodes available'), 'graceful empty message');
	}),
	runViewTest('helper exec error graceful degradation', { code: 1, stdout: '', stderr: 'denied' }, baseStatus, ({ text }) => {
		assert.ok(text.includes('Offload active'), 'existing status kept');
		assert.ok(text.includes('Metrics unavailable'), 'shows unavailable message');
	}),
	runViewTest('helper invalid JSON graceful degradation', { code: 0, stdout: '{bad json', stderr: '' }, baseStatus, ({ text }) => {
		assert.ok(text.includes('Offload active'), 'existing status kept');
		assert.ok(text.includes('Metrics unavailable'), 'shows unavailable message');
	}),
	runViewTest('helper rejected promise graceful degradation', new Error('no exec'), baseStatus, ({ text }) => {
		assert.ok(text.includes('Offload active'), 'existing status kept');
		assert.ok(text.includes('Metrics unavailable'), 'shows unavailable message');
	}),
	runViewTest('multi-core non_zero_stats=1 & no fabricated pct', { code: 0, stdout: multiJson, stderr: '' }, baseStatus, ({ text }) => {
		assert.ok(text.includes('dev.nss.stats.non_zero_stats is 1'), 'non_zero_stats warning shown');
		assert.ok(text.includes('EDMA error counters'), 'edma section shown when present');
		assert.ok(!text.includes('NaN') && !text.includes('Infinity'), 'no NaN/Infinity');
		assert.ok(!text.includes('-20'), 'no negative used count when free > total');
		assert.ok(!text.includes('alert(1)'), 'injected edma name not rendered');
	}),
	runViewTest('XSS payload in edma counter name escaped via array node', {
		code: 0,
		stdout: JSON.stringify({
			schema: 1,
			available: true,
			non_zero_stats: 0,
			pools: [],
			drv: { present: false },
			drops: { n2h: [], edma_err: { present: true, items: [{ name: '<img src=x onerror=alert(1)>', value: 1, kind: 'error' }] }, dwmac_rx_unexpected: null },
			config: { n2hcfg: { present: false, cores: [] }, params: { present: false } }
		}),
		stderr: ''
	}, baseStatus, ({ bareStrings }) => {
		assert.ok(!bareStrings.some(s => s.includes('<img')), 'XSS string never passed bare to E()');
	})
]).catch(err => {
	console.error('FAIL  status.js:', err && err.stack || err);
	process.exit(1);
});
JS
else
	skip "status.js Node.js tests" "node not found on PATH"
fi

exit "$fail"
