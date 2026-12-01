import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'builder'))
import compact
import tempfile,gzip,struct,time,resource
import argparse
p=argparse.ArgumentParser(description='Artificial profile-only allocation benchmark; never a real-map projection')
p.add_argument('--report',type=Path,required=True)
args=p.parse_args()
with tempfile.TemporaryDirectory() as tmp:
 root=Path(tmp);started=time.monotonic();m={'profiles':{}}
 # Artificial tiles only. No reference or structural source dataset is used.
 for series in range(300):
  sid=f'synthetic-{series}';m['profiles'][sid]={'ATH':{'chr1':{'1000':list(range(50))}}}
  for tile in range(50):
   raw=struct.pack('<II',256,1000)+b''.join(struct.pack('<I',((i+tile+series)%11)*40) for i in range(256))+bytes(256*4)+bytes(256*8)+bytes([1])*256
   p=root/f'profiles/{sid}/ATH/chr1/1000/{tile}.bin.gz';p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(gzip.compress(raw,compresslevel=6,mtime=0))
 compact.write(root/'manifest.json',m);before=compact.storage_breakdown(root)
 pack_started=time.monotonic();packed=compact.profiles.pack(root,m);packing_seconds=time.monotonic()-pack_started
 compact.write(root/'manifest.json',m);compact.profiles.validate_index(root,m);after=compact.storage_breakdown(root)
 report=dict(synthetic=True,description='15000 artificial 256-bin numeric tiles, 300 series; filesystem experiment only, not a real-map projection',before=before,after=after,packing=packed,packing_seconds=packing_seconds,total_seconds=time.monotonic()-started,peak_rss_mib=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024)
 compact.write(args.report,report)
 print({k:report[k] for k in ('packing','packing_seconds','peak_rss_mib')})
 print('before',before['categories']['profiles'],before['allocated_categories']['profiles'],before['files'],before['directory_allocated_bytes'])
 print('after',after['categories']['profiles'],after['allocated_categories']['profiles'],after['files'],after['directory_allocated_bytes'])
