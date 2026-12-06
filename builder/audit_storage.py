#!/usr/bin/env python3
"""Explain the retired whole-directory extrapolation from an existing report."""
import argparse
import json
import math
from pathlib import Path


def audit(report):
    projection=report['projection'];rows=report['source_counts'];census=projection['dictionary_census']['census_temporary_bytes'];output=report['storage']['total_bytes'];peak=report['peak_temporary_bytes']
    record_ratio=sum(r['full_records'] for r in rows)/max(1,sum(r['subset_records'] for r in rows))
    raw_ratio=sum(r['full_metadata_bytes'] for r in rows)/max(1,sum(r['subset_metadata_bytes'] for r in rows))
    residual=max(0,peak-output-census);factor=max(record_ratio,raw_ratio)
    return dict(reported_workspace_bytes=projection.get('workspace_bytes'),measured_subset_peak_logical_bytes=peak,measured_subset_peak_allocated_bytes=report.get('peak_temporary_allocated_bytes'),
                measured_subset_output_bytes=output,full_census_already_scanned_bytes=census,legacy_residual_stage_bytes=residual,
                legacy_blanket_factor=factor,legacy_scaled_stage_bytes=math.ceil(residual*factor),
                reconstructed_legacy_workspace_bytes=max(math.ceil(residual*factor)+census+projection['total_bytes'],2*projection['total_bytes']),
                interpretation='Retired estimate scales all residual stage bytes by one metadata/record ratio, adds all projected output, and compares with two output copies. It has no table/phase liveness. Peak is sampled, not the sum of cumulative writes; the extrapolated simultaneous requirement is unsupported.',
                dictionary_projection_bytes={k:projection.get(k,0) for k in ('dictionary_bytes','catalog_dictionary_bytes')},
                remaining_projection_bytes=projection['total_bytes']-projection.get('dictionary_bytes',0)-projection.get('catalog_dictionary_bytes',0),
                exact_old_table_breakdown_available=bool(report.get('storage_phases')),
                next_step='Measure the updated engine with benchmark_storage.py --engine-probe. Do not subtract/delete scientific information or treat an old estimate as measured full-build usage.')

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--legacy-report',type=Path);p.add_argument('--output',type=Path);p.add_argument('measurement',type=Path,nargs='?');a=p.parse_args()
    if a.measurement:
        text=json.dumps(audit(json.loads(a.measurement.read_text())),indent=2)+'\n'
        if a.output:a.output.write_text(text)
        print(text,end='');raise SystemExit(0)
    result=dict(legacy_formula=dict(per_record='len(json.dumps(normalized_row)) + 1100 + (800 if family_catalog else 0)',
       chunk_copies='floor((end-1)/65536) - floor(start/65536) + 1',map_lower='unpacked_reference_bytes + sum(per_record * chunk_copies)',
       map_upper='unpacked_reference_bytes + 2*sum(per_record * chunk_copies) + 1 GiB',
       peak_workspace='max(4*sum(per_record) + map_upper, 2*map_upper) + 1 GiB'),
       actual_expansion_sources=['JSON keys/provenance/coordinates repeated in each record', 'whole record copied across genomic chunks',
       'one bitmask partition expanded into multiple flag records', 'the same family catalog row embedded in each mapped hit',
       'class/family/label search postings repeat string, coordinates and full hash identifier', 'five dense numeric JSON resolutions per family/chromosome',
       'reference expanded to uppercase ASCII and soft masking discarded', 'serialized records, membership, chunk and search copies simultaneously held in SQLite and output'],
       interpretation='The 108 GB figure was a conservative model, not measured workspace. The model and JSON production engine are retired.',
       replacement='Use select_subset.py followed by measure_subset.py. Full real build uses verified scientific/engineering evidence under the current 2 GB distribution policy; see docs/FULL_BUILD.md.')
    if a.legacy_report:
        report=json.loads(a.legacy_report.read_text());result['reported_legacy_estimate']=report.get('streaming_estimate',report)
    text=json.dumps(result,indent=2)+'\n'
    if a.output:a.output.write_text(text)
    print(text,end='')
