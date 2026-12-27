'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const VIEW_PATH = path.resolve(
	__dirname,
	'..',
	'htdocs',
	'luci-static',
	'resources',
	'view',
	'nss',
	'settings.js'
);

function createMockLuCI(initialData, options) {
	const opts = options || {};
	const store = JSON.parse(JSON.stringify(initialData || {}));
	const events = [];
	const calls = {
		set: [],
		unset: [],
		save: 0,
		checkDepends: 0,
		showModal: [],
		hideModal: 0,
		addNotification: []
	};

	const data = {
		get(cfg, sid, opt) {
			if (opt === undefined)
				return store[cfg] && store[cfg][sid];
			return store[cfg] && store[cfg][sid] && store[cfg][sid][opt];
		},
		set(cfg, sid, opt, val) {
			calls.set.push([cfg, sid, opt, val]);
			store[cfg] = store[cfg] || {};
			store[cfg][sid] = store[cfg][sid] || {};
			store[cfg][sid][opt] = Array.isArray(val) ? val.slice() : val;
		},
		unset(cfg, sid, opt) {
			calls.unset.push([cfg, sid, opt]);
			if (store[cfg] && store[cfg][sid])
				delete store[cfg][sid][opt];
		}
	};

	function makeElement(initialValue) {
		let value = initialValue;
		const attrs = {};
		const dispatched = [];
		const node = {
			setAttribute(k, v) { attrs[k] = String(v); },
			getAttribute(k) { return attrs[k]; },
			dispatchEvent(ev) {
				dispatched.push(ev.type);
				events.push({ type: ev.type, value });
			}
		};
		return {
			node,
			attrs,
			dispatched,
			validationRuns: 0,
			getValue() { return value; },
			setValue(v) { value = v; },
			triggerValidation() {
				this.validationRuns++;
				return true;
			}
		};
	}

	class BaseOption {
		constructor(section, option, title, description) {
			this.map = section.map;
			this.section = section;
			this.config = section.map.config;
			this.option = option;
			this.title = title;
			this.description = description;
			this.default = null;
			this.rmempty = true;
			this.optional = false;
			this.retain = false;
			this._cache = {};
			this._elements = {};
		}
		cfgvalue(section_id, set_value) {
			if (arguments.length === 2)
				this._cache[section_id] = set_value;
			if (Object.prototype.hasOwnProperty.call(this._cache, section_id))
				return this._cache[section_id];
			return this.map.data.get(this.config, section_id, this.option);
		}
		formvalue(section_id) {
			const elem = this.getUIElement(section_id);
			return elem ? elem.getValue() : null;
		}
		getUIElement(section_id) {
			return this._elements[section_id] || null;
		}
		setUIElement(section_id, val) {
			this._elements[section_id] = makeElement(val);
			return this._elements[section_id];
		}
	}

	class Flag extends BaseOption {
		constructor(...args) {
			super(...args);
			this.default = '0';
		}
	}
	class ListValue extends BaseOption {
		constructor(...args) {
			super(...args);
			this.values = [];
		}
		value(k, v) {
			this.values.push([k, v]);
		}
	}
	class Value extends BaseOption {}
	class Button extends BaseOption {}

	class NamedSection {
		constructor(map, section_id, section_type, title, description) {
			this.map = map;
			this.section = section_id;
			this.sectiontype = section_type;
			this.title = title;
			this.description = description;
			this.options = {};
			this.addremove = false;
			this.anonymous = false;
		}
		option(OptClass, name, title, description) {
			const o = new OptClass(this, name, title, description);
			this.options[name] = o;
			return o;
		}
	}

	let createdMap = null;
	class Map {
		constructor(config, title, description) {
			this.config = config;
			this.title = title;
			this.description = description;
			this.data = data;
			this.readonly = opts.readonly === true ? true : null;
			this.sections = [];
			createdMap = this;
		}
		section(SecClass, section_id, section_type, title, description) {
			const s = new SecClass(this, section_id, section_type, title, description);
			this.sections.push(s);
			return s;
		}
		checkDepends() {
			calls.checkDepends++;
		}
		save() {
			calls.save++;
			return Promise.resolve();
		}
		render() {
			return Promise.resolve({ map: this });
		}
	}

	const form = { Map, NamedSection, Flag, ListValue, Value, Button };
	const view = {
		extend(proto) {
			return proto;
		}
	};
	const ui = {
		showModal(title, body) {
			calls.showModal.push({ title, body });
		},
		hideModal() {
			calls.hideModal++;
		},
		addNotification(title, body, cls) {
			calls.addNotification.push({ title, body, cls });
		}
	};

	function E(tag, attrs, children) {
		return { tag, attrs: attrs || {}, children };
	}

	function _(str) {
		return String(str);
	}

	const oldFormat = String.prototype.format;
	function formatString(...args) {
		let idx = 0;
		return this.replace(/%[sd]/g, () => String(args[idx++]));
	}

	class CustomEvent {
		constructor(type, init) {
			this.type = type;
			this.bubbles = !!(init && init.bubbles);
		}
	}

	return {
		store,
		calls,
		events,
		getMap: () => createdMap,
		loadView() {
			const src = fs.readFileSync(VIEW_PATH, 'utf8');
			// Strip LuCI 'require ...' directives and capture helper functions for unit tests.
			const body = src.replace(/^'require [^']+';\s*$/gm, '');
			const wrapped =
				'(function(view, form, ui, E, _, CustomEvent) {\n' +
				body +
				'\n})';
			// Expose internal helpers separately via a second eval of the stripped source.
			const helpersWrapped =
				'(function(view, form, ui, E, _, CustomEvent) {\n' +
				body.replace(/\nreturn view\.extend\([\s\S]*$/, '') +
				'\nreturn { normalizeMemProfile, normalizePortDisplay, parsePortList, validatePortList, MANAGED_DEFAULTS, MEM_PROFILES, MAX_DENIED_PORTS };\n})';

			const sandbox = vm.createContext({
				formatString,
				console
			});
			vm.runInContext('String.prototype.format = formatString;', sandbox);
			const helpers = vm.runInContext(helpersWrapped, sandbox)(view, form, ui, E, _, CustomEvent);
			const viewObj = vm.runInContext(wrapped, sandbox)(view, form, ui, E, _, CustomEvent);
			return { viewObj, helpers };
		}
	};
}

function findButton(node, label) {
	if (!node)
		return null;
	if (Array.isArray(node)) {
		for (const item of node) {
			const found = findButton(item, label);
			if (found)
				return found;
		}
		return null;
	}
	if (node.tag === 'button' && node.children === label)
		return node;
	return findButton(node.children, label);
}

async function runTests() {
	// 1. Pure parser and normalization tests.
	const base = createMockLuCI({
		nss: {
			general: {
				topology: 'dsa',
				fw_logbuf: '256',
				enabled: '1',
				wifi_offload: '1',
				tcp_denied_ports: ['80', '443'],
				udp_denied_ports: '53 51820'
			}
		}
	});
	const { viewObj, helpers } = base.loadView();

	// Format helper inside vm needs String.prototype.format while running parser tests.
	const origFormat = String.prototype.format;
	String.prototype.format = function(...args) {
		let idx = 0;
		return this.replace(/%[sd]/g, () => String(args[idx++]));
	};
	try {
		assert.deepStrictEqual(Array.from(helpers.MEM_PROFILES), ['auto', '256m', '512m', '1g']);
		assert.strictEqual(helpers.MAX_DENIED_PORTS, 32);

		// mem_profile normalization
		assert.strictEqual(helpers.normalizeMemProfile(undefined), 'auto');
		assert.strictEqual(helpers.normalizeMemProfile(''), 'auto');
		assert.strictEqual(helpers.normalizeMemProfile('auto'), 'auto');
		assert.strictEqual(helpers.normalizeMemProfile('256M'), '256m');
		assert.strictEqual(helpers.normalizeMemProfile('512M'), '512m');
		assert.strictEqual(helpers.normalizeMemProfile('1G'), '1g');
		assert.strictEqual(helpers.normalizeMemProfile('128m'), 'auto');

		// display normalization (string & list & list containing spaces)
		assert.strictEqual(helpers.normalizePortDisplay(undefined), '');
		assert.strictEqual(helpers.normalizePortDisplay(''), '');
		assert.strictEqual(helpers.normalizePortDisplay('  80   443\t8443 '), '80 443 8443');
		assert.strictEqual(helpers.normalizePortDisplay(['80', '443']), '80 443');
		assert.strictEqual(helpers.normalizePortDisplay(['80 443', ' 8443 ', '']), '80 443 8443');
		assert.strictEqual(helpers.normalizePortDisplay(['80', '90-91']), '80 90-91');

		// empty / clearing
		assert.deepStrictEqual(JSON.parse(JSON.stringify(helpers.parsePortList(''))), { ports: [], duplicates: 0, error: null });
		assert.deepStrictEqual(JSON.parse(JSON.stringify(helpers.parsePortList('   \t '))), { ports: [], duplicates: 0, error: null });
		assert.strictEqual(helpers.validatePortList('general', ''), true);

		// valid ports, leading zeros, deduplication preserving order
		assert.deepStrictEqual(
			JSON.parse(JSON.stringify(helpers.parsePortList('443 080 80 00443 1 65535 53'))),
			{ ports: ['443', '80', '1', '65535', '53'], duplicates: 2, error: null }
		);
		assert.strictEqual(helpers.validatePortList('general', '443 080 80'), true);

		// 32 distinct ports + duplicates -> allowed
		const thirtyTwo = Array.from({ length: 32 }, (_, i) => String(i + 1));
		const res32 = helpers.parsePortList(thirtyTwo.concat(['1', '32']).join(' '));
		assert.strictEqual(res32.error, null);
		assert.strictEqual(res32.ports.length, 32);
		assert.strictEqual(res32.duplicates, 2);

		// 33 distinct ports -> rejected
		const thirtyThree = Array.from({ length: 33 }, (_, i) => String(i + 1)).join(' ');
		assert.match(helpers.validatePortList('general', thirtyThree), /32/);

		// ranges and invalid values -> rejected
		for (const bad of [
			'0',
			'000',
			'65536',
			'999999999999999999999',
			'80-90',
			'80:90',
			'80,443',
			'-80',
			'+80',
			'http',
			'0x50',
			'80a',
			'80.0'
		]) {
			const msg = helpers.validatePortList('general', bad);
			assert.strictEqual(typeof msg, 'string', `expected rejection for "${bad}"`);
		}

		// 2. Form wiring tests
		await viewObj.render();
		const m = base.getMap();
		assert.strictEqual(m.config, 'nss');
		assert.strictEqual(m.sections.length, 1);

		const s = m.sections[0];
		assert.strictEqual(s.section, 'general');
		assert.strictEqual(s.sectiontype, 'nss');
		assert.strictEqual(s.addremove, false);
		assert.strictEqual(s.anonymous, false);

		assert.strictEqual(s.options.enabled.default, '1');
		assert.strictEqual(s.options.enabled.rmempty, false);

		assert.strictEqual(s.options.wifi_offload.default, '0');
		assert.strictEqual(s.options.wifi_offload.rmempty, false);
		assert.strictEqual(s.options.wifi_offload.retain, true);

		assert.deepStrictEqual(
			s.options.mem_profile.values.map(v => v[0]),
			['auto', '256m', '512m', '1g']
		);
		assert.strictEqual(s.options.mem_profile.default, 'auto');
		assert.strictEqual(s.options.mem_profile.rmempty, false);

		// cfgvalue 2-arg setter + 1-arg getter for denied ports and mem_profile
		s.options.tcp_denied_ports.cfgvalue('general', ['80', '443 8443']);
		assert.strictEqual(s.options.tcp_denied_ports.cfgvalue('general'), '80 443 8443');
		s.options.mem_profile.cfgvalue('general', '512M');
		assert.strictEqual(s.options.mem_profile.cfgvalue('general'), '512m');

		// denied ports write preserves array vs string format and deduplicates
		s.options.tcp_denied_ports.write('general', '443 080 80');
		assert.deepStrictEqual(Array.from(base.store.nss.general.tcp_denied_ports), ['443', '80']);

		s.options.udp_denied_ports.write('general', '51820 53 53');
		assert.strictEqual(base.store.nss.general.udp_denied_ports, '51820 53');

		// formvalue returns normalized deduplicated string, '' when cleared
		s.options.tcp_denied_ports.setUIElement('general', '443 80 080');
		assert.strictEqual(s.options.tcp_denied_ports.formvalue('general'), '443 80');
		s.options.tcp_denied_ports.setUIElement('general', '   ');
		assert.strictEqual(s.options.tcp_denied_ports.formvalue('general'), '');

		// empty write unsets option
		s.options.tcp_denied_ports.write('general', '');
		assert.strictEqual(Object.prototype.hasOwnProperty.call(base.store.nss.general, 'tcp_denied_ports'), false);

		// synthetic restore button never touches UCI on parse/write/remove
		const setCountBefore = base.calls.set.length;
		const unsetCountBefore = base.calls.unset.length;
		await s.options._restore_defaults.parse('general');
		s.options._restore_defaults.write('general', 'x');
		s.options._restore_defaults.remove('general');
		assert.strictEqual(base.calls.set.length, setCountBefore);
		assert.strictEqual(base.calls.unset.length, unsetCountBefore);

		// 3. Restore defaults button flow (confirmation required, fills form only, keeps topology)
		s.options.enabled.setUIElement('general', '0');
		s.options.wifi_offload.setUIElement('general', '0');
		s.options.mem_profile.setUIElement('general', '256m');
		s.options.tcp_denied_ports.setUIElement('general', '80-90');
		s.options.udp_denied_ports.setUIElement('general', '53');

		const saveBefore = base.calls.save;
		const setBeforeModal = base.calls.set.length;
		const unsetBeforeModal = base.calls.unset.length;

		s.options._restore_defaults.onclick({}, 'general');
		assert.strictEqual(base.calls.showModal.length, 1);
		// Nothing changed before user confirms
		assert.strictEqual(s.options.enabled.getUIElement('general').getValue(), '0');
		assert.strictEqual(s.options.mem_profile.getUIElement('general').getValue(), '256m');

		// Cancel leaves values untouched
		const cancelBtn = findButton(base.calls.showModal[0].body, 'Cancel');
		assert.ok(cancelBtn, 'Cancel button missing');
		cancelBtn.attrs.click();
		assert.strictEqual(base.calls.hideModal, 1);
		assert.strictEqual(s.options.enabled.getUIElement('general').getValue(), '0');

		// Re-open and confirm
		s.options._restore_defaults.onclick({}, 'general');
		const confirmBtn = findButton(base.calls.showModal[1].body, 'Fill Defaults');
		assert.ok(confirmBtn, 'Fill Defaults button missing');
		confirmBtn.attrs.click();

		assert.strictEqual(s.options.enabled.getUIElement('general').getValue(), '1');
		assert.strictEqual(s.options.wifi_offload.getUIElement('general').getValue(), '1');
		assert.strictEqual(s.options.mem_profile.getUIElement('general').getValue(), 'auto');
		assert.strictEqual(s.options.tcp_denied_ports.getUIElement('general').getValue(), '');
		assert.strictEqual(s.options.udp_denied_ports.getUIElement('general').getValue(), '');

		// Triggers validation and checkDepends, waits for Save & Apply, leaves topology untouched
		assert.strictEqual(s.options.tcp_denied_ports.getUIElement('general').validationRuns, 1);
		assert.strictEqual(s.options.enabled.getUIElement('general').attrs['data-changed'], 'true');
		assert.ok(s.options.enabled.getUIElement('general').dispatched.includes('widget-change'));
		assert.ok(s.options.enabled.getUIElement('general').dispatched.includes('widget-update'));
		assert.strictEqual(base.calls.checkDepends, 1);
		assert.strictEqual(base.calls.save, saveBefore);
		assert.strictEqual(base.calls.set.length, setBeforeModal);
		assert.strictEqual(base.calls.unset.length, unsetBeforeModal);
		assert.strictEqual(base.store.nss.general.topology, 'dsa');
		assert.strictEqual(base.store.nss.general.fw_logbuf, '256');
		assert.strictEqual(base.calls.addNotification.length, 1);

		s.options.mem_profile.setUIElement('general', '256m');
		s.options.tcp_denied_ports.setUIElement('general', '80 443');
		for (const [button, expected] of [['_wired', '0'], ['_both', '1']]) {
			s.options[button].onclick({}, 'general');
			assert.strictEqual(s.options.enabled.getUIElement('general').getValue(), '1');
			assert.strictEqual(s.options.wifi_offload.getUIElement('general').getValue(), expected);
			assert.strictEqual(s.options.mem_profile.getUIElement('general').getValue(), '256m');
			assert.strictEqual(s.options.tcp_denied_ports.getUIElement('general').getValue(), '80 443');
			assert.strictEqual(base.calls.save, saveBefore);
			assert.strictEqual(base.calls.set.length, setBeforeModal);
		}

		// 4. Readonly mode blocks restore defaults dialog and mutation
		const ro = createMockLuCI({ nss: { general: { enabled: '0' } } }, { readonly: true });
		const roLoaded = ro.loadView();
		await roLoaded.viewObj.render();
		const roSec = ro.getMap().sections[0];
		roSec.options.enabled.setUIElement('general', '0');
		roSec.options._restore_defaults.onclick({}, 'general');
		roSec.options._both.onclick({}, 'general');
		assert.strictEqual(ro.calls.showModal.length, 0);
		assert.strictEqual(roSec.options.enabled.getUIElement('general').getValue(), '0');

		console.log('settings.test.js: PASS');
	} finally {
		String.prototype.format = origFormat;
	}
}

runTests().catch((err) => {
	console.error(err);
	process.exit(1);
});
