#!/usr/bin/env python3
"""Exercise the real service and debugfs helper on a synthetic filesystem."""
import json
import subprocess
import tempfile
from pathlib import Path

app = Path(__file__).resolve().parents[1]
tools = app.parent / 'nss-tools' / 'files'
share = app / 'root/usr/share'
menu = json.loads((share / 'luci/menu.d/luci-app-nss.json').read_text())
acl = json.loads((share / 'rpcd/acl.d/luci-app-nss.json').read_text())
network = 'admin/network/nss/'
for page in ('settings', 'diagnostics', 'status'):
    entry = menu[network + page]
    assert entry['action']['path'] == 'nss/' + page
    assert (app / ('htdocs/luci-static/resources/view/nss/' + page + '.js')).is_file()
    assert all(group in acl for group in entry['depends']['acl'])
assert menu['admin/status/nss']['action'] == menu[network + 'status']['action']
assert not acl['luci-app-nss'].get('write')
assert acl['luci-app-nss']['read']['file']['/usr/libexec/nss-metrics'] == ['exec']
assert menu[network + 'diagnostics']['depends']['acl'] == ['luci-app-nss-diagnostics']
assert menu[network + 'settings']['depends']['acl'] == ['luci-app-nss-settings']
assert acl['luci-app-nss-settings']['write'] == {'uci': ['nss']}
diag = acl['luci-app-nss-diagnostics']
assert diag['write'] == {'file': {
    '/usr/libexec/nss-flush': ['exec'],
    **{'/usr/libexec/nss-history ' + cmd: ['exec'] for cmd in ('start', 'stop', 'mark', 'clear')},
}}
assert diag['read']['file'] == {
    **{'/usr/libexec/nss-history ' + cmd: ['exec'] for cmd in ('status', 'recent', 'event')},
    '/usr/libexec/nss-report nss': ['exec'],
    '/usr/libexec/nss-report mesh': ['exec'],
}
for name in ('nss-flush', 'nss-history', 'nss-report', 'nss-metrics'):
    assert (app / 'root/usr/libexec' / name).stat().st_mode & 0o111

with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    flush = root / 'defunct_all'
    path = '/sys/kernel/debug/ecm/ecm_db/defunct_all'
    helper = (app / 'root/usr/libexec/nss-flush').read_text().replace(path, str(flush))
    service = (tools / 'nss-dwmac.init').read_text()
    functions = (tools / 'functions.sh').read_text()
    service = service[service.index('service_triggers()'):service.index('stop_service()')]
    service = service.replace('. /lib/nss/functions.sh', functions)
    service = service.replace('/proc/sys/net/ecm/', tmp + '/').replace(path, str(flush))

    def run(script, *args):
        return subprocess.run(['busybox', 'sh', '-c', script, 'test', *args],
                              text=True, capture_output=True)

    assert run(helper).returncode != 0 and not flush.exists()
    flush.touch()
    assert run(helper, 'extra').returncode != 0 and not flush.read_text()
    assert run(helper).returncode == 0 and flush.read_text() == '1\n'
    flush.write_text('')

    trigger = run(service + '\nprocd_add_reload_trigger() { echo "$@"; }\nservice_triggers')
    assert trigger.returncode == 0 and trigger.stdout.strip() == 'nss'
    reload = service + r"""
uci() {
    case "$3" in
        nss.general.tcp_denied_ports) echo "$tcp" ;;
        nss.general.udp_denied_ports) echo "$udp" ;;
        *) exit 1 ;;
    esac
}
tcp="$1"
udp="$2"
reload_service
"""
    assert 'ECM is not loaded' in run(reload).stdout and not flush.read_text()
    tcp = root / 'tcp_denied_ports'
    udp = root / 'udp_denied_ports'
    tcp.write_text('443')
    udp.write_text('53')
    assert run(reload, '443 0443', '53').returncode == 0
    assert tcp.read_text() == '443' and udp.read_text() == '53' and not flush.read_text()
    assert run(reload, '443 80', '').returncode == 0
    assert tcp.read_text() == 'add 80' and udp.read_text() == 'del 53'
    assert flush.read_text() == '1\n'
print('PASS: NSS menus, permissions, flush guard, service trigger and port reload')
