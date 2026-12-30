"""仅对明确列出的目标试算，手工初始读数仍按原值参与评分。"""
from copy import deepcopy
import unittest
from specpick.engine import evaluate


class OptionTest(unittest.TestCase):
    def setUp(self):
        self.items = [dict(id=k, name=k, price=10, v=v) for k, v in [('A', 12), ('B', 8)]]
        self.needs = dict(title='试算', budget=10, weights={'v': 1}, directions={'v': 'higher'},
                          bounds={'v': {'values': [24, 16, 8, 16]}})

    def targets(self):
        snapshot = deepcopy((self.needs, self.items))
        result, errors = evaluate('options', self.needs, self.items)
        self.assertFalse(errors)
        self.assertEqual(snapshot, (self.needs, self.items))
        return [m.target for m in result.moves]

    def test_closest_verified_winner(self):
        self.assertEqual(self.targets(), [16])
        self.needs['hard'] = [dict(field='v', op='!=', value=16, label='排除16')]
        self.assertEqual(self.targets(), [24])
        self.needs['bounds']['v']['max'] = 17
        self.assertEqual(self.targets(), [])

    def test_integer(self):
        self.needs['bounds']['v'] = dict(integer=True, values=[12.1, 16, 20])
        self.assertEqual(self.targets(), [16])

    def test_no_out_of_range_fallback(self):
        self.needs['bounds']['v'] = dict(values=[8, 12])
        self.assertEqual(self.targets(), [])

    def test_missing_board_choices(self):
        for metric in ('vram_gb', 'fan_count'):
            self.needs = dict(title='显卡', budget=10, weights={metric: 1}, directions={metric: 'higher'})
            self.items = [dict(id=k, name=k, price=10, **{metric: v}) for k, v in [('A', 12), ('B', 8)]]
            self.assertEqual(self.targets(), [])

    def test_invalid(self):
        for values in ([], [True], ['16'], [None], None, [10**13], list(range(65))):
            self.needs['bounds']['v']['values'] = values
            result, errors = evaluate('options', self.needs, self.items)
            self.assertTrue(errors, values)
