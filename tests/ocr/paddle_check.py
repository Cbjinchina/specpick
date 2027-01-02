"""Check a saved JD experiment report. Python stdlib only."""
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent


class CardChecks(unittest.TestCase):
    def test_alignment(self):
        self.assertEqual(len(report['cards']), 48)
        self.assertEqual(len(report['rows']), 48)

    def test_no_wrong_prices(self):
        truth = json.loads((ROOT/'jd-gpu.json').read_text(encoding='utf8'))
        for i, price in enumerate(p for group in truth['prices'] for p in group):
            with self.subTest(card=i+1):
                actual = report['rows'][i]['price']
                if actual is not None:
                    self.assertEqual(actual, price)

    def test_version_guard(self):
        item = report['rows'][4]
        self.assertTrue(item['blocked'])
        for field in ('price', 'gb', 'official'):
            self.assertIsNone(item[field])
        self.assertEqual(report['paddle']['stats']['多版本拦截']['correct'], 1)

    def test_no_regression_on_labelled_subset(self):
        for key in ('显卡型号关键字', '单版本显存', '型号、显存、标价同时正确', '无价留空'):
            with self.subTest(metric=key):
                self.assertGreaterEqual(report['paddle']['stats'][key]['correct'],
                                        report['baseline']['stats'][key]['correct'])
        self.assertGreaterEqual(report['paddle']['stats']['标价']['correct'], 46)


if __name__ == '__main__':
    report = json.loads(Path(sys.argv.pop(1)).read_text(encoding='utf8'))
    unittest.main()
