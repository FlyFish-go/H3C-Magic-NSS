'use strict';
'require view';
'require fs';
'require poll';
'require dom';

// Renders the output of `nss-status -j` (the single source of truth for
// NSS plane health) and the optional read-only `/usr/libexec/nss-metrics`
// helper (memory/buffer pools, cumulative drops, and driver memory config).

function getStatus() {
	return fs.exec('/usr/sbin/nss-status', ['-j']).then(function(res) {
		if (res.code !== 0)
			throw new Error(res.stderr || 'nss-status failed');
		return JSON.parse(res.stdout);
	});
}

function getMetrics() {
	return fs.exec('/usr/libexec/nss-metrics', []).then(function(res) {
		if (!res || res.code !== 0 || !res.stdout)
			return null;
		try {
			return JSON.parse(res.stdout);
		} catch (e) {
			return null;
		}
	}).catch(function() {
		return null;
	});
}

function stateBadge(state) {
	var map = {
		active:  ['#2e7d32', _('Offload active')],
		stalled: ['#c62828', _('Firmware armed but heartbeat silent — check the system log; a reboot returns to the host stack')],
		host:    ['#f9a825', _('Host stack (NSS plane not armed)')]
	};
	var m = map[state] || ['#757575', state];
	return E('div', {
		'style': 'display:inline-block;padding:.3em .8em;border-radius:.3em;color:#fff;font-weight:bold;background:' + m[0]
	}, [ m[1] ]);
}

// Every value below is device-derived (firmware version strings, netdev
// names, counters). LuCI's E() assigns a bare string to innerHTML and only
// builds text nodes for array members, so the brackets are load-bearing.
function row(label, value) {
	return E('tr', { 'class': 'tr' }, [
		E('td', { 'class': 'td left', 'style': 'min-width:30%' }, label),
		E('td', { 'class': 'td left' }, Array.isArray(value) ? value : [ value ])
	]);
}

function onoff(v) {
	return v ? _('loaded') : _('not loaded');
}

function offl(pkts, pct) {
	return String(pkts) + ' (' + pct + '%)';
}

function offloadPreference(d) {
	var r = d.requested;
	if (!r)
		return null;

	var target = !r.nss ? _('CPU only') : r.wifi ? _('Ethernet and Wi-Fi') : _('Ethernet only');
	var live = d.state === 'active';
	var mismatch = (live !== !!r.nss || (live && d.wifi_offload >= 0 && d.wifi_offload !== r.wifi));
	if (d.state === 'stalled')
		return [ target, ' · ', _('NSS heartbeat missing') ];
	if (mismatch)
		return [ target, ' · ', _('Runtime differs. If you changed these settings, restart the router. Otherwise check the system log.') ];
	if (live && d.wifi_offload < 0)
		return [ target, ' · ', _('Wi-Fi state unavailable') ];
	return [ target, ' · ', _('Matches runtime') ];
}

function renderStatus(d) {
	var cores = (d.cores || []).map(function(c) {
		return 'core' + c.core + ' ' + c.avg + '%';
	}).join(', ');

	var igs = (d.sqm.igs || []).map(function(i) {
		return i.port + (i.active ? ' ✓' : ' ✗');
	}).join('  ');

	// d.mesh: {configured, offloaded, fw_capable} - whether a mesh interface
	// is set up, whether ath11k got a firmware vdev for it, and whether the
	// loaded firmware offloads 802.11s mesh at all.
	var mesh = d.mesh || {};
	var wifi = d.wifi_offload == 1 ?
	               (mesh.configured && mesh.offloaded ? _('NSS offload active (wifili, 802.11s mesh offloaded)') :
	                mesh.configured ? _('NSS offload active (wifili; 802.11s mesh configured, not offloaded)')
	                                : _('NSS offload active (wifili)')) :
	           d.wifi_offload == 0 ?
	               (mesh.configured && mesh.fw_capable ? _('host mode (mesh configured; firmware supports mesh offload)') :
	                mesh.configured ? _('host mode (mesh configured; this NSS firmware has no mesh offload)') :
	                                  _('host mode')) :
	           _('ath11k not loaded');

	// data-title lets the theme stack table rows into labeled cards on
	// narrow (mobile) screens.
	var portRows = (d.ports || []).map(function(p) {
		return E('tr', { 'class': 'tr' }, [
			E('td', { 'class': 'td', 'data-title': _('Port') }, [ p.netdev ]),
			E('td', { 'class': 'td', 'data-title': 'if_num' }, [ String(p.ifnum) ]),
			E('td', { 'class': 'td', 'data-title': _('Started') }, [ p.started ? _('yes') : _('no') ]),
			E('td', { 'class': 'td', 'data-title': _('TX offloaded') }, [ offl(p.tx_offloaded, p.tx_offload_pct) ]),
			E('td', { 'class': 'td', 'data-title': _('TX via host') }, [ String(p.tx_host_pkts) ]),
			E('td', { 'class': 'td', 'data-title': _('RX offloaded') }, [ offl(p.rx_offloaded, p.rx_offload_pct) ]),
			E('td', { 'class': 'td', 'data-title': _('RX to host') }, [ String(p.rx_host_pkts) ])
		]);
	});

	// ipq50xx with the switch on DSA: the firmware has one VLAN node per
	// standalone switch port and per bridge (per VLAN on a VLAN-aware bridge),
	// carried inside the GMAC above. A bridge's ports share its node, so the
	// nodes are listed by bridge and the ports' wire totals in a table of
	// their own: the glue has no per-port exception counters there.
	var dsaNodeRows = (d.dsa_nodes || []).map(function(n) {
		return E('tr', { 'class': 'tr' }, [
			E('td', { 'class': 'td', 'data-title': _('Node') }, [ n.name ]),
			E('td', { 'class': 'td', 'data-title': 'if_num' }, [ String(n.ifnum) ]),
			E('td', { 'class': 'td', 'data-title': 'VID' }, [ String(n.vid) ]),
			E('td', { 'class': 'td', 'data-title': _('Switch ports') }, [ (n.ports || []).join(' ') ])
		]);
	});
	var dsaPortRows = (d.dsa_ports || []).map(function(p) {
		return E('tr', { 'class': 'tr' }, [
			E('td', { 'class': 'td', 'data-title': _('Port') }, [ p.netdev ]),
			E('td', { 'class': 'td', 'data-title': _('Link') }, [ p.carrier ? _('up') : _('down') ]),
			E('td', { 'class': 'td', 'data-title': _('TX packets') }, [ String(p.tx_total) ]),
			E('td', { 'class': 'td', 'data-title': _('RX packets') }, [ String(p.rx_total) ])
		]);
	});

	// Packets through the firmware's Wi-Fi data path per radio, since boot:
	// a Wi-Fi client never touches a switch port, so a fully offloaded Wi-Fi
	// download would otherwise read as an idle router. rx_reaped is every
	// frame off the radio's REO ring; rx_delivered only those handed to an
	// AP or STA interface, which an offloaded mesh link never is.
	var wifiliRows = (d.wifili || []).map(function(w) {
		return E('tr', { 'class': 'tr' }, [
			E('td', { 'class': 'td', 'data-title': _('Radio') }, [ w.radio ]),
			E('td', { 'class': 'td', 'data-title': _('TX sent') }, [ String(w.tx_sent) ]),
			E('td', { 'class': 'td', 'data-title': _('RX (REO)') }, [ String(w.rx_reaped != null ? w.rx_reaped : '-') ]),
			E('td', { 'class': 'td', 'data-title': _('RX delivered') }, [ String(w.rx_delivered) ])
		]);
	});

	var wifiliSection = wifiliRows.length ? [
		E('h3', {}, _('Wi-Fi radios on the firmware')),
		E('table', { 'class': 'table' }, [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th' }, _('Radio')),
				E('th', { 'class': 'th' }, _('TX sent')),
				E('th', { 'class': 'th' }, _('RX (REO)')),
				E('th', { 'class': 'th' }, _('RX delivered'))
			])
		].concat(wifiliRows)),
		E('p', {}, E('em', {}, _('Packets through the firmware\'s Wi-Fi data path since boot, per radio. "RX (REO)" is every frame the radio received; "RX delivered" counts only frames for an AP or STA interface, so frames of an offloaded 802.11s mesh link show up in the first column only.')))
	] : [];

	var dsaSection = dsaNodeRows.length ? [
		E('h3', {}, _('Switch ports and bridges on the firmware (DSA)')),
		E('table', { 'class': 'table' }, [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th' }, _('Node')),
				E('th', { 'class': 'th' }, 'if_num'),
				E('th', { 'class': 'th' }, 'VID'),
				E('th', { 'class': 'th' }, _('Switch ports'))
			])
		].concat(dsaNodeRows)),
		E('p', {}, E('em', {}, _('Each standalone switch port reaches the firmware as its own VLAN node on the GMAC above. A bridge has one node that all its switch ports share, and a VLAN-aware bridge has one for each of its VLANs.'))),
		E('table', { 'class': 'table' }, [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th' }, _('Port')),
				E('th', { 'class': 'th' }, _('Link')),
				E('th', { 'class': 'th' }, _('TX packets')),
				E('th', { 'class': 'th' }, _('RX packets'))
			])
		].concat(dsaPortRows)),
		E('p', {}, E('em', {}, _('The offloaded share is part of the GMAC\'s figures above; the totals here are each port\'s own switch counters, all its VLANs together.')))
	] : [];

	return E('div', {}, [
		E('p', {}, stateBadge(d.state)),
		E('table', { 'class': 'table' }, [
			d.requested ? row(_('Requested offload'), offloadPreference(d)) : E('tr', { 'style': 'display:none' }),
			row(_('Firmware'), d.fw_version + ' (fw_mask ' + d.fw_mask + ')'),
			row(_('Heartbeat'), _('%s pkts/s (NSS→host)').format(d.heartbeat_pps)),
			row(_('NSS core load'), cores || '-'),
			row(_('ECM accelerated connections'), d.ecm.loaded
				? _('%s IPv4 / %s IPv6 / %s multicast').format(d.ecm.ipv4_accel, d.ecm.ipv6_accel, d.ecm.multicast_accel)
				: _('ECM not loaded')),
			row(_('Bridge offload (bridge-mgr)'), onoff(d.modules.bridge_mgr)),
			row(_('PPPoE manager'), onoff(d.modules.pppoe)),
			row(_('Wi-Fi data path'), wifi),
			row(_('SQM shaper'), d.sqm.active
				? (d.sqm.lanes
					? _('nsstbl on %s (a lane on the switch conduit %s)').format(d.sqm.device, d.sqm.shaping_device)
					: _('nsstbl on %s').format(d.sqm.device)) +
					(igs ? ' — ' + _('upload IGS: %s').format(igs) : '')
				: !d.sqm.enabled
					? _('off (no queue enabled in /etc/config/sqm)')
					: (d.sqm.device ? _('no NSS shaper on %s').format(d.sqm.device) : _('no NSS shaper'))),
			(d.sqm.fastlane && d.sqm.fastlane.active)
				? row(_('Fast lane'), _('egress %s pkts / ingress %s pkts — %s marking rules').format(
					d.sqm.fastlane.egress_pkts, d.sqm.fastlane.ingress_pkts, d.sqm.qos_marking_rules || 0))
				: E('tr', { 'style': 'display:none' })
		]),
		E('h3', {}, _('Firmware-attached ports')),
		E('table', { 'class': 'table' }, [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th' }, _('Port')),
				E('th', { 'class': 'th' }, 'if_num'),
				E('th', { 'class': 'th' }, _('Started')),
				E('th', { 'class': 'th' }, _('TX offloaded')),
				E('th', { 'class': 'th' }, _('TX via host')),
				E('th', { 'class': 'th' }, _('RX offloaded')),
				E('th', { 'class': 'th' }, _('RX to host'))
			])
		].concat(portRows.length ? portRows : [
			E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td', 'colspan': '7' }, _('No ports attached — host stack'))
			])
		])),
		E('p', {}, E('em', {}, _('Offloaded packets are forwarded by the firmware and never reach the host. "via host" / "to host" is the host↔firmware exception path — what was not offloaded — so low numbers there mean offload is working. Broadcast and multicast discovery, connection setup, short-lived flows and traffic addressed to the router itself always take that path: a flow is only offloaded once it is established, so a quiet port that carries little else shows a low offloaded share. Port totals are on Status → Overview.')))
	].concat(wifiliSection, dsaSection));
}

function isInt(v) {
	return typeof v === 'number' && isFinite(v) && Math.floor(v) === v;
}

function isNonNegInt(v) {
	return isInt(v) && v >= 0;
}

function fmtNum(v) {
	return isInt(v) ? String(v) : '—';
}

function fmtPair(a, b) {
	if (!isInt(a) && !isInt(b))
		return '—';
	return fmtNum(a) + ' / ' + fmtNum(b);
}

function fmtUsed(freeVal, totalVal) {
	if (!isNonNegInt(freeVal) || !isNonNegInt(totalVal) || totalVal < freeVal)
		return '—';
	return String(totalVal - freeVal);
}

// Compute used percentage only when both current free and valid positive total
// exist and free <= total; never fabricate a percentage from missing or zero limits.
function fmtPct(freeVal, totalVal) {
	if (!isNonNegInt(freeVal) || !isNonNegInt(totalVal) || totalVal <= 0 || freeVal > totalVal)
		return '—';
	return ((totalVal - freeVal) * 100 / totalVal).toFixed(1) + '%';
}

function fmtBytes(v) {
	if (!isNonNegInt(v))
		return '—';
	if (v >= 1048576)
		return String(v) + ' B (' + (v / 1048576).toFixed(1) + ' MiB)';
	if (v >= 1024)
		return String(v) + ' B (' + (v / 1024).toFixed(1) + ' KiB)';
	return String(v) + ' B';
}

function fmtMiB(v) {
	return isNonNegInt(v) ? String(v) + ' MiB' : '—';
}

function fmtDrvProfile(v) {
	if (!isInt(v))
		return '—';
	var names = {
		0: _('0 (auto)'),
		1: _('1 (high / 1G)'),
		2: _('2 (medium / 512M)'),
		3: _('3 (low / 256M)')
	};
	return names[v] || String(v);
}

function fmtAth11kProfile(v) {
	if (!isInt(v))
		return '—';
	var names = {
		0: _('0 (auto)'),
		1: _('1 (1G)'),
		2: _('2 (512M)'),
		3: _('3 (256M)')
	};
	return names[v] || String(v);
}

function poolRow(coreLabel, poolName, freeVal, totalVal) {
	return E('tr', { 'class': 'tr' }, [
		E('td', { 'class': 'td', 'data-title': _('Core') }, [ coreLabel ]),
		E('td', { 'class': 'td', 'data-title': _('Pool') }, [ poolName ]),
		E('td', { 'class': 'td', 'data-title': _('Current free') }, [ fmtNum(freeVal) ]),
		E('td', { 'class': 'td', 'data-title': _('Current used') }, [ fmtUsed(freeVal, totalVal) ]),
		E('td', { 'class': 'td', 'data-title': _('Total') }, [ fmtNum(totalVal) ]),
		E('td', { 'class': 'td', 'data-title': _('Usage') }, [ fmtPct(freeVal, totalVal) ])
	]);
}

function renderMetrics(m) {
	if (!m) {
		return E('div', {}, [
			E('h3', {}, _('NSS memory, drops, and configuration')),
			E('p', {}, E('em', {}, _('Metrics unavailable (helper missing, access denied, or invalid output).')))
		]);
	}

	if (!m.available) {
		return E('div', {}, [
			E('h3', {}, _('NSS memory, drops, and configuration')),
			E('p', {}, E('em', {}, _('No NSS memory, buffer pool, drop, or configuration nodes available (host mode or driver not loaded).')))
		]);
	}

	var sections = [];
	var pools = Array.isArray(m.pools) ? m.pools : [];
	var drv = m.drv || {};
	var drops = m.drops || {};
	var n2hDrops = Array.isArray(drops.n2h) ? drops.n2h : [];
	var edmaErr = drops.edma_err || {};
	var cfg = m.config || {};
	var n2hcfg = cfg.n2hcfg || {};
	var params = cfg.params || {};

	// Buffer pools (current snapshots) and live host driver skb count.
	var poolRows = [];
	pools.forEach(function(p) {
		var cl = 'core' + String(p.core);
		poolRows.push(poolRow(cl, _('OCM pbuf'), p.ocm_free, p.ocm_total));
		poolRows.push(poolRow(cl, _('Default pbuf'), p.def_free, p.def_total));
		poolRows.push(poolRow(cl, _('Payload pool'), p.payload_free, p.payload_total));
	});

	sections.push(E('h3', {}, _('NSS buffer pools')));
	sections.push(E('table', { 'class': 'table' }, [
		E('tr', { 'class': 'tr table-titles' }, [
			E('th', { 'class': 'th' }, _('Core')),
			E('th', { 'class': 'th' }, _('Pool')),
			E('th', { 'class': 'th' }, _('Current free')),
			E('th', { 'class': 'th' }, _('Current used')),
			E('th', { 'class': 'th' }, _('Total')),
			E('th', { 'class': 'th' }, _('Usage'))
		])
	].concat(poolRows.length ? poolRows : [
		E('tr', { 'class': 'tr' }, [
			E('td', { 'class': 'td', 'colspan': '6' }, _('Buffer pool stats not available'))
		])
	])));

	if (drv.present) {
		sections.push(E('table', { 'class': 'table' }, [
			row(_('Host driver live skbs (drv_nss_skb_count)'), fmtNum(drv.skb_count))
		]));
	}

	sections.push(E('p', {}, E('em', {}, _('Pool counts and drv_nss_skb_count are current snapshots, not cumulative totals. Usage percentage is shown only when both current free and a positive total are reported with free <= total. drv_nss_skb_count has no exported upper limit, so no percentage is computed.'))));

	// Drops and allocation failures (cumulative counters since boot or module load).
	var dropNote = _('Cumulative counters since boot or driver load.');
	if (m.non_zero_stats === 1)
		dropNote += ' ' + _('dev.nss.stats.non_zero_stats is 1: zero counters are omitted by the driver and appear as "—".');

	sections.push(E('h3', {}, _('Drops and allocation failures (cumulative)')));
	sections.push(E('p', {}, E('em', {}, [ dropNote ])));

	if (n2hDrops.length) {
		var n2hDropRows = n2hDrops.map(function(n) {
			var rq = Array.isArray(n.rx_queue_drops) ? n.rx_queue_drops : [];
			var rqText = [0, 1, 2, 3].map(function(i) { return fmtNum(rq[i]); }).join(' / ');
			return E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td', 'data-title': _('Core') }, [ 'core' + String(n.core) ]),
				E('td', { 'class': 'td', 'data-title': 'rx_queue[0..3]_drops' }, [ rqText ]),
				E('td', { 'class': 'td', 'data-title': 'queue_drops' }, [ fmtNum(n.queue_drops) ]),
				E('td', { 'class': 'td', 'data-title': 'payload_alloc_fails' }, [ fmtNum(n.payload_alloc_fails) ]),
				E('td', { 'class': 'td', 'data-title': _('OCM alloc fails') }, [ fmtPair(n.pbuf_ocm_alloc_fail_payload, n.pbuf_ocm_alloc_fail_nopayload) ]),
				E('td', { 'class': 'td', 'data-title': _('Default alloc fails') }, [ fmtPair(n.pbuf_def_alloc_fail_payload, n.pbuf_def_alloc_fail_nopayload) ]),
				E('td', { 'class': 'td', 'data-title': _('Invalid if / retries') }, [ fmtPair(n.data_interface_invalid, n.enqueue_retries) ])
			]);
		});
		sections.push(E('table', { 'class': 'table' }, [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th' }, _('Core')),
				E('th', { 'class': 'th' }, 'rx_queue[0..3]_drops'),
				E('th', { 'class': 'th' }, 'queue_drops'),
				E('th', { 'class': 'th' }, 'payload_alloc_fails'),
				E('th', { 'class': 'th' }, _('OCM alloc fails (payload / no-payload)')),
				E('th', { 'class': 'th' }, _('Default alloc fails (payload / no-payload)')),
				E('th', { 'class': 'th' }, _('Invalid if / enqueue retries'))
			])
		].concat(n2hDropRows)));
	}

	var drvDropRows = [];
	if (drv.present) {
		var tqf = Array.isArray(drv.tx_queue_full) ? drv.tx_queue_full : [];
		drvDropRows.push(row('nbuf_alloc_errors', fmtNum(drv.nbuf_alloc_errors)));
		drvDropRows.push(row('paged_buf_alloc_errors', fmtNum(drv.paged_buf_alloc_errors)));
		drvDropRows.push(row('tx_queue_full[0] / [1]', fmtPair(tqf[0], tqf[1])));
		drvDropRows.push(row('tx_buffers_cmd_queue_full', fmtNum(drv.tx_cmd_queue_full)));
		drvDropRows.push(row(_('RX bad descriptor') + ' (rx_bad_desciptor)', fmtNum(drv.rx_bad_descriptor)));
		drvDropRows.push(row('invalid_interface / invalid_core_id / invalid_buffer_type',
			[ fmtNum(drv.invalid_interface), fmtNum(drv.invalid_core_id), fmtNum(drv.invalid_buffer_type) ].join(' / ')));
	}
	if (isInt(drops.dwmac_rx_unexpected)) {
		drvDropRows.push(row(_('GMAC glue unexpected RX (rx_unexpected)'), fmtNum(drops.dwmac_rx_unexpected)));
	}
	if (drvDropRows.length) {
		sections.push(E('table', { 'class': 'table' }, drvDropRows));
	} else if (!n2hDrops.length && !edmaErr.present) {
		sections.push(E('p', {}, E('em', {}, _('No drop or error counters available.'))));
	}

	if (edmaErr.present) {
		var edmaItems = Array.isArray(edmaErr.items) ? edmaErr.items : [];
		var edmaRows = edmaItems.map(function(it) {
			return E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td', 'data-title': _('Counter') }, [ String(it.name || '') ]),
				E('td', { 'class': 'td', 'data-title': _('Type') }, [ String(it.kind || '—') ]),
				E('td', { 'class': 'td', 'data-title': _('Count') }, [ fmtNum(it.value) ])
			]);
		});
		sections.push(E('h4', {}, _('EDMA error counters')));
		sections.push(E('table', { 'class': 'table' }, [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th' }, _('Counter')),
				E('th', { 'class': 'th' }, _('Type')),
				E('th', { 'class': 'th' }, _('Count'))
			])
		].concat(edmaRows.length ? edmaRows : [
			E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td', 'colspan': '3' }, _('No counters reported'))
			])
		])));
	}

	// Driver memory configuration (configured limits & module parameters, not live usage).
	var cfgRows = [];
	if (params.present) {
		cfgRows.push(row('qca_nss_drv mem_profile', fmtDrvProfile(params.mem_profile)));
		cfgRows.push(row('qca_nss_drv qos_mem_size', fmtMiB(params.qos_mem_mb)));
		cfgRows.push(row('qca_nss_drv max_ipv4_conn',
			params.max_ipv4_conn === 0 ? _('0 (profile default)') : fmtNum(params.max_ipv4_conn)));
		cfgRows.push(row('qca_nss_drv max_ipv6_conn',
			params.max_ipv6_conn === 0 ? _('0 (profile default)') : fmtNum(params.max_ipv6_conn)));
		if (isInt(params.ath11k_mem_profile))
			cfgRows.push(row('ath11k mem_profile', fmtAth11kProfile(params.ath11k_mem_profile)));
	}
	if (n2hcfg.present) {
		if (isInt(n2hcfg.qos_mem_bytes))
			cfgRows.push(row('dev.nss.n2hcfg.qos_mem_size', fmtBytes(n2hcfg.qos_mem_bytes)));
		if (isInt(n2hcfg.wifi_pool_buf))
			cfgRows.push(row('dev.nss.n2hcfg.n2h_wifi_pool_buf',
				n2hcfg.wifi_pool_buf === 0 ? _('0 (unset)') : fmtNum(n2hcfg.wifi_pool_buf)));
		(Array.isArray(n2hcfg.cores) ? n2hcfg.cores : []).forEach(function(c) {
			var sfx = '_core' + String(c.core);
			if (isInt(c.extra_pbuf_bytes))
				cfgRows.push(row('dev.nss.n2hcfg.extra_pbuf' + sfx, fmtBytes(c.extra_pbuf_bytes)));
			if (isInt(c.queue_limit))
				cfgRows.push(row('dev.nss.n2hcfg.n2h_queue_limit' + sfx,
					_('%s packets').format(String(c.queue_limit))));
		});
	}

	sections.push(E('h3', {}, _('Driver memory configuration')));
	sections.push(E('p', {}, E('em', {}, _('Configured limits and runtime parameters (not live usage). Note: module parameter qos_mem_size is in MiB, while sysctl dev.nss.n2hcfg.qos_mem_size is reported in bytes.'))));
	sections.push(E('table', { 'class': 'table' }, cfgRows.length ? cfgRows : [
		E('tr', { 'class': 'tr' }, [
			E('td', { 'class': 'td', 'colspan': '2' }, _('No driver memory configuration available'))
		])
	]));

	return E('div', {}, sections);
}

function renderAll(status, metrics) {
	return [
		renderStatus(status),
		renderMetrics(metrics)
	];
}

return view.extend({
	load: function() {
		return Promise.all([ getStatus(), getMetrics() ]);
	},

	render: function(data) {
		var container = E('div', {}, renderAll(data[0], data[1]));

		poll.add(function() {
			return Promise.all([ getStatus(), getMetrics() ]).then(function(res) {
				dom.content(container, renderAll(res[0], res[1]));
			});
		}, 10);

		return E('div', {}, [
			E('h2', {}, _('NSS Offload')),
			container
		]);
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
