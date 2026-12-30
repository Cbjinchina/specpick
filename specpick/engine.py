"""specpick 核心引擎：纯标准库，无网络、无随机数、无第三方依赖。

输入是两份 TOML：needs.toml（我的需求规格）与 items.toml（少量候选）。
输出是确定性的裁决：谁赢、谁被淘汰、为什么、要改什么才能翻盘。
"""

from __future__ import annotations

import math
import re
import tomllib
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

Number = int | float

# ---------------------------------------------------------------- 数值规范
# Python 与 JavaScript 引擎共用同一套数值规则：
#   * 只有 IEEE-754 双精度有限数参与计算；NaN / Infinity / 布尔值一律视为无效。
#   * 所有数值限制在 ±MAX_ABS 内（超出范围按「无效数据」处理），避免溢出与精度漂移。
#   * 舍入采用数学定义的四舍六入五成双（round half to even）：
#     对 |x| * 10^digits 的精确有理值 q = floor、r = remainder，
#     若 2r > 分母则进位，2r < 分母则舍去，2r == 分母（恰在中点）时
#     仅当 q 为奇数才进位，使末位为偶数。计算用整数精确算术完成，
#     不经过浮点乘 10^n，也不依赖 Python 内置 round 或 JS Math.round。
#   * 负零统一归一为 +0；|x| >= 1e15 时双精度已无法表达小数细节，舍入原样返回。
MAX_ABS = 1e12
_ROUND_EXACT_LIMIT = 1e15
_LN2 = 0.6931471805599453
_LN10 = 2.302585092994046

# P0-1：可推荐的最低数据完整度门槛。这是产品推荐政策，不是统计置信度：
# 低于该覆盖比例的候选仍可计算表现得分、保留展示与缺失指标，但不能成为推荐赢家。
# 门槛用「未舍入」的 avail / total_w 比较，避免展示用的 R4 舍入把略低于 60% 的值抬过门槛。
# 0.6 = 3/5，判定处用交叉相乘 avail * 5 >= total_w * 3 精确比较，不引入浮点容差。
MIN_RECOMMENDATION_COMPLETENESS = 0.6

# 候选这一项可以是纯数字，也可以是从商品页抄下来的一整句原文。
# 只认第一个 ASCII 数字（全角数字统一拒绝），支持标准科学计数法（1e5 / 2.5E-2），
# 后面紧跟 万 / 千 / k / w 时换算成绝对量；非法指数（1e、1e+）整条拒绝而不是截前缀。
_NUM_RE = re.compile(r"[-+]?[0-9][0-9,]*(?:\.[0-9]+)?(?:[eE][-+]?[0-9]+)?")
_SCALE = {"万": 10000, "w": 10000, "W": 10000, "千": 1000, "k": 1000, "K": 1000}
_ASCII_ALPHA = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"


def _round_half_even_raw(x: float, digits: int) -> float:
    """精确整数算术实现的 half-even 舍入；调用方保证 x 为非负有限数。"""
    if x == 0 or digits < 0:
        return 0.0 if x == 0 else x
    if abs(x) >= _ROUND_EXACT_LIMIT:
        return x
    num, den = abs(x).as_integer_ratio()
    scale = 10 ** digits
    q, r = divmod(num * scale, den)
    twice = r * 2
    if twice > den or (twice == den and q % 2 == 1):
        q += 1
    digits_text = str(q)
    if digits == 0:
        text = digits_text
    else:
        digits_text = digits_text.zfill(digits + 1)
        text = digits_text[:-digits] + "." + digits_text[-digits:]
    out = float(text)
    out = -out if x < 0 else out
    return 0.0 if out == 0 else out


def round_half_even(x: Any, digits: int) -> float:
    """P0.6 统一舍入：NaN/Infinity 原样返回（调用方先用有效数字校验拦截），负零归一为 0。"""
    if isinstance(x, bool) or not isinstance(x, (int, float)):
        return float("nan")
    value = float(x)
    if not math.isfinite(value):
        return value
    if value == 0:
        return 0.0
    return _round_half_even_raw(value, digits)


def _log10(x: float) -> float:
    """只用 IEEE 双精度 + - * / 实现的 log10，保证 Python / JS 逐位一致。"""
    m, e = math.frexp(x)  # x = m * 2^e, m ∈ [0.5, 1)
    m *= 2.0
    e -= 1  # 现在 m ∈ [1, 2)
    y = (m - 1.0) / (m + 1.0)
    y2 = y * y
    term = y
    total = y
    for k in range(1, 24):
        term *= y2
        total += term / (2 * k + 1)
    ln_m = 2.0 * total
    return (ln_m + e * _LN2) / _LN10


def _norm_num(x: float) -> float:
    return 0.0 if x == 0 else x


def _valid_number(value: Any) -> bool:
    """有限数字、非布尔、绝对值不超过 MAX_ABS。"""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    v = float(value)
    return math.isfinite(v) and abs(v) <= MAX_ABS


def to_num(value: Any, ranks: list[str] | None = None) -> float | None:
    """把候选填的值变成一个能比大小的数字；变不出来就返回 None（= 这项没数据）。

    - 纯数字：原样返回（只接受有限且 |x| <= MAX_ABS 的数，NaN/Infinity 视为无效）
    - 带单位的原文：抽第一个 ASCII 数字，「8GB」→ 8，「约 28,000 分」→ 28000，「1.2万」→ 12000
    - 档位：返回该词在顺序表里的位次（0 起），「高」在 低/中/高 里 = 2
    """
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        v = float(value)
        if not math.isfinite(v) or abs(v) > MAX_ABS:
            return None
        return _norm_num(v)
    if not isinstance(value, str):
        return None
    text = value.strip()
    if not text:
        return None
    if ranks:
        if not isinstance(ranks, (list, tuple)):
            return None
        flat = re.sub(r"\s+", "", text).lower()
        for i, rk in enumerate(ranks):
            key = re.sub(r"\s+", "", str(rk)).lower()
            if key and (key == flat or key in flat):
                return float(i)
        return None  # 定义了档位就只认档位词，不能把「4」当第 5 档
    m = _NUM_RE.search(text)
    if not m:
        return None
    start = m.start()
    # 非法科学计数法（如 e5 / +e5）：数字紧跟在不属于单词的 e/E 后面，整条拒绝
    if start > 0 and text[start - 1] in "eE" and (
        start == 1 or text[start - 2] not in _ASCII_ALPHA
    ):
        return None
    try:
        num = float(m.group(0).replace(",", ""))
    except ValueError:
        return None
    if not math.isfinite(num):
        return None
    tail = text[m.end():m.end() + 1]
    if tail in ("e", "E"):
        return None  # 指数部分不完整（1e / 1e+ 等），拒绝而不是截取前缀数字
    if tail in _SCALE:
        num *= _SCALE[tail]
    if not math.isfinite(num) or abs(num) > MAX_ABS:
        return None
    return _norm_num(num)


@dataclass
class Rejection:
    item_id: str
    name: str
    reasons: list[str] = field(default_factory=list)


@dataclass
class Scored:
    item_id: str
    name: str
    price: Number
    # 兼容字段：加权原始分 = 有数据的各项 parts 之和（满分 = total_weight）。
    # 不再因缺指标按比例放大；跨候选比较请用 performance_score。
    total: float
    parts: dict[str, float | None] = field(default_factory=dict)
    # 表现得分 = known_weight / avail × 每项归一化分，0~1；没有任何可评数据时为 None
    performance_score: float | None = None
    # 展示用百分制 = performance_score × 100（保留 1 位小数）
    display_score: float | None = None
    # 数据完整度 = 有效权重 / 可评分总权重，0~1
    data_completeness: float = 0.0
    known_weight: float = 0.0   # 这件候选实际参与评分的权重（avail）
    total_weight: float = 0.0   # 本次比较中适用指标的权重和（total_w）
    missing_metrics: list[str] = field(default_factory=list)  # 该候选没填/读不出值的指标
    is_data_incomplete: bool = False
    is_scorable: bool = False
    # P0-1：是否具备推荐资格 = 可评分 且 未舍入完整度 >= 60%。
    # 与 is_scorable 分开：有表现分但不达标者仍展示，只是不能当赢家/第二名，
    # 也不参与反事实、敏感性、删项分析。
    is_recommendable: bool = False


@dataclass
class Move:
    """单变量反事实：改动一个字段并重新评分后，挑战者真正胜出所需的最小目标值。

    - target 是经过「改值 → 完整重新评分 → 排序」验证的数值，不是只用闭式公式推出来的。
    - outcome：'反超' 表示表现得分严格高于原第一名；'追平' 表示表现得分相同，
      依靠完整度 / 价格 / item_id 的排序规则排在前面。
    """

    metric: str
    current: float
    target: float
    relative: float  # 变化量占该指标取值范围的比例
    outcome: str = ""  # "反超" / "追平"


@dataclass
class Result:
    case_id: str
    title: str
    scene: str
    budget: Number
    weights: dict[str, Number]
    directions: dict[str, str]
    shapes: dict[str, dict[str, Any]]
    hard_rules: list[dict[str, Any]]
    accepted: list[Scored] = field(default_factory=list)
    rejected: list[Rejection] = field(default_factory=list)
    moves: list[Move] = field(default_factory=list)
    sensitivity: dict[str, Any] = field(default_factory=dict)

    @property
    def winner(self) -> Scored | None:
        # 只有达到 60% 数据完整度门槛（is_recommendable）的候选才能成为推荐赢家。
        # 有表现分但完整度不足的候选仍保留在 accepted 中展示，只是不具备推荐资格。
        return self.accepted[0] if self.accepted and self.accepted[0].is_recommendable else None

    @property
    def runner_up(self) -> Scored | None:
        if len(self.accepted) > 1 and self.accepted[1].is_recommendable:
            return self.accepted[1]
        return None


def load_toml(path: Path) -> dict[str, Any]:
    with path.open("rb") as fh:
        return tomllib.load(fh)


def load_case(case_dir: Path) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    needs = load_toml(case_dir / "needs.toml")
    items = load_toml(case_dir / "items.toml").get("item", [])
    return needs, list(items)


def _val_text(v: Any) -> str:
    """与 JS 的 valText 一致：用于淘汰理由/错误文案中的值展示（布尔小写、NaN/Infinity、整数化）。"""
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, float):
        if math.isnan(v):
            return "NaN"
        if math.isinf(v):
            return "Infinity" if v > 0 else "-Infinity"
        if v.is_integer() and abs(v) < 1e15:
            return str(int(v))
        return str(v)
    if isinstance(v, int):
        return str(v)
    if isinstance(v, (list, tuple)):
        return "[" + ", ".join(
            ("'" + x + "'" if isinstance(x, str) else _val_text(x)) for x in v
        ) + "]"
    return str(v)


def _scalar_text(v: Any) -> str:
    if isinstance(v, str):
        return v.strip()
    return _val_text(v)


def _membership(actual: Any, expected: Any) -> bool:
    """in / not_in 的统一语义：列表按元素匹配（字符串去首尾空白），字符串按子串匹配。"""
    if isinstance(expected, (list, tuple)):
        return any(_scalar_eq(actual, el) for el in expected)
    if isinstance(expected, str):
        return _scalar_text(actual) in expected.strip()
    return _scalar_eq(actual, expected)


def _scalar_eq(a: Any, b: Any) -> bool:
    a_is_num = isinstance(a, (int, float)) and not isinstance(a, bool)
    b_is_num = isinstance(b, (int, float)) and not isinstance(b, bool)
    if a_is_num and b_is_num:
        return float(a) == float(b)
    if isinstance(a, str) and isinstance(b, str):
        return a.strip() == b.strip()
    if a_is_num or b_is_num:
        return False  # 数字与不可解析文字不相等，两端一致且不抛异常
    return _scalar_text(a) == _scalar_text(b)


def validate_case(needs: dict[str, Any], items: list[dict[str, Any]]) -> list[str]:
    """返回格式错误列表；空列表表示可以安全计算。"""
    if not isinstance(needs, dict):
        return ["needs.toml 必须是一个表"]
    errors: list[str] = []
    for key in ("title", "budget", "weights", "directions"):
        if key not in needs:
            errors.append(f"needs.toml 缺少 {key}")
    if "budget" in needs:
        budget = needs.get("budget")
        if not _valid_number(budget) or float(budget) < 0:
            errors.append("budget 必须是 0 到 1e12 之间的有限数字")
    if not items:
        errors.append("items.toml 没有任何 [[item]]")
    weights = needs.get("weights", {})
    directions = needs.get("directions", {})
    if not isinstance(weights, dict):
        errors.append("weights 必须是一个表")
        weights = {}
    if not isinstance(directions, dict):
        errors.append("directions 必须是一个表")
        directions = {}
    for metric, weight in weights.items():
        if metric not in directions:
            errors.append(f"权重 {metric} 缺少 directions 方向定义")
        if directions.get(metric) not in ("higher", "lower"):
            errors.append(f"directions.{metric} 必须是 higher 或 lower")
        if not _valid_number(weight) or float(weight) < 0:
            errors.append(f"weights.{metric} 必须是 0 到 1e12 之间的有限数字")
    hard = needs.get("hard", [])
    if not isinstance(hard, list):
        errors.append("hard 必须是数组")
        hard = []
    for rule in hard:
        if not isinstance(rule, dict):
            errors.append("hard 规则必须是表")
            continue
        for key in ("field", "op", "value", "label"):
            if key not in rule:
                errors.append(f"hard 规则缺少 {key}")
        op = rule.get("op")
        if op is not None and (not isinstance(op, str) or op not in OPS):
            errors.append(f"不支持的操作符：{_val_text(op)}")
    shapes_raw = needs.get("shapes")
    if shapes_raw is not None and not isinstance(shapes_raw, dict):
        errors.append("shapes 必须是一个表")
        shapes_raw = {}
    for metric, cfg in (shapes_raw or {}).items():
        if metric not in weights:
            errors.append(f"shapes.{metric} 没有对应的权重项")
            continue
        if not isinstance(cfg, dict):
            errors.append(f"shapes.{metric} 必须是一个表")
            continue
        shape = _shape_of(cfg)
        if cfg.get("shape") and cfg.get("shape") not in SHAPES:
            errors.append(f"shapes.{metric}.shape 只能是 {' / '.join(SHAPES)}")
        if shape == "target":
            for key in ("lo", "hi", "tol"):
                v = cfg.get(key)
                if not _valid_number(v):
                    errors.append(f"shapes.{metric} 按「越接近越好」算，必须给数字 {key}")
            tol = cfg.get("tol")
            if _valid_number(tol) and float(tol) <= 0:
                errors.append(f"shapes.{metric}.tol 必须大于 0")
    bounds_raw = needs.get("bounds")
    if bounds_raw is not None and not isinstance(bounds_raw, dict):
        errors.append("bounds 必须是一个表")
        bounds_raw = {}
    for metric, cfg in (bounds_raw or {}).items():
        if metric not in weights:
            errors.append(f"bounds.{metric} 没有对应的权重项")
            continue
        if not isinstance(cfg, dict):
            errors.append(f"bounds.{metric} 必须是一个表")
            continue
        has_min, has_max = "min" in cfg, "max" in cfg
        if "integer" in cfg and not isinstance(cfg["integer"], bool):
            errors.append(f"bounds.{metric}.integer 必须是布尔值")
        if "values" in cfg and not _valid_choices(cfg["values"]):
            errors.append(f"bounds.{metric}.values 必须是包含 1 至 64 个有限数字的数组")
        if not has_min and not has_max and cfg.get("integer") is not True and "values" not in cfg:
            errors.append(f"bounds.{metric} 至少需要 min 或 max")
            continue
        bad_num = False
        for key in ("min", "max"):
            if key in cfg and not _valid_number(cfg[key]):
                errors.append(f"bounds.{metric}.{key} 必须是 -1e12 到 1e12 之间的有限数字")
                bad_num = True
        if not bad_num and has_min and has_max and float(cfg["min"]) > float(cfg["max"]):
            errors.append(f"bounds.{metric} 的 min 不能大于 max")
    ranks_raw = needs.get("ranks")
    if ranks_raw is not None and not isinstance(ranks_raw, dict):
        errors.append("ranks 必须是一个表")
    elif isinstance(ranks_raw, dict):
        for metric, rank_list in ranks_raw.items():
            if not isinstance(rank_list, (list, tuple)):
                errors.append(f"ranks.{metric} 必须是数组")
    for i, item in enumerate(items):
        if not isinstance(item, dict):
            errors.append(f"第 {i + 1} 个候选必须是一个表")
            continue
        for key in ("id", "name", "price"):
            if key not in item:
                errors.append(f"第 {i + 1} 个候选缺少 {key}")
        # 比较项（weights 里的指标）缺失不算格式错误：缺就是「这项不知道」，
        # 打分时由 score_items 跳过该项、按有效指标权重算加权平均（不再放大），
        # 不扣分也不编数据，并单独给出数据完整度。
        # 硬约束字段缺失也不再终止整组比较：交给 hard_reasons 按候选逐一淘汰，
        # 缺数据的候选被淘汰并写明无法验证，其余候选照常比较。
    return errors


def _compare(actual: Any, op: str, expected: Any, ranks: list[str] | None = None) -> bool | None:
    """返回 True/False；返回 None 表示这一项的值是未知状态（读不出可比的数字/值）。"""
    # 字段不存在 / None / 空串 / 纯空白 / 非有限数字都算未知：不算满足，也不硬编比较结果
    if actual is None:
        return None
    if isinstance(actual, str) and actual.strip() == "":
        return None
    if isinstance(actual, float) and not math.isfinite(actual):
        return None
    if not isinstance(op, str) or op not in OPS:
        return None
    if op in ("in", "not_in"):
        ok = _membership(actual, expected)
        return ok if op == "in" else not ok
    a = to_num(actual, ranks)
    b = to_num(expected)
    if op in ("==", "!="):
        if a is not None and b is not None:
            return OPS[op](a, b)
        # 规则给的是数字，候选却读不出数字：不能退回文字比较（否则 != 会误放行）
        if b is not None and a is None:
            return None
        return bool(OPS[op](_scalar_text(actual), _scalar_text(expected)))
    if a is None or b is None:
        return None
    return OPS[op](a, b)


def _op_le(a, b):
    return a <= b


def _op_lt(a, b):
    return a < b


def _op_ge(a, b):
    return a >= b


def _op_gt(a, b):
    return a > b


def _op_eq(a, b):
    return a == b


def _op_ne(a, b):
    return a != b


def _op_in(a, b):
    return a in b


def _op_not_in(a, b):
    return a not in b


OPS = {
    "<=": _op_le,
    "<": _op_lt,
    ">=": _op_ge,
    ">": _op_gt,
    "==": _op_eq,
    "!=": _op_ne,
    "in": _op_in,
    "not_in": _op_not_in,
}


def _price_text(value: Any) -> str:
    """把价格原文转成用于理由文案的短文本；空/None 统一写成「空」。"""
    if value is None:
        return "空"
    if isinstance(value, str):
        text = value.strip()
        return text or "空"
    return _val_text(value)


def hard_reasons(item: dict[str, Any], needs: dict[str, Any]) -> list[str]:
    """逐条记录淘汰理由，不静默丢弃任何一个候选。

    值可以是「8GB」这种原文，比较时先抽数字；抽不出数字也不当作失败，
    而是明说「这项没法验证」——不能因为格式问题把候选冤杀掉。
    价格是预算的前提：读不出数字时同样写「无法确认是否在预算内」，不能当作通过预算。
    """
    reasons: list[str] = []
    if item.get("quote_pending"):
        reasons.append("规格与报价尚未核实，请确认具体版本和到手价")
    ranks = needs.get("ranks", {})
    if not isinstance(ranks, dict):
        ranks = {}
    raw_budget = needs.get("budget")
    if raw_budget is not None:
        if not _valid_number(raw_budget) or float(raw_budget) < 0:
            reasons.append(f"预算配置无效（{_val_text(raw_budget)}），无法确认是否在预算内")
        else:
            budget = float(raw_budget)
            raw_price = item.get("price")
            price = to_num(raw_price)
            if price is None:
                reasons.append(f"价格填的是「{_price_text(raw_price)}」，读不出数字，无法确认是否在预算内")
            elif price < 0:
                reasons.append("价格不能为负数，无法确认是否在预算内")
            elif price > budget:
                reasons.append(f"价格 ¥{_price_text(raw_price)} 超出预算 ¥{_val_text(raw_budget)}")
    for rule in needs.get("hard", []):
        f, op, expected, label = rule["field"], rule["op"], rule["value"], rule["label"]
        actual = item.get(f)
        # 字段不存在 / None / 空字符串 / 纯空白统一按「缺少数据」淘汰，绝不视为满足硬约束
        if actual is None or (isinstance(actual, str) and actual.strip() == ""):
            reasons.append(f"缺少 {f} 数据，无法验证「{label}」")
            continue
        ok = _compare(actual, op, expected, ranks.get(f))
        if ok is None:
            reasons.append(f"「{label}」这一项填的是「{_val_text(actual)}」，读不出数字，无法验证")
        elif not ok:
            reasons.append(
                f"{label}（实际 {_val_text(actual)}，要求 {op} {_val_text(expected)}）")
    return reasons


# 「同一个数字怎么比」的四种比法。默认 span：按这批候选里的最高最低拉一条线。
#   span    按范围     最高分 1、最低分 0，中间按比例（现在的默认）
#   log     对数刻度   跨度很大时（销量 200 对 12 万）不把小的全压成 0
#   ordinal 按名次     只看谁比谁强，不看强多少，一个极端值也带不偏
#   target  越接近越好 有个最舒服的区间，两头都扣分（重量、尺寸、距离）
SHAPES = ("span", "log", "ordinal", "target")


def _shape_of(cfg: dict[str, Any] | None) -> str:
    s = str((cfg or {}).get("shape") or "span")
    return s if s in SHAPES else "span"


def _make_scorer(
    values: list[float | None], direction: str, cfg: dict[str, Any] | None
) -> tuple[Callable[[float], float] | None, dict[str, Any]]:
    """造这一项的计分器。返回 (score, meta)。

    score 为 None 表示这项对所有人都不算分（没数据 / 一个点定不出高低）。
    meta 里带上形状和边界，反事实求解要用它把「要提多少分」换算回「要改到多少」。
    """
    cfg = cfg or {}
    shape = _shape_of(cfg)
    known = [v for v in values if v is not None]
    if not known:
        return None, {"shape": shape}

    if shape == "target":
        try:
            lo, hi, tol = float(cfg["lo"]), float(cfg["hi"]), float(cfg["tol"])
        except (KeyError, TypeError, ValueError):
            return None, {"shape": "target", "bad": True}
        if lo > hi:
            lo, hi = hi, lo
        if tol <= 0:
            return None, {"shape": "target", "bad": True}

        def score_target(v: float) -> float:
            if v < lo:
                d = lo - v
            elif v > hi:
                d = v - hi
            else:
                return 1.0
            return max(0.0, 1.0 - d / tol)

        # 区间是绝对值，一件有数据也能比，不需要「至少两个点」
        return score_target, {"shape": "target", "lo": lo, "hi": hi, "tol": tol}

    if len(known) < 2 and len(values) > 1:
        return None, {"shape": shape}

    if shape == "ordinal":
        ranks = sorted(set(known))
        if len(ranks) < 2:
            # 大家一样：定不出名次，但也不能因此把这一项判成「没数据」
            return (lambda v: 1.0), {"shape": "ordinal", "flat": True}
        pos = {v: i / (len(ranks) - 1) for i, v in enumerate(ranks)}

        def score_ordinal(v: float) -> float:
            r = pos[v]
            return r if direction == "higher" else 1.0 - r

        return score_ordinal, {"shape": "ordinal"}

    # 对数是给正数用的。出现 0 / 负数就退回线性，并在 meta 里标明，好让报告解释
    use_log = shape == "log" and all(v > 0 for v in known)
    tf: Callable[[float], float] = (lambda v: _log10(v)) if use_log else float
    tvals = [tf(v) if v is not None else None for v in values]
    low = min(x for x in tvals if x is not None)
    high = max(x for x in tvals if x is not None)

    def score_span(v: float) -> float:
        if high == low:
            return 1.0
        ratio = (tf(v) - low) / (high - low)
        return ratio if direction == "higher" else 1.0 - ratio

    return score_span, {
        "shape": "log" if use_log else "span",
        "log": use_log,
        "low": low,
        "high": high,
        "log_fallback": shape == "log" and not use_log,
    }



def _applicable_metrics(
    items: list[dict[str, Any]],
    weights: dict[str, Number],
    ranks: dict[str, list[str]] | None = None,
) -> set[str]:
    """完整度分母的「适用指标」= 本次比较的全部候选里至少一人有数据的加权指标。

    口径（DeepSeek-V4-Pro 验收修正）：
    - 分母不再是「全部加权指标」，而是「至少一人有数据的加权指标」的权重和。
    - 某指标全体候选都缺失 → 不进分母、不降低任何人的完整度。
    - 只有一个候选（哪怕是被硬约束淘汰的候选）有数据的指标 → 必须进分母，
      这样「只有一人通过硬约束」时不会因候选池缩小而自动 100%，Wardell 漏洞保持堵死。
    """
    ranks = ranks or {}
    applicable: set[str] = set()
    for m in weights:
        if any(to_num(it.get(m), ranks.get(m)) is not None for it in items):
            applicable.add(m)
    return applicable


def score_items(
    items: list[dict[str, Any]],
    weights: dict[str, Number],
    directions: dict[str, str],
    ranks: dict[str, list[str]] | None = None,
    shapes: dict[str, dict[str, Any]] | None = None,
    applicable_metrics: set[str] | None = None,
) -> list[Scored]:
    """按权重打分。

    表现得分只按有效指标算加权平均：performance_score = known / avail。
    缺失指标不记 0 分，也不把剩余项放大到完整总权重；数据完整度单独给出：
    data_completeness = coverage / total_w，由调用方决定怎么提示，模型不设阈值。

    完整度分母（total_w）=「适用指标」的权重和：本次比较中至少一人有数据的指标。
    - 默认（applicable_metrics=None）按入参 items 列表本身算适用集（至少一人有数据）。
    - decide/evaluate 会把「全部入参候选（含被硬约束淘汰者）」算好的适用集显式传入，
      使 counterfactual/sensitivity 等重评分沿用同一分母、不随子池缩小而漂移。
    """
    ranks = ranks or {}
    shapes = shapes or {}
    metrics = list(weights)
    if applicable_metrics is None:
        applicable = _applicable_metrics(items, weights, ranks)
    else:
        applicable = set(applicable_metrics)
    values = {m: [to_num(it.get(m), ranks.get(m)) for it in items] for m in metrics}
    scorers = {
        m: _make_scorer(values[m], directions.get(m, "higher"), shapes.get(m))
        for m in metrics
    }
    # 完整度分母 = 适用指标权重和（至少一人有数据的指标）。全体候选都缺失的指标不进分母，
    # 不降低任何人完整度；只有一人（含被淘汰者）有数据的指标必须进分母，堵死 Wardell 漏洞。
    total_w = sum(float(weights[m]) for m in metrics if m in applicable)
    scored: list[Scored] = []
    for idx, item in enumerate(items):
        parts: dict[str, float | None] = {}
        avail = 0.0
        coverage = 0.0
        known_raw = 0.0
        for metric in metrics:
            fn = scorers[metric][0]
            weight = float(weights[metric])
            v = values[metric][idx]
            if v is not None and metric in applicable:
                coverage += weight  # 完整度分子：候选填了适用指标就算（不管是否可评分）
            if fn is None or v is None:
                parts[metric] = None
                continue
            raw_part = weight * fn(v)  # 中间量不舍入，避免误差累积
            known_raw += raw_part
            avail += weight
            parts[metric] = round_half_even(raw_part, 4)
        total = round_half_even(known_raw, 4)  # 兼容字段：实际拿到的加权原始分（R4）
        missing = [m for m in metrics if values[m][idx] is None]
        scorable = avail > 0 and total_w > 0
        if scorable:
            perf_raw = known_raw / avail
            perf: float | None = round_half_even(perf_raw, 4)       # 排序分：R4
            display: float | None = round_half_even(perf_raw * 100, 1)  # 展示分：R1，由未舍入的 perf_raw 计算
        else:
            perf = None
            display = None
        completeness = round_half_even(coverage / total_w, 4) if total_w > 0 else 0.0
        incomplete = total_w > 0 and coverage + 1e-9 < total_w
        # P0-1：推荐资格用「未舍入」的 coverage / total_w 与 60% 比较，避免 R4 展示值抬过门槛。
        # 用交叉相乘 coverage * 5 >= total_w * 3 精确判定，等价于 coverage/total_w >= 0.6，
        # 不引入浮点容差，防止略低于 60%（如 59.99999995%）被 1e-9 容差放行。
        recommendable = scorable and total_w > 0 and coverage * 5 >= total_w * 3
        scored.append(
            Scored(
                item_id=str(item["id"]),
                name=str(item["name"]),
                price=item["price"],
                total=total,
                parts=parts,
                performance_score=perf,
                display_score=display,
                data_completeness=completeness,
                known_weight=round_half_even(avail, 4),
                total_weight=round_half_even(total_w, 4),
                missing_metrics=missing,
                is_data_incomplete=incomplete,
                is_scorable=scorable,
                is_recommendable=recommendable,
            )
        )
    # 排序分三组（P0-1）：可推荐(0) → 可评分但完整度不足(1) → 无法评分(2)。
    # 组内仍按表现得分降序 → 完整度降序 → 价格 → item_id 确定性排序。JS 侧保持一致。
    def _price_key(raw: Any) -> tuple[int, float]:
        num = to_num(raw)
        return (1, 0.0) if num is None else (0, num)

    def _sort_key(s: Scored) -> tuple:
        if s.is_recommendable:
            group = 0
        elif s.is_scorable:
            group = 1
        else:
            group = 2
        perf = s.performance_score if s.performance_score is not None else 0.0
        return (group, -perf, -s.data_completeness, _price_key(s.price), s.item_id)

    scored.sort(key=_sort_key)
    return scored


def _decimal_places(x: float) -> int:
    """从数值的最短十进制表示推断小数位数（用于确定反事实目标精度）。"""
    if not math.isfinite(x):
        return 0
    s = repr(float(x))
    if "e" in s or "E" in s:
        mant, _, exp_text = s.replace("E", "e").partition("e")
        exp = int(exp_text)
        frac = len(mant.split(".")[1]) if "." in mant else 0
        return max(0, frac - exp)
    return len(s.split(".")[1]) if "." in s else 0


def _from_scaled_int(k: int, digits: int) -> float:
    sign = "-" if k < 0 else ""
    s = str(abs(k))
    if digits == 0:
        return 0.0 if k == 0 else float(sign + s)
    s = s.zfill(digits + 1)
    return float(sign + s[:-digits] + "." + s[-digits:])


def _metric_precision(values: list[float | None]) -> int:
    """目标值精度：至少 4 位小数（与评分精度一致），并覆盖该指标数据本身的小数位。"""
    p = 4
    for v in values:
        if v is not None:
            p = max(p, min(12, _decimal_places(v)))
    return min(9, p)


def _valid_choices(values: Any) -> bool:
    return isinstance(values, list) and 1 <= len(values) <= 64 and all(_valid_number(v) for v in values)


def _domain_bounds(raw: Any) -> tuple[float | None, float | None] | None:
    """读取显式声明的指标上下限（needs['bounds'][metric] 的 min / max）。

    只认调用方明确定义的上下限，不拿候选池里的 min/max 或主观印象当硬范围。
    配置本身不合法时返回 None，由调用方保守跳过该指标（宁可无解，不放行越界值）。
    """
    if raw is None:
        return (None, None)
    if not isinstance(raw, dict) or not ("min" in raw or "max" in raw or raw.get("integer") is True or "values" in raw):
        return None
    if "values" in raw and not _valid_choices(raw["values"]):
        return None
    if "min" in raw and not _valid_number(raw["min"]):
        return None
    if "max" in raw and not _valid_number(raw["max"]):
        return None
    lo = float(raw["min"]) if "min" in raw else None
    hi = float(raw["max"]) if "max" in raw else None
    if lo is not None and hi is not None and lo > hi:
        return None
    return lo, hi


def counterfactual(
    items: list[dict[str, Any]],
    winner: Scored,
    runner_up: Scored,
    needs: dict[str, Any],
    applicable_metrics: set[str] | None = None,
) -> list[Move]:
    """P0-2：反事实必须接收完整 needs，任何目标返回前都重新通过全部约束验证。

    两层分离：
    - 评分探测（rescore_with）：在副本上改单字段并完整重评分，找分数阈值；不把
      != / not_in 等非单调硬条件塞进二分谓词，保持单调搜索依据。
    - 可行验证（verify_with）：在挑战者副本上复用 hard_reasons 检查预算和全部硬约束，
      检查显式 bounds 上下限、非负价格、指标可读、适用指标分母下的 60% 完整度与
      is_recommendable 推荐资格，并要求完整重评分后真实排名第一。所有格点与最终
      Move 写入前都必须通过这一道门。

    边界口径：
    - 未在 needs.bounds（或硬约束）明确定义上下限的普通数值指标，不凭空假设量表范围；
      price 本身不允许为负，log 的数学定义域要求值 > 0。
    - ranks 定义的档位是离散档位词，不生成小数索引目标（跳过）；ordinal 同理跳过。
    - 原本缺失的指标不补值（current is None 直接跳过），不修改原始 items / needs。
    """
    if not isinstance(needs, dict) or not items:
        return []
    weights = needs.get("weights")
    if not isinstance(weights, dict) or not weights:
        return []
    directions = needs.get("directions") if isinstance(needs.get("directions"), dict) else {}
    ranks = needs.get("ranks") if isinstance(needs.get("ranks"), dict) else {}
    shapes = needs.get("shapes") if isinstance(needs.get("shapes"), dict) else {}
    bounds_raw = needs.get("bounds")
    if bounds_raw is not None and not isinstance(bounds_raw, dict):
        return []
    bounds_all = bounds_raw or {}
    if winner is None or runner_up is None:
        return []
    if winner.performance_score is None or runner_up.performance_score is None:
        return []
    if not winner.is_recommendable or not runner_up.is_recommendable:
        return []
    by_id = {str(it["id"]): it for it in items}
    challenger = by_id.get(str(runner_up.item_id))
    if challenger is None:
        return []
    winner_id = str(winner.item_id)
    challenger_id = str(runner_up.item_id)
    if winner_id == challenger_id:
        return []

    def build_trial(metric: str, value: float):
        """浅拷贝每个候选 dict 后只改副本的一个顶层字段，不碰原始候选或 needs。"""
        trial = [dict(it) for it in items]
        mod_item = None
        for it in trial:
            if str(it["id"]) == challenger_id:
                it[metric] = value
                mod_item = it
        return trial, mod_item

    def rescore_with(metric: str, value: float):
        """评分探针：只看修改副本后完整重评分能否让可推荐挑战者排第一（保持单调）。"""
        trial, _ = build_trial(metric, value)
        rescored = score_items(trial, weights, directions, ranks, shapes, applicable_metrics)
        top = rescored[0] if rescored else None
        ch = next((s for s in rescored if s.item_id == challenger_id), None)
        ok = (
            top is not None and ch is not None
            and ch.is_recommendable and top.is_recommendable and top.item_id == challenger_id
        )
        return ok, rescored

    def verify_with(metric: str, value: float, domain_lo: float | None, domain_hi: float | None):
        """合法目标门：预算/硬约束 + 取值范围 + 非负价格 + 完整度/推荐资格 + 重评分第一。"""
        if not _valid_number(value):
            return False, None
        v = float(value)
        limits = bounds_all.get(metric) or {}
        if "values" in limits and v not in limits["values"]:
            return False, None
        if limits.get("integer") is True and not v.is_integer():
            return False, None
        if domain_lo is not None and v < domain_lo:
            return False, None
        if domain_hi is not None and v > domain_hi:
            return False, None
        trial, mod_item = build_trial(metric, v)
        if mod_item is None:
            return False, None
        price_num = to_num(mod_item.get("price"))
        if price_num is None or price_num < 0:
            return False, None
        if hard_reasons(mod_item, needs):
            return False, None
        if to_num(mod_item.get(metric), ranks.get(metric)) is None:
            return False, None
        rescored = score_items(trial, weights, directions, ranks, shapes, applicable_metrics)
        top = rescored[0] if rescored else None
        ch = next((s for s in rescored if s.item_id == challenger_id), None)
        ok = (
            top is not None and ch is not None
            and ch.is_scorable and ch.is_recommendable
            and top.is_recommendable and top.item_id == challenger_id
        )
        return ok, (rescored if ok else None)

    def describe_outcome(rescored: list[Scored]) -> str:
        new_challenger = next((s for s in rescored if s.item_id == challenger_id), None)
        old_winner = next((s for s in rescored if s.item_id == winner_id), None)
        if new_challenger is None or new_challenger.performance_score is None:
            return ""
        if old_winner is None or old_winner.performance_score is None:
            return "反超"
        if new_challenger.performance_score > old_winner.performance_score:
            return "反超"
        return "追平"  # 表现得分相同，靠完整度 / 价格 / item_id 排序胜出

    def quantize_verified(metric: str, good: float, direction: int, precision: int,
                          domain_lo: float | None, domain_hi: float | None):
        """在 good 附近按指标精度格点向外微调，逐个用完整可行门验证，绝不返回未验证值。"""
        num, den = abs(good).as_integer_ratio()
        q, r = divmod(num * (10 ** precision), den)
        if good < 0:
            floor_k = -(q + 1) if r else -q
            ceil_k = -q
        else:
            floor_k = q
            ceil_k = q + 1 if r else q
        if direction > 0:
            k = floor_k - 2
            limit = k + 200
            step = 1
        else:
            k = ceil_k + 2
            limit = k - 200
            step = -1
        while (k <= limit if direction > 0 else k >= limit):
            candidate = _from_scaled_int(k, precision)
            if (domain_lo is None or candidate >= domain_lo) and (
                domain_hi is None or candidate <= domain_hi
            ):
                ok, rescored = verify_with(metric, candidate, domain_lo, domain_hi)
                if ok and rescored is not None:
                    return candidate, rescored
            k += step
        return None, None

    moves: list[Move] = []
    for metric, weight in weights.items():
        w = float(weight)
        domain = _domain_bounds(bounds_all.get(metric))
        if domain is None:
            continue  # 显式 bounds 配置非法时保守跳过该指标，绝不无视范围硬给值
        domain_lo, domain_hi = domain
        if metric == "price":
            domain_lo = 0.0 if domain_lo is None else max(0.0, domain_lo)
        rank_words = ranks.get(metric)
        if isinstance(rank_words, (list, tuple)) and rank_words:
            continue  # 档位指标的值是档位词，不能把内部序号（含小数）当反事实目标
        fn, meta = _make_scorer(
            [to_num(it.get(metric), ranks.get(metric)) for it in items],
            directions.get(metric, "higher"),
            shapes.get(metric),
        )
        if w <= 0 or fn is None:
            continue
        shape = meta.get("shape")
        if shape == "ordinal":
            continue  # 名次在各候选之间跳变，不满足连续单调，不用二分
        current = to_num(challenger.get(metric), ranks.get(metric))
        if current is None:
            continue  # 原本就没填的指标不补值、不虚构参数（保留 P0.5 口径）
        all_known = [to_num(it.get(metric), ranks.get(metric)) for it in items]
        known = [v for v in all_known if v is not None]
        integer_only = (bounds_all.get(metric) or {}).get("integer") is True
        precision = 0 if integer_only else _metric_precision(all_known)

        choices = (bounds_all.get(metric) or {}).get("values")
        if choices is None and metric in {'vram_gb', 'fan_count'}:
            continue  # 未声明可选板卡规格时不生成连续数值
        if choices is not None:
            # 离散选项只试算列出的数值。先试改动最小者，冲突时继续检查其余选项。
            final_target, final_rescored = None, None
            for value in sorted(set(choices), key=lambda v: (abs(v - current), v)):
                if value == current:
                    continue
                ok, result = verify_with(metric, value, domain_lo, domain_hi)
                if ok:
                    final_target, final_rescored = value, result
                    break
        else:
            # 确认区间是否单调、找分数上的可行上界（good）与不可行下界（bad）
            if shape == "target":
                lo, hi = meta["lo"], meta["hi"]
                if lo <= current <= hi:
                    continue  # 已经在最舒服区间，再改也加不了分
                if current < lo:
                    direction, bound = 1, lo
                else:
                    direction, bound = -1, hi
                ok_bound, _ = rescore_with(metric, bound)
                if not ok_bound:
                    continue  # 单改这项到满分也赢不了
                bad, good = current, bound
            else:
                direction = 1 if directions.get(metric) == "higher" else -1
                use_log = bool(meta.get("log"))
                low_limit = 1e-12 if use_log else -MAX_ABS
                high_limit = MAX_ABS
                if domain_lo is not None:
                    low_limit = max(low_limit, domain_lo)
                if domain_hi is not None:
                    high_limit = min(high_limit, domain_hi)
                if low_limit > high_limit:
                    continue
                value_min = min(known) if known else current
                value_max = max(known) if known else current
                if direction > 0:
                    probe = value_max if value_max > current else current + max(
                        value_max - value_min, max(abs(current) * 0.01, 1e-6))
                else:
                    probe = value_min if value_min < current else current - max(
                        value_max - value_min, max(abs(current) * 0.01, 1e-6))
                probe = max(low_limit, min(high_limit, probe))
                ok_probe, _ = rescore_with(metric, probe) if probe != current else (False, None)
                dist = abs(probe - current)
                guard = 0
                while not ok_probe and guard < 120:
                    guard += 1
                    if dist <= 0:
                        dist = max(abs(current) * 0.01, 1e-6)
                    dist *= 2.0
                    probe = current + direction * dist
                    if direction > 0 and probe > high_limit:
                        if probe != high_limit:
                            probe = high_limit
                        else:
                            break
                    if direction < 0 and probe < low_limit:
                        if probe != low_limit:
                            probe = low_limit
                        else:
                            break
                    ok_probe, _ = rescore_with(metric, probe)
                    if probe == (high_limit if direction > 0 else low_limit) and not ok_probe:
                        break
                if not ok_probe:
                    continue  # 搜索到可表达/合法数值边界仍无法让挑战者分数胜出
                bad, good = current, probe

            # 二分：在 [bad(分数不可行), good(分数可行)] 之间逼近阈值（仅 shape 已确认单调）
            for _ in range(80):
                mid = bad + (good - bad) / 2.0
                if mid == bad or mid == good:
                    break
                ok_mid, _ = rescore_with(metric, mid)
                if ok_mid:
                    good = mid
                else:
                    bad = mid

            # 按指标精度量化并用完整合法门验证；精度不够时逐级提高
            final_target = None
            final_rescored = None
            for extra in range(1 if integer_only else 4):
                final_target, final_rescored = quantize_verified(
                    metric, good, direction, precision + extra, domain_lo, domain_hi)
                if final_target is not None:
                    break
        if final_target is None or final_rescored is None:
            continue
        # 写入 Move 前最后一次独立完整验证（不是只看分数排序）
        ok_final, rescored_final = verify_with(metric, final_target, domain_lo, domain_hi)
        if not ok_final or rescored_final is None:
            continue

        # 改动幅度描述（相对原候选池该指标的范围）
        if shape == "target":
            scale = float(meta["tol"])
            delta = abs(final_target - current)
            relative = delta / scale if scale > 0 else 0.0
        elif meta.get("log"):
            scale = float(meta["high"]) - float(meta["low"])
            delta = abs(_log10(final_target) - _log10(current)) if final_target > 0 and current > 0 else 0.0
            relative = delta / scale if scale > 0 else 0.0
        else:
            scale = max(known) - min(known) if len(known) > 1 else 0.0
            relative = abs(final_target - current) / scale if scale > 0 else 0.0

        moves.append(
            Move(
                metric=metric,
                current=current,
                target=final_target,
                relative=round_half_even(relative, 4) if relative else 0.0,
                outcome=describe_outcome(rescored_final),
            )
        )
    moves.sort(key=lambda m: (m.relative, m.metric))
    return moves


def _scorable_only(scored: list[Scored]) -> list[Scored]:
    """与 JS 一致的筛选规则：只看能拿到表现得分的候选（已按排序规则排好）。"""
    return [s for s in scored if s.is_scorable]


def _recommendable_only(scored: list[Scored]) -> list[Scored]:
    """P0-1：只看具备推荐资格（is_recommendable）的候选，已按排序规则排好。"""
    return [s for s in scored if s.is_recommendable]


def sensitivity(
    items: list[dict[str, Any]],
    weights: dict[str, Number],
    directions: dict[str, str],
    ranks: dict[str, list[str]] | None = None,
    shapes: dict[str, dict[str, Any]] | None = None,
    applicable_metrics: set[str] | None = None,
) -> dict[str, Any]:
    """每个权重 ±25%，看第一名会不会换人。

    可推荐候选不足 2 个时不做扰动，返回「无法评估」，绝不输出「稳健」。
    基线与每次扰动都只取可推荐候选（P0-1），不会在扰动中让低完整度候选翻盘成「第一名」。
    完整度分母沿用传入的适用指标集（applicable_metrics），不随扰动子池变化。
    """
    shapes = shapes or {}
    baseline_scored = score_items(items, weights, directions, ranks, shapes, applicable_metrics)
    baseline_rec = _recommendable_only(baseline_scored)
    if len(baseline_rec) < 2:
        return {
            "baseline": baseline_rec[0].item_id if baseline_rec else None,
            "trials": 0,
            "flips": [],
            "verdict": "无法评估",
        }
    baseline = baseline_rec[0].item_id
    trials = 0
    flips: list[str] = []
    for metric, original in weights.items():
        for factor in (0.75, 1.25):
            perturbed = dict(weights)
            perturbed[metric] = float(original) * factor
            trials += 1
            scored = _recommendable_only(score_items(items, perturbed, directions, ranks, shapes, applicable_metrics))
            top = scored[0].item_id if scored else None
            if top != baseline:
                flips.append(f"{metric} ×{factor}")
    if not flips:
        verdict = "稳健"
    elif len(flips) <= 1:
        verdict = "基本稳健"
    else:
        verdict = "脆弱"
    return {"baseline": baseline, "trials": trials, "flips": flips, "verdict": verdict}


def evaluate(case_id: str, needs: dict[str, Any], items: list[dict[str, Any]]) -> tuple[Result, list[str]]:
    """从已解析的 needs / items 求裁决；decide() 与双端校验都走这里，避免重复实现。"""
    errors = validate_case(needs, items)
    if errors:
        return Result(
            case_id=case_id,
            title=needs.get("title", "") if isinstance(needs, dict) else "",
            scene=needs.get("scene", "") if isinstance(needs, dict) else "",
            budget=needs.get("budget", 0) if isinstance(needs, dict) else 0,
            weights={},
            directions={},
            shapes={},
            hard_rules=[],
        ), errors

    eligible: list[dict[str, Any]] = []
    rejected: list[Rejection] = []
    for item in items:
        reasons = hard_reasons(item, needs)
        if reasons:
            rejected.append(Rejection(str(item["id"]), str(item["name"]), reasons))
        else:
            eligible.append(item)

    shapes = needs.get("shapes") or {}
    # 完整度分母的适用指标集：基于 decide 入参的全部候选（含被硬约束淘汰者）算，
    # 至少一人有数据的指标才进分母；反事实/敏感性重评分沿用同一适用集，不随子池缩小漂移。
    applicable = _applicable_metrics(items, needs["weights"], needs.get("ranks"))
    accepted = (
        score_items(eligible, needs["weights"], needs["directions"], needs.get("ranks"), shapes, applicable)
        if eligible else []
    )
    # P0-1：推荐赢家/第二名只从可推荐候选（完整度 >= 60%）里取；
    # 有表现分但完整度不足的候选仍保留在 accepted 中展示，不进入反事实/敏感性。
    recommendable = _recommendable_only(accepted)
    winner = recommendable[0] if recommendable else None
    runner_up = recommendable[1] if len(recommendable) >= 2 else None
    moves: list[Move] = []
    sens: dict[str, Any] = {}
    # Python 与 JS 同一触发条件：可推荐候选 >= 2 才运行反事实与敏感性
    if len(recommendable) >= 2:
        moves = counterfactual(
            eligible, winner, runner_up, needs, applicable,
        )
        sens = sensitivity(
            eligible, needs["weights"], needs["directions"], needs.get("ranks"), shapes, applicable,
        )

    return (
        Result(
            case_id=case_id,
            title=needs["title"],
            scene=needs.get("scene", ""),
            budget=needs["budget"],
            weights=needs["weights"],
            directions=needs["directions"],
            shapes=shapes,
            hard_rules=needs.get("hard", []),
            accepted=accepted,
            rejected=rejected,
            moves=moves,
            sensitivity=sens,
        ),
        [],
    )


def decide(case_dir: Path) -> tuple[Result, list[str]]:
    needs, items = load_case(case_dir)
    return evaluate(case_dir.name, needs, items)
