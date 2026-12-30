"""双实现一致性校验：Python 权威引擎 vs web/engine.js。

手机网页版是同一套算法的第二个实现。任何一边改了算法，这个脚本都会
在 CI 里报错，避免「网页说选 A、命令行说选 B」。

用法：python web/verify.py   （需要 node，GitHub Actions runner 自带）
"""

from __future__ import annotations

import json
import math
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT))

from specpick.engine import (  # noqa: E402
    evaluate,
    load_case,
    round_half_even,
)
from specpick.nutrition import plan as nutrition_plan  # noqa: E402

REAL_CASES = [
    ("kitchen", ROOT / "examples" / "kitchen-rack"),
    ("laptop", ROOT / "playground" / "examples" / "laptop"),
    ("gpu", ROOT / "playground" / "examples" / "gpu"),
]


def synthetic() -> list[tuple[str, dict, list[dict]]]:
    """覆盖引擎边界的合成案例，用 dict 构造，不需要 TOML 文件。"""
    out = []

    out.append((
        "all_rejected",
        {"title": "预算太小", "budget": 10,
         "weights": {"price": 1}, "directions": {"price": "lower"}},
        [{"id": "A", "name": "甲", "price": 20},
         {"id": "B", "name": "乙", "price": 30},
         {"id": "C", "name": "丙", "price": 40}],
    ))

    out.append((
        "single_candidate",
        {"title": "只有一个候选", "budget": 100,
         "weights": {"price": 1, "quality": 2},
         "directions": {"price": "lower", "quality": "higher"}},
        [{"id": "A", "name": "唯一", "price": 50, "quality": 4}],
    ))

    out.append((
        "exact_tie",
        {"title": "完全打平", "budget": 100,
         "weights": {"price": 2, "quality": 3},
         "directions": {"price": "lower", "quality": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "quality": 4},
         {"id": "B", "name": "乙", "price": 50, "quality": 4}],
    ))

    out.append((
        "zero_weight_and_equal_bounds",
        {"title": "零权重与取值范围相同", "budget": 100,
         "weights": {"price": 2, "ignored": 0, "same": 3},
         "directions": {"price": "lower", "ignored": "higher", "same": "higher"},
         "hard": [{"field": "same", "op": ">=", "value": 1, "label": "至少 1"}]},
        [{"id": "A", "name": "甲", "price": 30, "ignored": 1, "same": 5},
         {"id": "B", "name": "乙", "price": 60, "ignored": 9, "same": 5}],
    ))

    out.append((
        "text_hard_rules",
        {"title": "文字型硬约束", "budget": 500,
         "weights": {"price": 1, "score": 4},
         "directions": {"price": "lower", "score": "higher"},
         "hard": [
             {"field": "os", "op": "==", "value": "Windows", "label": "必须 Windows"},
             {"field": "material", "op": "not_in",
              "value": ["木质", "竹质"], "label": "不要木质/竹质"},
         ]},
        [{"id": "A", "name": "甲", "price": 100, "score": 5,
          "os": "Windows", "material": "不锈钢"},
         {"id": "B", "name": "乙", "price": 80, "score": 5,
          "os": "Linux", "material": "硅胶"},
         {"id": "C", "name": "丙", "price": 90, "score": 4,
          "os": "Windows", "material": "竹质"}],
    ))

    out.append((
        "invalid_directions",
        {"title": "方向写错", "budget": 100,
         "weights": {"score": 2}, "directions": {"score": "up"}},
        [{"id": "A", "name": "甲", "price": 10, "score": 3}],
    ))

    out.append((
        "missing_metric",
        {"title": "候选缺字段", "budget": 100,
         "weights": {"score": 2}, "directions": {"score": "higher"}},
        [{"id": "A", "name": "甲", "price": 10, "score": 3},
         {"id": "B", "name": "乙", "price": 20}],
    ))

    out.append((
        "mixed_text_numbers",
        {"title": "从原文里抽数字", "budget": 100,
         "weights": {"price": 1, "perf": 3},
         "directions": {"price": "lower", "perf": "higher"},
         "hard": [{"field": "vram", "op": ">=", "value": 8, "label": "显存至少 8G"}]},
        [{"id": "A", "name": "甲", "price": 50, "perf": "跑分 28,000 分", "vram": "8GB"},
         {"id": "B", "name": "乙", "price": 40, "perf": "约 1.2万", "vram": "6GB"},
         {"id": "C", "name": "丙", "price": 60, "perf": None, "vram": "12GB"},
         {"id": "D", "name": "丁", "price": 70, "perf": "没写", "vram": "不知道"}],
    ))

    out.append((
        "rank_tiers",
        {"title": "档位也能打分", "budget": 100,
         "weights": {"price": 1, "tier": 3},
         "directions": {"price": "lower", "tier": "higher"},
         "ranks": {"tier": ["核显", "独显", "独显Ti"]}},
        [{"id": "A", "name": "甲", "price": 50, "tier": "核显"},
         {"id": "B", "name": "乙", "price": 50, "tier": "独显Ti"},
         {"id": "C", "name": "丙", "price": 60, "tier": "独显"},
         {"id": "D", "name": "丁", "price": 70, "tier": ""}],
    ))

    out.append((
        "shape_target_range",
        {"title": "重量越接近 1.6kg 越好", "budget": 100,
         "weights": {"price": 1, "weight": 4},
         "directions": {"price": "lower", "weight": "higher"},
         "shapes": {"weight": {"shape": "target", "lo": 1.6, "hi": 1.6, "tol": 0.5}}},
        [{"id": "A", "name": "太轻", "price": 50, "weight": 1.2},
         {"id": "B", "name": "正好", "price": 55, "weight": 1.6},
         {"id": "C", "name": "太重", "price": 60, "weight": 2.1}],
    ))

    out.append((
        "shape_target_band",
        {"title": "屏幕落在 6.1~6.5 英寸最舒服", "budget": 9999,
         "weights": {"screen": 3},
         "directions": {"screen": "higher"},
         "shapes": {"screen": {"shape": "target", "lo": 6.1, "hi": 6.5, "tol": 1.0}}},
        [{"id": "A", "name": "小屏", "price": 100, "screen": 5.4},
         {"id": "B", "name": "正好", "price": 100, "screen": 6.3},
         {"id": "C", "name": "大屏", "price": 100, "screen": 6.8},
         {"id": "D", "name": "没写", "price": 100, "screen": None}],
    ))

    out.append((
        "shape_log_volume",
        {"title": "销量跨度大，按对数比", "budget": 100,
         "weights": {"price": 1, "sales": 3},
         "directions": {"price": "lower", "sales": "higher"},
         "shapes": {"sales": {"shape": "log"}}},
        [{"id": "A", "name": "小卖家", "price": 50, "sales": 200},
         {"id": "B", "name": "中卖家", "price": 52, "sales": 5000},
         {"id": "C", "name": "大卖家", "price": 55, "sales": 120000}],
    ))

    out.append((
        "shape_log_nonpositive_fallback",
        {"title": "有 0 值时对数退回线性", "budget": 100,
         "weights": {"dmg": 2}, "directions": {"dmg": "higher"},
         "shapes": {"dmg": {"shape": "log"}}},
        [{"id": "A", "name": "甲", "price": 10, "dmg": 0},
         {"id": "B", "name": "乙", "price": 10, "dmg": 50},
         {"id": "C", "name": "丙", "price": 10, "dmg": 100}],
    ))

    out.append((
        "shape_ordinal_outlier",
        {"title": "一个极端值也不带偏名次", "budget": 100,
         "weights": {"price": 1, "votes": 3},
         "directions": {"price": "lower", "votes": "higher"},
         "shapes": {"votes": {"shape": "ordinal"}}},
        [{"id": "A", "name": "甲", "price": 50, "votes": 41},
         {"id": "B", "name": "乙", "price": 50, "votes": 38},
         {"id": "C", "name": "丙", "price": 50, "votes": 9000}],
    ))

    out.append((
        "shape_target_bad_tol",
        {"title": "区间没给容差", "budget": 100,
         "weights": {"w": 1}, "directions": {"w": "higher"},
         "shapes": {"w": {"shape": "target", "lo": 1, "hi": 1, "tol": 0}}},
        [{"id": "A", "name": "甲", "price": 10, "w": 1}],
    ))

    out.append((
        "price_sort_strings",
        {"title": "价格写成字符串，平分按数值排", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"}},
        [{"id": "A", "name": "九元", "price": "9", "m": 1},
         {"id": "B", "name": "十元", "price": "10", "m": 1}],
    ))

    out.append((
        "price_sort_mixed_types",
        {"title": "数字与数字字符串混用，平分按数值排", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"}},
        [{"id": "A", "name": "九元", "price": 9, "m": 1},
         {"id": "B", "name": "十元", "price": "10", "m": 1}],
    ))

    out.append((
        "price_sort_unknown_last",
        {"title": "没报价的平分时排最后", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"}},
        [{"id": "A", "name": "没报价", "price": "暂无报价", "m": 1},
         {"id": "B", "name": "九元", "price": "9", "m": 1},
         {"id": "C", "name": "空价格", "price": "", "m": 1}],
    ))

    out.append((
        "unknown_price_not_budget_fit",
        {"title": "未知价格不能绕过预算筛选", "budget": 100,
         "weights": {"price": 1, "m": 2},
         "directions": {"price": "lower", "m": "higher"}},
        [{"id": "A", "name": "暂无报价", "price": "暂无报价", "m": 10},
         {"id": "B", "name": "预算内", "price": "80", "m": 1},
         {"id": "C", "name": "超预算", "price": 150, "m": 10},
         {"id": "D", "name": "空价格", "price": "", "m": 10},
         {"id": "E", "name": "负价", "price": -1, "m": 10},
         {"id": "F", "name": "未填", "price": None, "m": 10},
         {"id": "G", "name": "明确免费", "price": 0, "m": 1}],
    ))

    out.append((
        "missing_metric_key",
        {"title": "缺一项指标不放大得分，按有效权重算平均", "budget": 100,
         "weights": {"price": 1, "m1": 1, "m2": 1},
         "directions": {"price": "lower", "m1": "higher", "m2": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m1": 30},
         {"id": "B", "name": "乙", "price": 50, "m1": 20, "m2": 100},
         {"id": "C", "name": "丙", "price": 50, "m1": 10, "m2": 200}],
    ))

    out.append((
        "fairness_all_metrics_missing",
        {"title": "整件没有任何可评数据，不产生赢家", "budget": 100,
         "weights": {"m1": 1, "m2": 1},
         "directions": {"m1": "higher", "m2": "higher"}},
        [{"id": "A", "name": "空数据", "price": 50},
         {"id": "B", "name": "乙", "price": 50, "m1": 20, "m2": 100},
         {"id": "C", "name": "丙", "price": 50, "m1": 10, "m2": 200}],
    ))

    out.append((
        "fairness_complete_only",
        {"title": "完整候选按加权平均比较", "budget": 100,
         "weights": {"m1": 2, "m2": 1},
         "directions": {"m1": "higher", "m2": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m1": 30, "m2": 100},
         {"id": "B", "name": "乙", "price": 50, "m1": 20, "m2": 200},
         {"id": "C", "name": "丙", "price": 50, "m1": 10, "m2": 300}],
    ))

    out.append((
        "missing_hard_field_candidate",
        {"title": "缺硬约束字段只淘汰该候选", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"},
         "hard": [{"field": "mat", "op": "not_in", "value": ["木质"], "label": "不要木质"}]},
        [{"id": "A", "name": "缺材质", "price": 50, "m": 10},
         {"id": "B", "name": "木质", "price": 50, "m": 20, "mat": "木质"},
         {"id": "C", "name": "合格", "price": 50, "m": 5, "mat": "不锈钢"}],
    ))

    out.append((
        "all_missing_hard_field",
        {"title": "全部缺硬约束字段，无赢家", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"},
         "hard": [{"field": "mat", "op": "not_in", "value": ["木质"], "label": "不要木质"}]},
        [{"id": "A", "name": "甲没填", "price": 50, "m": 10},
         {"id": "B", "name": "乙为空", "price": 50, "m": 20, "mat": ""}],
    ))

    out.append((
        "hard_unknown_states",
        {"title": "未知状态不能绕过硬约束", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"},
         "hard": [
             {"field": "mat", "op": "not_in", "value": ["木质"], "label": "不要木质"},
             {"field": "n", "op": "!=", "value": 8, "label": "不能等于 8"},
         ]},
        [{"id": "A", "name": "甲全空串", "price": 50, "m": 10, "mat": "", "n": ""},
         {"id": "B", "name": "乙全空白", "price": 50, "m": 10, "mat": "   ", "n": "   "},
         {"id": "C", "name": "丙数字读不出", "price": 50, "m": 10, "mat": "不锈钢", "n": "不知道"},
         {"id": "D", "name": "丁等于8", "price": 50, "m": 10, "mat": "不锈钢", "n": 8},
         {"id": "E", "name": "戊合格", "price": 50, "m": 10, "mat": "不锈钢", "n": 10}],
    ))

    out.append((
        "rounding_fractional_weights",
        {"title": "小数权重下的表现得分与展示分", "budget": 100,
         "weights": {"m1": 1.5, "m2": 2.25, "m3": 0.75},
         "directions": {"m1": "higher", "m2": "lower", "m3": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m1": 31, "m2": 39, "m3": 7},
         {"id": "B", "name": "乙", "price": 50, "m1": 17, "m2": 68, "m3": 12},
         {"id": "C", "name": "丙", "price": 50, "m1": 23, "m2": 41, "m3": 9},
         {"id": "D", "name": "丁", "price": 50, "m1": 29, "m2": 55, "m3": 4}],
    ))

    out.append((
        "rounding_parts_over_avail_boundary",
        {"title": "有效分 / 有效权重落在舍入边界", "budget": 100,
         "weights": {"m1": 1, "m2": 2, "m3": 1},
         "directions": {"m1": "higher", "m2": "higher", "m3": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m1": 31, "m2": 39},
         {"id": "B", "name": "乙", "price": 50, "m2": 68},
         {"id": "C", "name": "丙", "price": 50, "m2": 41, "m3": 3},
         {"id": "D", "name": "丁", "price": 50, "m1": 10, "m2": 68, "m3": 1}],
    ))

    out.append((
        "rounding_display_05_boundary",
        {"title": "展示分落在 .05 / .15 边界", "budget": 100,
         "weights": {"w": 1}, "directions": {"w": "higher"},
         "shapes": {"w": {"shape": "target", "lo": 0, "hi": 0, "tol": 1}}},
        [{"id": "A", "name": "0.05", "price": 50, "w": 0.4795},
         {"id": "B", "name": "0.15", "price": 50, "w": 0.4785},
         {"id": "C", "name": "0.25", "price": 50, "w": 0.4775},
         {"id": "D", "name": "整数中点", "price": 50, "w": 0}],
    ))

    out.append((
        "rounding_perf_4th_decimal_boundary",
        {"title": "表现得分第 4 位落在 .00005 边界", "budget": 100,
         "weights": {"w": 1}, "directions": {"w": "higher"},
         "shapes": {"w": {"shape": "target", "lo": 0, "hi": 0, "tol": 20000}}},
        [{"id": "A", "name": "边界", "price": 50, "w": 9999},
         {"id": "B", "name": "满分", "price": 50, "w": 0},
         {"id": "C", "name": "零点", "price": 50, "w": 20000}],
    ))

    out.append((
        "rounding_integer_weights_decimal_scores",
        {"title": "整数权重与小数归一化分", "budget": 100,
         "weights": {"m1": 1, "m2": 2},
         "directions": {"m1": "higher", "m2": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m1": 1, "m2": 3},
         {"id": "B", "name": "乙", "price": 50, "m1": 4, "m2": 7},
         {"id": "C", "name": "丙", "price": 50, "m1": 9, "m2": 11}],
    ))

    out.append((
        "all_unscorable_two",
        {"title": "全部候选不可评分", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"}},
        [{"id": "A", "name": "甲", "price": 50},
         {"id": "B", "name": "乙", "price": 50}],
    ))

    out.append((
        "single_scorable_target",
        {"title": "只有一个候选可评分", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"},
         "shapes": {"m": {"shape": "target", "lo": 0, "hi": 10, "tol": 5}}},
        [{"id": "A", "name": "有数据", "price": 50, "m": 5},
         {"id": "B", "name": "缺数据", "price": 50}],
    ))

    out.append((
        "two_scorable_simple",
        {"title": "两个候选都可评分", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m": 3},
         {"id": "B", "name": "乙", "price": 50, "m": 5}],
    ))

    out.append((
        "zero_weight_all",
        {"title": "全部权重为零", "budget": 100,
         "weights": {"m1": 0, "m2": 0},
         "directions": {"m1": "higher", "m2": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m1": 1, "m2": 2},
         {"id": "B", "name": "乙", "price": 50, "m1": 3, "m2": 4}],
    ))

    out.append((
        "zero_weight_mixed",
        {"title": "零权重与正常权重混合", "budget": 100,
         "weights": {"m1": 1, "m2": 0},
         "directions": {"m1": "higher", "m2": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m1": 1, "m2": 2},
         {"id": "B", "name": "乙", "price": 50, "m1": 3, "m2": 4}],
    ))

    out.append((
        "invalid_weight_types",
        {"title": "无效权重类型", "budget": 100,
         "weights": {"m": True}, "directions": {"m": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m": 3}],
    ))

    out.append((
        "invalid_weight_negative",
        {"title": "负权重", "budget": 100,
         "weights": {"m": -1}, "directions": {"m": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m": 3}],
    ))

    out.append((
        "invalid_weight_nan",
        {"title": "NaN 权重", "budget": 100,
         "weights": {"m": float("nan")}, "directions": {"m": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m": 3}],
    ))

    out.append((
        "invalid_weight_infinity",
        {"title": "Infinity 权重", "budget": 100,
         "weights": {"m": float("inf")}, "directions": {"m": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m": 3}],
    ))

    out.append((
        "invalid_budget_string",
        {"title": "预算写成文字", "budget": "1万",
         "weights": {"m": 1}, "directions": {"m": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m": 3},
         {"id": "B", "name": "乙", "price": 50, "m": 5}],
    ))

    out.append((
        "invalid_budget_nan",
        {"title": "预算 NaN", "budget": float("nan"),
         "weights": {"m": 1}, "directions": {"m": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m": 3}],
    ))

    out.append((
        "nan_metric_value",
        {"title": "指标值 NaN 视为无效数据", "budget": 100,
         "weights": {"m": 1, "n": 1},
         "directions": {"m": "higher", "n": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m": float("nan"), "n": 10},
         {"id": "B", "name": "乙", "price": 50, "m": 10, "n": 20},
         {"id": "C", "name": "丙", "price": 50, "m": 20, "n": 30}],
    ))

    out.append((
        "infinity_metric_and_price",
        {"title": "Infinity 指标与价格", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"}},
        [{"id": "A", "name": "价格无穷", "price": float("inf"), "m": 10},
         {"id": "B", "name": "正常", "price": 50, "m": float("inf")},
         {"id": "C", "name": "合格", "price": 50, "m": 5}],
    ))

    out.append((
        "hard_prototype_operator",
        {"title": "操作符走原型链必须被拦截", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"},
         "hard": [{"field": "n", "op": "toString", "value": 8, "label": "非法操作符"}]},
        [{"id": "A", "name": "甲", "price": 50, "m": 3, "n": 10},
         {"id": "B", "name": "乙", "price": 50, "m": 5, "n": 5}],
    ))

    out.append((
        "hard_in_not_in_types_and_trim",
        {"title": "in/not_in 类型、空白与数字候选", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"},
         "hard": [
             {"field": "mat", "op": "not_in", "value": ["木质"], "label": "不要木质"},
             {"field": "code", "op": "not_in", "value": "木质", "label": "编号不是木质"},
         ]},
        [{"id": "A", "name": "带空格木质", "price": 50, "m": 10, "mat": "  木质  ", "code": 123},
         {"id": "B", "name": "数字编号合格", "price": 50, "m": 5, "mat": "不锈钢", "code": 123},
         {"id": "C", "name": "编号含木质", "price": 50, "m": 3, "mat": " 不锈钢 ", "code": "木质"}],
    ))

    out.append((
        "hard_nan_value",
        {"title": "硬约束字段 NaN 视为未知", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"},
         "hard": [{"field": "n", "op": ">=", "value": 8, "label": "至少 8"}]},
        [{"id": "A", "name": "NaN", "price": 50, "m": 10, "n": float("nan")},
         {"id": "B", "name": "合格", "price": 50, "m": 5, "n": 10}],
    ))

    out.append((
        "fullwidth_digits_rejected",
        {"title": "全角数字统一拒绝", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"}},
        [{"id": "A", "name": "全角", "price": "１２３", "m": "１２"},
         {"id": "B", "name": "正常", "price": "50", "m": "5"}],
    ))

    out.append((
        "cf_span_range_change",
        {"title": "反事实：span 范围随修改重算", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m": 10},
         {"id": "B", "name": "乙", "price": 50, "m": 5}],
    ))

    out.append((
        "cf_tie_item_id",
        {"title": "反事实：平分时 item_id 决定先后", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m": 10},
         {"id": "B", "name": "乙", "price": 50, "m": 5}],
    ))

    out.append((
        "cf_tie_price",
        {"title": "反事实：平分时价格决定先后", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"}},
        [{"id": "A", "name": "甲", "price": 100, "m": 10},
         {"id": "B", "name": "乙", "price": 50, "m": 5}],
    ))

    out.append((
        "cf_target_10004",
        {"title": "反事实：目标值 10.004 不能舍成 10.00", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"}},
        [{"id": "B", "name": "原第一", "price": 50, "m": 10.004},
         {"id": "A", "name": "挑战者", "price": 50, "m": 10}],
    ))

    out.append((
        "cf_log_range_change",
        {"title": "反事实：log 归一化范围随修改重算", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"},
         "shapes": {"m": {"shape": "log"}}},
        [{"id": "B", "name": "原第一", "price": 50, "m": 1000},
         {"id": "A", "name": "挑战者", "price": 50, "m": 10}],
    ))

    out.append((
        "cf_missing_incomplete",
        {"title": "反事实：缺失指标与不完整候选", "budget": 100,
         "weights": {"m1": 1, "m2": 1},
         "directions": {"m1": "higher", "m2": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m1": 10, "m2": 10},
         {"id": "B", "name": "乙", "price": 50, "m1": 10},
         {"id": "C", "name": "丙", "price": 50, "m1": 0, "m2": 20}],
    ))

    out.append((
        "cf_no_feasible_target",
        {"title": "反事实：不存在单字段可行目标", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"},
         "shapes": {"m": {"shape": "target", "lo": 0, "hi": 10, "tol": 5}}},
        [{"id": "A", "name": "甲", "price": 50, "m": 5},
         {"id": "B", "name": "乙", "price": 50, "m": 6}],
    ))

    out.append((
        "scientific_notation_values",
        {"title": "科学计数法解析", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m": "1e5"},
         {"id": "B", "name": "乙", "price": 50, "m": "1.2e3"},
         {"id": "C", "name": "丙", "price": 50, "m": "2.5E-2"}],
    ))

    out.append((
        "invalid_scientific_notation",
        {"title": "非法科学计数法拒绝", "budget": 1000,
         "weights": {"m": 1}, "directions": {"m": "higher"}},
        [{"id": "A", "name": "残缺指数", "price": "1e", "m": 100},
         {"id": "B", "name": "超预算", "price": "1e5", "m": 50},
         {"id": "C", "name": "正常", "price": "2.5E-2", "m": 10}],
    ))

    out.append((
        "cf_large_value_grid",
        {"title": "反事实：接近 MAX_ABS 的大数格点", "budget": 200,
         "weights": {"m": 1}, "directions": {"m": "higher"}},
        [{"id": "A", "name": "甲", "price": 100, "m": 999999999999.0002},
         {"id": "B", "name": "乙", "price": 50, "m": 900000000000}],
    ))

    out.append((
        "cf_large_high_precision",
        {"title": "反事实：大数 + 高小数精度格点", "budget": 200,
         "weights": {"m": 1}, "directions": {"m": "higher"}},
        [{"id": "A", "name": "甲", "price": 100, "m": 100000000.12345679},
         {"id": "B", "name": "乙", "price": 50, "m": 100000000}],
    ))

    # ---- P0-1：推荐完整度门槛 ----
    out.append((
        "rec_nine_percent_cannot_win",
        {"title": "9% 完整度不能赢", "budget": 100,
         "weights": {"m1": 1, "m2": 10},
         "directions": {"m1": "higher", "m2": "higher"}},
        [{"id": "A", "name": "稀疏", "price": 50, "m1": 100},
         {"id": "B", "name": "完整", "price": 50, "m1": 10, "m2": 100},
         {"id": "C", "name": "完整2", "price": 50, "m1": 5, "m2": 200}],
    ))

    out.append((
        "rec_exactly_sixty_recommendable",
        {"title": "恰好 60% 可推荐", "budget": 100,
         "weights": {"m1": 3, "m2": 2},
         "directions": {"m1": "higher", "m2": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m1": 10},
         {"id": "B", "name": "乙", "price": 50, "m1": 5, "m2": 100},
         {"id": "C", "name": "丙", "price": 50, "m1": 3, "m2": 200}],
    ))

    out.append((
        "rec_just_below_sixty_not_recommendable",
        {"title": "略低于 60% 不可推荐", "budget": 100,
         "weights": {"m1": 59, "m2": 41},
         "directions": {"m1": "higher", "m2": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m1": 10},
         {"id": "B", "name": "乙", "price": 50, "m1": 5, "m2": 100},
         {"id": "C", "name": "丙", "price": 50, "m1": 3, "m2": 200}],
    ))

    out.append((
        "rec_all_below_threshold_no_winner",
        {"title": "全员低于 60% 无赢家", "budget": 100,
         "weights": {"m1": 1, "m2": 1, "m3": 1, "m4": 1},
         "directions": {"m1": "higher", "m2": "higher", "m3": "higher", "m4": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m1": 10, "m2": 20},
         {"id": "B", "name": "乙", "price": 50, "m3": 30, "m4": 40},
         {"id": "C", "name": "丙", "price": 50, "m1": 5, "m3": 35},
         {"id": "D", "name": "丁", "price": 50, "m2": 25, "m4": 45}],
    ))

    out.append((
        "rec_global_unscorable_still_in_denominator",
        {"title": "全局不可评分指标计入分母", "budget": 100,
         "weights": {"m1": 1, "m2": 1, "m3": 1},
         "directions": {"m1": "higher", "m2": "higher", "m3": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m1": 10, "m2": 20, "m3": 5},
         {"id": "B", "name": "乙", "price": 50, "m1": 5, "m2": 30}],
    ))

    out.append((
        "rec_sparse_metric_denominator_peer_review",
        {"title": "同伴评审：缺的指标只有一件填也计入分母", "budget": 120,
         "weights": {"footprint": 3, "easy_clean": 2, "price": 1},
         "directions": {"footprint": "higher", "easy_clean": "higher", "price": "lower"},
         "hard": [{"field": "width_cm", "op": "<=", "value": 30, "label": "宽度不超过 30"}]},
        [{"id": "A", "name": "甲", "price": 50, "easy_clean": 5, "width_cm": 20},
         {"id": "B", "name": "乙", "price": 100, "footprint": 3, "easy_clean": 3, "width_cm": 25},
         {"id": "C", "name": "丙", "price": 200, "footprint": 5, "easy_clean": 5, "width_cm": 22}],
    ))

    out.append((
        "rec_59_9999_not_rounded_into_sixty",
        {"title": "59.9999% 不能靠展示舍入到 60%", "budget": 100,
         "weights": {"m1": 599999, "m2": 400001},
         "directions": {"m1": "higher", "m2": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m1": 10},
         {"id": "B", "name": "乙", "price": 50, "m1": 5, "m2": 100},
         {"id": "C", "name": "丙", "price": 50, "m1": 3, "m2": 200}],
    ))

    out.append((
        "rec_all_missing_metric_not_in_denominator",
        {"title": "全体缺失高权重指标不进分母", "budget": 100,
         "weights": {"m1": 1, "m2": 100},
         "directions": {"m1": "higher", "m2": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m1": 10},
         {"id": "B", "name": "乙", "price": 50, "m1": 5},
         {"id": "C", "name": "丙", "price": 50, "m1": 3}],
    ))

    out.append((
        "rec_single_passer_missing_rejected_metric_not_auto_100",
        {"title": "唯一通过者缺被淘汰者指标时完整度<100%", "budget": 100,
         "weights": {"m1": 50, "m2": 50},
         "directions": {"m1": "higher", "m2": "higher"},
         "hard": [{"field": "width_cm", "op": "<=", "value": 30, "label": "宽度不超过 30"}]},
        [{"id": "A", "name": "甲", "price": 50, "m1": 10, "width_cm": 20},
         {"id": "B", "name": "乙", "price": 50, "m1": 5, "m2": 100, "width_cm": 99}],
    ))

    # ---- P0-2：反事实目标合法性（量表、预算、硬约束、非负价格、缺失与档位、bounds 校验） ----
    out.append((
        "cf_scale_upper_bound",
        {"title": "5分制满分不得建议5.0001", "budget": 1000,
         "weights": {"m": 2, "price": 1}, "directions": {"m": "higher", "price": "lower"},
         "bounds": {"m": {"min": 1, "max": 5}}},
        [{"id": "A", "name": "甲", "price": 100, "m": 5},
         {"id": "B", "name": "乙", "price": 100, "m": 4}],
    ))

    out.append((
        "cf_scale_lower_bound",
        {"title": "1分下限不得建议小于1", "budget": 1000,
         "weights": {"m": 1}, "directions": {"m": "lower"},
         "bounds": {"m": {"min": 1, "max": 5}}},
        [{"id": "A", "name": "甲", "price": 100, "m": 1},
         {"id": "B", "name": "乙", "price": 100, "m": 4}],
    ))

    out.append((
        "cf_unbounded_metric_no_assumed_range",
        {"title": "未定义量表上下限时不凭空设5分上限", "budget": 1000,
         "weights": {"m": 2, "price": 1}, "directions": {"m": "higher", "price": "lower"}},
        [{"id": "A", "name": "甲", "price": 100, "m": 5},
         {"id": "B", "name": "乙", "price": 100, "m": 4}],
    ))

    out.append((
        "cf_hard_upper_bound",
        {"title": "硬约束m<=10时不得建议>10", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"},
         "hard": [{"field": "m", "op": "<=", "value": 10, "label": "m不超过10"}]},
        [{"id": "A", "name": "甲", "price": 50, "m": 10},
         {"id": "B", "name": "乙", "price": 50, "m": 5}],
    ))

    out.append((
        "cf_hard_lower_bound",
        {"title": "硬约束m>=5时不得建议<5", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "lower"},
         "hard": [{"field": "m", "op": ">=", "value": 5, "label": "m至少5"}]},
        [{"id": "A", "name": "甲", "price": 50, "m": 5},
         {"id": "B", "name": "乙", "price": 50, "m": 10}],
    ))

    out.append((
        "cf_budget_upper_bound",
        {"title": "price越大越好时也不得超预算", "budget": 100,
         "weights": {"price": 1}, "directions": {"price": "higher"}},
        [{"id": "A", "name": "甲", "price": 100},
         {"id": "B", "name": "乙", "price": 80}],
    ))

    out.append((
        "cf_budget_exact_boundary_allowed",
        {"title": "恰好等于预算100的合法边界仍可用", "budget": 100,
         "weights": {"price": 1}, "directions": {"price": "higher"}},
        [{"id": "Z", "name": "原第一", "price": 100},
         {"id": "A", "name": "挑战者", "price": 80}],
    ))

    out.append((
        "cf_negative_price_forbidden",
        {"title": "价格不得建议负数", "budget": 100,
         "weights": {"price": 1}, "directions": {"price": "lower"}},
        [{"id": "A", "name": "零元", "price": 0},
         {"id": "B", "name": "十元", "price": 10}],
    ))

    out.append((
        "cf_hard_boundary_allowed",
        {"title": "恰好等于硬约束上限10仍合法", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"},
         "hard": [{"field": "m", "op": "<=", "value": 10, "label": "m不超过10"}]},
        [{"id": "Z", "name": "原第一", "price": 50, "m": 10},
         {"id": "A", "name": "挑战者", "price": 50, "m": 5}],
    ))

    out.append((
        "cf_forbidden_exact_value_neq",
        {"title": "命中!=禁止精确值时改取邻近合法值", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"},
         "shapes": {"m": {"shape": "target", "lo": 10, "hi": 12, "tol": 5}},
         "hard": [{"field": "m", "op": "!=", "value": 12.0002, "label": "m不等于12.0002"}]},
        [{"id": "Z", "name": "赢家", "price": 50, "m": 11},
         {"id": "A", "name": "挑战者", "price": 50, "m": 20}],
    ))

    out.append((
        "cf_forbidden_exact_value_not_in",
        {"title": "命中not_in禁止值时改取邻近合法值", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"},
         "shapes": {"m": {"shape": "target", "lo": 10, "hi": 12, "tol": 5}},
         "hard": [{"field": "m", "op": "not_in", "value": [12.0002], "label": "m不在禁止列表"}]},
        [{"id": "Z", "name": "赢家", "price": 50, "m": 11},
         {"id": "A", "name": "挑战者", "price": 50, "m": 20}],
    ))

    out.append((
        "cf_missing_metric_not_filled",
        {"title": "第二名缺失指标不被虚构补值", "budget": 100,
         "weights": {"m1": 1, "m2": 1, "m3": 1},
         "directions": {"m1": "higher", "m2": "higher", "m3": "higher"}},
        [{"id": "A", "name": "甲", "price": 50, "m1": 10, "m2": 10, "m3": 10},
         {"id": "B", "name": "乙", "price": 50, "m1": 6, "m2": 6},
         {"id": "C", "name": "丙", "price": 50, "m1": 1, "m2": 1, "m3": 1}],
    ))

    out.append((
        "cf_rank_metric_no_numeric_target",
        {"title": "文字档位指标不生成小数档位目标", "budget": 100,
         "weights": {"price": 1, "tier": 3},
         "directions": {"price": "lower", "tier": "higher"},
         "ranks": {"tier": ["低", "中", "高"]}},
        [{"id": "A", "name": "甲", "price": 50, "tier": "高"},
         {"id": "B", "name": "乙", "price": 40, "tier": "低"},
         {"id": "C", "name": "丙", "price": 60, "tier": "中"}],
    ))

    out.append((
        "cf_invalid_bounds_config",
        {"title": "bounds上下限颠倒被输入校验拦截", "budget": 100,
         "weights": {"m": 1}, "directions": {"m": "higher"},
         "bounds": {"m": {"min": 5, "max": 1}}},
        [{"id": "A", "name": "甲", "price": 50, "m": 3},
         {"id": "B", "name": "乙", "price": 50, "m": 2}],
    ))

    for key, bounds, hard in [
        ("closest", {"values": [24, 16, 8]}, []),
        ("no_move", {"values": [8, 12]}, []),
        ("integer", {"integer": True, "values": [12.5, 16]}, []),
        ("blocked", {"values": [16, 24]}, [{"field": "v", "op": "!=", "value": 16, "label": "排除16"}]),
        ("invalid", {"values": [True]}, []),
    ]:
        out.append((
            "cf_values_" + key,
            {"title": "明确可选值", "budget": 10, "weights": {"v": 1}, "directions": {"v": "higher"},
             "bounds": {"v": bounds}, "hard": hard},
            [{"id": "A", "name": "甲", "price": 10, "v": 12},
             {"id": "B", "name": "乙", "price": 10, "v": 8}],
        ))
    return out


NUT_CASES = [
    ("nut_vc_fiber_fruit",
     ["vc", "fiber"], {"portion": 200, "cats": ["水果"]}),
    ("nut_fe_ca_fruit_gap",
     ["fe", "ca"], {"portion": 200, "cats": ["水果"]}),
    ("nut_penalty_and_all_cats",
     ["k", "fiber"], {"portion": 150, "lowSugar": True, "limitK": True}),
    ("nut_va_cap_liver",
     ["va", "fe"], {"portion": 300}),
    ("nut_empty_targets", [], {"portion": 200}),
]

# P0.6-1：Python/JS 同一舍入规范的同输入逐值校验。
# 包含十进制中点（0.085 / 0.125 / 0.375 / 0.625）、整数中点（2.5 / 3.5 / -2.5）、
# 展示分 .05/.15 边界、循环小数与负零。
ROUNDING_CHECKS = [
    [0.085, 2], [0.125, 2], [0.375, 2], [0.625, 2], [0.135, 2], [0.145, 2],
    [2.5, 0], [3.5, 0], [-2.5, 0], [0.5, 0], [1.5, 0],
    [-0.0, 2], [0.0, 4],
    [1.0 / 6.0, 4], [1.0 / 3.0, 4], [1.0 / 7.0, 4], [1.0 / 16.0, 4],
    [0.00005, 4], [0.12345, 4], [1234.56785, 4],
    [52.05, 1], [52.15, 1], [33.35, 1], [52.25, 1],
    [2.5, 1], [1.005, 2], [2.675, 2], [1e-7, 6], [123456.789, 4],
]

SPECIAL_KEY = "__specpick_special__"


def encode_special(obj):
    """JSON 不能表示 NaN/Infinity：用显式标记传给 JS 侧，避免静默丢值。"""
    if isinstance(obj, bool):
        return obj
    if isinstance(obj, float):
        if math.isnan(obj):
            return {SPECIAL_KEY: "nan"}
        if math.isinf(obj):
            return {SPECIAL_KEY: "inf" if obj > 0 else "-inf"}
        return obj
    if isinstance(obj, dict):
        return {k: encode_special(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [encode_special(x) for x in obj]
    return obj


def summarize(result, errors: list[str]) -> dict:
    """把真实引擎返回的 Result 序列化成可跨语言比较的字段（不重算任何逻辑）。"""
    sens = result.sensitivity or {}
    return {
        "case_id": result.case_id,
        "errors": errors,
        "winner": result.winner.item_id if result.winner else None,
        "winner_total": result.winner.total if result.winner else None,
        "winner_performance": result.winner.performance_score if result.winner else None,
        "winner_display": result.winner.display_score if result.winner else None,
        "winner_data_completeness": result.winner.data_completeness if result.winner else None,
        "runner_up": result.runner_up.item_id if result.runner_up else None,
        "accepted": [
            {"id": s.item_id, "name": s.name, "price": s.price,
             "total": s.total, "parts": s.parts,
             "performance_score": s.performance_score, "display_score": s.display_score,
             "data_completeness": s.data_completeness, "known_weight": s.known_weight,
             "total_weight": s.total_weight, "missing_metrics": s.missing_metrics,
             "is_data_incomplete": s.is_data_incomplete, "is_scorable": s.is_scorable,
             "is_recommendable": s.is_recommendable}
            for s in result.accepted
        ],
        "rejected": [
            {"id": rej.item_id, "name": rej.name, "reasons": rej.reasons}
            for rej in result.rejected
        ],
        "moves": [
            {"metric": m.metric, "current": m.current,
             "target": m.target, "relative": m.relative, "outcome": m.outcome}
            for m in result.moves
        ],
        "sensitivity": {
            "baseline": sens.get("baseline"),
            "trials": sens.get("trials", 0),
            "flips": sens.get("flips", []),
            "verdict": sens.get("verdict"),
        },
    }


def canon(obj):
    """统一数值精度、dict 顺序与数字文本格式，消除跨语言差异。

    JS 的 number 不区分 2 与 2.0，Python 的 TOML 会把 2.0 读成 float 并在
    淘汰理由里打印成「2.0」，而 JS 打印成「2」。这只是显示格式差异，不改变
    比较语义，因此校对时统一成「2」。
    """
    if isinstance(obj, bool):
        return obj
    if isinstance(obj, (int, float)):
        return round(float(obj), 6)
    if isinstance(obj, str):
        return re.sub(r"(\d+)\.0(?=\D|$)", r"\1", obj)
    if isinstance(obj, dict):
        return {k: canon(v) for k, v in sorted(obj.items())}
    if isinstance(obj, (list, tuple)):
        return [canon(x) for x in obj]
    return obj


def main() -> int:
    cases: list[tuple[str, dict, list[dict]]] = []
    for name, path in REAL_CASES:
        needs, items = load_case(path)
        cases.append((name, needs, items))
    cases.extend(synthetic())

    payload = [{"id": cid, "needs": needs, "items": items}
               for cid, needs, items in cases]
    expected = []
    for cid, needs, items in cases:
        # Python 侧直接调用真实引擎入口 evaluate（decide 的同一条逻辑），不重写任何决定逻辑
        result, errors = evaluate(cid, needs, items)
        expected.append(summarize(result, errors))

    nut_expected = []
    for cid, targets, opts in NUT_CASES:
        # 网页侧用 camelCase 传参，这里翻译成 Python 的 snake_case 关键字
        py_opts = {"portion": opts.get("portion", 200),
                   "low_sugar": bool(opts.get("lowSugar")),
                   "limit_k": bool(opts.get("limitK")),
                   "cats": opts.get("cats")}
        r = nutrition_plan(targets, **py_opts)
        nut_expected.append({
            "id": cid,
            "targets": r["targets"],
            "portion": r["portion"],
            "rows": r["rows"],
            "combo": r["combo"],
            "gaps": r["gaps"],
            "error": r.get("error"),
        })

    proc = subprocess.run(
        ["node", str(HERE / "verify.js")],
        input=json.dumps({"cases": encode_special(payload), "nutrition": [
            {"id": cid, "targets": targets, "opts": opts}
            for cid, targets, opts in NUT_CASES
        ], "rounding": ROUNDING_CHECKS}, ensure_ascii=False, allow_nan=False),
        text=True, capture_output=True, cwd=str(HERE),
    )
    if proc.returncode != 0:
        print("JS 引擎执行失败：", proc.stderr.strip(), file=sys.stderr)
        return 1
    try:
        got = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        print("JS 输出不是合法 JSON：", exc, proc.stdout[:300], file=sys.stderr)
        return 1

    actual = got["results"]
    failed = 0
    for exp, act in zip(expected, actual):
        cid = exp["case_id"]
        # 逐字段规范化比较（字段顺序与 dict 键顺序无关），差异按字段名列出
        diffs = []
        for key in exp:
            a = json.dumps(canon(exp[key]), ensure_ascii=False, sort_keys=True)
            b = json.dumps(canon(act.get(key)), ensure_ascii=False, sort_keys=True)
            if a != b:
                diffs.append(key)
        ok = not diffs
        detail = ""
        if ok:
            w = exp["winner"]
            detail = (f"胜出 {w or '—'}"
                      + (f" {exp['winner_total']:.2f} 分" if exp["winner_total"] is not None else "")
                      + f" · 通过 {len(exp['accepted'])} / 淘汰 {len(exp['rejected'])}"
                      + (f" · 校验拦截 {len(exp['errors'])} 条" if exp["errors"] else ""))
        else:
            failed += 1
            detail = "结果不一致（差异字段：" + ", ".join(diffs) + "）"
            for key in diffs:
                detail += f"\n    {key}: Python={exp[key]!r}\n          JS={act.get(key)!r}"
        print(f"  [{'OK' if ok else 'FAIL'}] {cid}: {detail}")

    nut_actual = got.get("nutrition") or []
    for exp, act in zip(nut_expected, nut_actual):
        cid = exp["id"]
        a = json.dumps(canon(exp), ensure_ascii=False, sort_keys=True)
        b = json.dumps(canon(act), ensure_ascii=False, sort_keys=True)
        ok = a == b
        detail = ""
        if ok:
            top = exp["rows"][0]["name"] if exp["rows"] else "—"
            detail = (f"首选 {top} · 候选 {len(exp['rows'])} 个"
                      + (f" · 补不上的项 {len(exp['gaps'])} 个" if exp["gaps"] else "")
                      + (f" · 校验拦截：{exp['error']}" if exp.get("error") else ""))
        else:
            failed += 1
            detail = "结果不一致"
            for key in exp:
                if json.dumps(canon(exp[key]), sort_keys=True) != json.dumps(canon(act.get(key)), sort_keys=True):
                    detail += f"\n    {key}: Python={exp[key]!r}\n          JS={act.get(key)!r}"
        print(f"  [{'OK' if ok else 'FAIL'}] {cid}: {detail}")

    rounding_actual = got.get("rounding") or []
    rounding_expected = [round_half_even(x, d) for x, d in ROUNDING_CHECKS]
    round_bad = 0
    for (x, d), exp, act in zip(ROUNDING_CHECKS, rounding_expected, rounding_actual):
        if canon(exp) != canon(act):
            failed += 1
            round_bad += 1
            print(f"  [FAIL] round_half_even({x!r}, {d}): Python={exp!r} JS={act!r}")
    if not round_bad:
        print(f"  [OK] 舍入规范同输入逐值一致：{len(ROUNDING_CHECKS)} 个（含十进制中点 / .05 边界 / 负零）")

    parity = got.get("parity")
    if not isinstance(parity, dict) or any(v is not True for v in parity.values()):
        failed += 1
        print("  [FAIL] 网页内置案例与仓库 TOML 数据不一致：", parity)
    else:
        print("  [OK] 网页内置案例与仓库 TOML 的裁决字段一致：", ", ".join(parity))

    print(f"\n共 {len(cases)} 个裁决案例 + {len(NUT_CASES)} 个营养案例 · 失败 {failed} 个")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
