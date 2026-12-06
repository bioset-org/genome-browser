"""Enforce free-space reserve and peak additional filesystem allocation."""
from pathlib import Path
import shutil

GIB=1024**3

class Guard:
    def __init__(self,path,reserve=0,budget=15*GIB,initial_allocated=0):
        self.path=Path(path);self.reserve=int(reserve);self.budget=min(15*GIB,int(budget))
        if self.budget<=0:raise ValueError('Allocated disk budget must be positive; maximum is 15 GiB')
        self.initial_free=shutil.disk_usage(self.path).free;self.initial_allocated=int(initial_allocated);self.peak_allocated_bytes=self.initial_allocated
    def check(self,additional=0):
        free=shutil.disk_usage(self.path).free
        if self.reserve and free<self.reserve+int(additional)+64*1024**2:
            raise ValueError('Disk reserve reached: preserve '+str(self.reserve)+' bytes plus 64 MiB write headroom; no research input was changed')
        # Filesystem deltas include SQLite journals/sort spill/unlinked open files,
        # and competing writers. Deleted stage files immediately release budget.
        used=max(0,self.initial_free-free)+self.initial_allocated
        self.peak_allocated_bytes=max(self.peak_allocated_bytes,used)
        if self.budget and used+int(additional)+64*1024**2>self.budget:
            raise ValueError('Additional allocated disk budget reached: '+str(self.budget)+' bytes including output, scratch and 64 MiB write headroom')
        return used
    def watch(self,db):
        def progress():
            try:self.check();return 0
            except ValueError as error:
                import sys
                print(str(error),file=sys.stderr);return 1
        db.set_progress_handler(progress,10000)
