#!/usr/bin/env python3
"""Exercise the shipped recorder with a synthetic procfs, iw and procd."""
import json
import os
import subprocess
import tempfile
from pathlib import Path

app = Path(__file__).resolve().parents[1]
script = (app / 'root/usr/libexec/nss-history').read_text()
service = app / 'root/etc/init.d/nss-history'
assert service.stat().st_mode & 0o111
assert 'START=' not in service.read_text()
assert 'procd_set_param command /usr/libexec/nss-history run' in service.read_text()
with tempfile.TemporaryDirectory() as td:
    root = Path(td)
    busybox = Path(subprocess.check_output(['which', 'busybox'], text=True).strip())
    for cmd in ['awk', 'date', 'cat', 'tail', 'touch', 'mv', 'rm', 'mkdir', 'timeout']:
        (root / cmd).symlink_to(busybox)
    env = dict(os.environ, PATH=td, TEST_ROOT=td)

    def file(name, text, executable=False):
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        if executable:
            path.chmod(0o755)
        return path

    file('etc/init.d/nss-history', '''#!/bin/sh
case "$1" in
 start) touch "$TEST_ROOT/running" ;;
 stop) rm -f "$TEST_ROOT/running" ;;
 running) [ -e "$TEST_ROOT/running" ] ;;
 *) exit 2 ;;
esac
''', True)
    file('iw', '''#!/bin/sh
[ "$1 $2 $3 $4" = "dev privateSSID station dump" ] || exit 1
cat "$TEST_ROOT/stations"
[ ! -e "$TEST_ROOT/broken" ]
''', True)
    script = script.replace('sleep 10', 'rm -f enabled')
    file('proc/uptime', '1200.45 2100.45\n')
    file('proc/meminfo', 'MemAvailable: 49780 kB\nSlab: 8990 kB\n')
    file('proc/vmstat', 'oom_kill 0\n')
    file('sys/module/ath11k/parameters/nss_offload', '0\n')
    file('sys/class/net/privateSSID/ifindex', '19\n')
    (root / 'sys/class/net/privateSSID/phy80211').mkdir()
    n2h = file('sys/kernel/debug/qca-nss-drv/stats/n2h',
               'n2h_payload_free_count = 5\nn2h_payload_free_count = 4\n'
               'n2h_payload_alloc_fails = 0\nn2h_pbuf_def_free_count = 712\n')
    stations = file('stations', '''Station aa:bb:cc:dd:ee:ff (on privateSSID)
 rx packets: 40
 tx packets: 60
 tx retries: 0
 tx failed: 1
 mesh plink: ESTAB
 authorized: yes
 connected time: 92 seconds
 secret: NEVER-EXPORT 192.168.9.8
Station 11:22:33:44:55:66 (on privateSSID)
 rx packets: 4
 tx packets: 6
 tx retries: 3
 tx failed: 0
 mesh plink: ESTAB
 authorized: yes
 connected time: 38 seconds
''')
    for prefix in ['/sys/', '/proc/', '/var/run/', '/etc/init.d/']:
        script = script.replace(prefix, td + prefix)
    directory = root / 'var/run/nss-history'

    def run(*args, ok=True, code=script):
        p = subprocess.run([busybox, 'ash', '-c', code, 'test', *args],
                           text=True, capture_output=True, timeout=15, env=env)
        assert (p.returncode == 0) == ok, (args, p.returncode, p.stdout, p.stderr)
        return p.stdout.strip()

    assert json.loads(run('status')) == {'running': False, 'samples': 0, 'event': False}
    for args in [(), ('recent',), ('event',), ('clear', 'more'), ('../file',), ('mark',)]:
        run(*args, ok=False)
    assert not directory.exists()
    run('start')
    assert json.loads(run('status'))['running']
    run('clear', ok=False)
    run('run')
    assert directory.stat().st_mode & 0o777 == 0o700
    recent = directory / 'recent'
    assert recent.stat().st_mode & 0o777 == 0o600
    row = recent.read_text().split()
    assert row[1:] == '1200 49780 8990 0 0 9 0 712 19:2,2,2,44,66,3,1,38'.split(), row
    for value in ('privateSSID', 'NEVER', '192.168', 'aa:bb', '11:22'):
        assert value not in run('recent')
    # Drop an established peer, freeze after 12 more samples, then wrap twice.
    before = recent.read_text().strip()
    recent.write_text((before + '\n') * 12)
    stations.write_text('')
    run('start')
    run('run')
    assert '# trigger=mesh' in run('event'), run('recent')
    lib = script.split('\ncase "$1" in\n')[0]
    run('test', code=lib + '''
cd "$dir" || exit 1
post=12
i=0
sample() { printf '%s 1300 40960 8000 0 0 8 0 700 19:0,-,0,-,-,-,-,-\\n' "$i"; }
while [ "$i" -lt 251 ]; do record || exit 1; i=$((i + 1)); done
''')
    rows = recent.read_text().splitlines()
    assert len(rows) == 120 and rows[0].startswith('131 ') and rows[-1].startswith('250 ')
    event = (directory / 'event').read_text().splitlines()
    assert len(event) == 26 and event[12] == '# trigger=mesh' and event[-1].startswith('11 ')
    assert json.loads(run('status')) == {'running': True, 'samples': 120, 'event': True}
    file('proc/vmstat', 'oom_kill 1\n')
    file('broken', '')
    n2h.unlink()
    run('start')
    run('run')
    assert '# trigger=oom' in run('event')
    assert run('recent').endswith(' 1 0 - - - 19:?')
    run('mark')
    run('start')
    run('run')
    assert '# trigger=manual' in run('event')
    run('stop')
    assert not json.loads(run('status'))['running']
    assert run('recent') and run('event')
    run('clear')
    assert not list(directory.iterdir())
    print('PASS: BusyBox sampler, no identifiers, window rollover, access, OOM, mesh, manual, stop and erase')
