"""Project simultaneous live stage allocation, never sum discarded intermediates."""
import math

GIB=1024**3
HEADROOM=64*1024**2


def project(phases,scan,projection,catalog=None,validation_temporary=None):
    record_ratio=sum(r['full_records'] for r in scan)/max(1,sum(r['subset_records'] for r in scan))
    raw_ratio=projection['dictionary_census']['full_unique_raw_bytes']/max(1,projection['dictionary_census']['subset_unique_raw_bytes'])
    graph=catalog or {};full=graph.get('full',{});exported=graph.get('exported',{})
    def graph_rate(name):return full.get(name,{}).get('rows',0)/max(1,exported.get(name,{}).get('rows',0)) if name in full else record_ratio
    output=projection['total_bytes'];result=[];supported=bool(phases)
    for phase in phases:
        tables=phase.get('sqlite_tables')
        if tables is None:supported=False;continue
        track_id=phase.get('track');row=next((r for r in scan if r['track']==track_id),None)
        interval_rate=(row['full_records']/max(1,row['subset_records'])) if row else record_ratio
        if row and row.get('region_order'):
            interval_rate=max(row.get('full_chromosome_records',{}).values(),default=0)/max(1,phase.get('staged_records',0))
        costs={}
        for name,size in tables.items():
            if name in ('records','sorted_records'):rate=interval_rate if phase.get('staged_records',1) else 1
            elif name in ('labels','values','json_templates','json_atoms'):rate=max(1,record_ratio,raw_ratio)
            elif name.startswith('cat_'):
                kind='relationships' if name in ('cat_source_sizes','cat_relation_pages') else 'family_members' if name in ('cat_family_coords','cat_posts') else 'families' if name in ('cat_families','cat_library') else 'objects'
                rate=max(1,graph_rate(kind))
                if name in ('cat_source_sizes','cat_library'):rate=max([rate]+[graph_rate(k) for k in full])
                if name=='cat_family_coords':rate=max(rate,record_ratio,graph.get('family_coordinate_full_upper_rows',0)/max(1,graph.get('family_coordinate_rows',0)))
            else:rate=max(1,record_ratio)
            costs[name]=math.ceil(size*rate)
        # Census is already a FULL-source scan, not subset staging to extrapolate.
        census=phase.get('files',{}).get('value-census.sqlite',0)
        journal=sum(v for k,v in phase.get('files',{}).items() if k.endswith(('-journal','-wal')))
        slack=max(0,phase.get('files',{}).get('work.sqlite',0)-sum(tables.values()))
        slack_cost=math.ceil(slack*max(1,record_ratio,raw_ratio,*[graph_rate(k) for k in full]))
        stage=sum(costs.values())+census+math.ceil(journal*max(1,interval_rate))+slack_cost
        # All output at every phase is conservative, but simultaneous and explicit.
        result.append(dict(phase=phase['phase'],output_bytes=output,stage_allocated_bytes=stage,sqlite_tables=costs,census_bytes=census,sqlite_unassigned_allocated_bytes=slack_cost,peak_bytes=output+stage))
    validation=None
    if validation_temporary is not None:
        validation=math.ceil(validation_temporary*max(1,record_ratio,graph_rate('objects')))
        result.append(dict(phase='independent-validation',output_bytes=output,stage_allocated_bytes=validation,peak_bytes=output+validation))
    result.append(dict(phase='STORE-ZIP-packaging',output_bytes=output,archive_bytes=output+1024*1024,peak_bytes=2*output+1024*1024))
    peak=max(p['peak_bytes'] for p in result)+HEADROOM
    # Unseen populations remain a limitation; reserve margin covers allocation,
    # sort/journal variance and filesystem directories, not scientific records.
    upper=math.ceil(peak*1.25)
    return dict(method='max(live output + stage tables/census/journal, output + validation, output + ZIP); 25% engineering margin',
                peak_simultaneous_bytes=peak,planning_allocated_bytes=upper,phases=result,
                includes_validation=validation is not None,sqlite_allocation_measured=supported,
                eligible=supported and validation is not None and upper<=15*GIB,
                budget_bytes=15*GIB,headroom_bytes=HEADROOM,
                limitations='Measured rates extrapolate unique dictionaries, indexes and graph degree. Runtime 15 GiB budget and 5 GiB reserve remain hard stops. A resource benchmark is not a new source validation.')
