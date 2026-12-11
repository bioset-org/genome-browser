#!/usr/bin/env python3
"""Stage/activate/rollback application-only static releases. Never changes Apache.

Requires only Python 3.10+ standard library on Linux. All writes stay under
--root (default /srv/kmeromics-explorer); scientific packages remain external.
"""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import tempfile
import zipfile


def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as source:
        for block in iter(lambda: source.read(1024*1024), b''):
            h.update(block)
    return h.hexdigest()


def version_name(value):
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,79}', value):
        raise ValueError('Invalid release name')
    return value


def verify(directory):
    checks = {}
    for line in (directory/'SHA256SUMS').read_text().splitlines():
        checksum, name = line.split('  ', 1)
        relative = PurePosixPath(name)
        if (not re.fullmatch('[0-9a-f]{64}', checksum) or relative.is_absolute()
                or '..' in relative.parts or name in checks):
            raise ValueError('Invalid checksum entry')
        checks[name] = checksum
    files = {str(p.relative_to(directory)) for p in directory.rglob('*') if p.is_file()}
    if files != set(checks) | {'SHA256SUMS'}:
        raise ValueError('Unlisted or missing release files')
    for name, checksum in checks.items():
        path = directory/name
        if path.is_symlink() or digest(path) != checksum:
            raise ValueError('Release checksum mismatch: '+name)
    metadata = json.loads((directory/'VERSION.json').read_text())
    if metadata.get('application') != 'Kmeromics Explorer' or metadata.get('contains_scientific_data') is not False:
        raise ValueError('Not an application-only Explorer release')
    if metadata.get('source_dirty'):
        raise ValueError('Release must originate from a clean source checkout')
    for required in ['explorer/index.html', 'explorer/build/map.html',
                     'explorer/build/worker-bundle.js', 'browser/index.html',
                     'deployment/apache-explorer.conf', 'deployment/release.py']:
        if not (directory/required).is_file():
            raise ValueError('Required asset missing: '+required)
    return metadata


def target(root, link):
    path = root/link
    if not path.is_symlink():
        if path.exists():
            raise ValueError(link+' must be a managed symbolic link, not a directory')
        return None
    raw = os.readlink(path)
    resolved = (root/raw).resolve()
    if resolved.parent != (root/'releases').resolve() or not resolved.is_dir():
        raise ValueError('Unexpected '+link+' symlink target')
    return raw


def switch(root, name):
    release = root/'releases'/version_name(name)
    if release.is_symlink():
        raise ValueError('A release directory cannot be a symlink')
    metadata = verify(release)
    previous = target(root, 'current')
    new = 'releases/'+name
    if previous == new:
        return metadata
    def replace(link, value):
        # The lock serializes our own operations; never replace an unexpected path.
        target(root, link)
        temporary = root/(link+'.next')
        if temporary.exists() or temporary.is_symlink():
            raise ValueError('Stale '+str(temporary)+'; inspect before continuing')
        temporary.symlink_to(value)
        os.replace(temporary, root/link)
    if previous:
        replace('previous', previous)
    replace('current', new)
    return metadata


def stage(root, args):
    version = version_name(args.version)
    archive = Path(args.archive).resolve()
    if not re.fullmatch('[0-9a-f]{64}', args.sha256) or digest(archive) != args.sha256:
        raise ValueError('Archive SHA-256 mismatch')
    releases = root/'releases'
    if not releases.exists():
        releases.mkdir(mode=0o755)
        releases.chmod(0o755)
    destination = releases/version
    if destination.exists() or destination.is_symlink():
        raise ValueError('Release already exists; never overwrite a release')
    staging = Path(tempfile.mkdtemp(prefix='.staging-', dir=releases))
    try:
        with zipfile.ZipFile(archive) as z:
            if len(z.infolist()) > 2000 or sum(i.file_size for i in z.infolist()) > 64*1024*1024:
                raise ValueError('Archive exceeds application-only release bounds')
            seen = set()
            for entry in z.infolist():
                path = PurePosixPath(entry.filename)
                mode = entry.external_attr >> 16
                if (path.is_absolute() or '..' in path.parts or '\\' in entry.filename
                        or not path.parts or path.parts[0] != 'kmeromics-explorer'
                        or stat.S_ISLNK(mode)):
                    raise ValueError('Unsafe archive member')
                relative = Path(*path.parts[1:])
                if entry.is_dir():
                    continue
                if not relative.parts or str(relative) in seen:
                    raise ValueError('Duplicate or invalid archive path')
                seen.add(str(relative))
                output = staging/relative
                output.parent.mkdir(parents=True, exist_ok=True)
                with z.open(entry) as source, output.open('xb') as out:
                    shutil.copyfileobj(source, out, 1024*1024)
                output.chmod(0o644)
        metadata = verify(staging)
        if args.expect_commit and metadata['source_commit'] != args.expect_commit:
            raise ValueError('Unexpected source commit')
        for directory in [staging, *[p for p in staging.rglob('*') if p.is_dir()]]:
            directory.chmod(0o755)
        staging.rename(destination)
        return metadata
    finally:
        if staging.exists():
            shutil.rmtree(staging)  # Only our unique unpublished staging directory.


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=Path('/srv/kmeromics-explorer'))
    sub = parser.add_subparsers(dest='action', required=True)
    install = sub.add_parser('stage')
    install.add_argument('--archive', required=True)
    install.add_argument('--sha256', required=True)
    install.add_argument('--version', required=True)
    install.add_argument('--expect-commit')
    activate = sub.add_parser('activate')
    activate.add_argument('version')
    sub.add_parser('rollback')
    sub.add_parser('status')
    args = parser.parse_args()
    root = args.root.resolve()
    if not root.exists():
        root.mkdir(parents=True, mode=0o755)
        root.chmod(0o755)
    with (root/'.release.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        metadata = None
        if args.action == 'stage':
            metadata = stage(root, args)
        elif args.action == 'activate':
            metadata = switch(root, args.version)
        elif args.action == 'rollback':
            previous = target(root, 'previous')
            if not previous:
                raise ValueError('No previous release: nothing to roll back to')
            metadata = switch(root, Path(previous).name)
        print(json.dumps(dict(action=args.action, current=target(root, 'current'),
                              previous=target(root, 'previous'), metadata=metadata), indent=2))


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, KeyError, zipfile.BadZipFile) as error:
        raise SystemExit(str(error))
