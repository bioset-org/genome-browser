"""Regression coverage for real metadata exceeding Python's default CSV limit."""
import contextlib
import csv
import gzip
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from test_real_integration import ROOT, base, fixture, load, validator


class LargeMetadataFields(unittest.TestCase):
    def test_plain_and_compressed_fields_are_preserved(self):
        disk = load('wide_field_adapter', ROOT/'builder/disk_build.py')
        payload = 'Note=' + 'A' * (200 * 1024)
        previous = csv.field_size_limit()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                for suffix in ('.tsv', '.tsv.gz'):
                    path = Path(tmp)/('metadata' + suffix)
                    opener = gzip.open if suffix.endswith('.gz') else open
                    with opener(path, 'wt') as f:
                        f.write('species\tchromosome\tstart\tend\tstructural_class\tattributes\n')
                        f.write('ATH\tNC_test.1\t0\t1\tgene\t' + payload + '\n')
                    for reader in (base.source_rows, disk.normalized_rows):
                        csv.field_size_limit(131072)
                        rows = list(reader({'format': 'tsv'}, path))
                        self.assertEqual(rows[0]['attributes'], payload)
        finally:
            csv.field_size_limit(previous)

    def test_scan_build_catalog_and_accounting_with_wide_fields(self):
        planner = load('wide_field_planner', ROOT/'builder/plan_real.py')
        payload = 'A' * (200 * 1024)
        previous = csv.field_size_limit()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                cfg = fixture(root/'inputs')
                gene = root/'inputs/ATH-gene.tsv'
                lines = gene.read_text().splitlines()
                compressed = root/'inputs/ATH-gene.tsv.gz'
                with gzip.open(compressed, 'wt') as f:
                    f.write(lines[0] + '\tattributes\n' + lines[1] + '\tNote=' + payload + '\n')
                cfg['species'][0]['sources'][3]['path'] = compressed.name
                catalog = root/'inputs/catalog.tsv.gz'
                with gzip.open(catalog, 'wt') as f:
                    f.write('family_id\tdescription\nF01\t' + payload + '\n')
                cfg['species'][0]['sources'][2]['family_catalog'] = catalog.name
                # These exercise coverage flags, status partitions and authority TSVs.
                for name in ('partition.tsv', 'summary.tsv'):
                    path = root/'inputs'/name
                    lines = path.read_text().splitlines()
                    path.write_text(lines[0] + '\tnote\n' + '\n'.join(
                        line + '\t' + (payload if i == 0 else '')
                        for i, line in enumerate(lines[1:])) + '\n')
                config = root/'inputs/config.json'
                config.write_text(json.dumps(cfg))
                csv.field_size_limit(131072)
                result = planner.plan(config, root/'output', scan=True)
                self.assertFalse(result['missing_required'])
                self.assertGreater(result['streaming_estimate']['normalized_source_records'], 0)
                csv.field_size_limit(131072)
                with contextlib.redirect_stdout(io.StringIO()):
                    base.build(config, root/'map')
                self.assertTrue(validator.validate(root/'map')['passed'])
                rows = json.loads((root/'map/ATH/NC_test.1/blocks/0/0.json').read_text())
                self.assertEqual(next(r for r in rows if r['source_dataset']=='gene')['evidence']['attributes'], 'Note='+payload)
                rows = json.loads((root/'map/ATH/NC_test.1/blocks/1/0.json').read_text())
                self.assertEqual(next(r for r in rows if r['source_dataset']=='homology')['evidence']['family_catalog']['description'], payload)
        finally:
            csv.field_size_limit(previous)

    def test_parser_errors_identify_source_and_finite_limit(self):
        previous = csv.field_size_limit()
        try:
            with patch.object(base, 'CSV_FIELD_LIMIT', 32):
                with self.assertRaisesRegex(ValueError, r'metadata.tsv: TSV parsing failed.*field limit=32'):
                    list(base.tsv_rows(io.StringIO('key\n' + 'A'*40 + '\n'), Path('metadata.tsv')))
        finally:
            csv.field_size_limit(previous)


if __name__ == '__main__':
    unittest.main()
