#!/usr/bin/env python3
"""Read-only discovery of real research inputs; never imports research scripts.

No files are changed except an explicitly requested output report. Fast mode
reads bounded headers. --reference-inventory streams FASTA for IDs and lengths;
--checksums streams complete files. Neither runs classification algorithms.
"""
import argparse
import gzip
import hashlib
import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path

G='results/genome_structure/'
# Required groups offer choices; optional evidence is not silently required.
INPUTS=[
 ('ATH sequence','results/repeats/thaliana/genome.fasta','fasta','required','ATH'),
 ('ALY sequence','reference/lyrata2.fasta','fasta','required','ALY'),
 ('ATH annotation','reference/orthology/thaliana/GCF_000001735.4_TAIR10.1_genomic.gff.gz','gff3','required','ATH'),
 ('ALY annotation','reference/orthology/lyrata/GCA_944990045.1_MN47_v2_genomic.gff.gz','gff3','required','ALY'),
 ('ATH RepeatMasker','results/repeats/masked/thaliana/genome.fasta.out','repeatmasker','optional annotation','ATH'),
 ('ALY RepeatMasker','results/repeats/masked/lyrata/lyrata2.fasta.out','repeatmasker','optional annotation','ALY'),
 ('chromosome lengths',G+'periodicity_map/chromosome_summary.tsv','tsv','required reference reconciliation','both'),
 ('periodic segments',G+'periodicity_map/family_map/periodic_family_segments.tsv','tsv','structural source choice','both'),
 ('periodic monomers',G+'periodicity_map/family_map/periodic_monomers.bed','bed6','optional structure','both'),
 ('monomer catalog',G+'periodicity_map/monomer_catalog/catalog.tsv','tsv','optional provenance','both'),
 ('periodic consensus',G+'periodicity_map/monomer_catalog/consensus.fa','fasta','optional provenance','both'),
 ('draft family loci',G+'repeat_family_crossmap/mapped_family_loci.tsv.gz','tsv','structural source choice','both'),
 ('family catalog',G+'repeat_family_crossmap/family_crossmap_catalog.tsv','tsv','required with draft loci','both'),
 ('family coverage',G+'repeat_family_crossmap/genome_coverage.tsv','tsv','required with draft loci','both'),
 ('family representatives',G+'repeat_family_draft/family_seeds.fa','fasta','optional provenance','both'),
 ('structural partition',G+'integrated_map/structural_overlay.tsv.gz','tsv','optional overlay, not original blocks','both'),
 ('reference features',G+'annotated_map/reference_features.tsv.gz','tsv','annotation alternative','both'),
 ('annotation partition',G+'annotated_map/annotated_overlay.tsv.gz','tsv','optional overlay','both'),
 ('annotation coverage',G+'annotated_map/chromosome_coverage.tsv','tsv','optional reconciliation','both'),
 ('k21 evidence',G+'exact_atlas/k21/evidence_intervals.tsv.gz','tsv','optional evidence','both'),
 ('k31 evidence',G+'exact_atlas/k31/evidence_intervals.tsv.gz','tsv','optional evidence','both'),
 ('k21 summary',G+'exact_atlas/k21/summary.tsv','tsv','required with k21 evidence','both'),
 ('k31 summary',G+'exact_atlas/k31/summary.tsv','tsv','required with k31 evidence','both'),
 ('exact overlay',G+'exact_evidence_map/exact_overlay.tsv.gz','tsv','optional evidence','both'),
 ('alignment unions',G+'uncovered_chain_coverage/alignment_coverage_blocks.tsv.gz','tsv','optional candidate evidence','both'),
 ('alignment overlay',G+'uncovered_chain_coverage/coverage_overlay.tsv.gz','tsv','optional evidence','both'),
 ('paired recovery',G+'residual_flank_mass/candidate_union.tsv.gz','tsv','optional candidate evidence','both'),
 ('paired metadata',G+'residual_flank_mass/accepted_bridges.tsv.gz','tsv','required with paired recovery','both'),
 ('single recovery',G+'residual_single_flank_mass/candidate_union.tsv.gz','tsv','optional candidate evidence','both'),
 ('single metadata',G+'residual_single_flank_mass/accepted.tsv.gz','tsv','required with single recovery','both'),
 ('sampled MI windows',G+'regional_periodicity_ath_aly/windows.tsv.gz','tsv','EXCLUDED: sampled windows, not genome-wide classification','both'),
]


def inspect(path,expected,checksums=False,reference_inventory=False):
    out=dict(path=str(path),expected_format=expected,available=False)
    if not path.exists():
        out['status']='missing';return out
    if not path.is_file():
        out['status']='not a regular file';return out
    st=path.stat();out.update(available=True,size_bytes=st.st_size,modified_utc=datetime.fromtimestamp(st.st_mtime,timezone.utc).isoformat(),compressed=path.suffix=='.gz')
    try:
        with (gzip.open(path,'rt') if path.suffix=='.gz' else path.open()) as f:
            sample=f.read(16384)
        lines=sample.splitlines();out['sample_lines']=lines[:5]
        if sample.startswith('>'):detected='fasta'
        elif sample.startswith('##gff-version') or any(len(x.split('\t'))==9 and not x.split('\t')[2].isdigit() and x.split('\t')[3].isdigit() and x.split('\t')[4].isdigit() and x.split('\t')[6] in ('+','-','.','?') for x in lines if not x.startswith('#')):detected='gff3'
        elif any('SW' in x and 'perc' in x for x in lines) or any(len(x.split())>=15 and x.split()[0].isdigit() for x in lines):detected='repeatmasker'
        elif '\t' in sample:detected='tabular'
        else:detected='unknown text'
        out['detected_format']=detected
        if expected=='tsv':out['columns']=lines[0].split('\t') if lines else []
        out['status']='available; bounded header inspected'
        if expected=='fasta' and reference_inventory:
            inventory=[];header=None;length=0
            with (gzip.open(path,'rt') if path.suffix=='.gz' else path.open()) as f:
                for line in f:
                    if line.startswith('>'):
                        if header is not None:inventory.append(dict(header=header,id=header.split()[0],length=length))
                        header=line[1:].strip();length=0
                    else:length+=len(line.strip())
            if header is not None:inventory.append(dict(header=header,id=header.split()[0],length=length))
            out['reference_inventory']=inventory;out['total_sequence_bp']=sum(r['length'] for r in inventory)
        if checksums:
            h=hashlib.sha256()
            with path.open('rb') as f:
                for part in iter(lambda:f.read(1024*1024),b''):h.update(part)
            out['sha256']=h.hexdigest()
    except (OSError,EOFError,UnicodeError,ValueError) as error:
        out['status']='unreadable or malformed: '+str(error)
    return out


def discover(root,checksums=False,reference_inventory=False):
    root=Path(root).resolve()
    if not root.is_dir():raise ValueError('Research repository root does not exist: '+str(root))
    try:
        result=subprocess.run(['git','-C',str(root),'rev-parse','HEAD'],capture_output=True,text=True,check=True)
        commit=result.stdout.strip()
    except (OSError,subprocess.CalledProcessError):commit=None
    rows=[]
    for label,relative,fmt,requirement,species in INPUTS:
        row=inspect(root/relative,fmt,checksums,reference_inventory)
        row.update(label=label,relative_path=relative,requirement=requirement,species=species,
                   coordinates='1-based-inclusive' if fmt in ('gff3','repeatmasker') else '0-based-half-open' if fmt in ('tsv','bed6') else None)
        rows.append(row)
    patterns=['results/repeats/**/*.json',G+'repeat_family_crossmap/batches/*.json',G+'uncovered_repeat_mass/batches/*.json',G+'residual_flank_mass/**/*.json',G+'residual_single_flank_mass/**/*.json']
    checkpoints=[]
    for pattern in patterns:
        for path in sorted(root.glob(pattern)):
            if path.is_file():checkpoints.append(dict(path=str(path),size_bytes=path.stat().st_size))
    available_labels={r['label'] for r in rows if r['available']}
    conditional={'family catalog':'draft family loci','family coverage':'draft family loci','k21 summary':'k21 evidence','k31 summary':'k31 evidence','paired metadata':'paired recovery','single metadata':'single recovery'}
    required_missing=[r['relative_path'] for r in rows if not r['available'] and (r['requirement'] in ('required','required reference reconciliation') or conditional.get(r['label']) in available_labels)]
    return dict(report_version='1.0.0',generated_utc=datetime.now(timezone.utc).isoformat(),root=str(root),repository_commit=commit,
                read_only=True,inputs=rows,checkpoint_inventory=checkpoints,
                missing_required=required_missing,
                unresolved=['Assembly identities and primary-scaffold aliases must be verified against sequence inventory.',
                            'Headers and file presence do not prove completed runs or authoritative classifications.',
                            'Supply explicit complete analysis-status masks; missing blocks are not unclassified.',
                            'Confirm source libraries, versions, redistribution licenses and authoritative union statistics.',
                            'No syntenic correspondence is inferred; validated coordinate pairs are required.'])


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--root',type=Path,default=Path('/root/projects/kmeromics'))
    p.add_argument('--output',type=Path,help='Write JSON here; default is stdout')
    p.add_argument('--checksums',action='store_true',help='Read full files to hash; may be slow')
    p.add_argument('--reference-inventory',action='store_true',help='Stream FASTA to list all headers and lengths')
    args=p.parse_args();report=discover(args.root,args.checksums,args.reference_inventory);text=json.dumps(report,indent=2)+'\n'
    if args.output:args.output.write_text(text)
    else:print(text,end='')

if __name__=='__main__':main()
