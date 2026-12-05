#!/usr/bin/env python3
"""Bounded containers of unchanged, independently compressed profile tiles."""
import gzip
import json
from pathlib import Path
import shutil
import time

PART_BYTES=1024*1024
FORMAT='indexed-gzip-v1'


class Writer:
    """Append compressed tiles directly, with at most one tile buffer in RAM."""
    def __init__(self,root,part_bytes=PART_BYTES,directory="profiles/containers",guard=None):
        self.root=Path(root);self.directory=directory;self.guard=guard
        if not 0<part_bytes<=PART_BYTES:raise ValueError('Invalid profile part limit')
        self.descriptor=dict(format=FORMAT,max_part_bytes=part_bytes,parts=[],series={})
        self.count=0;self.total=0

    def append(self,data):
        d=self.descriptor
        if len(data)>d['max_part_bytes']:raise ValueError('Compressed member exceeds container limit')
        if self.guard:self.guard.check(len(data))
        new=not d['parts'] or d['parts'][-1]['size']+len(data)>d['max_part_bytes']
        if new:d['parts'].append(dict(path=f'{self.directory}/{len(d["parts"]):06d}.bin',size=0))
        part=d['parts'][-1];offset=part['size'];path=self.root/part['path'];path.parent.mkdir(parents=True,exist_ok=True)
        with path.open('xb' if new else 'ab') as f:f.write(data)
        part['size']+=len(data);self.count+=1;self.total+=len(data)
        return [len(d['parts'])-1,offset,len(data)]

    def add(self,sid,sp,ch,w,tile,data):
        self.descriptor['series'].setdefault(f'{sid}/{sp}/{ch}/{w}',[]).append([tile,*self.append(data)])

    def finish(self,manifest):
        for entries in self.descriptor['series'].values():entries.sort()
        manifest['profile_storage']=self.descriptor
        return dict(tiles=self.count,containers=len(self.descriptor['parts']),compressed_bytes=self.total)


def pack(root,manifest,part_bytes=PART_BYTES):
    """Pack tile gzip members without decompressing or recompressing them."""
    root=Path(root)
    if manifest.get('profile_storage'):raise ValueError('Profiles are already packed')
    writer=Writer(root,part_bytes)
    # A lexical, streaming directory walk avoids holding all tile paths in RAM.
    def files(directory):
        for p in sorted(directory.iterdir()):
            if p.is_dir():yield from files(p)
            elif p.name.endswith('.bin.gz'):yield p
    for path in files(root/'profiles'):
        sid,sp,ch,w,name=path.relative_to(root/'profiles').parts
        writer.add(sid,sp,ch,w,int(name.removesuffix('.bin.gz')),path.read_bytes())
        # The caller operates only on staging or a new output copy.
        path.unlink()
    for path in sorted((root/'profiles').rglob('*'),key=lambda p:len(p.parts),reverse=True):
        if path.is_dir() and not any(path.iterdir()):path.rmdir()
    return writer.finish(manifest)


def compressed(root,manifest,sid,sp,ch,w,tile):
    storage=manifest.get('profile_storage')
    if not storage:return (Path(root)/f'profiles/{sid}/{sp}/{ch}/{w}/{tile}.bin.gz').read_bytes()
    if storage['format']!=FORMAT:raise ValueError('Unsupported profile container format')
    entries=storage['series'].get(f'{sid}/{sp}/{ch}/{w}',[])
    entry=next((e for e in entries if e[0]==tile),None)
    if entry is None:raise FileNotFoundError('Profile tile is absent')
    _,part,offset,size=entry;descriptor=storage['parts'][part]
    if offset<0 or size<=0 or offset+size>descriptor['size']:raise ValueError('Profile slice out of bounds')
    with (Path(root)/descriptor['path']).open('rb') as f:f.seek(offset);data=f.read(size)
    if len(data)!=size:raise ValueError('Truncated profile container')
    return data


def validate_index(root,manifest):
    """Check exact, disjoint container occupancy and numeric tile headers."""
    import struct
    storage=manifest.get('profile_storage')
    if not storage:return
    if storage['format']!=FORMAT:raise ValueError('Unsupported profile container format')
    spans=[[] for _ in storage['parts']]
    for key,entries in storage['series'].items():
        sid,sp,ch,w=key.split('/');seen=set();previous=-1
        for tile,part,offset,size in entries:
            if tile in seen or tile<=previous:raise ValueError('Unsorted/duplicate/negative profile tile')
            previous=tile
            seen.add(tile)
            if part<0 or part>=len(spans):raise ValueError('Invalid profile part')
            spans[part].append((offset,size))
            raw=gzip.decompress(compressed(root,manifest,sid,sp,ch,w,tile))
            n,window=struct.unpack_from('<II',raw)
            if not 0<n<=256 or window!=int(w) or len(raw)!=8+n*(9 if sid=='gc' else 17):raise ValueError('Invalid packed profile shape')
        if sid!='gc' and set(manifest['profiles'][sid][sp][ch][w])!=seen:raise ValueError('Profile tile index differs from manifest')
    for sid,species in manifest['profiles'].items():
        for sp,chroms in species.items():
            for ch,resolutions in chroms.items():
                for w,tiles in resolutions.items():
                    if tiles and f'{sid}/{sp}/{ch}/{w}' not in storage['series']:raise ValueError('Missing profile series')
    for part,intervals in zip(storage['parts'],spans):
        end=0
        for offset,size in sorted(intervals):
            if offset!=end:raise ValueError('Profile container overlap or unused bytes')
            end+=size
        if end!=part['size'] or end>storage['max_part_bytes'] or (Path(root)/part['path']).stat().st_size!=end:raise ValueError('Profile container size mismatch')


def repack(source,output,report):
    """Copy a validated map; leave its scientific records and source untouched."""
    import importlib.util
    spec=importlib.util.spec_from_file_location('repack_compact',Path(__file__).with_name('compact.py'))
    compact=importlib.util.module_from_spec(spec);spec.loader.exec_module(compact)
    source=Path(source).resolve();output=Path(output).resolve();report=Path(report).resolve()
    if report.exists():raise ValueError('Report output exists; choose a new filename')
    if output.exists() or output.is_relative_to(source) or source.is_relative_to(output):raise ValueError('Use a new, separate output directory')
    if report.is_relative_to(output) or report.is_relative_to(source):raise ValueError('Keep the report outside both maps')
    manifest=json.loads((source/'manifest.json').read_text())
    if manifest.get('schema_version')!='2.0.0' or manifest.get('profile_storage'):raise ValueError('Expected an unpacked schema 2.0.0 map')
    started=time.monotonic();before=compact.storage_breakdown(source)
    # Verify existing file checksums before making a new release copy.
    expected=set()
    for line in (source/'SHA256SUMS').read_text().splitlines():
        sha,name=line.split('  ',1);p=source/name;expected.add(name)
        if not p.resolve().is_relative_to(source) or compact.base.digest(p)!=sha:raise ValueError('Source checksum mismatch '+name)
    if expected!={p.relative_to(source).as_posix() for p in source.rglob('*') if p.is_file() and p.name!='SHA256SUMS'}:raise ValueError('Source file inventory differs from checksums')
    shutil.copytree(source,output)
    try:
        packed=pack(output,manifest);validate_index(output,manifest)
        # Every compressed tile is preserved byte for byte, including GC tiles.
        for key,entries in manifest['profile_storage']['series'].items():
            sid,sp,ch,w=key.split('/')
            for tile,*_ in entries:
                if compressed(output,manifest,sid,sp,ch,w,tile)!=(source/f'profiles/{key}/{tile}.bin.gz').read_bytes():raise ValueError('Tile bytes changed')
        compact.write(output/'manifest.json',manifest)
        # Previous validation references the old manifest; require fresh validation.
        (output/'validation.json').unlink(missing_ok=True)
        with (output/'SHA256SUMS').open('w') as f:
            for p in sorted(output.rglob('*')):
                if p.is_file() and p.name!='SHA256SUMS':f.write(f'{compact.base.digest(p)}  {p.relative_to(output).as_posix()}\n')
        result=dict(operation='lossless profile repack; not a full-build measurement authorization',before=before,after=compact.storage_breakdown(output),packing=packed,elapsed_seconds=time.monotonic()-started,validation_required=True,workspace_note='Repacking retains the original map and creates one complete output copy; no source-data census or classification rebuild.')
        compact.write(report,result)
        return result
    except BaseException:
        shutil.rmtree(output);raise


if __name__=='__main__':
    import argparse
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('source',type=Path);p.add_argument('output',type=Path);p.add_argument('--report',type=Path,required=True)
    a=p.parse_args();print(json.dumps(repack(a.source,a.output,a.report),indent=2))
