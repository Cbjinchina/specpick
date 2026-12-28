from pathlib import Path
import unittest

from specpick.engine import evaluate, load_case


class QuoteTest(unittest.TestCase):
    def test_gpu_price_requires_confirmation_even_with_complete_specs(self):
        needs, items = load_case(Path(__file__).resolve().parents[1] / 'playground/examples/gpu')
        card = next(i for i in items if i['id'] == 'F')
        self.assertEqual(card['price'], 4899)
        self.assertFalse(card['vram_gb'])
        card['vram_gb'] = 16
        result, errors = evaluate('gpu', needs, items)
        self.assertFalse(errors)
        self.assertEqual(result.winner.item_id, 'E')
        self.assertTrue(any('报价尚未核实' in reason for r in result.rejected for reason in r.reasons))
        card.pop('quote_pending')
        self.assertEqual(evaluate('gpu', needs, items)[0].winner.item_id, 'F')
