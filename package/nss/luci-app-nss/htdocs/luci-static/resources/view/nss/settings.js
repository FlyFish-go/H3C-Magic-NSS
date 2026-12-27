'use strict';
'require view';
'require form';
'require ui';

var SECTION_ID = 'general';
var SECTION_TYPE = 'nss';
var MAX_DENIED_PORTS = 32;
var MEM_PROFILES = [ 'auto', '256m', '512m', '1g' ];

var MANAGED_DEFAULTS = {
	enabled: '1',
	wifi_offload: '1',
	mem_profile: 'auto',
	tcp_denied_ports: '',
	udp_denied_ports: ''
};

function normalizeMemProfile(raw) {
	var value = String(raw || 'auto').toLowerCase();
	return MEM_PROFILES.indexOf(value) < 0 ? 'auto' : value;
}

// UCI accepts both a whitespace-separated option and a list of options.
function normalizePortDisplay(raw) {
	return (Array.isArray(raw) ? raw.join(' ') : String(raw || '')).trim().replace(/\s+/g, ' ');
}

function parsePortList(raw) {
	var text = normalizePortDisplay(raw);
	var tokens = text ? text.split(' ') : [];
	var ports = [];

	for (var i = 0; i < tokens.length; i++) {
		var port = Number(tokens[i]);
		if (!/^\d+$/.test(tokens[i]) || port < 1 || port > 65535)
			return { error: _('Enter individual ports from 1 to 65535 separated by spaces. Ranges are not supported.') };

		if (ports.indexOf(String(port)) < 0)
			ports.push(String(port));

		if (ports.length > MAX_DENIED_PORTS)
			return { error: _('Enter at most %d distinct ports per protocol.').format(MAX_DENIED_PORTS) };
	}
	return { ports: ports, duplicates: tokens.length - ports.length, error: null };
}

function validatePortList(section_id, value) {
	var res = parsePortList(value);
	return res.error ? res.error : true;
}

function configureDeniedPortsOption(o) {
	o.optional = true;
	o.rmempty = true;
	o.placeholder = _('e.g. 53 443 51820 (leave empty to clear)');
	o.validate = validatePortList;

	o.cfgvalue = function(section_id, set_value) {
		if (arguments.length === 2)
			return form.Value.prototype.cfgvalue.call(this, section_id, set_value);

		var raw = form.Value.prototype.cfgvalue.call(this, section_id);
		return normalizePortDisplay(raw);
	};

	o.formvalue = function(section_id) {
		var raw = form.Value.prototype.formvalue.call(this, section_id);
		var res = parsePortList(raw);
		if (res.error)
			return (raw == null) ? '' : String(raw).trim();

		return res.ports.join(' ');
	};

	o.write = function(section_id, formvalue) {
		var cfg = this.uciconfig || this.section.uciconfig || this.map.config;
		var sid = this.ucisection || section_id;
		var opt = this.ucioption || this.option;
		var res = parsePortList(formvalue);

		if (res.error)
			return;

		if (res.ports.length === 0) {
			this.map.data.unset(cfg, sid, opt);
			return;
		}

		var existing = this.map.data.get(cfg, sid, opt);
		var next = Array.isArray(existing) ? res.ports : res.ports.join(' ');
		return this.map.data.set(cfg, sid, opt, next);
	};
}

function applyFormDefaults(map, optionsByKey, section_id, values) {
	values = values || MANAGED_DEFAULTS;
	if (!map || map.readonly)
		return false;

	var keys = Object.keys(values);
	for (var i = 0; i < keys.length; i++) {
		var key = keys[i];
		var opt = optionsByKey[key];
		var elem = opt ? opt.getUIElement(section_id) : null;
		if (!elem)
			continue;

		elem.setValue(values[key]);
		if (elem.node) {
			elem.node.setAttribute('data-changed', 'true');
			elem.node.dispatchEvent(new CustomEvent('widget-change', { bubbles: true }));
			elem.node.dispatchEvent(new CustomEvent('widget-update', { bubbles: true }));
		}
		if (typeof elem.triggerValidation === 'function')
			elem.triggerValidation();
	}

	if (typeof map.checkDepends === 'function')
		map.checkDepends();

	return true;
}

function showRestoreDefaultsModal(map, optionsByKey, section_id) {
	if (!map || map.readonly)
		return;

	ui.showModal(_('Restore default NSS settings?'), [
		E('p', {}, _('Enable NSS and Wi-Fi offload, select automatic memory sizing and clear both port lists? Other settings are kept.')),
		E('p', {}, _('This only updates the form. Review the values before saving.')),
		E('div', { 'class': 'right' }, [
			E('button', {
				'class': 'btn cbi-button',
				'click': ui.hideModal
			}, _('Cancel')),
			' ',
			E('button', {
				'class': 'btn cbi-button cbi-button-apply',
				'click': function() {
					var applied = applyFormDefaults(map, optionsByKey, section_id);
					ui.hideModal();
					if (applied && typeof ui.addNotification === 'function')
						ui.addNotification(null,
							E('p', {}, _('Defaults are ready for review. Use Save & Apply to keep them.')),
							'info');
				}
			}, _('Fill Defaults'))
		])
	]);
}

return view.extend({
	render: function() {
		var m, s, o;
		var optionsByKey = {};

		m = new form.Map('nss', _('NSS Offload Settings'),
			_('Restart the router after changing offload or memory settings. Port exclusions take effect on Save & Apply when ECM is running.'));

		s = m.section(form.NamedSection, SECTION_ID, SECTION_TYPE, _('General Settings'));
		s.addremove = false;
		s.anonymous = false;

		o = s.option(form.Flag, 'enabled', _('Enable NSS offload'),
			_('Turning off NSS moves forwarding to the CPU and may reduce throughput. The Wi-Fi preference is kept.'));
		o.default = '1';
		o.rmempty = false;
		optionsByKey.enabled = o;

		o = s.option(form.Flag, 'wifi_offload', _('Wi-Fi offload'),
			_('Turn this off to troubleshoot Wi-Fi or mesh while keeping wired acceleration enabled.'));
		o.default = '0';
		o.rmempty = false;
		o.retain = true;
		optionsByKey.wifi_offload = o;

		o = s.option(form.ListValue, 'mem_profile', _('Memory profile'),
			_('Automatic sizing is recommended. A profile larger than physical RAM can exhaust memory or prevent radios from starting.'));
		o.value('auto', _('Auto (recommended)'));
		o.value('256m', _('256 MB (low memory)'));
		o.value('512m', _('512 MB'));
		o.value('1g', _('1 GB'));
		o.default = 'auto';
		o.rmempty = false;
		o.cfgvalue = function(section_id, set_value) {
			if (arguments.length === 2)
				return form.ListValue.prototype.cfgvalue.call(this, section_id, set_value);

			return normalizeMemProfile(form.ListValue.prototype.cfgvalue.call(this, section_id));
		};
		optionsByKey.mem_profile = o;

		var help = _('Matching source or destination ports bypass ECM for IPv4 and IPv6. Enter up to 32 ports per protocol, separated by spaces. Leave blank to clear.');
		o = s.option(form.Value, 'tcp_denied_ports', _('Excluded TCP ports'), help);
		configureDeniedPortsOption(o);
		optionsByKey.tcp_denied_ports = o;

		o = s.option(form.Value, 'udp_denied_ports', _('Excluded UDP ports'), help);
		configureDeniedPortsOption(o);
		optionsByKey.udp_denied_ports = o;

		// A preset only changes the two form widgets. Retain memory and port policy.
		function preset(id, label, wifi) {
			var button = s.option(form.Button, id, label);
			button.inputtitle = wifi === '1' ? _('Accelerate Ethernet and Wi-Fi') : _('Accelerate Ethernet only');
			button.inputstyle = 'action';
			button.parse = function() { return Promise.resolve(); };
			button.onclick = function(ev, sid) {
				if (applyFormDefaults(m, optionsByKey, sid, { enabled: '1', wifi_offload: wifi }))
					ui.addNotification(null, E('p', {}, _('Review the settings, then save, apply and restart the router.')), 'info');
			};
		}
		preset('_wired', _('Troubleshoot Wi-Fi'), '0');
		preset('_both', _('Full offload'), '1');

		o = s.option(form.Button, '_restore_defaults', _('Restore defaults'));
		o.inputtitle = _('Restore page defaults…');
		o.inputstyle = 'reset';
		o.parse = function() {
			return Promise.resolve();
		};
		o.write = function() {};
		o.remove = function() {};
		o.cfgvalue = function() {
			return '';
		};
		o.onclick = function(ev, section_id) {
			if (m.readonly)
				return;

			showRestoreDefaultsModal(m, optionsByKey, section_id);
		};

		return m.render();
	}
});
