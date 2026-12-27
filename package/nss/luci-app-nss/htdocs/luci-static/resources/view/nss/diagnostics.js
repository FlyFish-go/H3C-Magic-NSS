'use strict';
'require view';
'require fs';
'require ui';
'require poll';
'require dom';

function downloadReport(name, text) {
	var url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
	var link = E('a', { 'href': url, 'download': name + '-' + Date.now() + '.txt' });

	document.body.appendChild(link);
	link.click();
	link.remove();
	window.setTimeout(function() { URL.revokeObjectURL(url); }, 1000);
}

function showReport(kind, title) {
	var history = (kind === 'recent' || kind === 'event');
	return fs.exec(history ? '/usr/libexec/nss-history' : '/usr/libexec/nss-report', [kind]).then(function(res) {
		if (res.code !== 0 || !res.stdout || !res.stdout.trim())
			throw new Error();

		ui.showModal(title, [
			E('p', {}, _('Review this snapshot before sharing it. Nothing is uploaded.')),
			E('pre', { 'style': 'max-height:50vh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere' },
				[ document.createTextNode(res.stdout) ]),
			E('div', { 'class': 'right' }, [
				E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Close')),
				' ',
				E('button', {
					'class': 'btn cbi-button-action',
					'click': function() { downloadReport(kind, res.stdout); }
				}, _('Download report'))
			])
		]);
	}).catch(function() {
		ui.addNotification(null, E('p', {}, _('Could not collect this report. Check the installed NSS tools and your permissions.')), 'error');
	});
}

function flushRules() {
	return fs.exec('/usr/libexec/nss-flush', []).then(function(res) {
		if (res.code !== 0)
			throw new Error();

		ui.addNotification(null, E('p', {}, _('Acceleration rules cleared. Eligible flows will be accelerated again automatically.')), 'info');
	}).catch(function() {
		ui.addNotification(null, E('p', {}, _('Could not clear the rules. Check that ECM is running and that you have write access.')), 'error');
	}).finally(ui.hideModal);
}

function confirmFlush() {
	ui.showModal(_('Clear acceleration rules?'), [
		E('p', {}, _('This clears all learned ECM rules. Connections remain tracked, but throughput may drop briefly while rules are rebuilt.')),
		E('div', { 'class': 'right' }, [
			E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Cancel')),
			' ',
			E('button', { 'class': 'btn cbi-button-negative', 'click': ui.createHandlerFn(null, flushRules) },
				_('Clear rules'))
		])
	]);
}

function reportRow(kind, title, description) {
	return E('div', { 'class': 'cbi-value' }, [
		E('div', { 'class': 'cbi-value-title' }, title),
		E('div', { 'class': 'cbi-value-field' }, [
			E('button', { 'class': 'btn cbi-button-action', 'click': ui.createHandlerFn(null, showReport, kind, title) },
				_('Preview report')),
			E('div', { 'class': 'cbi-value-description' }, description)
		])
	]);
}

function historyCommand(cmd) {
	return fs.exec('/usr/libexec/nss-history', [cmd]).then(function(res) {
		if (res.code !== 0)
			throw new Error();
		return res.stdout;
	});
}

function getHistory() {
	return historyCommand('status').then(JSON.parse).catch(function() { return null; });
}

function historyControls(container, state) {
	if (!state)
		return [ E('p', {}, _('Recording status unavailable.')) ];

	function refresh() {
		return getHistory().then(function(next) {
			dom.content(container, historyControls(container, next));
		});
	}

	function action(cmd, label, style) {
		function run() {
			return historyCommand(cmd).then(function() {
				if (cmd === 'mark')
					ui.addNotification(null, E('p', {}, _('The next sample will be marked. Keep recording for two more minutes.')), 'info');
			}).catch(function() {
				ui.addNotification(null, E('p', {}, _('Recording command failed. Check the service and your permissions.')), 'error');
			}).then(refresh);
		}
		return E('button', { 'class': 'btn ' + style, 'click': ui.createHandlerFn(null, function() {
			if (cmd !== 'clear' || window.confirm(_('Delete both recording windows from memory?')))
				return run();
		}) }, label);
	}

	var items = [
		E('p', {}, [ state.running ? _('Recording') : _('Stopped'), ' · ', _('%d of 120 samples').format(state.samples) ])
	];
	if (L.hasViewPermission()) {
		items.push(state.running ? action('stop', _('Stop recording'), 'cbi-button-reset')
			: action('start', _('Start recording'), 'cbi-button-apply'), ' ');
		if (state.running)
			items.push(action('mark', _('Mark disruption'), 'cbi-button-action'), ' ');
	}
	for (var kind of ['recent', 'event']) {
		if (kind === 'recent' ? !state.samples : !state.event)
			continue;
		var title = kind === 'recent' ? _('Recent samples') : _('Last event');
		items.push(E('button', { 'class': 'btn cbi-button-action',
			'click': ui.createHandlerFn(null, showReport, kind, title) }, title), ' ');
	}
	if (L.hasViewPermission() && !state.running && (state.samples || state.event))
		items.push(action('clear', _('Delete recordings'), 'cbi-button-negative'));
	return items;
}

return view.extend({
	load: getHistory,
	render: function(state) {
		var history = E('div');
		dom.content(history, historyControls(history, state));
		poll.add(function() {
			return getHistory().then(function(next) {
				if (JSON.stringify(next) !== JSON.stringify(state))
					dom.content(history, historyControls(history, next));
				state = next;
			});
		}, 10);
		var content = [
			E('h2', {}, _('NSS diagnostics')),
			E('div', { 'class': 'cbi-section' }, [
				reportRow('nss', _('NSS report'), _('Collect a snapshot of offloading, memory and packet counters.')),
				reportRow('mesh', _('Mesh report'), _('Collect mesh link and path statistics during a disruption, before restarting Wi-Fi.'))
			]),
			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, _('Wi-Fi history')),
				E('p', {}, _('Start before reproducing a problem. Samples stay in RAM for about 20 minutes, even if you close this page. Rebooting stops recording and clears the data.')),
				E('p', {}, _('A drop in established mesh peers, an OOM kill or a manual mark saves up to 12 samples before and after the event. Mark a stall manually if the link still looks connected.')),
				history
			])
		];

		if (L.hasViewPermission())
			content.push(E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, _('Connection acceleration')),
				E('p', {}, _('Re-evaluate active connections without rebooting or changing your settings.')),
				E('button', { 'class': 'btn cbi-button-negative', 'click': confirmFlush }, _('Clear acceleration rules'))
			]));

		return E('div', { 'class': 'cbi-map' }, content);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
