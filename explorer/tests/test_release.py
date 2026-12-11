"""Application-only staging safety and real update/rollback lifecycle."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[2]
TOOL = ROOT/'explorer/deploy/release.py'
spec = importlib.util.spec_from_file_location('explorer_release', TOOL)
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)


def archive(directory, version, corrupt=False, unsafe=False):
    files = {p:b'fixture' for p in ['explorer/index.html', 'explorer/build/map.html',
             'explorer/build/worker-bundle.js', 'browser/index.html',
             'deployment/apache-explorer.conf', 'deployment/release.py']}
    files['VERSION.json'] = json.dumps(dict(application='Kmeromics Explorer',
        source_commit=version*40, source_dirty=False, contains_scientific_data=False)).encode()
    checks = ''.join(hashlib.sha256(data).hexdigest()+'  '+name+'\n' for name,data in files.items())
    if corrupt:
        files['browser/index.html'] = b'tampered'
    if unsafe:
        files['../escape'] = b'no'
    files['SHA256SUMS'] = checks.encode()
    path = directory/(version+str(corrupt)+str(unsafe)+'.zip')
    with zipfile.ZipFile(path,'w') as z:
        for name,data in files.items():
            z.writestr('kmeromics-explorer/'+name,data)
    return path,release.digest(path)


class ReleaseLifecycle(unittest.TestCase):
    def test_stage_activate_update_rollback_and_permissions(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp);root = base/'site'
            def run(*args):
                return json.loads(subprocess.check_output([sys.executable,str(TOOL),'--root',str(root),*args],text=True,preexec_fn=lambda:os.umask(0o077)))
            one,sha = archive(base,'a')
            staged = run('stage','--archive',str(one),'--sha256',sha,'--version','first','--expect-commit','a'*40)
            self.assertIsNone(staged['current'])
            self.assertEqual(root.stat().st_mode&0o777,0o755)
            self.assertEqual((root/'releases').stat().st_mode&0o777,0o755)
            self.assertEqual((root/'releases/first/browser/index.html').stat().st_mode&0o777,0o644)
            self.assertEqual((root/'releases/first').stat().st_mode&0o777,0o755)
            self.assertEqual(run('activate','first')['current'],'releases/first')
            two,sha = archive(base,'b')
            run('stage','--archive',str(two),'--sha256',sha,'--version','second')
            updated = run('activate','second')
            self.assertEqual(updated['previous'],'releases/first')
            rolled = run('rollback')
            self.assertEqual(rolled['current'],'releases/first')
            self.assertEqual(rolled['previous'],'releases/second')
            self.assertEqual(run('activate','first')['previous'],'releases/second')
            self.assertTrue((root/'releases/second').is_dir())
            self.assertFalse(list(root.glob('*.next')))

    def test_rejected_archives_never_publish_or_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)/'site';root.mkdir()
            from argparse import Namespace
            for options in [dict(corrupt=True),dict(unsafe=True)]:
                path,sha = archive(Path(tmp),'a',**options)
                with self.assertRaises(ValueError):
                    release.stage(root,Namespace(archive=path,sha256=sha,version='bad',expect_commit=None))
                self.assertEqual(list((root/'releases').iterdir()),[])
            path,sha = archive(Path(tmp),'c')
            args = Namespace(archive=path,sha256=sha,version='good',expect_commit='wrong')
            with self.assertRaisesRegex(ValueError,'commit'):
                release.stage(root,args)
            args.expect_commit = None
            release.stage(root,args)
            with self.assertRaisesRegex(ValueError,'already exists'):
                release.stage(root,args)
            args.sha256 = '0'*64
            with self.assertRaisesRegex(ValueError,'SHA-256'):
                release.stage(root,args)
            self.assertEqual(list((root/'releases').iterdir()),[root/'releases/good'])
            outside = Path(tmp)/'outside';outside.mkdir();(root/'current').symlink_to(outside)
            with self.assertRaisesRegex(ValueError,'symlink target'):
                release.switch(root,'good')
            self.assertEqual(list(outside.iterdir()),[])


if __name__ == '__main__':
    unittest.main()
