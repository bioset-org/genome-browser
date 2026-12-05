"""Free-space reserve shared by staging, encoders, validation and packaging."""
from pathlib import Path
import shutil

class Guard:
    def __init__(self,path,reserve=0):self.path=Path(path);self.reserve=int(reserve)
    def check(self,additional=0):
        if self.reserve and shutil.disk_usage(self.path).free<self.reserve+int(additional)+64*1024**2:
            raise ValueError('Disk reserve reached: preserve '+str(self.reserve)+' bytes plus 64 MiB write headroom; no research input was changed')
    def watch(self,db):
        def progress():
            try:self.check();return 0
            except ValueError as error:
                import sys
                print(str(error),file=sys.stderr);return 1
        db.set_progress_handler(progress,10000)
