#!/usr/bin/env python3
"""Optional real Chromium UI checks for direct file, ZIP, folder and static HTTP.

Run on a workstation that permits browser processes and loopback listeners.
This is developer tooling, not an application/runtime dependency.
"""
import argparse
import functools
import importlib.util
import json
import shutil
import tempfile
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
def module(name,relative):
    spec=importlib.util.spec_from_file_location(name,ROOT/relative);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m


def smoke(page):
    page.wait_for_function("document.querySelector('#version').textContent === 'synthetic-1'")
    page.wait_for_function("document.querySelector('.status-line').textContent.includes('visible records')")
    assert 'SYNTHETIC' in page.locator('#notice').inner_text()
    page.get_by_label('Start coordinate',exact=True).fill('65520')
    page.get_by_label('End coordinate',exact=True).fill('65630')
    page.get_by_role('button',name='Go',exact=True).click()
    page.wait_for_function('Kmeromics.state.active.loaded?.a === 65520')
    assert page.evaluate("Kmeromics.state.active.rows.some(r=>r.label==='boundary')")
    assert page.evaluate("Kmeromics.state.active.rows.filter(r=>r.role==='gap').length") == 1
    page.get_by_label('Exact identifier search',exact=True).fill('TEST_ATH_1_0')
    page.get_by_role('button',name='Find',exact=True).click()
    page.get_by_role('button',name='TEST_ATH_1_0 · ATH chr1:1,000–4,000',exact=True).click()
    page.wait_for_function('Kmeromics.state.active.loaded?.a === 900')
    page.get_by_label('Compare genomes',exact=True).check()
    page.wait_for_function('Kmeromics.state.panels.length === 2 && Kmeromics.state.panels[1].loaded')
    assert page.locator('.genome-panel').count()==2
    assert page.evaluate('Kmeromics.state.panels[1].sp')=='ALY'
    page.get_by_label('Compare genomes',exact=True).uncheck()
    page.locator('#export-format').select_option('bed')
    with page.expect_download() as download:page.get_by_role('button',name='Export active view',exact=True).click()
    content=Path(download.value.path()).read_text()
    assert 'coordinates=0-based-half-open' in content and 'dataset_version=synthetic-1' in content
    page.set_viewport_size(dict(width=640,height=900))
    assert page.locator('.workspace').is_visible()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+2')
    page.set_viewport_size(dict(width=1440,height=1000))


def main():
    p=argparse.ArgumentParser();p.add_argument('--chromium',help='Optional system Chromium executable');a=p.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        directory=Path(tmp);module('demo','builder/demo.py').generate(directory/'inputs');b=module('builder','builder/build.py')
        b.build(directory/'inputs/config.json',directory/'data');b.package(directory/'data',directory/'release.zip')
        shutil.copytree(ROOT/'browser',directory/'browser',ignore=shutil.ignore_patterns('data'))
        shutil.copytree(directory/'data',directory/'browser/data')
        handler=functools.partial(SimpleHTTPRequestHandler,directory=str(directory/'browser'))
        with ThreadingHTTPServer(('127.0.0.1',0),handler) as server,sync_playwright() as pw:
            thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
            browser=pw.chromium.launch(headless=True,executable_path=a.chromium)
            errors=[]
            try:
                page=browser.new_page(viewport=dict(width=1440,height=1000),accept_downloads=True)
                page.on('pageerror',lambda error:errors.append(str(error)))
                page.goto((directory/'browser/index.html').as_uri())
                page.locator('#zip').set_input_files(str(directory/'release.zip'));smoke(page)
                page.reload();page.locator('#folder').set_input_files(str(directory/'data'));smoke(page)
                page.goto(f'http://127.0.0.1:{server.server_port}/');smoke(page)
                assert not errors,errors
                print(json.dumps(dict(passed=True,modes=['file ZIP','file folder','static HTTP'],console_errors=errors)))
            finally:browser.close();server.shutdown()

if __name__=='__main__':main()
