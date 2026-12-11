#!/usr/bin/env python3
"""Opt-in isolated Apache + Chromium smoke check; never edits system Apache."""
import argparse
import grp
import json
import os
from pathlib import Path
import pwd
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apache', default='/usr/sbin/apache2')
    parser.add_argument('--modules', default='/usr/lib/apache2/modules')
    parser.add_argument('--library-path')
    parser.add_argument('--archive', required=True, type=Path)
    parser.add_argument('--report', required=True, type=Path)
    args = parser.parse_args()
    tool = ROOT/'explorer/deploy/release.py'
    env = dict(os.environ)
    if args.library_path:
        env['LD_LIBRARY_PATH'] = args.library_path
    with tempfile.TemporaryDirectory(prefix='explorer-apache-smoke-') as temp:
        root = Path(temp);site = root/'application';old = root/'old-browser';old.mkdir()
        sentinel = b'UNCHANGED ORIGINAL GENOME BROWSER TEST FIXTURE\n'
        (old/'index.html').write_bytes(sentinel)
        import hashlib
        checksum = hashlib.sha256(args.archive.read_bytes()).hexdigest()
        def release(*commands):
            return json.loads(subprocess.check_output([sys.executable,str(tool),'--root',str(site),*commands],text=True))
        staged = release('stage','--archive',str(args.archive),'--sha256',checksum,'--version','first')
        release('activate','first')
        include = site/'releases/first/deployment/apache-explorer.conf'
        configuration = include.read_text().replace('/srv/kmeromics-explorer',str(site))
        (root/'explorer.conf').write_text(configuration)
        with socket.socket() as s:
            s.bind(('127.0.0.1',0));port = s.getsockname()[1]
        lines = [f'ServerRoot "{root}"',f'DefaultRuntimeDir "{root}"',f'PidFile "{root}/apache.pid"',
                 f'Listen 127.0.0.1:{port}', 'ServerName gmap.bioset.org',
                 f'User {pwd.getpwuid(os.getuid()).pw_name}',f'Group {grp.getgrgid(os.getgid()).gr_name}',
                 f'ErrorLog "{root}/error.log"', 'TypesConfig /etc/mime.types']
        for name in ['mpm_event','authz_core','alias','dir','mime','headers']:
            lines.append(f'LoadModule {name}_module "{args.modules}/mod_{name}.so"')
        lines.extend([f'<VirtualHost 127.0.0.1:{port}>','ServerName gmap.bioset.org',
            f'DocumentRoot "{old}"',f'<Directory "{old}">','Require all granted','</Directory>',
            f'Include "{root}/explorer.conf"','</VirtualHost>'])
        conf = root/'httpd.conf';conf.write_text('\n'.join(lines)+'\n')
        subprocess.run([args.apache,'-f',str(conf),'-t'],env=env,check=True,capture_output=True)
        server = subprocess.Popen([args.apache,'-f',str(conf),'-DFOREGROUND'],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
        try:
            base = f'http://127.0.0.1:{port}'
            for _ in range(100):
                try:
                    with urllib.request.urlopen(base+'/',timeout=.5) as response:
                        assert response.read()==sentinel
                    break
                except OSError:
                    if server.poll() is not None:
                        raise RuntimeError(server.stderr.read().decode())
                    time.sleep(.05)
            else:
                raise RuntimeError('Isolated Apache did not start')
            with urllib.request.urlopen(base+'/explorer/') as response:
                assert response.geturl()==base+'/explorer/explorer/index.html'
                assert b'Kmeromics Explorer' in response.read()
            for asset in ['explorer/js/app.js','explorer/build/worker-bundle.js','explorer/build/map.html','browser/js/profiles.js']:
                with urllib.request.urlopen(base+'/explorer/'+asset) as response:
                    assert response.status==200
                    assert 'no-cache' in response.headers['Cache-Control']
                    if asset.endswith('.js'):
                        assert 'javascript' in response.headers['Content-Type']
            request = urllib.request.Request(base+'/explorer/explorer/js/app.js',headers={'Range':'bytes=0-99'})
            with urllib.request.urlopen(request) as response:
                assert response.status==206 and len(response.read())==100
            with sync_playwright() as pw:
                browser = pw.chromium.launch(headless=True,executable_path=pw.chromium.executable_path,args=['--no-sandbox'])
                page = browser.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
                page.goto(base+'/explorer/');page.locator('#load-example').click()
                page.wait_for_function('KmeromicsExplorer.state.context != null')
                page.get_by_role('button',name='K-mer Statistics',exact=True).click()
                page.get_by_role('button',name='Calculate full spectrum',exact=True).click()
                page.wait_for_function("document.querySelector('#context-state').textContent.startsWith('Completed')")
                page.get_by_role('button',name='Genome Map',exact=True).click()
                page.frame_locator('iframe.map-frame').locator('#panels canvas.plot').wait_for()
                assert not errors,errors
                browser_version=browser.version;browser.close()
            release('stage','--archive',str(args.archive),'--sha256',checksum,'--version','second')
            assert release('activate','second')['previous']=='releases/first'
            assert release('rollback')['current']=='releases/first'
            with urllib.request.urlopen(base+'/') as response:
                assert response.read()==sentinel
            with urllib.request.urlopen(base+'/explorer/VERSION.json') as response:
                assert json.load(response)['source_commit']==staged['metadata']['source_commit']
            result=dict(passed=True,synthetic_only=True,production_contacted=False,apache=subprocess.check_output([args.apache,'-v'],env=env,text=True).splitlines()[0],browser=browser_version,source_commit=staged['metadata']['source_commit'],checks=['configtest','isolated_prefix_redirect','original_root_unchanged','static_mime','cache_revalidation','http_range','wasm_synthetic_spectrum','auxiliary_map','stage_update_rollback'],archive_sha256=checksum)
            args.report.parent.mkdir(parents=True,exist_ok=True);args.report.write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result,indent=2))
        finally:
            server.terminate()
            try:
                server.wait(timeout=10)
            except subprocess.TimeoutExpired:
                server.kill();server.wait()

if __name__ == '__main__':
    main()
