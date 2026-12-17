"""标准库 unittest：python -m unittest discover -s tests -v"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from specpick.engine import (  # noqa: E402
    Result,
    _log10,
    counterfactual,
    decide,
    evaluate,
    hard_reasons,
    round_half_even,
    score_items,
    to_num,
    validate_case,
)
from specpick.report import render_decision, render_review  # noqa: E402

CASE = ROOT / "examples" / "kitchen-rack"


class NumericRoundingSpecTests(unittest.TestCase):
    """P0.6-1：同一套 half-even 舍入、数值解析与评分舍入时机。"""

    def test_half_even_definition_and_ties(self):
        # 0.085 的双精度精确值略高于十进制 0.085，按精确值 half-even 应为 0.09
        self.assertEqual(round_half_even(0.085, 2), 0.09)
        # 0.125 / 0.375 / 0.625 是二进制可精确表示的十进制中点：向偶数舍入
        self.assertEqual(round_half_even(0.125, 2), 0.12)
        self.assertEqual(round_half_even(0.375, 2), 0.38)
        self.assertEqual(round_half_even(0.625, 2), 0.62)
        # 整数中点：2.5→2、3.5→4、-2.5→-2
        self.assertEqual(round_half_even(2.5, 0), 2.0)
        self.assertEqual(round_half_even(3.5, 0), 4.0)
        self.assertEqual(round_half_even(-2.5, 0), -2.0)
        # 负零归一与负数
        self.assertEqual(round_half_even(-0.0, 2), 0.0)
        self.assertEqual(str(round_half_even(-0.0, 2)), "0.0")
        self.assertEqual(round_half_even(-0.085, 2), -0.09)
        # 展示分 .05 / .15 边界（以双精度精确值判定）
        self.assertEqual(round_half_even(52.05, 1), 52.0)
        self.assertEqual(round_half_even(52.15, 1), 52.1)
        self.assertEqual(round_half_even(33.35, 1), 33.4)
        # 不在边界时与常规四舍五入一致
        self.assertEqual(round_half_even(0.12345, 4), 0.1235)
        self.assertEqual(round_half_even(2.675, 2), 2.67)

    def test_half_even_large_and_invalid(self):
        # NaN / Infinity 原样返回，不抛异常；超大数不引入小数误差
        nan = round_half_even(float("nan"), 2)
        self.assertNotEqual(nan, nan)
        self.assertEqual(round_half_even(float("inf"), 2), float("inf"))
        self.assertEqual(round_half_even(1e20, 2), 1e20)
        self.assertEqual(round_half_even(123456.789, 4), 123456.789)

    def test_log10_is_stable(self):
        for x in (200.0, 5000.0, 120000.0, 0.001, 1.0, 2.0, 10.0, 1e-7):
            self.assertAlmostEqual(_log10(x), __import__("math").log10(x), places=12)

    def test_to_num_rejects_invalid_numbers_and_fullwidth(self):
        import math
        for bad in (float("nan"), float("inf"), float("-inf"), True, False,
                    "１２３", float("1e308"), "__bad__"):
            self.assertIsNone(to_num(bad), bad)
        self.assertEqual(to_num(-0.0), 0.0)
        self.assertEqual(str(to_num(-0.0)), "0.0")
        self.assertEqual(to_num("1.2万"), 12000.0)
        self.assertEqual(to_num(" 8GB "), 8.0)
        self.assertEqual(to_num(1e13), None)  # 超出 MAX_ABS

    def test_to_num_scientific_notation(self):
        # 有效科学计数法
        self.assertEqual(to_num("1e5"), 100000.0)
        self.assertEqual(to_num("1.2e3"), 1200.0)
        self.assertEqual(to_num("2.5E-2"), 0.025)
        self.assertEqual(to_num("-3E+2"), -300.0)
        self.assertEqual(to_num("1e5GB"), 100000.0)
        self.assertEqual(to_num("1,000e2"), 100000.0)
        # 非法指数整条拒绝，不截取前缀；1e13 / 1e999 超出范围
        for bad in ("1e", "1e+", "1e-", "e5", "1e5e6", "1e999", "1e13"):
            self.assertIsNone(to_num(bad), bad)
        # 原有普通数字与单位解析不受影响
        self.assertEqual(to_num("1.2万"), 12000.0)
        self.assertEqual(to_num("8GB"), 8.0)
        self.assertEqual(to_num("约 28,000 分"), 28000.0)
        self.assertEqual(to_num("1,234.5"), 1234.5)

    def test_score_items_rounding_timing(self):
        # 目标型 tol=20000、w=9999 → 归一化分 0.50005，恰在第 4 位小数中点边界。
        # 表现得分由未舍入的 known_raw / avail 计算后再 R4，展示分由未舍入 perf_raw × 100 后 R1。
        items = [
            {"id": "A", "name": "边界", "price": 50, "w": 9999},
            {"id": "B", "name": "满分", "price": 50, "w": 0},
        ]
        scored = {s.item_id: s for s in score_items(
            items, {"w": 1}, {"w": "higher"},
            None, {"w": {"shape": "target", "lo": 0, "hi": 0, "tol": 20000}})}
        a = scored["A"]
        raw = 1.0 - 9999.0 / 20000.0
        self.assertEqual(a.performance_score, round_half_even(raw, 4))
        self.assertEqual(a.display_score, round_half_even(raw * 100, 1))
        self.assertEqual(a.parts["w"], round_half_even(raw, 4))
        self.assertEqual(a.total, round_half_even(raw, 4))

    def test_fractional_weights_are_not_rounded_before_averaging(self):
        items = [
            {"id": "A", "name": "甲", "price": 50, "m1": 1, "m2": 3},
            {"id": "B", "name": "乙", "price": 50, "m1": 4, "m2": 7},
            {"id": "C", "name": "丙", "price": 50, "m1": 9, "m2": 11},
        ]
        weights = {"m1": 0.3333, "m2": 0.6667}
        scored = score_items(items, weights, {"m1": "higher", "m2": "higher"})
        for s in scored:
            # 完整数据时 performance = known_raw / total_weight（使用未舍入中间量）
            self.assertIsNotNone(s.performance_score)
            self.assertGreaterEqual(s.display_score, 0.0)
            self.assertLessEqual(s.display_score, 100.0)
            self.assertFalse(s.is_data_incomplete)


class ExampleCase(unittest.TestCase):
    def setUp(self):
        self.result, self.errors = decide(CASE)

    def test_case_is_valid(self):
        self.assertEqual(self.errors, [])

    def test_winner_and_runner_up(self):
        self.assertEqual(self.result.winner.name, "折叠不锈钢窄款")
        self.assertEqual(self.result.runner_up.name, "折叠硅胶沥水架")

    def test_rejected_items_have_reasons(self):
        by_name = {r.name: r for r in self.result.rejected}
        self.assertIn("不锈钢单层沥水架", by_name)  # 超预算
        self.assertIn("竹木双层沥水架", by_name)
        self.assertTrue(any("预算" in x for x in by_name["不锈钢单层沥水架"].reasons))
        self.assertGreaterEqual(len(by_name["竹木双层沥水架"].reasons), 2)
        for rej in self.result.rejected:
            self.assertTrue(all(rej.reasons))

    def test_scores_are_deterministic(self):
        again, _ = decide(CASE)
        self.assertEqual(
            [(s.item_id, s.total) for s in self.result.accepted],
            [(s.item_id, s.total) for s in again.accepted],
        )

    def test_counterfactual_is_actionable(self):
        self.assertGreaterEqual(len(self.result.moves), 2)
        metrics = {m.metric for m in self.result.moves}
        self.assertIn("easy_clean", metrics)
        self.assertIn("price", metrics)
        easy = next(m for m in self.result.moves if m.metric == "easy_clean")
        self.assertGreater(easy.target, 4)
        self.assertLess(easy.target, 5)
        # 每条 move 都真正经过「改副本 → 重新评分 → 排第一」验证
        from specpick.engine import load_case
        needs, all_items = load_case(CASE)
        eligible = [it for it in all_items if not hard_reasons(it, needs)]
        runner_id = self.result.runner_up.item_id
        for move in self.result.moves:
            trial = [dict(it) for it in eligible]
            for it in trial:
                if str(it["id"]) == runner_id:
                    it[move.metric] = move.target
            rescored = score_items(
                trial, needs["weights"], needs["directions"],
                needs.get("ranks"), needs.get("shapes") or {})
            self.assertEqual(rescored[0].item_id, runner_id, move)
            self.assertIn(move.outcome, ("反超", "追平"))

    def test_sensitivity_shape(self):
        s = self.result.sensitivity
        self.assertEqual(s["trials"], 6)
        self.assertIn(s["verdict"], ("稳健", "基本稳健", "脆弱"))

    def test_report_contains_key_sections(self):
        text = render_decision(self.result)
        for section in ("## 裁决", "## 淘汰清单", "## 反事实", "## 权重敏感性"):
            self.assertIn(section, text)
        self.assertIn("折叠不锈钢窄款", text)


class EngineUnits(unittest.TestCase):
    def test_all_equal_values_do_not_divide_by_zero(self):
        items = [
            {"id": "x", "name": "X", "price": 10, "m": 3},
            {"id": "y", "name": "Y", "price": 10, "m": 3},
        ]
        scored = score_items(items, {"price": 1, "m": 1}, {"price": "lower", "m": "higher"})
        self.assertEqual(scored[0].total, scored[1].total)

    def test_hard_rule_not_in(self):
        needs = {
            "budget": 100,
            "hard": [{"field": "material", "op": "not_in", "value": ["木质"], "label": "不要木质"}],
        }
        self.assertEqual(hard_reasons({"price": 50, "material": "木质"}, needs)[0], "不要木质（实际 木质，要求 not_in ['木质']）")

    def test_validation_catches_missing_fields(self):
        errors = validate_case(
            {"title": "t", "budget": 10, "weights": {"m": 1}, "directions": {}},
            [{"id": "a", "name": "A", "price": 5, "m": 1}],
        )
        self.assertTrue(any("directions" in e for e in errors))
        self.assertTrue(validate_case({"title": "t"}, []))


class ScoringShapes(unittest.TestCase):
    """同一个数字可以按四种比法算分：范围 / 对数 / 名次 / 越接近目标。"""

    ITEMS = [
        {"id": "a", "name": "小", "price": 10, "m": 200},
        {"id": "b", "name": "中", "price": 10, "m": 5000},
        {"id": "c", "name": "大", "price": 10, "m": 120000},
    ]

    def _scores(self, shape_cfg, items=None, direction="higher", metric="m"):
        items = items or self.ITEMS
        scored = score_items(items, {metric: 1}, {metric: direction}, None, {metric: shape_cfg})
        return {s.name: round(s.total, 4) for s in scored}

    def test_span_is_linear(self):
        got = self._scores({"shape": "span"})
        self.assertEqual(got["小"], 0.0)
        self.assertEqual(got["大"], 1.0)
        self.assertAlmostEqual(got["中"], (5000 - 200) / (120000 - 200), places=4)

    def test_log_keeps_small_value_visible(self):
        got = self._scores({"shape": "log"})
        self.assertEqual(got["小"], 0.0)
        self.assertEqual(got["大"], 1.0)
        # 线性下「中」只有 4%，对数下到五成左右，不至于被打成 0
        self.assertGreater(got["中"], 0.45)
        self.assertLess(got["中"], 0.55)

    def test_log_falls_back_when_non_positive(self):
        items = [
            {"id": "a", "name": "零", "price": 10, "m": 0},
            {"id": "b", "name": "半", "price": 10, "m": 50},
            {"id": "c", "name": "满", "price": 10, "m": 100},
        ]
        got = self._scores({"shape": "log"}, items)
        self.assertEqual(got["零"], 0.0)
        self.assertEqual(got["满"], 1.0)
        self.assertAlmostEqual(got["半"], 0.5, places=4)

    def test_ordinal_ignores_magnitude(self):
        items = [
            {"id": "a", "name": "甲", "price": 10, "m": 41},
            {"id": "b", "name": "乙", "price": 10, "m": 38},
            {"id": "c", "name": "丙", "price": 10, "m": 9000},
        ]
        got = self._scores({"shape": "ordinal"}, items)
        self.assertEqual(got["丙"], 1.0)
        self.assertEqual(got["乙"], 0.0)
        self.assertEqual(got["甲"], 0.5)
        # 换成线性，甲乙会被 9000 压成 0.0003 和 0
        span = self._scores({"shape": "span"}, items)
        self.assertLess(span["甲"], 0.01)

    def test_target_point_full_marks_only_at_goal(self):
        items = [
            {"id": "a", "name": "太轻", "price": 10, "m": 1.2},
            {"id": "b", "name": "正好", "price": 10, "m": 1.6},
            {"id": "c", "name": "太重", "price": 10, "m": 2.1},
        ]
        got = self._scores({"shape": "target", "lo": 1.6, "hi": 1.6, "tol": 0.5}, items)
        self.assertEqual(got["正好"], 1.0)
        self.assertAlmostEqual(got["太轻"], 0.2, places=4)
        self.assertEqual(got["太重"], 0.0)  # 偏出 0.5，正好扣到 0

    def test_target_band_gives_full_marks_inside(self):
        items = [
            {"id": "a", "name": "小屏", "price": 10, "m": 5.4},
            {"id": "b", "name": "正好", "price": 10, "m": 6.3},
            {"id": "c", "name": "大屏", "price": 10, "m": 6.8},
        ]
        got = self._scores({"shape": "target", "lo": 6.1, "hi": 6.5, "tol": 1.0}, items)
        self.assertEqual(got["正好"], 1.0)
        self.assertGreater(got["小屏"], 0.0)
        self.assertLess(got["小屏"], 1.0)

    def test_target_needs_no_second_point(self):
        """区间是绝对标准，只有一件候选有数据也应该给分。"""
        items = [
            {"id": "a", "name": "甲", "price": 10, "m": 1.6},
            {"id": "b", "name": "乙", "price": 10, "m": None},
        ]
        got = self._scores({"shape": "target", "lo": 1.6, "hi": 1.6, "tol": 0.5}, items)
        self.assertEqual(got["甲"], 1.0)

    def test_bad_target_config_is_not_scored(self):
        items = [
            {"id": "a", "name": "甲", "price": 10, "m": 1},
            {"id": "b", "name": "乙", "price": 10, "m": 2},
        ]
        for cfg in ({"shape": "target", "lo": 1, "hi": 1, "tol": 0},
                    {"shape": "target", "lo": 1}):
            got = self._scores(cfg, items)
            self.assertEqual(got, {"甲": 0.0, "乙": 0.0})

    def test_validate_rejects_unknown_shape(self):
        errors = validate_case(
            {"title": "t", "budget": 100, "weights": {"m": 1}, "directions": {"m": "higher"},
             "shapes": {"m": {"shape": "magic"}}},
            [{"id": "a", "name": "A", "price": 5, "m": 1}],
        )
        self.assertTrue(any("shape" in e or "比法" in e for e in errors), errors)

    def test_validate_rejects_target_without_tolerance(self):
        errors = validate_case(
            {"title": "t", "budget": 100, "weights": {"m": 1}, "directions": {"m": "higher"},
             "shapes": {"m": {"shape": "target", "lo": 1, "hi": 2, "tol": 0}}},
            [{"id": "a", "name": "A", "price": 5, "m": 1.5}],
        )
        self.assertTrue(errors)
        self.assertTrue(any("容差" in e or "tol" in e for e in errors), errors)


class UnknownPriceBudgetTests(unittest.TestCase):
    """读不出数字的价格不能默认「没超预算」，要和明确超预算分开说明。"""

    def test_unknown_price_never_passes_budget(self):
        needs = {"budget": 100}
        for raw in ("暂无报价", "", "   ", "面议", None):
            reasons = hard_reasons({"price": raw}, needs)
            self.assertEqual(len(reasons), 1, raw)
            self.assertIn("读不出数字", reasons[0], raw)
            self.assertIn("无法确认是否在预算内", reasons[0], raw)

    def test_over_budget_keeps_its_own_reason(self):
        reasons = hard_reasons({"price": 120}, {"budget": 100})
        self.assertEqual(len(reasons), 1)
        self.assertIn("超出预算", reasons[0])
        self.assertNotIn("读不出数字", reasons[0])

    def test_known_price_within_budget_passes(self):
        self.assertEqual(hard_reasons({"price": 80}, {"budget": 100}), [])
        self.assertEqual(hard_reasons({"price": "¥80"}, {"budget": 100}), [])
        self.assertEqual(hard_reasons({"price": 100}, {"budget": 100}), [])


class PriceSortingTests(unittest.TestCase):
    """总分打平时按价格升序；价格写成数字字符串也要按数值比，读不出数字的排最后。"""

    def _order(self, items):
        scored = score_items(items, {"m": 1}, {"m": "higher"})
        return [(s.name, s.total) for s in scored]

    def test_string_prices_compare_as_numbers(self):
        # 字典序会把 "10" 排在 "9" 前；按数值应是 9 元在前
        items = [
            {"id": "A", "name": "九元", "price": "9", "m": 1},
            {"id": "B", "name": "十元", "price": "10", "m": 1},
        ]
        self.assertEqual(self._order(items), [("九元", 1.0), ("十元", 1.0)])

    def test_mixed_number_and_string_prices_do_not_crash(self):
        # 修复前：Python 排序键里 str 与 int 比较会抛 TypeError
        mixed = [
            {"id": "A", "name": "九元", "price": 9, "m": 1},
            {"id": "B", "name": "十元", "price": "10", "m": 1},
        ]
        all_str = [
            {"id": "A", "name": "九元", "price": "9", "m": 1},
            {"id": "B", "name": "十元", "price": "10", "m": 1},
        ]
        self.assertEqual(self._order(mixed), self._order(all_str))

    def test_unknown_price_sorts_after_known_prices(self):
        items = [
            {"id": "A", "name": "没报价", "price": "暂无报价", "m": 1},
            {"id": "B", "name": "十二元", "price": 12, "m": 1},
            {"id": "C", "name": "空价格", "price": "", "m": 1},
            {"id": "D", "name": "九元", "price": "9", "m": 1},
        ]
        self.assertEqual(self._order(items)[:2], [("九元", 1.0), ("十二元", 1.0)])
        self.assertEqual({name for name, _ in self._order(items)[2:]}, {"没报价", "空价格"})


class MissingMetricTests(unittest.TestCase):
    """缺失的比较项不算格式错误：跳过该项，按有效指标算平均，不放大、不扣分、不编数据。"""

    NEEDS = {
        "title": "t", "budget": 100,
        "weights": {"m1": 1, "m2": 1},
        "directions": {"m1": "higher", "m2": "higher"},
    }
    ITEMS = [
        {"id": "A", "name": "甲", "price": 50, "m1": 30},
        {"id": "B", "name": "乙", "price": 50, "m1": 20, "m2": 100},
        {"id": "C", "name": "丙", "price": 50, "m1": 10, "m2": 200},
    ]

    def test_missing_metric_key_is_not_a_format_error(self):
        self.assertEqual(validate_case(self.NEEDS, self.ITEMS), [])

    def test_missing_hard_field_is_not_a_format_error(self):
        needs = {**self.NEEDS, "hard": [
            {"field": "mat", "op": "!=", "value": "木质", "label": "不要木质"}]}
        # P0.5：缺硬约束字段不再终止整组比较，交给 hard_reasons 按候选淘汰
        self.assertEqual(validate_case(needs, self.ITEMS), [])
        reasons = hard_reasons(self.ITEMS[0], needs)
        self.assertTrue(any("mat" in r and "无法验证" in r for r in reasons), reasons)
        self.assertEqual(hard_reasons({"price": 50, "mat": "不锈钢"}, needs), [])

    def test_missing_metric_does_not_inflate_score(self):
        scored = {s.name: s for s in score_items(
            self.ITEMS, {"m1": 1, "m2": 1}, {"m1": "higher", "m2": "higher"})}
        a = scored["甲"]
        self.assertIsNone(a.parts["m2"])          # 不编数据
        self.assertEqual(a.parts["m1"], 1.0)      # 也不因缺项扣分
        # 修复前：1.0 * 2 / 1 = 2.0（放大到总权重）；现在加权原始分只记实际拿到的 1.0
        self.assertEqual(a.total, 1.0)
        # 表现得分 = 有效指标加权平均 = known / avail = 1.0 / 1
        self.assertEqual(a.performance_score, 1.0)
        self.assertEqual(a.display_score, 100.0)
        self.assertEqual(a.known_weight, 1.0)
        self.assertEqual(a.total_weight, 2.0)
        self.assertEqual(a.data_completeness, 0.5)
        self.assertEqual(a.missing_metrics, ["m2"])
        self.assertTrue(a.is_data_incomplete)
        self.assertTrue(a.is_scorable)
        # 乙：m1 0.5 + m2 0 = 0.5，完整；丙：m1 0 + m2 1 = 1.0，完整
        self.assertEqual(scored["乙"].total, 0.5)
        self.assertEqual(scored["乙"].performance_score, 0.25)
        self.assertEqual(scored["乙"].display_score, 25.0)
        self.assertEqual(scored["乙"].data_completeness, 1.0)
        self.assertFalse(scored["乙"].is_data_incomplete)
        self.assertEqual(scored["丙"].total, 1.0)
        self.assertEqual(scored["丙"].performance_score, 0.5)
        self.assertEqual(scored["丙"].display_score, 50.0)
        # 按表现得分排序：甲 1.0 > 丙 0.5 > 乙 0.25
        self.assertEqual([s.name for s in score_items(
            self.ITEMS, {"m1": 1, "m2": 1}, {"m1": "higher", "m2": "higher"})],
            ["甲", "丙", "乙"])

    def test_missing_key_equals_explicit_none(self):
        absent = [{"id": "A", "name": "甲", "price": 50, "m1": 30},
                  {"id": "B", "name": "乙", "price": 50, "m1": 20, "m2": 100}]
        explicit = [{"id": "A", "name": "甲", "price": 50, "m1": 30, "m2": None},
                    {"id": "B", "name": "乙", "price": 50, "m1": 20, "m2": 100}]
        def snap(items):
            out = score_items(items, {"m1": 1, "m2": 1},
                              {"m1": "higher", "m2": "higher"})
            return [(s.item_id, s.total, s.parts, s.performance_score,
                     s.display_score, s.data_completeness, s.missing_metrics,
                     s.is_data_incomplete, s.is_scorable) for s in out]
        self.assertEqual(snap(absent), snap(explicit))


class ScoringFairnessTests(unittest.TestCase):
    """P0.5：缺失指标不放大得分；数据完整度单独计算；无可评数据不作为赢家。"""

    def test_missing_multiple_metrics_completeness(self):
        items = [
            {"id": "A", "name": "甲", "price": 50, "m1": 10},
            {"id": "B", "name": "乙", "price": 50, "m1": 20, "m2": 5, "m3": 2},
            {"id": "C", "name": "丙", "price": 50, "m1": 30, "m2": 10, "m3": 4},
        ]
        weights = {"m1": 2, "m2": 1, "m3": 1}
        dirs = {"m1": "higher", "m2": "higher", "m3": "higher"}
        got = {s.name: s for s in score_items(items, weights, dirs)}
        a = got["甲"]
        self.assertEqual(a.missing_metrics, ["m2", "m3"])
        self.assertEqual(a.known_weight, 2.0)
        self.assertEqual(a.total_weight, 4.0)
        self.assertEqual(a.data_completeness, 0.5)
        self.assertTrue(a.is_data_incomplete)
        self.assertEqual(a.performance_score, 0.0)   # known=0 / avail=2
        b = got["乙"]
        self.assertEqual(b.missing_metrics, [])
        self.assertEqual(b.data_completeness, 1.0)
        self.assertFalse(b.is_data_incomplete)
        self.assertEqual(b.known_weight, 4.0)

    def test_all_metrics_missing_cannot_score_or_win(self):
        from specpick.engine import Result
        items = [
            {"id": "A", "name": "甲", "price": 50},
            {"id": "B", "name": "乙", "price": 50, "m1": 20, "m2": 100},
            {"id": "C", "name": "丙", "price": 50, "m1": 10, "m2": 200},
        ]
        scored = score_items(items, {"m1": 1, "m2": 1},
                             {"m1": "higher", "m2": "higher"})
        a = scored[-1]
        self.assertEqual(a.name, "甲")
        self.assertIsNone(a.performance_score)
        self.assertIsNone(a.display_score)
        self.assertEqual(a.total, 0.0)
        self.assertEqual(a.data_completeness, 0.0)
        self.assertEqual(a.missing_metrics, ["m1", "m2"])
        self.assertFalse(a.is_scorable)
        # 只有这件候补能评（全部缺数据）时，不能产生推荐赢家
        res = Result(case_id="t", title="t", scene="", budget=100,
                     weights={"m1": 1, "m2": 1},
                     directions={"m1": "higher", "m2": "higher"},
                     shapes={}, hard_rules=[], accepted=[a])
        self.assertIsNone(res.winner)
        self.assertIsNone(res.runner_up)

    def test_complete_items_keep_weighted_behaviour(self):
        items = [
            {"id": "B", "name": "乙", "price": 50, "m1": 20, "m2": 100},
            {"id": "C", "name": "丙", "price": 50, "m1": 10, "m2": 200},
        ]
        scored = score_items(items, {"m1": 1, "m2": 1},
                             {"m1": "higher", "m2": "higher"})
        got = {s.name: s for s in scored}
        for s in scored:
            self.assertEqual(s.total, 1.0)
            self.assertEqual(s.performance_score, 0.5)
            self.assertEqual(s.display_score, 50.0)
            self.assertEqual(s.data_completeness, 1.0)
            self.assertEqual(s.missing_metrics, [])
            self.assertFalse(s.is_data_incomplete)
            self.assertTrue(s.is_scorable)
            # 完整数据时：performance_score = total / total_weight
            self.assertEqual(s.performance_score, round(s.total / s.total_weight, 4))
        self.assertEqual(set(got), {"乙", "丙"})

    def test_display_score_rounding(self):
        items = [
            {"id": "A", "name": "甲", "price": 10, "m": 10},
            {"id": "B", "name": "乙", "price": 10, "m": 20},
            {"id": "C", "name": "丙", "price": 10, "m": 40},
        ]
        scored = {s.name: s for s in score_items(items, {"m": 1}, {"m": "higher"})}
        self.assertEqual(scored["乙"].performance_score, 0.3333)
        self.assertEqual(scored["乙"].display_score, 33.3)


class HardConstraintCandidateTests(unittest.TestCase):
    """P0.5-2：缺硬约束字段只淘汰该候选，其余候选照常比较；未知状态绝不视为满足。"""

    NEIGHBOR = {"budget": 100, "hard": [
        {"field": "mat", "op": "not_in", "value": ["木质"], "label": "不要木质"}]}

    def test_missing_field_none_empty_whitespace_are_all_unknown(self):
        for item in ({"price": 50}, {"price": 50, "mat": None},
                     {"price": 50, "mat": ""}, {"price": 50, "mat": "   "}):
            reasons = hard_reasons(item, self.NEIGHBOR)
            self.assertEqual(reasons, ["缺少 mat 数据，无法验证「不要木质」"], item)
        self.assertEqual(hard_reasons({"price": 50, "mat": "不锈钢"}, self.NEIGHBOR), [])

    def test_blank_string_does_not_pass_not_in_or_not_equal(self):
        # 修复前："" not_in ["木质"] → True、"" != "木质" → True，空值绕过硬约束
        cases = [
            ({"field": "mat", "op": "not_in", "value": ["木质"], "label": "不要木质"}, ""),
            ({"field": "mat", "op": "!=", "value": "木质", "label": "不要木质"}, ""),
            ({"field": "mat", "op": "!=", "value": "木质", "label": "不要木质"}, "   "),
        ]
        for rule, value in cases:
            reasons = hard_reasons({"price": 50, "mat": value}, {"budget": 100, "hard": [rule]})
            self.assertEqual(reasons, [f"缺少 mat 数据，无法验证「{rule['label']}」"], (rule, value))

    def test_unparsable_value_for_numeric_rule_cannot_pass(self):
        rules = [
            {"field": "n", "op": ">=", "value": 8, "label": "至少 8"},
            {"field": "n", "op": "!=", "value": 8, "label": "不能等于 8"},
            {"field": "n", "op": "==", "value": 8, "label": "必须等于 8"},
        ]
        for rule in rules:
            for bad in ("不知道", "没写", "", "   "):
                reasons = hard_reasons({"price": 50, "n": bad}, {"budget": 100, "hard": [rule]})
                self.assertTrue(reasons, (rule, bad))  # 不能当成满足硬约束
        # 正常值照常通过 / 淘汰
        self.assertEqual(hard_reasons(
            {"price": 50, "n": 10},
            {"budget": 100, "hard": [{"field": "n", "op": ">=", "value": 8, "label": "至少 8"}]}), [])
        self.assertEqual(hard_reasons(
            {"price": 50, "n": 10},
            {"budget": 100, "hard": [{"field": "n", "op": "==", "value": 8, "label": "必须等于 8"}]}),
            ["必须等于 8（实际 10，要求 == 8）"])

    def _decide_toml(self, needs_toml: str, items_toml: str):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            (d / "needs.toml").write_text(needs_toml, encoding="utf-8")
            (d / "items.toml").write_text(items_toml, encoding="utf-8")
            return decide(d)

    NEEDS = (
        'title = "t"\nbudget = 500\n'
        '[weights]\nprice = 1\nbattery = 2\n'
        '[directions]\nprice = "lower"\nbattery = "higher"\n'
        '[[hard]]\nfield = "mat"\nop = "not_in"\nvalue = ["木质"]\nlabel = "不要木质"\n'
    )

    def test_missing_hard_field_only_rejects_that_candidate(self):
        items_toml = (
            '[[item]]\nid = "A"\nname = "缺材质"\nprice = 100\nbattery = 10\n'
            '[[item]]\nid = "B"\nname = "木质"\nprice = 100\nbattery = 20\nmat = "木质"\n'
            '[[item]]\nid = "C"\nname = "合格"\nprice = 100\nbattery = 30\nmat = "不锈钢"\n'
            '[[item]]\nid = "D"\nname = "空材质"\nprice = 100\nbattery = 25\nmat = ""\n'
        )
        res, errors = self._decide_toml(self.NEEDS, items_toml)
        self.assertEqual(errors, [])
        self.assertEqual([s.name for s in res.accepted], ["合格"])
        self.assertEqual(res.winner.name, "合格")
        rejected = {r.name: r.reasons for r in res.rejected}
        self.assertEqual(set(rejected), {"缺材质", "木质", "空材质"})
        self.assertEqual(rejected["缺材质"], ["缺少 mat 数据，无法验证「不要木质」"])
        self.assertEqual(rejected["空材质"], ["缺少 mat 数据，无法验证「不要木质」"])
        self.assertTrue(any("木质" in x for x in rejected["木质"]))

    def test_all_candidates_rejected_gives_no_winner(self):
        items_toml = (
            '[[item]]\nid = "A"\nname = "缺材质"\nprice = 100\nbattery = 10\n'
            '[[item]]\nid = "B"\nname = "木质"\nprice = 100\nbattery = 20\nmat = "木质"\n'
        )
        res, errors = self._decide_toml(self.NEEDS, items_toml)
        self.assertEqual(errors, [])
        self.assertEqual(res.accepted, [])
        self.assertEqual(len(res.rejected), 2)
        self.assertIsNone(res.winner)
        self.assertIsNone(res.runner_up)


class CounterfactualVerificationTests(unittest.TestCase):
    """P0.6-2：反事实必须修改副本 → 重新完整评分 → 真实排序胜出；并区分追平/反超。"""

    def _solve(self, items, weights, directions, shapes=None, ranks=None):
        scored = score_items(items, weights, directions, ranks, shapes)
        winner, runner = scored[0], scored[1]
        moves = counterfactual(items, winner, runner, weights, directions, ranks, shapes)
        return scored, winner, runner, moves

    def _verify(self, items, weights, directions, shapes, runner_id, move):
        # 原始数据不能被修改：每次操作副本
        import copy
        before = copy.deepcopy(items)
        trial = [dict(it) for it in items]
        for it in trial:
            if str(it["id"]) == runner_id:
                it[move.metric] = move.target
        rescored = score_items(trial, weights, directions, None, shapes)
        self.assertEqual(items, before)
        self.assertTrue(rescored[0].is_scorable, move)
        self.assertEqual(rescored[0].item_id, runner_id, move)
        return rescored

    def test_span_range_changes_after_modification(self):
        # 两候选 span：B 改到超过 A 后，min/max 随候选池重算；在 x=A 时平分且 id A 胜出，
        # 所以最小可行目标必须严格大于 10（不是旧闭式解算出的 10）。
        items = [
            {"id": "A", "name": "甲", "price": 50, "m": 10},
            {"id": "B", "name": "乙", "price": 50, "m": 5},
        ]
        weights, dirs = {"m": 1}, {"m": "higher"}
        _, _, runner, moves = self._solve(items, weights, dirs)
        self.assertTrue(moves)
        move = moves[0]
        self.assertEqual(move.metric, "m")
        self.assertGreater(move.target, 10.0)
        self.assertEqual(move.outcome, "反超")
        rescored = self._verify(items, weights, dirs, None, runner.item_id, move)
        # 修改后范围确实重算：B 成为最大值，A 变成范围内最低分
        by_id = {s.item_id: s for s in rescored}
        self.assertEqual(by_id["B"].performance_score, 1.0)
        self.assertEqual(by_id["A"].performance_score, 0.0)

    def test_tie_broken_by_item_id_requires_breaking_tie(self):
        # 平分时 item_id 小的 A 排前；B 只追到平分（10）还不够，必须严格反超。
        items = [
            {"id": "A", "name": "甲", "price": 50, "m": 10},
            {"id": "B", "name": "乙", "price": 50, "m": 5},
        ]
        weights, dirs = {"m": 1}, {"m": "higher"}
        _, _, runner, moves = self._solve(items, weights, dirs)
        self.assertEqual(runner.item_id, "B")
        move = moves[0]
        self.assertGreater(move.target, 10.0)
        self.assertEqual(move.outcome, "反超")
        self._verify(items, weights, dirs, None, runner.item_id, move)

    def test_tie_broken_by_price_allows_exact_tie(self):
        # B 价格更低：只要表现得分追平就能按价格胜出，最小目标是精确的 10.0。
        items = [
            {"id": "A", "name": "甲", "price": 100, "m": 10},
            {"id": "B", "name": "乙", "price": 50, "m": 5},
        ]
        weights, dirs = {"m": 1}, {"m": "higher"}
        _, _, runner, moves = self._solve(items, weights, dirs)
        self.assertEqual(runner.item_id, "B")
        move = moves[0]
        self.assertEqual(move.target, 10.0)
        self.assertEqual(move.outcome, "追平")
        self._verify(items, weights, dirs, None, runner.item_id, move)

    def test_target_10004_not_rounded_to_two_decimals(self):
        # 追平阈值就是 10.004；固定保留两位小数会变成 10.00，重新评分无法胜出。
        # 平分时 id "A" 在 "B" 前，因此 10.004 正好让挑战者 A 靠 id 胜出。
        items = [
            {"id": "B", "name": "原第一", "price": 50, "m": 10.004},
            {"id": "A", "name": "挑战者", "price": 50, "m": 10},
        ]
        weights, dirs = {"m": 1}, {"m": "higher"}
        scored, winner, runner, moves = self._solve(items, weights, dirs)
        self.assertEqual(winner.item_id, "B")
        self.assertEqual(runner.item_id, "A")
        self.assertTrue(moves)
        move = moves[0]
        self.assertAlmostEqual(move.target, 10.004, places=6)
        self.assertNotEqual(move.target, 10.0)
        self.assertEqual(move.outcome, "追平")
        self._verify(items, weights, dirs, None, runner.item_id, move)

    def test_log_range_changes_after_modification(self):
        items = [
            {"id": "B", "name": "原第一", "price": 50, "m": 1000},
            {"id": "A", "name": "挑战者", "price": 50, "m": 10},
        ]
        weights, dirs = {"m": 1}, {"m": "higher"}
        shapes = {"m": {"shape": "log"}}
        scored, winner, runner, moves = self._solve(items, weights, dirs, shapes)
        self.assertEqual(winner.item_id, "B")
        self.assertTrue(moves)
        move = moves[0]
        # 对数范围重算后，挑战者要追到原最大值附近；id 有利所以可精确追平
        self.assertAlmostEqual(move.target, 1000.0, places=4)
        self.assertEqual(move.outcome, "追平")
        rescored = self._verify(items, weights, dirs, shapes, runner.item_id, move)
        self.assertEqual(rescored[0].item_id, "A")

    def test_missing_metric_and_incomplete_candidate(self):
        # 甲完整、乙缺 m2（数据完整度低）、丙完整；按完整度/表现分排序后，
        # 反事实必须在包含缺失候选的真实候选池里重新评分验证，并考虑完整度排序。
        items = [
            {"id": "甲", "name": "甲", "price": 50, "m1": 10, "m2": 10},
            {"id": "乙", "name": "乙", "price": 50, "m1": 10},
            {"id": "丙", "name": "丙", "price": 50, "m1": 0, "m2": 20},
        ]
        weights = {"m1": 1, "m2": 1}
        dirs = {"m1": "higher", "m2": "higher"}
        scored, winner, runner, moves = self._solve(items, weights, dirs)
        # 乙表现分 1.0、完整度 50%，数据不完整但表现分仍第一
        self.assertEqual(winner.item_id, "乙")
        self.assertTrue(winner.is_data_incomplete)
        self.assertTrue(moves)
        for move in moves:
            self.assertIn(move.outcome, ("反超", "追平"))
            self._verify(items, weights, dirs, None, runner.item_id, move)

    def test_large_values_and_high_precision_quantization(self):
        # 两候选 span：A 的值在 MAX_ABS 附近，好点 up*10^4 超过 2^53，验证 BigInt/精确整数递增
        items = [
            {"id": "A", "name": "甲", "price": 100, "m": 999999999999.0002},
            {"id": "B", "name": "乙", "price": 50, "m": 900000000000},
        ]
        weights, dirs = {"m": 1}, {"m": "higher"}
        _, winner, runner, moves = self._solve(items, weights, dirs)
        self.assertEqual(winner.item_id, "A")
        self.assertEqual(runner.item_id, "B")
        move = moves[0]
        self.assertEqual(move.metric, "m")
        self.assertEqual(move.target, 999999999999.0002)
        self.assertEqual(move.outcome, "追平")
        self._verify(items, weights, dirs, None, runner.item_id, move)

        # 8 位小数 + 1e8 量级：good*10^8 也超过 2^53，验证高精度格点
        a = 100000000.12345679
        items = [
            {"id": "A", "name": "甲", "price": 100, "m": a},
            {"id": "B", "name": "乙", "price": 50, "m": 100000000},
        ]
        _, winner, runner, moves = self._solve(items, weights, dirs)
        self.assertEqual(winner.item_id, "A")
        self.assertEqual(runner.item_id, "B")
        move = moves[0]
        self.assertEqual(move.target, a)
        self.assertEqual(move.outcome, "追平")
        self._verify(items, weights, dirs, None, runner.item_id, move)

    def test_quantized_grid_boundary_with_target_shape(self):
        # 目标型阈值落在 0.9999~1.0 之间；m=1 时与 A 同分但 id 靠后仍输，必须降到 4 位格点 0.9999
        items = [
            {"id": "A", "name": "甲", "price": 50, "m": 1},
            {"id": "B", "name": "乙", "price": 50, "m": 3},
        ]
        weights, dirs = {"m": 1}, {"m": "higher"}
        shapes = {"m": {"shape": "target", "lo": 0, "hi": 0, "tol": 7}}
        scored, winner, runner, moves = self._solve(items, weights, dirs, shapes)
        self.assertEqual(winner.item_id, "A")
        self.assertEqual(runner.item_id, "B")
        move = moves[0]
        self.assertEqual(move.target, 0.9999)
        self._verify(items, weights, dirs, shapes, runner.item_id, move)

    def test_no_feasible_target_returns_empty(self):
        # 单一目标型指标，双方都已在最优区间内拿满分；挑战者再怎么改也加不了分 → 明确无解。
        items = [
            {"id": "A", "name": "甲", "price": 50, "m": 5},
            {"id": "B", "name": "乙", "price": 50, "m": 6},
        ]
        weights, dirs = {"m": 1}, {"m": "higher"}
        shapes = {"m": {"shape": "target", "lo": 0, "hi": 10, "tol": 5}}
        scored, winner, runner, moves = self._solve(items, weights, dirs, shapes)
        self.assertEqual(winner.item_id, "A")
        self.assertEqual(moves, [])


class SensitivityAndDecideTests(unittest.TestCase):
    """P0.6-3：可评分候选少于 2 个不跑 sensitivity；全不可评分不得输出「稳健」。"""

    def test_all_unscorable_no_sensitivity_and_no_verdict(self):
        from specpick.engine import evaluate
        needs = {"title": "t", "budget": 100,
                 "weights": {"m": 1}, "directions": {"m": "higher"}}
        items = [{"id": "A", "name": "甲", "price": 50},
                 {"id": "B", "name": "乙", "price": 50}]
        res, errors = evaluate("t", needs, items)
        self.assertEqual(errors, [])
        self.assertIsNone(res.winner)
        self.assertIsNone(res.runner_up)
        self.assertEqual(res.moves, [])
        self.assertEqual(res.sensitivity, {})
        # 直接调用 sensitivity 也不能给出「稳健」
        from specpick.engine import sensitivity
        sens = sensitivity(items, needs["weights"], needs["directions"])
        self.assertEqual(sens["verdict"], "无法评估")
        self.assertEqual(sens["trials"], 0)

    def test_single_scorable_skips_sensitivity(self):
        from specpick.engine import evaluate
        needs = {"title": "t", "budget": 100,
                 "weights": {"m": 1}, "directions": {"m": "higher"},
                 "shapes": {"m": {"shape": "target", "lo": 0, "hi": 10, "tol": 5}}}
        items = [{"id": "A", "name": "甲", "price": 50, "m": 5},
                 {"id": "B", "name": "乙", "price": 50}]
        res, errors = evaluate("t", needs, items)
        self.assertEqual(errors, [])
        self.assertEqual(res.winner.item_id, "A")
        self.assertIsNone(res.runner_up)
        self.assertEqual(res.moves, [])
        self.assertEqual(res.sensitivity, {})

    def test_two_scorable_runs_sensitivity_with_same_driver(self):
        from specpick.engine import evaluate
        needs = {"title": "t", "budget": 100,
                 "weights": {"m": 1}, "directions": {"m": "higher"}}
        items = [{"id": "A", "name": "甲", "price": 50, "m": 3},
                 {"id": "B", "name": "乙", "price": 50, "m": 5}]
        res, errors = evaluate("t", needs, items)
        self.assertEqual(errors, [])
        self.assertEqual(res.winner.item_id, "B")
        self.assertEqual(res.runner_up.item_id, "A")
        self.assertEqual(res.sensitivity["trials"], 2)
        self.assertIn(res.sensitivity["verdict"], ("稳健", "基本稳健", "脆弱"))

    def test_all_rejected_gives_empty_sensitivity(self):
        from specpick.engine import evaluate
        needs = {"title": "t", "budget": 10,
                 "weights": {"m": 1}, "directions": {"m": "higher"}}
        items = [{"id": "A", "name": "甲", "price": 50, "m": 3},
                 {"id": "B", "name": "乙", "price": 60, "m": 5}]
        res, errors = evaluate("t", needs, items)
        self.assertEqual(errors, [])
        self.assertEqual(res.accepted, [])
        self.assertIsNone(res.winner)
        self.assertEqual(res.moves, [])
        self.assertEqual(res.sensitivity, {})

    def test_zero_weight_and_invalid_weight(self):
        from specpick.engine import evaluate
        base = {"title": "t", "budget": 100, "directions": {"m": "higher"}}
        items = [{"id": "A", "name": "甲", "price": 50, "m": 3},
                 {"id": "B", "name": "乙", "price": 50, "m": 5}]
        res, errors = evaluate("t", {**base, "weights": {"m": 0}}, items)
        self.assertEqual(errors, [])
        self.assertIsNone(res.winner)
        self.assertEqual(res.sensitivity, {})
        for bad in (-1, True, "2", float("nan"), float("inf")):
            _, errs = evaluate("t", {**base, "weights": {"m": bad}}, items)
            self.assertTrue(errs, bad)
            self.assertTrue(any("weights.m" in e for e in errs), (bad, errs))


class ValidationBoundaryTests(unittest.TestCase):
    """P0.6-4：输入校验、in/not_in 类型与空白、非法数值、全角数字、原型链操作符。"""

    def test_operator_must_be_own_supported_name(self):
        needs = {"title": "t", "budget": 100,
                 "weights": {"m": 1}, "directions": {"m": "higher"},
                 "hard": [{"field": "n", "op": "toString", "value": 8, "label": "非法"}]}
        errors = validate_case(needs, [{"id": "A", "name": "甲", "price": 50, "m": 1, "n": 9}])
        self.assertTrue(any("不支持的操作符" in e for e in errors), errors)

    def test_budget_type_is_validated_not_crashing(self):
        for bad in ("1万", True, float("nan"), float("inf"), -1):
            errors = validate_case(
                {"title": "t", "budget": bad,
                 "weights": {"m": 1}, "directions": {"m": "higher"}},
                [{"id": "A", "name": "甲", "price": 50, "m": 1}],
            )
            self.assertTrue(any("budget" in e for e in errors), (bad, errors))
        # 直接调用 hard_reasons 也不应抛异常
        reasons = hard_reasons({"price": 50}, {"budget": "1万"})
        self.assertTrue(any("预算配置无效" in r for r in reasons), reasons)

    def test_weight_shapes_reject_bool_nan_infinity(self):
        items = [{"id": "A", "name": "甲", "price": 50, "m": 1}]
        for bad in (True, False, float("nan"), float("inf"), "2"):
            needs = {"title": "t", "budget": 100,
                     "weights": {"m": bad}, "directions": {"m": "higher"}}
            self.assertTrue(any("weights.m" in e for e in validate_case(needs, items)), bad)
        needs = {"title": "t", "budget": 100,
                 "weights": {"m": 1}, "directions": {"m": "higher"},
                 "shapes": {"m": {"shape": "target", "lo": True, "hi": 1, "tol": 1}}}
        self.assertTrue(any("必须给数字 lo" in e for e in validate_case(needs, items)))
        needs["shapes"]["m"] = {"shape": "target", "lo": 0, "hi": 1, "tol": float("inf")}
        self.assertTrue(any("必须给数字 tol" in e for e in validate_case(needs, items)))

    def test_not_in_trims_strings_and_handles_numeric_actual(self):
        needs = {"budget": 100, "hard": [
            {"field": "mat", "op": "not_in", "value": ["木质"], "label": "不要木质"},
            {"field": "code", "op": "not_in", "value": "木质", "label": "编号不是木质"},
        ]}
        self.assertTrue(hard_reasons({"price": 50, "mat": "  木质  ", "code": 123}, needs))
        self.assertEqual(hard_reasons({"price": 50, "mat": " 不锈钢 ", "code": 123}, needs), [])
        # 数字候选 + 字符串型规则值：Python 不再抛 TypeError，与 JS 同样按子串判断
        reasons = hard_reasons({"price": 50, "mat": "不锈钢", "code": "木质"}, needs)
        self.assertTrue(any("编号不是木质" in r for r in reasons), reasons)

    def test_nan_metric_is_missing_data(self):
        items = [{"id": "A", "name": "甲", "price": 50, "m": float("nan")},
                 {"id": "B", "name": "乙", "price": 50, "m": 10},
                 {"id": "C", "name": "丙", "price": 50, "m": 20}]
        scored = {s.item_id: s for s in score_items(items, {"m": 1}, {"m": "higher"})}
        self.assertIsNone(scored["A"].parts["m"])
        self.assertEqual(scored["A"].missing_metrics, ["m"])
        self.assertFalse(scored["A"].is_scorable)

    def test_fullwidth_digits_are_rejected_consistently(self):
        self.assertIsNone(to_num("１２３"))
        self.assertIsNone(to_num("１２．５"))
        self.assertEqual(to_num("123"), 123.0)

    def test_all_unscorable_report_does_not_call_decisive_metrics_in_html(self):
        # 静态检查网页逻辑：decisiveMetrics 在无赢家/可评分不足 2 时提前返回 null
        from pathlib import Path
        html = (Path(__file__).resolve().parent.parent / "web" / "index.html").read_text(encoding="utf-8")
        self.assertIn("if(!r.winner || scorableCount < 2) return null;", html)


class ReportDisplayTests(unittest.TestCase):
    """P0.5-3：报告要显示表现得分、数据完整度、缺失指标和数据不足提醒。"""

    def _render(self, items, weights):
        dirs = {m: "higher" for m in weights}
        scored = score_items(items, weights, dirs)
        res = Result(case_id="t", title="t", scene="", budget=100,
                     weights=weights, directions=dirs, shapes={}, hard_rules=[],
                     accepted=scored)
        return res, render_decision(res)

    def test_incomplete_winner_gets_warning(self):
        res, text = self._render(
            [{"id": "A", "name": "甲", "price": 50, "m1": 30},
             {"id": "B", "name": "乙", "price": 50, "m1": 20, "m2": 100},
             {"id": "C", "name": "丙", "price": 50, "m1": 10, "m2": 200}],
            {"m1": 1, "m2": 1},
        )
        self.assertEqual(res.winner.name, "甲")
        self.assertTrue(res.winner.is_data_incomplete)
        self.assertIn("当前已知数据下领先，但数据不完整，结论需谨慎。", text)
        self.assertIn("表现得分", text)
        self.assertIn("数据完整度", text)
        self.assertIn("缺失指标", text)
        self.assertIn("数据不完整，结论需谨慎", text)
        self.assertIn("50%", text)

    def test_unscorable_item_shown_as_cannot_score(self):
        res, text = self._render(
            [{"id": "A", "name": "空数据", "price": 50},
             {"id": "B", "name": "乙", "price": 50, "m1": 20},
             {"id": "C", "name": "丙", "price": 50, "m1": 10}],
            {"m1": 1},
        )
        self.assertEqual(res.winner.name, "乙")
        self.assertIn("无法评分", text)
        by_name = {s.name: s for s in res.accepted}
        self.assertFalse(by_name["空数据"].is_scorable)
        self.assertIsNone(by_name["空数据"].performance_score)

    def test_all_unscorable_has_no_winner_and_explains(self):
        res, text = self._render(
            [{"id": "A", "name": "甲", "price": 50},
             {"id": "B", "name": "乙", "price": 50}],
            {"m1": 1},
        )
        self.assertIsNone(res.winner)
        self.assertIn("不产生推荐赢家", text)
        self.assertIn("无法评分", text)
        self.assertNotIn("胜出（表现得分", text)

    def test_report_explains_globally_unscorable_metric(self):
        # m2 只有 1 个候选有值（非 target 的 span）：全局不可评分，不进总权重
        res, text = self._render(
            [{"id": "A", "name": "甲", "price": 50, "m1": 10, "m2": 1},
             {"id": "B", "name": "乙", "price": 50, "m1": 20}],
            {"m1": 1, "m2": 1},
        )
        self.assertIn("全局不可评分指标", text)
        self.assertIn("m2", text)
        self.assertNotIn("即可追平或反超", text)

    def test_counterfactual_wording_is_verified_not_overclaimed(self):
        needs = {"title": "t", "budget": 100,
                 "weights": {"m": 1}, "directions": {"m": "higher"}}
        items = [{"id": "A", "name": "甲", "price": 100, "m": 10},
                 {"id": "B", "name": "乙", "price": 50, "m": 5}]
        res, errors = evaluate("t", needs, items)
        self.assertEqual(errors, [])
        self.assertTrue(res.moves)
        text = render_decision(res)
        self.assertIn("重新评分后表现得分追平", text)
        self.assertNotIn("即可追平或反超", text)
        # 无可行目标时有明确的无法实现说明
        needs = {"title": "t", "budget": 100,
                 "weights": {"m": 1}, "directions": {"m": "higher"},
                 "shapes": {"m": {"shape": "target", "lo": 0, "hi": 10, "tol": 5}}}
        items = [{"id": "A", "name": "甲", "price": 50, "m": 5},
                 {"id": "B", "name": "乙", "price": 50, "m": 6}]
        result, errors = evaluate("t", needs, items)
        self.assertEqual(errors, [])
        self.assertEqual(result.moves, [])
        text = render_decision(result)
        self.assertIn("没有任何单字段改动能让第二名胜出", text)

    def test_playground_summary_uses_display_score_not_total(self):
        import importlib.util
        path = Path(__file__).resolve().parent.parent / "playground" / "server.py"
        spec = importlib.util.spec_from_file_location("pg_server", path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        res = Result(case_id="t", title="t", scene="", budget=100,
                     weights={"m": 1}, directions={"m": "higher"},
                     shapes={}, hard_rules=[], accepted=score_items(
                         [{"id": "A", "name": "甲", "price": 50, "m": 10},
                          {"id": "B", "name": "乙", "price": 50, "m": 5}],
                         {"m": 1}, {"m": "higher"}))
        summary = mod.summary_of(res)
        self.assertIn("display_score", summary)
        self.assertNotIn("total", summary)
        self.assertEqual(summary["display_score"], 100.0)
        self.assertEqual(summary["data_completeness"], 1.0)


class ReviewReport(unittest.TestCase):
    def test_review_summary(self):
        text = render_review(
            [
                {"case": "a", "picked": "A", "would_rebuy": True, "used_per_week": 5, "lesson": "x"},
                {"case": "b", "picked": "B", "would_rebuy": False, "used_per_week": 0.2, "lesson": "y"},
            ]
        )
        self.assertIn("50%", text)
        self.assertIn("低频提醒", text)
        self.assertIn("经验修正", text)


if __name__ == "__main__":
    unittest.main()
