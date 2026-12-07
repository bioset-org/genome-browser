"""Shared source-selection and union-assertion rules; no classification changes."""
TOTALS=('reference_known','independent_structure','classified','raw_repeatmasker')


def view_for(views,raw):
    return next((v for v in views if all(str(raw.get(k))==str(value) for k,value in v.get('where',{}).items())),None)


def mapped(raw,view):
    row=dict(raw)
    for key,value in view.get('columns',{}).items():row[key]=raw[value]
    row.update(view.get('fixed',{}));return row


def totals(view,cls):return view.get('total_memberships',[])+view.get('total_memberships_by_class',{}).get(cls,[])


def memberships(src,views,raw,wanted=None):
    view=view_for(views,raw)
    if view is None:return set()
    row=mapped(raw,view);cls=row.get('structural_class') or src['id'];result=set()
    if src.get('format')=='coverage_flags':
        for v in views:
            for label,fields in v['coverage_flags'].items():
                if wanted is not None and ('class',label) not in wanted:continue
                flags=[int(raw[f]) for f in fields]
                if any(x not in (0,1) for x in flags):raise ValueError('Nonboolean coverage flag')
                if any(flags):result.add(('class',label))
    else:result.add(('class',cls))
    result.update(('total',label) for label in totals(view,cls) if label in TOTALS)
    return result


class UnionMismatch(ValueError):
    def __init__(self,species,kind,label,chromosome,expected,actual,source,per_chromosome=None):
        self.details=dict(species=species,selector=dict(kind=kind,label=label),chromosome=chromosome,expected=int(expected),actual=int(actual),difference=int(actual)-int(expected),source=source,per_chromosome=per_chromosome or {})
        super().__init__(f'Union coverage discrepancy species={species} selector={kind}:{label} chromosome={chromosome} expected={expected} actual={actual} difference={int(actual)-int(expected):+d} source={source}')


def assert_union(species,kind,label,chromosome,expected,actual,source,per_chromosome=None):
    if actual!=expected:raise UnionMismatch(species,kind,label,chromosome,expected,actual,source,per_chromosome)


def corrected_assertions(before,changes):
    """Only the documented RM ambiguity-filtered historical binding may change."""
    import copy
    after=copy.deepcopy(before);seen=set()
    for change in changes:
        index=change['index']
        if index in seen or not 0<=index<len(before):raise ValueError('Duplicate/invalid assertion correction')
        seen.add(index);old=before[index]
        if old.get('kind')!='class' or old.get('label')!='repeatmasker' or change.get('old_label')!='repeatmasker' or change.get('new_label')!='k21_repeatmasker' or change.get('kind')!='class' or change.get('species')!=old['species'] or change.get('expected')!=old['union_bp']:raise ValueError('Unreviewed assertion change; numeric expectations and scientific data must stay unchanged')
        after[index]['label']='k21_repeatmasker'
    return after


def verify_diagnostic(report,source_hashes):
    """Require numeric evidence, not just a successful/eligible flag."""
    if report.get('unresolved_issues') or report.get('diagnostic_version')!=1 or not report.get('restart_eligible') or report.get('full_build_started') is not False or report.get('source_hashes')!=source_hashes:raise ValueError('Matching successful source-only coverage diagnostic required')
    if not report.get('authority_comparisons') or not all(r.get('passed') and r['actual']==r['expected'] for r in report['authority_comparisons']):raise ValueError('Authority coverage discrepancy is unresolved')
    if not report.get('ambiguity_explanation') or not all(r.get('passed') and all(r['conditions'].values()) for r in report['ambiguity_explanation']):raise ValueError('RM/ambiguity explanation is incomplete')
    for row in report['per_chromosome']:
        v=row['values'];raw=v['class:repeatmasker'];masked=v['class:k21_repeatmasker'];overlap=v['rm_ambiguous_overlap_bp']
        if raw!=v['total:raw_repeatmasker'] or raw-masked!=overlap or masked!=v['class:k31_repeatmasker']:raise ValueError('Per-chromosome RM ambiguity delta is not exact')
    after=corrected_assertions(report['before_historical_assertions'],report['binding_changes'])
    for change in report['binding_changes']:
        item=next((h for h in report['historical_comparisons'] if h['index']==change['index']),None)
        if not item or item['candidate_exact_atlas_bp']!=change['expected'] or item['actual']-change['expected']!=item['difference']:raise ValueError('Historical binding correction does not match measured totals')
    return after


def needs_diagnostic(cfg):
    return any(row.get('kind')=='class' and row.get('label')=='repeatmasker' for row in cfg.get('historical_assertions',[]))
