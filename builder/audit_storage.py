#!/usr/bin/env python3
"""Explain the retired JSON estimator without running a build or classification."""
import argparse
import json
from pathlib import Path

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--legacy-report',type=Path);p.add_argument('--output',type=Path);a=p.parse_args()
    result=dict(legacy_formula=dict(per_record='len(json.dumps(normalized_row)) + 1100 + (800 if family_catalog else 0)',
       chunk_copies='floor((end-1)/65536) - floor(start/65536) + 1',map_lower='unpacked_reference_bytes + sum(per_record * chunk_copies)',
       map_upper='unpacked_reference_bytes + 2*sum(per_record * chunk_copies) + 1 GiB',
       peak_workspace='max(4*sum(per_record) + map_upper, 2*map_upper) + 1 GiB'),
       actual_expansion_sources=['JSON keys/provenance/coordinates repeated in each record', 'whole record copied across genomic chunks',
       'one bitmask partition expanded into multiple flag records', 'the same family catalog row embedded in each mapped hit',
       'class/family/label search postings repeat string, coordinates and full hash identifier', 'five dense numeric JSON resolutions per family/chromosome',
       'reference expanded to uppercase ASCII and soft masking discarded', 'serialized records, membership, chunk and search copies simultaneously held in SQLite and output'],
       interpretation='The 108 GB figure was a conservative model, not measured workspace. The model and JSON production engine are retired.',
       replacement='Use select_subset.py followed by measure_subset.py. Full real build remains gated by validated measured results below 1 GB.')
    if a.legacy_report:
        report=json.loads(a.legacy_report.read_text());result['reported_legacy_estimate']=report.get('streaming_estimate',report)
    text=json.dumps(result,indent=2)+'\n'
    if a.output:a.output.write_text(text)
    print(text,end='')
