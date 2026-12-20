'use strict';
'require view';
'require fs';
'require ui';

function downloadReport(name, text) {
	var url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
	var link = E('a', { 'href': url, 'download': name + '-' + Date.now() + '.txt' });

	document.body.appendChild(link);
	link.click();
	link.remove();
	window.setTimeout(function() { URL.revokeObjectURL(url); }, 1000);
}

function showReport(kind, title) {
	return fs.exec('/usr/libexec/nss-report', [kind]).then(function(res) {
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

return view.extend({
	render: function() {
		var content = [
			E('h2', {}, _('NSS diagnostics')),
			E('div', { 'class': 'cbi-section' }, [
				reportRow('nss', _('NSS report'), _('Collect a snapshot of offloading, memory and packet counters.')),
				reportRow('mesh', _('Mesh report'), _('Collect mesh link and path statistics during a disruption, before restarting Wi-Fi.'))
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
