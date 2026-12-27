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
            mod_item = None
            for it in trial:
                if str(it["id"]) == runner_id:
                    it[move.metric] = move.target
                    mod_item = it
            self.assertEqual(hard_reasons(mod_item, needs), [], move)
            rescored = score_items(
                trial, needs["weights"], needs["directions"],
                needs.get("ranks"), needs.get("shapes") or {})
            self.assertEqual(rescored[0].item_id, runner_id, move)
            self.assertTrue(rescored[0].is_recommendable, move)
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

    def test_negative_price_is_not_free(self):
        for raw in (-1, "-0.01"):
            self.assertIn("价格不能为负数", hard_reasons({"price": raw}, {"budget": 100})[0])
        self.assertEqual(hard_reasons({"price": 0}, {"budget": 0}), [])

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
        # P0-1：甲完整度 50%，可评分但不可推荐（低于 60% 门槛）
        self.assertFalse(a.is_recommendable)
        # 乙：m1 0.5 + m2 0 = 0.5，完整；丙：m1 0 + m2 1 = 1.0，完整
        self.assertEqual(scored["乙"].total, 0.5)
        self.assertEqual(scored["乙"].performance_score, 0.25)
        self.assertEqual(scored["乙"].display_score, 25.0)
        self.assertEqual(scored["乙"].data_completeness, 1.0)
        self.assertFalse(scored["乙"].is_data_incomplete)
        self.assertTrue(scored["乙"].is_recommendable)
        self.assertEqual(scored["丙"].total, 1.0)
        self.assertEqual(scored["丙"].performance_score, 0.5)
        self.assertEqual(scored["丙"].display_score, 50.0)
        self.assertTrue(scored["丙"].is_recommendable)
        # 排序分三组：可推荐(丙 0.5 > 乙 0.25)在前，可评分但不足(甲)在后
        self.assertEqual([s.name for s in score_items(
            self.ITEMS, {"m1": 1, "m2": 1}, {"m1": "higher", "m2": "higher"})],
            ["丙", "乙", "甲"])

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
                     s.is_data_incomplete, s.is_scorable, s.is_recommendable)
                    for s in out]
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

    def _solve(self, items, weights, directions, shapes=None, ranks=None, needs=None):
        scored = score_items(items, weights, directions, ranks, shapes)
        winner, runner = scored[0], scored[1]
        full_needs = needs or {
            "title": "t", "budget": 1e12,
            "weights": weights, "directions": directions,
            "ranks": ranks or {}, "shapes": shapes or {},
        }
        moves = counterfactual(items, winner, runner, full_needs)
        return scored, winner, runner, moves

    def _verify(self, items, weights, directions, shapes, runner_id, move, needs=None, ranks=None):
        # 原始数据不能被修改：每次操作副本
        import copy
        before = copy.deepcopy(items)
        trial = [dict(it) for it in items]
        mod_item = None
        for it in trial:
            if str(it["id"]) == runner_id:
                it[move.metric] = move.target
                mod_item = it
        rescored = score_items(trial, weights, directions, ranks, shapes)
        self.assertEqual(items, before)
        # P0-1 + P0-2：挑战者修改后必须过全部预算/硬约束、可推荐且真实第一
        if needs is not None:
            self.assertEqual(hard_reasons(mod_item, needs), [], move)
        self.assertTrue(rescored[0].is_recommendable, move)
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
        # 甲完整、乙缺 m2（完整度 50%）、丙完整。P0-1：乙可评分但不可推荐，
        # 不能成为赢家，也不参与反事实；反事实只在可推荐候选（甲、丙）之间生成。
        items = [
            {"id": "甲", "name": "甲", "price": 50, "m1": 10, "m2": 10},
            {"id": "乙", "name": "乙", "price": 50, "m1": 10},
            {"id": "丙", "name": "丙", "price": 50, "m1": 0, "m2": 20},
        ]
        weights = {"m1": 1, "m2": 1}
        dirs = {"m1": "higher", "m2": "higher"}
        scored, winner, runner, moves = self._solve(items, weights, dirs)
        by_id = {s.item_id: s for s in scored}
        # 乙表现分 1.0 但完整度 50%：可评分、数据不完整、不可推荐
        self.assertEqual(by_id["乙"].performance_score, 1.0)
        self.assertTrue(by_id["乙"].is_data_incomplete)
        self.assertTrue(by_id["乙"].is_scorable)
        self.assertFalse(by_id["乙"].is_recommendable)
        # 赢家与第二名都只从可推荐候选（甲、丙）里取；二者同分 0.5，按 item_id 丙在前
        self.assertEqual(winner.item_id, "丙")
        self.assertTrue(winner.is_recommendable)
        self.assertEqual(runner.item_id, "甲")
        # 反事实仍在包含缺失候选的真实候选池里重评分，挑战者必须是可推荐候选
        for move in moves:
            self.assertIn(move.outcome, ("反超", "追平"))
            self._verify(items, weights, dirs, None, runner.item_id, move)

    def test_below_threshold_runner_never_recommended_by_counterfactual(self):
        # P0-1：低完整度候选（50%）即使表现分最高，也不能通过反事实被抬成赢家。
        # 反事实的挑战者是第二名（可推荐），修改后必须仍可推荐并真实第一。
        items = [
            {"id": "甲", "name": "甲", "price": 50, "m1": 10, "m2": 10},
            {"id": "乙", "name": "乙", "price": 50, "m1": 10},
            {"id": "丙", "name": "丙", "price": 50, "m1": 0, "m2": 20},
        ]
        weights = {"m1": 1, "m2": 1}
        dirs = {"m1": "higher", "m2": "higher"}
        from specpick.engine import evaluate
        res, errors = evaluate("t", {"title": "t", "budget": 100,
                                     "weights": weights, "directions": dirs}, items)
        self.assertEqual(errors, [])
        # 赢家是甲/丙中的一个（同分按 item_id 丙在前），绝不可能是完整度 50% 的乙
        self.assertIn(res.winner.item_id, ("甲", "丙"))
        self.assertTrue(res.winner.is_recommendable)
        # 每条反事实的目标应用后，挑战者仍可推荐且第一
        for move in res.moves:
            trial = [dict(it) for it in items]
            for it in trial:
                if str(it["id"]) == res.runner_up.item_id:
                    it[move.metric] = move.target
            rescored = score_items(trial, weights, dirs)
            self.assertTrue(rescored[0].is_recommendable, move)
            self.assertEqual(rescored[0].item_id, res.runner_up.item_id, move)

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


class CounterfactualLegalityTests(unittest.TestCase):
    """P0-2：反事实目标必须满足预算、全部硬约束、显式量表范围、非负价格、
    60% 完整度与推荐资格、完整重评分第一名，且不虚构缺失值、不改原输入。"""

    def _assert_legal_moves(self, needs, all_items, moves, runner_id):
        from specpick.engine import _applicable_metrics
        ranks = needs.get("ranks") or {}
        shapes = needs.get("shapes") or {}
        weights, dirs = needs["weights"], needs["directions"]
        eligible = [it for it in all_items if not hard_reasons(it, needs)]
        applicable = _applicable_metrics(all_items, weights, ranks)
        base_rescored = score_items(eligible, weights, dirs, ranks, shapes, applicable)
        base_ch = next(s for s in base_rescored if s.item_id == runner_id)
        for mv in moves:
            self.assertIn(mv.metric, weights, mv)
            # 档位指标不得给出数值档位目标
            self.assertFalse(ranks.get(mv.metric), (mv, "档位指标不应生成数值目标"))
            # 不虚构原本缺失的指标值
            orig_ch = next(it for it in eligible if str(it["id"]) == runner_id)
            self.assertIsNotNone(to_num(orig_ch.get(mv.metric), ranks.get(mv.metric)), mv)
            self.assertIsInstance(mv.target, (int, float))
            self.assertNotIsInstance(mv.target, bool)
            self.assertTrue(mv.target == mv.target and abs(mv.target) <= 1e12, mv)
            trial = [dict(it) for it in eligible]
            mod_item = None
            for it in trial:
                if str(it["id"]) == runner_id:
                    it[mv.metric] = mv.target
                    mod_item = it
            # 预算 + 全部硬约束复用 hard_reasons
            self.assertEqual(hard_reasons(mod_item, needs), [], mv)
            # 非负价格
            self.assertGreaterEqual(to_num(mod_item.get("price")), 0, mv)
            # 显式 bounds 上下限
            b = (needs.get("bounds") or {}).get(mv.metric) or {}
            if "min" in b:
                self.assertGreaterEqual(mv.target, float(b["min"]), mv)
            if "max" in b:
                self.assertLessEqual(mv.target, float(b["max"]), mv)
            # 完整重评分后真实第一，可推荐且完整度分母不变
            rescored = score_items(trial, weights, dirs, ranks, shapes, applicable)
            self.assertEqual(rescored[0].item_id, runner_id, mv)
            new_ch = next(s for s in rescored if s.item_id == runner_id)
            self.assertTrue(new_ch.is_scorable and new_ch.is_recommendable, mv)
            self.assertEqual(new_ch.total_weight, base_ch.total_weight, mv)

    def test_counterfactual_rejects_target_violating_hard_upper_bound(self):
        # 旧版给 m=10.0001（>10 违反硬约束）；修复后不得返回任何违反 m<=10 的目标
        needs = {"title": "t", "budget": 100,
                 "weights": {"m": 1}, "directions": {"m": "higher"},
                 "hard": [{"field": "m", "op": "<=", "value": 10, "label": "m不超过10"}]}
        items = [{"id": "A", "name": "甲", "price": 50, "m": 10},
                 {"id": "B", "name": "乙", "price": 50, "m": 5}]
        res, errors = evaluate("t", needs, items)
        self.assertEqual(errors, [])
        self.assertEqual(res.moves, [])
        # 外部审查夹具：target 形状下旧版返回 1.2501（违反 <=1）
        needs2 = {"title": "t", "budget": 100,
                  "weights": {"m": 1}, "directions": {"m": "higher"},
                  "shapes": {"m": {"shape": "target", "lo": 1, "hi": 5, "tol": 1.25}},
                  "hard": [{"field": "m", "op": "<=", "value": 1, "label": "m不超过1"}]}
        items2 = [{"id": "Z", "name": "甲", "price": 50, "m": 1},
                  {"id": "A", "name": "乙", "price": 50, "m": 0.5}]
        r2, _ = evaluate("t2", needs2, items2)
        for m in r2.moves:
            self.assertLessEqual(m.target, 1.0, m)
        self._assert_legal_moves(needs2, items2, r2.moves, r2.runner_up.item_id if r2.runner_up else "")

    def test_counterfactual_rejects_lower_and_strict_bounds(self):
        # 严格小于 m < 2：B 在 (1.5, 2) 内有合法解，返回的任何目标必须严格 < 2
        lt_needs = {"title": "t", "budget": 100, "weights": {"m": 1},
                    "directions": {"m": "higher"},
                    "hard": [{"field": "m", "op": "<", "value": 2, "label": "m小于2"}]}
        lt_items = [{"id": "A", "name": "甲", "price": 50, "m": 1.5},
                    {"id": "B", "name": "乙", "price": 50, "m": 1.0}]
        lt_res, errors = evaluate("lt", lt_needs, lt_items)
        self.assertEqual(errors, [])
        self.assertTrue(lt_res.moves)
        for m in lt_res.moves:
            self.assertLess(m.target, 2.0)
        self._assert_legal_moves(lt_needs, lt_items, lt_res.moves, "B")

        # 下界 m >= 5 且越小越好：B 要赢必须降到 5 以下，全部属于非法目标 -> 无解
        ge_needs = {"title": "t", "budget": 100, "weights": {"m": 1},
                    "directions": {"m": "lower"},
                    "hard": [{"field": "m", "op": ">=", "value": 5, "label": "m至少5"}]}
        ge_items = [{"id": "A", "name": "甲", "price": 50, "m": 5},
                    {"id": "B", "name": "乙", "price": 50, "m": 10}]
        ge_res, _ = evaluate("ge", ge_needs, ge_items)
        self.assertEqual(ge_res.moves, [])

        # 严格大于 m > 5 且越小越好：B 在 (5, 6) 内有合法解，任何返回目标必须严格 > 5
        gt_needs = {"title": "t", "budget": 100, "weights": {"m": 1},
                    "directions": {"m": "lower"},
                    "hard": [{"field": "m", "op": ">", "value": 5, "label": "m大于5"}]}
        gt_items = [{"id": "A", "name": "甲", "price": 50, "m": 6},
                    {"id": "B", "name": "乙", "price": 50, "m": 10}]
        gt_res, _ = evaluate("gt", gt_needs, gt_items)
        self.assertTrue(gt_res.moves)
        for m in gt_res.moves:
            self.assertGreater(m.target, 5.0)
        self._assert_legal_moves(gt_needs, gt_items, gt_res.moves, "B")

    def test_counterfactual_rejects_target_over_budget(self):
        needs = {"title": "t", "budget": 100,
                 "weights": {"price": 1}, "directions": {"price": "higher"}}
        items = [{"id": "A", "name": "甲", "price": 100},
                 {"id": "B", "name": "乙", "price": 80}]
        res, _ = evaluate("t", needs, items)
        self.assertEqual(res.moves, [])
        # 加一个可合法改动的第二指标时，其他指标可给解，但 price 仍不得超预算
        needs["weights"]["m"] = 1
        needs["directions"]["m"] = "higher"
        items[0]["m"], items[1]["m"] = 10, 6
        res2, _ = evaluate("t2", needs, items)
        for mv in res2.moves:
            self.assertNotEqual(mv.metric, "price", mv)

    def test_counterfactual_never_suggests_negative_price(self):
        needs = {"title": "t", "budget": 100,
                 "weights": {"price": 1}, "directions": {"price": "lower"}}
        items = [{"id": "A", "name": "零元", "price": 0},
                 {"id": "B", "name": "十元", "price": 10}]
        res, _ = evaluate("t", needs, items)
        self.assertEqual(res.moves, [])
        # 即使显式 bounds 写了负数下界，price 仍不允许为负
        needs["bounds"] = {"price": {"min": -100, "max": 100}}
        res2, _ = evaluate("t2", needs, items)
        self.assertEqual(res2.moves, [])

    def test_counterfactual_defined_scale_bounds_enforced(self):
        up_needs = {"title": "t", "budget": 1000,
                    "weights": {"m": 2, "price": 1},
                    "directions": {"m": "higher", "price": "lower"},
                    "bounds": {"m": {"min": 1, "max": 5}}}
        items = [{"id": "A", "name": "甲", "price": 100, "m": 5},
                 {"id": "B", "name": "乙", "price": 100, "m": 4}]
        res, _ = evaluate("scale_up", up_needs, items)
        self.assertEqual([m for m in res.moves if m.metric == "m"], [])
        # 显式 max=5 合法且可达：id A 在前的挑战者追到 5 即合法胜出
        up_needs_ok = dict(up_needs)
        items_ok = [{"id": "Z", "name": "原第一", "price": 100, "m": 5},
                    {"id": "A", "name": "挑战者", "price": 100, "m": 4}]
        res_ok, _ = evaluate("scale_ok", up_needs_ok, items_ok)
        m_moves = [m for m in res_ok.moves if m.metric == "m"]
        self.assertTrue(m_moves)
        self.assertLessEqual(m_moves[0].target, 5.0)
        self._assert_legal_moves(up_needs_ok, items_ok, res_ok.moves, "A")
        # 下界 min=1
        lo_needs = {"title": "t", "budget": 1000, "weights": {"m": 1},
                    "directions": {"m": "lower"}, "bounds": {"m": {"min": 1}}}
        lo_items = [{"id": "A", "name": "甲", "price": 100, "m": 1},
                    {"id": "B", "name": "乙", "price": 100, "m": 4}]
        lo_res, _ = evaluate("scale_lo", lo_needs, lo_items)
        self.assertEqual([m for m in lo_res.moves if m.target < 1], [])

    def test_counterfactual_unbounded_metric_does_not_invent_range(self):
        # 没有显式 bounds 也没有对应硬约束时，不假设 5 分上限，也不假设非价格指标非负
        needs = {"title": "t", "budget": 1000,
                 "weights": {"m": 2, "price": 1},
                 "directions": {"m": "higher", "price": "lower"}}
        items = [{"id": "A", "name": "甲", "price": 100, "m": 5},
                 {"id": "B", "name": "乙", "price": 100, "m": 4}]
        res, _ = evaluate("free_m", needs, items)
        self.assertTrue(any(m.metric == "m" and m.target > 5 for m in res.moves))
        n2 = {"title": "t", "budget": 100, "weights": {"offset": 1},
              "directions": {"offset": "higher"}}
        i2 = [{"id": "A", "name": "A", "price": 50, "offset": -5},
              {"id": "B", "name": "B", "price": 50, "offset": -10}]
        r2, _ = evaluate("neg_offset", n2, i2)
        self.assertTrue(any(m.target < 0 for m in r2.moves))

    def test_counterfactual_allows_target_exactly_on_legal_boundary(self):
        # 预算边界 100 恰好相等可追平胜出
        needs_b = {"title": "t", "budget": 100, "weights": {"price": 1},
                   "directions": {"price": "higher"}}
        items_b = [{"id": "Z", "name": "原第一", "price": 100},
                   {"id": "A", "name": "挑战者", "price": 80}]
        rb, _ = evaluate("b", needs_b, items_b)
        self.assertTrue(any(m.metric == "price" and m.target == 100.0 for m in rb.moves))
        # 硬约束 m<=10 边界 10.0 恰好合法
        needs_h = {"title": "t", "budget": 100, "weights": {"m": 1},
                   "directions": {"m": "higher"},
                   "hard": [{"field": "m", "op": "<=", "value": 10, "label": "m不超过10"}]}
        items_h = [{"id": "Z", "name": "原第一", "price": 50, "m": 10},
                   {"id": "A", "name": "挑战者", "price": 50, "m": 5}]
        rh, _ = evaluate("h", needs_h, items_h)
        self.assertTrue(any(m.target == 10.0 for m in rh.moves))
        self._assert_legal_moves(needs_h, items_h, rh.moves, "A")

    def test_counterfactual_never_returns_forbidden_exact_value(self):
        for op, val in (("!=", 12.0002), ("not_in", [12.0002]), ("in", [20, 11, 12.0001])):
            needs = {"title": "t", "budget": 100,
                     "weights": {"m": 1}, "directions": {"m": "higher"},
                     "shapes": {"m": {"shape": "target", "lo": 10, "hi": 12, "tol": 5}},
                     "hard": [{"field": "m", "op": op, "value": val, "label": "禁值规则"}]}
            items = [{"id": "Z", "name": "赢家", "price": 50, "m": 11},
                     {"id": "A", "name": "挑战者", "price": 50, "m": 20}]
            res, _ = evaluate("cf", needs, items)
            self.assertTrue(res.moves, (op, val))
            self.assertNotEqual(res.moves[0].target, 12.0002)
            for mv in res.moves:
                self.assertNotEqual(mv.target, 12.0002)
            self._assert_legal_moves(needs, items, res.moves, "A")
        # 禁止值附近没有任何合法可胜格点时，宁可无解也不返回禁止值
        needs_in = {"title": "t", "budget": 100, "weights": {"m": 1},
                    "directions": {"m": "higher"},
                    "hard": [{"field": "m", "op": "in", "value": [5, 10], "label": "只允许5或10"}]}
        items_in = [{"id": "Z", "name": "赢家", "price": 50, "m": 10},
                    {"id": "A", "name": "挑战者", "price": 50, "m": 5}]
        # 原赢家 m=10 在列表内，挑战者 m=5 也在列表内；B 要赢必须 >10（列表外）
        r_in, _ = evaluate("in_none", needs_in, items_in)
        for mv in r_in.moves:
            self.assertIn(mv.target, [5, 10])

    def test_counterfactual_never_invents_missing_metric_values(self):
        needs = {"title": "t", "budget": 100,
                 "weights": {"m1": 1, "m2": 1, "m3": 1},
                 "directions": {"m1": "higher", "m2": "higher", "m3": "higher"}}
        items = [{"id": "A", "name": "甲", "price": 50, "m1": 10, "m2": 10, "m3": 10},
                 {"id": "B", "name": "乙", "price": 50, "m1": 6, "m2": 6},
                 {"id": "C", "name": "丙", "price": 50, "m1": 1, "m2": 1, "m3": 1}]
        res, _ = evaluate("t", needs, items)
        self.assertIsNotNone(res.runner_up)
        self.assertTrue(res.moves)  # 有合法其他指标建议，但不是补缺失的 m3
        self.assertTrue(all(m.metric != "m3" for m in res.moves))
        for mv in res.moves:
            t = [dict(it) for it in items if not hard_reasons(it, needs)]
            for it in t:
                if it["id"] == res.runner_up.item_id:
                    it[mv.metric] = mv.target
            ch = next(s for s in score_items(t, needs["weights"], needs["directions"]) if s.item_id == "B")
            self.assertIn("m3", ch.missing_metrics)

    def test_counterfactual_rank_and_ordinal_metrics_skip_fake_numbers(self):
        needs = {"title": "t", "budget": 100, "weights": {"price": 1, "tier": 5},
                 "directions": {"price": "lower", "tier": "higher"},
                 "ranks": {"tier": ["低", "中", "高"]}}
        items = [{"id": "A", "name": "甲", "price": 20, "tier": "高"},
                 {"id": "B", "name": "乙", "price": 90, "tier": "低"},
                 {"id": "C", "name": "丙", "price": 50, "tier": "中"}]
        res, _ = evaluate("rank", needs, items)
        self.assertTrue(all(m.metric != "tier" for m in res.moves))
        # 直接把不可推荐挑战者或缺失完整 needs 传给 counterfactual 也不产出建议
        scored = score_items(items, {"tier": 1, "price": 1}, {"tier": "higher", "price": "lower"},
                             needs["ranks"])
        for s in scored:
            for m in counterfactual(items, s, s, needs):
                self.fail(f"相同候选不应产生反事实：{m}")

    def test_counterfactual_requires_full_needs_and_rejects_bad_inputs(self):
        needs = {"title": "t", "budget": 100, "weights": {"m": 1}, "directions": {"m": "higher"}}
        items = [{"id": "A", "name": "甲", "price": 50, "m": 10},
                 {"id": "B", "name": "乙", "price": 50, "m": 5}]
        scored = score_items(items, needs["weights"], needs["directions"])
        with self.assertRaises(TypeError):
            counterfactual(items, scored[0], scored[1])  # type: ignore[call-arg]
        for bad_needs in (None, {}, {"weights": []}, {"weights": {"m": 1}, "bounds": "bad"}):
            self.assertEqual(counterfactual(items, scored[0], scored[1], bad_needs), [])  # type: ignore[arg-type]
        self.assertEqual(counterfactual(items, None, scored[1], needs), [])  # type: ignore[arg-type]
        self.assertEqual(counterfactual(items, scored[0], None, needs), [])  # type: ignore[arg-type]
        # 非可推荐挑战者（完整度不足）直接调用也不给建议
        low_items = [{"id": "A", "name": "A", "price": 50, "m": 5, "n": 1},
                     {"id": "B", "name": "B", "price": 50, "m": 10}]
        low_scored = score_items(low_items, {"m": 1, "n": 1}, {"m": "higher", "n": "higher"})
        low_runner = next(s for s in low_scored if s.item_id == "B")
        self.assertFalse(low_runner.is_recommendable)
        self.assertEqual(counterfactual(low_items, scored[0], low_runner,
                                        {"weights": {"m": 1, "n": 1}, "directions": {"m": "higher", "n": "higher"}}), [])
        # 单项 bounds 配置非法（如 NaN）时保守跳过该指标而不抛异常
        bad_b = dict(needs, bounds={"m": {"min": float("nan"), "max": 5}})
        self.assertEqual(counterfactual(items, scored[0], scored[1], bad_b), [])

    def test_invalid_bounds_config_is_rejected_by_validate_case(self):
        base_items = [{"id": "A", "name": "甲", "price": 50, "m": 3}]
        cases = [
            ({"m": {"min": 5, "max": 1}}, "bounds.m 的 min 不能大于 max"),
            ({"m": {"min": "1", "max": 5}}, "bounds.m.min 必须是 -1e12 到 1e12 之间的有限数字"),
            ({"m": {"min": True}}, "bounds.m.min 必须是 -1e12 到 1e12 之间的有限数字"),
            ({"m": {"max": float("inf")}}, "bounds.m.max 必须是 -1e12 到 1e12 之间的有限数字"),
            ({"m": {}}, "bounds.m 至少需要 min 或 max"),
            ({"m": [1, 5]}, "bounds.m 必须是一个表"),
            ({"other": {"min": 1}}, "bounds.other 没有对应的权重项"),
        ]
        for b, expected in cases:
            needs = {"title": "t", "budget": 100, "weights": {"m": 1},
                     "directions": {"m": "higher"}, "bounds": b}
            self.assertIn(expected, validate_case(needs, base_items), (b, expected))
        needs_not_table = {"title": "t", "budget": 100, "weights": {"m": 1},
                           "directions": {"m": "higher"}, "bounds": []}
        self.assertIn("bounds 必须是一个表", validate_case(needs_not_table, base_items))
        # 仅给单边 min 或 max 的合法 bounds 不报错
        ok_needs = dict(needs_not_table, bounds={"m": {"min": 0}})
        self.assertEqual(validate_case(ok_needs, base_items), [])

    def test_every_returned_move_passes_constraints_and_recommendation_gate(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location("verify_script", ROOT / "web" / "verify.py")
        verify_mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(verify_mod)
        checked = 0
        for cid, needs, items in verify_mod.synthetic():
            res, errors = evaluate(cid, needs, items)
            if errors:
                # 输入校验拦截的案例绝不产生反事实建议
                self.assertEqual(res.moves, [], cid)
                continue
            if res.runner_up:
                self._assert_legal_moves(needs, items, res.moves, res.runner_up.item_id)
            checked += len(res.moves)
        self.assertGreater(checked, 10)

    def test_counterfactual_input_immutable_with_guard_dicts(self):
        import copy

        class NoWriteDict(dict):
            def __setitem__(self, key, value):
                raise AssertionError(f"禁止修改原始输入对象：写入 {key}")

            def __delitem__(self, key):
                raise AssertionError(f"禁止删除原始输入键：{key}")

        raw_items = [{"id": "A", "name": "甲", "price": 50, "m": 10, "n": 3, "sources": {"m": "official"}},
                     {"id": "B", "name": "乙", "price": 40, "m": 5, "n": 2, "sources": {"m": "price"}}]
        raw_needs = {"title": "t", "budget": 100,
                     "weights": {"m": 2, "n": 1}, "directions": {"m": "higher", "n": "higher"},
                     "shapes": {"m": {"shape": "span"}},
                     "bounds": {"n": {"min": 0, "max": 10}},
                     "hard": [{"field": "n", "op": ">=", "value": 1, "label": "n至少1", "tags": ["a"]}]}
        snapshot = copy.deepcopy((raw_items, raw_needs))
        frozen_items = [NoWriteDict(it) for it in raw_items]
        frozen_needs = NoWriteDict(raw_needs)
        before_repr = repr((raw_items, raw_needs))
        res, errors = evaluate("immutable", frozen_needs, frozen_items)
        self.assertEqual(errors, [])
        self.assertTrue(res.moves)
        scored = score_items(frozen_items, raw_needs["weights"], raw_needs["directions"])
        direct_moves = counterfactual(frozen_items, scored[0], scored[1], frozen_needs)
        self.assertTrue(direct_moves)
        self.assertEqual(raw_items, snapshot[0])
        self.assertEqual(raw_needs, snapshot[1])
        self.assertEqual(repr((raw_items, raw_needs)), before_repr)

    def test_counterfactual_preserves_applicable_denominator_and_60pct(self):
        # C 被硬约束淘汰但填了 m3 -> m3 仍进适用指标分母；B 完整度 2/3=66.7% 达标可推荐。
        # 反事实修改 B 的 m1/m2 时，B 的 total_weight 必须仍是 3（分母不缩成 2），且仍 >=60%。
        needs = {
            "title": "t", "budget": 100,
            "weights": {"m1": 1, "m2": 1, "m3": 1},
            "directions": {"m1": "higher", "m2": "higher", "m3": "higher"},
            "hard": [{"field": "width_cm", "op": "<=", "value": 30, "label": "宽<=30"}],
        }
        items = [
            {"id": "A", "name": "甲", "price": 50, "m1": 10, "m2": 10, "m3": 5, "width_cm": 20},
            {"id": "B", "name": "乙", "price": 50, "m1": 4, "m2": 5, "width_cm": 25},
            {"id": "C", "name": "丙", "price": 50, "m3": 100, "width_cm": 99},
        ]
        res, _ = evaluate("denom", needs, items)
        by_id = {s.item_id: s for s in res.accepted}
        self.assertEqual(by_id["B"].total_weight, 3.0)
        self.assertAlmostEqual(by_id["B"].data_completeness, 2 / 3, places=4)
        self.assertEqual(res.winner.item_id, "A")
        self.assertEqual(res.runner_up.item_id, "B")
        self._assert_legal_moves(needs, items, res.moves, "B")

    def test_no_feasible_target_wording_mentions_current_constraints(self):
        needs = {"title": "t", "budget": 100, "weights": {"m": 1}, "directions": {"m": "higher"},
                 "shapes": {"m": {"shape": "target", "lo": 0, "hi": 10, "tol": 5}}}
        items = [{"id": "A", "name": "甲", "price": 50, "m": 5},
                 {"id": "B", "name": "乙", "price": 50, "m": 6}]
        res, _ = evaluate("none", needs, items)
        self.assertEqual(res.moves, [])
        text = render_decision(res)
        self.assertIn("当前搜索范围内未找到合法的反超方案", text)
        self.assertIn("预算", text)
        self.assertIn("硬约束", text)
        self.assertNotIn("需要同时调整多个条件", text)
        html = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
        self.assertGreaterEqual(html.count("当前搜索范围内未找到合法的反超方案"), 3)  # 页面 + Markdown + AI 事实
        self.assertNotIn("需要同时调整多个条件", html)
        # 有解报告明确写出已复查预算与硬约束
        needs_ok = {"title": "t", "budget": 100, "weights": {"m": 1}, "directions": {"m": "higher"}}
        items_ok = [{"id": "A", "name": "甲", "price": 100, "m": 10},
                    {"id": "B", "name": "乙", "price": 50, "m": 5}]
        ok_res, _ = evaluate("ok", needs_ok, items_ok)
        self.assertIn("预算、全部硬约束", render_decision(ok_res))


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


class RecommendationCompletenessTests(unittest.TestCase):
    """P0-1：可评分(is_scorable)与可推荐(is_recommendable)分离；完整度 >= 60% 才可推荐。

    说明：完整度分母 total_w = 适用指标总权重（本次比较的全部候选里至少一人有数据的指标）。
    候选缺某个适用指标就会扣完整度；全体候选都缺失的指标不进分母、不降低任何人完整度。
    """

    def _needs(self, weights, directions=None):
        return {"title": "t", "budget": 100,
                "weights": weights,
                "directions": directions or {m: "higher" for m in weights}}

    def test_peer_review_sparse_metric_cannot_win(self):
        # 同伴评审复现：footprint 只在候选 B、C 有值（A 缺），
        # 旧代码把 footprint 排除出分母，导致缺 footprint 的 A 完整度虚高为 100% 当赢家。
        # 新口径：footprint 至少一人有数据 → 适用指标进分母（footprint/easy_clean/price 共 6），
        # A 缺 footprint → 完整度 3/6 = 50% < 60% 不可推荐；B 填全 → 100% 可推荐为赢家。
        from specpick.engine import evaluate
        needs = {
            "title": "t", "budget": 120,
            "weights": {"footprint": 3, "easy_clean": 2, "price": 1},
            "directions": {"footprint": "higher", "easy_clean": "higher", "price": "lower"},
            "hard": [{"field": "width_cm", "op": "<=", "value": 30, "label": "宽度不超过 30"}],
        }
        items = [
            {"id": "A", "name": "甲", "price": 50, "easy_clean": 5, "width_cm": 20},
            {"id": "B", "name": "乙", "price": 100, "footprint": 3, "easy_clean": 3, "width_cm": 25},
            {"id": "C", "name": "丙", "price": 200, "footprint": 5, "easy_clean": 5, "width_cm": 22},
        ]
        res, errors = evaluate("t", needs, items)
        self.assertEqual(errors, [])
        by_id = {s.item_id: s for s in res.accepted}
        # C 超预算被淘汰，不在 accepted
        self.assertEqual([r.item_id for r in res.rejected], ["C"])
        self.assertNotIn("C", by_id)
        # A 缺 footprint：coverage = easy_clean(2)+price(1)=3，分母 6 → 50% < 60% 不可推荐
        self.assertEqual(by_id["A"].total_weight, 6.0)
        self.assertEqual(by_id["A"].data_completeness, 0.5)
        self.assertTrue(by_id["A"].is_scorable)
        self.assertFalse(by_id["A"].is_recommendable)
        self.assertIn("footprint", by_id["A"].missing_metrics)
        # B 填全：coverage = 6 → 100% 可推荐，是赢家
        self.assertEqual(by_id["B"].data_completeness, 1.0)
        self.assertTrue(by_id["B"].is_recommendable)
        self.assertEqual(res.winner.item_id, "B")

    def test_nine_percent_completeness_cannot_win(self):
        # 权重 m1:1, m2:10。A 只填 m1（完整度 1/11 ≈ 9%），m1 表现分为 1.0，仍不可推荐。
        # B、C 填全，保证 m2 可评分。C 在 m2 上拿满分、综合表现分最高 → 赢家。
        items = [
            {"id": "A", "name": "稀疏", "price": 50, "m1": 100},
            {"id": "B", "name": "完整B", "price": 50, "m1": 10, "m2": 100},
            {"id": "C", "name": "完整C", "price": 50, "m1": 5, "m2": 200},
        ]
        weights = {"m1": 1, "m2": 10}
        scored = {s.item_id: s for s in score_items(items, weights, self._needs(weights)["directions"])}
        a = scored["A"]
        self.assertEqual(a.performance_score, 1.0)
        self.assertTrue(a.is_scorable)
        self.assertFalse(a.is_recommendable)
        self.assertLess(a.data_completeness, 0.1)
        # 赢家从可推荐候选里取，是 C（综合表现分最高）
        res, _ = evaluate("t", self._needs(weights), items)
        self.assertEqual(res.winner.item_id, "C")
        self.assertTrue(res.winner.is_recommendable)

    def test_exactly_sixty_percent_is_recommendable(self):
        # 权重 m1:3, m2:2。A 只填 m1（3/5 = 60%），恰好达标可推荐。
        items = [
            {"id": "A", "name": "甲", "price": 50, "m1": 10},
            {"id": "B", "name": "乙", "price": 50, "m1": 5, "m2": 100},
            {"id": "C", "name": "丙", "price": 50, "m1": 3, "m2": 200},
        ]
        weights = {"m1": 3, "m2": 2}
        scored = {s.item_id: s for s in score_items(items, weights, self._needs(weights)["directions"])}
        self.assertTrue(scored["A"].is_scorable)
        self.assertTrue(scored["A"].is_recommendable)
        self.assertAlmostEqual(scored["A"].data_completeness, 0.6, places=4)

    def test_just_below_threshold_cannot_be_rounded_into_recommendation(self):
        # 权重 m1:59, m2:41。A 只填 m1（59/100 = 59%），略低于 60%，不可推荐。
        items = [
            {"id": "A", "name": "甲", "price": 50, "m1": 10},
            {"id": "B", "name": "乙", "price": 50, "m1": 5, "m2": 100},
            {"id": "C", "name": "丙", "price": 50, "m1": 3, "m2": 200},
        ]
        weights = {"m1": 59, "m2": 41}
        scored = {s.item_id: s for s in score_items(items, weights, self._needs(weights)["directions"])}
        a = scored["A"]
        self.assertTrue(a.is_scorable)
        self.assertFalse(a.is_recommendable)
        self.assertLess(a.data_completeness, 0.6)

    def test_59_9999_not_rounded_into_sixty(self):
        # 权重 m1:599999, m2:400001。A 完整度 599999/1000000 = 0.599999，
        # 展示值 R4 = 0.6，但未舍入 < 0.6，仍不可推荐。
        items = [
            {"id": "A", "name": "甲", "price": 50, "m1": 10},
            {"id": "B", "name": "乙", "price": 50, "m1": 5, "m2": 100},
            {"id": "C", "name": "丙", "price": 50, "m1": 3, "m2": 200},
        ]
        weights = {"m1": 599999, "m2": 400001}
        scored = {s.item_id: s for s in score_items(items, weights, self._needs(weights)["directions"])}
        a = scored["A"]
        self.assertTrue(a.is_scorable)
        # 展示值 R4 会舍入到 0.6，但推荐资格用未舍入值，故不可推荐
        self.assertEqual(a.data_completeness, 0.6)
        self.assertFalse(a.is_recommendable)

    def test_all_below_threshold_has_no_winner_or_derived_verdict(self):
        # 4 个候选、4 个指标权重 1:1:1:1，每人填 2 缺 2、每个指标恰 2 人填：
        # 每人完整度 2/4 = 50% < 60%，全部可评分但都不可推荐，无赢家、无派生结论。
        items = [
            {"id": "A", "name": "甲", "price": 50, "m1": 10, "m2": 20},
            {"id": "B", "name": "乙", "price": 50, "m3": 30, "m4": 40},
            {"id": "C", "name": "丙", "price": 50, "m1": 5, "m3": 35},
            {"id": "D", "name": "丁", "price": 50, "m2": 25, "m4": 45},
        ]
        weights = {"m1": 1, "m2": 1, "m3": 1, "m4": 1}
        res, _ = evaluate("t", self._needs(weights), items)
        self.assertIsNone(res.winner)
        self.assertIsNone(res.runner_up)
        self.assertEqual(res.moves, [])
        self.assertEqual(res.sensitivity, {})
        for s in res.accepted:
            self.assertTrue(s.is_scorable)
            self.assertFalse(s.is_recommendable)

    def test_low_completeness_item_remains_visible_but_not_rejected(self):
        items = [
            {"id": "A", "name": "稀疏", "price": 50, "m1": 100},
            {"id": "B", "name": "完整B", "price": 50, "m1": 10, "m2": 100},
            {"id": "C", "name": "完整C", "price": 50, "m1": 5, "m2": 200},
        ]
        weights = {"m1": 1, "m2": 10}
        res, _ = evaluate("t", self._needs(weights), items)
        ids = {s.item_id: s for s in res.accepted}
        self.assertIn("A", ids)
        self.assertTrue(ids["A"].is_scorable)
        self.assertFalse(ids["A"].is_recommendable)
        self.assertEqual(ids["A"].missing_metrics, ["m2"])
        self.assertEqual([r.item_id for r in res.rejected], [])

    def test_single_recommendable_skips_counterfactual_sensitivity(self):
        # 只有 C 完整可推荐；A、B 低完整度可评分但不可推荐 → 反事实/敏感性都不生成。
        # m2 用 target 形状（一件有值即可比），确保即使只有 C 填 m2，它仍进完整度分母。
        items = [
            {"id": "A", "name": "稀疏A", "price": 50, "m1": 100},
            {"id": "B", "name": "稀疏B", "price": 50, "m1": 90},
            {"id": "C", "name": "完整C", "price": 50, "m1": 10, "m2": 100},
        ]
        weights = {"m1": 1, "m2": 10}
        shapes = {"m2": {"shape": "target", "lo": 100, "hi": 100, "tol": 50}}
        needs = {"title": "t", "budget": 100, "weights": weights,
                 "directions": {"m1": "higher", "m2": "higher"}, "shapes": shapes}
        res, _ = evaluate("t", needs, items)
        self.assertEqual(res.winner.item_id, "C")
        self.assertIsNone(res.runner_up)
        self.assertEqual(res.moves, [])
        self.assertEqual(res.sensitivity, {})

    def test_complete_candidates_keep_existing_order(self):
        # 完整候选（100%）的公式、同分规则与顺序不变
        items = [
            {"id": "B", "name": "乙", "price": 50, "m1": 20, "m2": 100},
            {"id": "C", "name": "丙", "price": 50, "m1": 10, "m2": 200},
        ]
        weights = {"m1": 1, "m2": 1}
        scored = score_items(items, weights, {"m1": "higher", "m2": "higher"})
        for s in scored:
            self.assertTrue(s.is_recommendable)
            self.assertEqual(s.data_completeness, 1.0)
        # 同分 0.5，item_id 排序：乙 在前
        self.assertEqual([s.item_id for s in scored], ["B", "C"])

    def test_globally_unscorable_metric_still_in_denominator(self):
        # 单人有数据的指标进分母：m3 只有一个候选有值（全局不可评分，表现分上不算分），
        # 但 m3 至少一人有数据 → 适用指标，仍进完整度分母，缺 m3 的候选被扣完整度。
        items = [
            {"id": "A", "name": "甲", "price": 50, "m1": 10, "m2": 20, "m3": 5},
            {"id": "B", "name": "乙", "price": 50, "m1": 5, "m2": 30},
        ]
        weights = {"m1": 1, "m2": 1, "m3": 1}
        scored = {s.item_id: s for s in score_items(items, weights, self._needs(weights)["directions"])}
        # 分母 = 适用指标权重和 = 3（m3 有一人有数据，计入）
        self.assertEqual(scored["A"].total_weight, 3.0)
        self.assertEqual(scored["B"].total_weight, 3.0)
        # 甲填了 m1/m2/m3（coverage=3 → 100%）；乙缺 m3（coverage=2 → 66.7%）。
        # m3 全局不可评分只影响表现得分（对两人都不算分），不影响「有数据」的完整度分子。
        self.assertEqual(scored["A"].data_completeness, 1.0)
        self.assertEqual(scored["B"].data_completeness, round(2 / 3, 4))
        self.assertTrue(scored["A"].is_recommendable)
        self.assertTrue(scored["B"].is_recommendable)
        # 乙没填 m3，缺失列表如实反映；甲填了 m3，缺失列表不含 m3
        self.assertNotIn("m3", scored["A"].missing_metrics)
        self.assertIn("m3", scored["B"].missing_metrics)

    def test_float_tolerance_does_not_admit_slightly_below_sixty(self):
        # P0-1 补漏：推荐资格用交叉相乘 avail*5 >= total_w*3 精确判定，
        # 不得用 1e-9 容差把 59.99999995% 放行。权重 m1:5999999995, m2:4000000005，
        # A 只填 m1 → 5999999995 / 10^10 = 0.5999999995 < 0.6，应拒绝。
        items = [
            {"id": "A", "name": "甲", "price": 50, "m1": 10},
            {"id": "B", "name": "乙", "price": 50, "m1": 5, "m2": 100},
            {"id": "C", "name": "丙", "price": 50, "m1": 3, "m2": 200},
        ]
        weights = {"m1": 5999999995, "m2": 4000000005}
        scored = {s.item_id: s for s in score_items(items, weights, self._needs(weights)["directions"])}
        a = scored["A"]
        self.assertTrue(a.is_scorable)
        self.assertFalse(a.is_recommendable)

    def test_float_tolerance_admits_slightly_above_sixty(self):
        # 60.00000001% 应通过：m1:6000000001, m2:3999999999，
        # A 只填 m1 → 6000000001 / 10^10 = 0.6000000001 > 0.6，应可推荐。
        items = [
            {"id": "A", "name": "甲", "price": 50, "m1": 10},
            {"id": "B", "name": "乙", "price": 50, "m1": 5, "m2": 100},
            {"id": "C", "name": "丙", "price": 50, "m1": 3, "m2": 200},
        ]
        weights = {"m1": 6000000001, "m2": 3999999999}
        scored = {s.item_id: s for s in score_items(items, weights, self._needs(weights)["directions"])}
        a = scored["A"]
        self.assertTrue(a.is_scorable)
        self.assertTrue(a.is_recommendable)

    def test_all_missing_high_weight_metric_not_in_denominator(self):
        # 验收修正②：某指标全体候选都缺失时，不进完整度分母、不降低任何人完整度。
        # m2 权重 100，但 A/B/C 都没填 m2 → m2 非适用指标，分母只含 m1（权重 1）。
        # 若把 m2 也计入分母，三人完整度都会被压到 ~1%，全部不可推荐——这是旧口径的 bug。
        items = [
            {"id": "A", "name": "甲", "price": 50, "m1": 10},
            {"id": "B", "name": "乙", "price": 50, "m1": 5},
            {"id": "C", "name": "丙", "price": 50, "m1": 3},
        ]
        weights = {"m1": 1, "m2": 100}
        scored = {s.item_id: s for s in score_items(items, weights, self._needs(weights)["directions"])}
        for s in scored.values():
            self.assertEqual(s.total_weight, 1.0)      # m2 全体缺失，不进分母
            self.assertEqual(s.data_completeness, 1.0)  # 填了 m1 → 100%
            self.assertTrue(s.is_scorable)
            self.assertTrue(s.is_recommendable)
        # evaluate 层面：三人均 100% 可推荐，赢家存在（m1 表现分最高者）
        res, _ = evaluate("t", self._needs(weights), items)
        self.assertIsNotNone(res.winner)

    def test_all_missing_metric_does_not_drag_completeness_in_evaluate(self):
        # 验收修正②补充：通过 evaluate（含硬约束路径）验证全体缺失指标不进分母。
        # m3 全体候选都缺，A/B 填了 m1/m2 → 完整度 100%，仍是推荐赢家。
        items = [
            {"id": "A", "name": "甲", "price": 50, "m1": 10, "m2": 20},
            {"id": "B", "name": "乙", "price": 50, "m1": 5, "m2": 30},
        ]
        weights = {"m1": 1, "m2": 1, "m3": 50}
        res, _ = evaluate("t", self._needs(weights), items)
        by_id = {s.item_id: s for s in res.accepted}
        self.assertEqual(by_id["A"].total_weight, 2.0)   # m3 全体缺失，分母不含它
        self.assertEqual(by_id["B"].total_weight, 2.0)
        self.assertEqual(by_id["A"].data_completeness, 1.0)
        self.assertEqual(by_id["B"].data_completeness, 1.0)
        self.assertTrue(res.winner.is_recommendable)

    def test_single_passer_missing_rejected_item_metric_not_auto_100(self):
        # 验收修正④：只有一个候选通过硬约束时，不得因候选池缩小自动 100%。
        # 两指标 m1/m2 各 50 权重；通过者 A 只填 m1，被硬约束淘汰者 B 填了 m2。
        # m2 因 B 有数据而适用、进分母，A 缺 m2 → 完整度 50/100 = 50% < 60% 不可推荐。
        needs = {
            "title": "t", "budget": 100,
            "weights": {"m1": 50, "m2": 50},
            "directions": {"m1": "higher", "m2": "higher"},
            "hard": [{"field": "width_cm", "op": "<=", "value": 30, "label": "宽度不超过 30"}],
        }
        items = [
            {"id": "A", "name": "甲", "price": 50, "m1": 10, "width_cm": 20},
            {"id": "B", "name": "乙", "price": 50, "m1": 5, "m2": 100, "width_cm": 99},
        ]
        res, _ = evaluate("t", needs, items)
        self.assertEqual([r.item_id for r in res.rejected], ["B"])
        by_id = {s.item_id: s for s in res.accepted}
        self.assertIn("A", by_id)
        # m2 被淘汰者 B 有数据 → 适用进分母，A 完整度 50/100 = 50% < 60% 不可推荐
        self.assertEqual(by_id["A"].total_weight, 100.0)
        self.assertEqual(by_id["A"].data_completeness, 0.5)
        self.assertTrue(by_id["A"].is_scorable)
        self.assertFalse(by_id["A"].is_recommendable)
        self.assertIsNone(res.winner)

    def test_single_passer_filled_all_applicable_is_100(self):
        # 验收修正④对照：唯一通过者填满全部适用指标时才 100% 合法。
        # A 填 m1、m2；B 被淘汰。A 完整度 100/100 = 100%，可推荐。
        needs = {
            "title": "t", "budget": 100,
            "weights": {"m1": 50, "m2": 50},
            "directions": {"m1": "higher", "m2": "higher"},
            "hard": [{"field": "width_cm", "op": "<=", "value": 30, "label": "宽度不超过 30"}],
        }
        items = [
            {"id": "A", "name": "甲", "price": 50, "m1": 10, "m2": 20, "width_cm": 20},
            {"id": "B", "name": "乙", "price": 50, "m1": 5, "m2": 100, "width_cm": 99},
        ]
        res, _ = evaluate("t", needs, items)
        by_id = {s.item_id: s for s in res.accepted}
        self.assertEqual(by_id["A"].data_completeness, 1.0)
        self.assertTrue(by_id["A"].is_recommendable)
        self.assertEqual(res.winner.item_id, "A")

    def test_score_items_defaults_applicable_to_input_list(self):
        # 直接调用 score_items 未传 applicable_metrics 时，默认按入参列表至少一人有数据算。
        # m2 全体缺失 → 不进分母；m1 三人都有 → 进分母。
        items = [
            {"id": "A", "name": "甲", "price": 50, "m1": 10},
            {"id": "B", "name": "乙", "price": 50, "m1": 5},
        ]
        weights = {"m1": 1, "m2": 1}
        scored = {s.item_id: s for s in score_items(items, weights, {"m1": "higher", "m2": "higher"})}
        self.assertEqual(scored["A"].total_weight, 1.0)
        self.assertEqual(scored["A"].data_completeness, 1.0)

    def test_counterfactual_and_sensitivity_reuse_applicable_set(self):
        # 验收修正：重评分（counterfactual/sensitivity）沿用 decide 算好的适用集，
        # 分母不随子池缩小而漂移。
        # 候选：A 通过且填 m1；B 通过填 m1、m2；C 被淘汰但填了 m3。
        # 适用集 = {m1, m2, m3}（m3 因 C 有数据而适用），分母 = 1+1+1 = 3。
        needs = {
            "title": "t", "budget": 100,
            "weights": {"m1": 1, "m2": 1, "m3": 1},
            "directions": {"m1": "higher", "m2": "higher", "m3": "higher"},
            "hard": [{"field": "width_cm", "op": "<=", "value": 30, "label": "宽度不超过 30"}],
        }
        items = [
            {"id": "A", "name": "甲", "price": 50, "m1": 100, "width_cm": 20},
            {"id": "B", "name": "乙", "price": 50, "m1": 10, "m2": 100, "width_cm": 25},
            {"id": "C", "name": "丙", "price": 50, "m3": 200, "width_cm": 99},
        ]
        res, _ = evaluate("t", needs, items)
        by_id = {s.item_id: s for s in res.accepted}
        # 分母始终是 3（m3 因被淘汰者 C 有数据而适用），B 缺 m3 → 2/3，A 缺 m2/m3 → 1/3
        self.assertEqual(by_id["A"].total_weight, 3.0)
        self.assertEqual(by_id["B"].total_weight, 3.0)
        self.assertFalse(by_id["A"].is_recommendable)  # 1/3 < 60%
        self.assertTrue(by_id["B"].is_recommendable)   # 2/3 >= 60%
        self.assertEqual(res.winner.item_id, "B")


class CliNoRecommendationTests(unittest.TestCase):
    """P0-1 补漏：CLI 对三种「无推荐」分别输出不同文案（均真实调用 _cmd_decide）。"""

    def _run_decide(self, needs_toml, items_toml):
        import io
        import argparse
        import tempfile
        from contextlib import redirect_stdout
        from pathlib import Path
        from specpick.cli import _cmd_decide
        with tempfile.TemporaryDirectory() as td:
            case_dir = Path(td)
            (case_dir / "needs.toml").write_text(needs_toml, encoding="utf-8")
            (case_dir / "items.toml").write_text(items_toml, encoding="utf-8")
            args = argparse.Namespace(case=str(case_dir), out=None)
            buf = io.StringIO()
            with redirect_stdout(buf):
                rc = _cmd_decide(args)
            return rc, buf.getvalue()

    def test_no_recommendation_all_rejected_wording(self):
        # ① 没有候选通过预算/硬约束
        rc, out = self._run_decide(
            'title = "t"\nbudget = 100\n\n[weights]\nm1 = 1\n\n'
            '[directions]\nm1 = "higher"\n',
            '[[item]]\nid = "A"\nname = "甲"\nprice = 500\nm1 = 10\n\n'
            '[[item]]\nid = "B"\nname = "乙"\nprice = 600\nm1 = 5\n',
        )
        self.assertEqual(rc, 0)
        self.assertIn("没有可推荐的结果：没有候选通过预算和硬约束。", out)

    def test_no_recommendation_all_unscorable_wording(self):
        # ② 全部无法评分
        rc, out = self._run_decide(
            'title = "t"\nbudget = 100\n\n[weights]\nm1 = 1\n\n'
            '[directions]\nm1 = "higher"\n',
            '[[item]]\nid = "A"\nname = "甲"\nprice = 50\n\n'
            '[[item]]\nid = "B"\nname = "乙"\nprice = 50\n',
        )
        self.assertEqual(rc, 0)
        self.assertIn("没有可推荐的结果：候选都缺少可评分数据，无法评分。", out)

    def test_no_recommendation_below_threshold_wording(self):
        # ③ 有可评分但全低于 60% 门槛：输出指定文案
        rc, out = self._run_decide(
            'title = "t"\nbudget = 100\n\n[weights]\nm1 = 1\nm2 = 1\nm3 = 1\nm4 = 1\n\n'
            '[directions]\nm1 = "higher"\nm2 = "higher"\nm3 = "higher"\nm4 = "higher"\n',
            '[[item]]\nid = "A"\nname = "甲"\nprice = 50\nm1 = 10\nm2 = 20\n\n'
            '[[item]]\nid = "B"\nname = "乙"\nprice = 50\nm3 = 30\nm4 = 40\n\n'
            '[[item]]\nid = "C"\nname = "丙"\nprice = 50\nm1 = 5\nm3 = 35\n\n'
            '[[item]]\nid = "D"\nname = "丁"\nprice = 50\nm2 = 25\nm4 = 45\n',
        )
        self.assertEqual(rc, 0)
        self.assertIn("暂无推荐：候选可以计算表现分，但没有达到 60% 数据完整度门槛。"
                      "请补齐缺失指标后重新评估。", out)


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
        # 静态检查网页逻辑：decisiveMetrics 在无赢家/可推荐不足 2 时提前返回 null
        from pathlib import Path
        html = (Path(__file__).resolve().parent.parent / "web" / "index.html").read_text(encoding="utf-8")
        self.assertIn("if(!r.winner || recCount < 2) return null;", html)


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
        # P0-1：赢家完整度达到门槛但非 100%（66.7%）时，仍给「数据不完整」提示。
        res, text = self._render(
            [{"id": "A", "name": "甲", "price": 50, "m1": 30, "m2": 200},
             {"id": "B", "name": "乙", "price": 50, "m1": 20, "m2": 100, "m3": 100},
             {"id": "C", "name": "丙", "price": 50, "m1": 10, "m2": 50, "m3": 100}],
            {"m1": 1, "m2": 1, "m3": 1},
        )
        self.assertEqual(res.winner.name, "甲")
        self.assertTrue(res.winner.is_data_incomplete)
        self.assertTrue(res.winner.is_recommendable)
        self.assertIn("当前已知数据下领先，但数据不完整，结论需谨慎。", text)
        self.assertIn("表现得分", text)
        self.assertIn("数据完整度", text)
        self.assertIn("缺失指标", text)
        self.assertIn("数据不完整，结论需谨慎", text)
        self.assertIn("67%", text)

    def test_below_threshold_has_no_winner(self):
        # P0-1：所有候选都低于 60% 完整度门槛时，不产生推荐赢家，且明确说明原因。
        res, text = self._render(
            [{"id": "A", "name": "甲", "price": 50, "m1": 10, "m2": 20},
             {"id": "B", "name": "乙", "price": 50, "m3": 30, "m4": 40},
             {"id": "C", "name": "丙", "price": 50, "m1": 5, "m3": 35},
             {"id": "D", "name": "丁", "price": 50, "m2": 25, "m4": 45}],
            {"m1": 1, "m2": 1, "m3": 1, "m4": 1},
        )
        self.assertIsNone(res.winner)
        self.assertIsNone(res.runner_up)
        # 每个候选都可评分但都不可推荐，报告不得误写「全部无法评分」
        for s in res.accepted:
            self.assertTrue(s.is_scorable)
            self.assertFalse(s.is_recommendable)
        self.assertIn("数据完整度门槛", text)
        self.assertNotIn("胜出（表现得分", text)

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
        self.assertIn("当前搜索范围内未找到合法的反超方案", text)
        self.assertIn("预算", text)
        self.assertIn("硬约束", text)
        self.assertNotIn("需要同时调整多个条件", text)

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
