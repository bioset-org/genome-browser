"""Append-only shared dictionaries; SQLite stores digests/IDs, never raw values.

Optional lossless templates factor JSON/GFF strings and native metadata objects.
Scientific spelling, whitespace, escapes, numeric lexemes and IDs are retained.
"""
from bisect import bisect_right
from collections import OrderedDict
import gzip
import hashlib
import json
from pathlib import Path
import re

PAGE_BYTES=256*1024
TOKEN=re.compile(r'"(?:[^"\\]|\\.)*"|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|true|false|null')
UINT=re.compile(r'^(0|[1-9][0-9]*)$')


def canonical(value):return json.dumps(value,ensure_ascii=True,separators=(',',':'),sort_keys=True,allow_nan=False).encode()


class Pool:
    def __init__(self,db,name,root,guard=None,codec=None):
        self.db=db;self.name=name;self.root=Path(root);self.guard=guard;self.codec=codec;self.pages=[];self.starts=[];self.buffer=[];self.buffer_bytes=2;self.first=0;self.count=0;self.raw_bytes=0;self.cache=OrderedDict();self.page_cache=OrderedDict()
        db.execute(f'CREATE TABLE "{name}"(digest BLOB PRIMARY KEY,id INTEGER NOT NULL) WITHOUT ROWID')
        self.intern(None)
    def find(self,value):
        raw=canonical(value)
        if raw in self.cache:return self.cache[raw]
        found=self.db.execute(f'SELECT id FROM "{self.name}" WHERE digest=?',(hashlib.sha256(raw).digest(),)).fetchone()
        return found[0] if found else None
    def intern(self,value):
        raw=canonical(value)
        if len(raw)<1024 and raw in self.cache:return self.cache[raw]
        digest=hashlib.sha256(raw).digest();found=self.db.execute(f'SELECT id FROM "{self.name}" WHERE digest=?',(digest,)).fetchone()
        if found:identifier=found[0]
        else:
            identifier=self.count
            self.db.execute(f'INSERT INTO "{self.name}" VALUES(?,?)',(digest,identifier))
            self.append(value,raw)
        if len(raw)<1024:
            self.cache[raw]=identifier
            if len(self.cache)>8192:self.cache.popitem(last=False)
        return identifier
    def append(self,value,raw=None):
        raw=canonical(value) if raw is None else raw
        encoded=canonical(self.codec.encode(value) if self.codec else value)
        if self.buffer and self.buffer_bytes+len(encoded)>PAGE_BYTES:self.flush()
        self.buffer.append(encoded);self.buffer_bytes+=len(encoded)+1;self.count+=1;self.raw_bytes+=len(raw)
    def flush(self):
        if not self.buffer:return
        path=f'dictionaries/{self.name}/{len(self.pages)}.json.gz';target=self.root/path;data=gzip.compress(b'['+b','.join(self.buffer)+b']',compresslevel=6,mtime=0)
        if self.guard:self.guard.check(len(data))
        target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(data)
        self.pages.append([self.first,self.count,path]);self.starts.append(self.first);self.first=self.count;self.buffer=[];self.buffer_bytes=2
    def get(self,identifier):
        if not 0<=identifier<self.count:raise ValueError('Dictionary ID out of bounds')
        if identifier>=self.first:record=json.loads(self.buffer[identifier-self.first])
        else:
            page=self.pages[bisect_right(self.starts,identifier)-1];key=page[2]
            if key not in self.page_cache:
                self.page_cache[key]=json.loads(gzip.decompress((self.root/key).read_bytes()))
                if len(self.page_cache)>8:self.page_cache.popitem(last=False)
            record=self.page_cache[key][identifier-page[0]]
        return self.codec.decode(record) if self.codec else record
    def matches(self,identifier,value):return self.find(value)==identifier
    def emit(self,root=None):self.flush();return self.pages
    def release(self):self.flush();self.db.execute(f'DROP TABLE "{self.name}"');self.cache.clear();self.page_cache.clear()


class Templates:
    def __init__(self,templates,atoms,labels,values=None):self.templates=templates;self.atoms=atoms;self.labels=labels;self.values=values
    def reference(self,token):
        quoted=token.startswith('"');number=token[1:-1] if quoted else token
        if UINT.fullmatch(number) and int(number)<=0xffffffff:return -(2*int(number)+(2 if quoted else 1))
        if quoted:
            native=json.loads(token);label=self.labels.find(native)
            exact=canonical(native).decode()==token
            if label is not None and exact:return ['L',label]
            shared=self.values.find(native) if self.values and exact else None
            if shared is not None:return ['V',shared]
        return self.atoms.intern(token)
    def token(self,ref):
        if isinstance(ref,list):return canonical((self.values if ref[0]=='V' else self.labels).get(ref[1])).decode()
        if ref<0:
            n=(-ref-1)//2;text=str(n)
            return '"'+text+'"' if (-ref-1)%2 else text
        return self.atoms.get(ref)
    def encode(self,value):
        if isinstance(value,str):
            label=self.labels.find(value)
            if label is not None:return [3,label]
            text=value;kind=1
            try:structured=json.loads(text)
            except (ValueError,TypeError):structured=None
            if isinstance(structured,(dict,list)):
                parts=[];refs=[];last=0
                for match in TOKEN.finditer(text):
                    # Keep field names and all punctuation/whitespace in a shared template.
                    if match[0].startswith('"') and text[match.end():].lstrip().startswith(':'):continue
                    parts.append(text[last:match.start()]);refs.append(self.reference(match[0]));last=match.end()
                parts.append(text[last:])
            elif '=' in text and ';' in text:
                kind=4;parts=[];refs=[];last=0
                for match in re.finditer(r'(?:^|;)[^;=]+=([^;]*)',text):
                    a,b=match.span(1);parts.append(text[last:a]);refs.append(self.atoms.intern(text[a:b]));last=b
                parts.append(text[last:])
            else:return [0,value]
        elif isinstance(value,(dict,list)):
            text=canonical(value).decode();kind=2;parts=[];refs=[];last=0
            for match in TOKEN.finditer(text):
                if match[0].startswith('"') and text[match.end():].lstrip().startswith(':'):continue
                parts.append(text[last:match.start()]);refs.append(self.reference(match[0]));last=match.end()
            parts.append(text[last:])
        else:return [0,value]
        if not refs:return [0,value]
        # A delimiter value is a raw string, not a JSON token.
        return [kind,self.templates.intern(parts),*refs]
    def decode(self,record):
        kind=record[0]
        if kind==0:return record[1]
        if kind==3:return self.labels.get(record[1])
        if kind not in (1,2,4):raise ValueError('Unsupported dictionary template kind')
        parts=self.templates.get(record[1]);refs=record[2:]
        if len(parts)!=len(refs)+1:raise ValueError('Malformed dictionary template')
        text=''.join(part+(self.atoms.get(ref) if kind==4 else self.token(ref)) for part,ref in zip(parts,refs))+parts[-1]
        return json.loads(text) if kind==2 else text


class Reader:
    """Bounded decoder shared by validators and transport-equivalence benchmarks."""
    def __init__(self,root,manifest):
        self.root=Path(root);self.m=manifest;self.cache=OrderedDict();self.starts={name:[p[0] for p in pages] for name,pages in manifest['dictionaries'].items()}
    def value(self,pool,identifier):
        index=bisect_right(self.starts[pool],identifier)-1
        if index<0:raise ValueError('Dictionary ID out of bounds')
        page=self.m['dictionaries'][pool][index]
        if not page[0]<=identifier<page[1]:raise ValueError('Dictionary ID out of bounds')
        path=page[2]
        if path not in self.cache:
            self.cache[path]=json.loads(gzip.decompress((self.root/path).read_bytes()))
            if len(self.cache)>16:self.cache.popitem(last=False)
        record=self.cache[path][identifier-page[0]]
        codec=self.m.get('dictionary_codecs',{}).get(pool)
        if not codec:return record
        if codec['codec']!='lossless-json-template-v1':raise ValueError('Unsupported dictionary codec')
        if any(isinstance(ref,list) and ref[0]=='V' and ref[1]>=identifier for ref in record[2:]):raise ValueError('Forward/cyclic dictionary reference')
        class Access:
            def __init__(self,reader,name):self.reader=reader;self.name=name
            def get(self,index):return self.reader.value(self.name,index)
        return Templates(Access(self,codec['templates']),Access(self,codec['atoms']),Access(self,'labels'),Access(self,pool)).decode(record)
