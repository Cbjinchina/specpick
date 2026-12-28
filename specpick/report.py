"""把裁决渲染成可提交进 git 的 Markdown 报告。"""

from __future__ import annotations

import tomllib
from pathlib import Path

from .engine import Result

METRIC_LABELS = {
    "price": "价格",
    "footprint": "占地",
    "easy_clean": "易清洗",
    "durability": "耐用",
    "noise": "噪音",
    "weight": "重量",
    "weight_kg": "重量(kg)",
    "battery_h": "续航(h)",
    "ram_gb": "内存(GB)",
    "vram_gb": "显存(GB)",
    "fan_count": "风扇数",
    "tier": "型号档位",
}


def _label(metric: str) -> str:
    return METRIC_LABELS.get(metric, metric)


def _rule_text(base: str, cfg: dict | None) -> str:
    """把「方向 + 比法」写成人话：越接近目标 / 对数刻度 / 只按名次。"""
    if not cfg:
        return base
    shape = cfg.get("shape")
    if shape == "target":
        lo, hi, tol = cfg.get("lo"), cfg.get("hi"), cfg.get("tol")
        where = str(lo) if lo == hi else f"{lo}~{hi}"
        return f"越接近 {where} 越好（偏出 {tol} 记 0 分）"
    if shape == "log":
        return base + "（对数刻度）"
    if shape == "ordinal":
        return base + "（只按名次）"
    return base


def _scale_text(cfg: dict | None, relative: float) -> str:
    """改动幅度怎么描述：目标型是「离目标近了多少」，其余是「跨越取值范围多少」。"""
    pct = f"{relative * 100:.0f}%"
    if (cfg or {}).get("shape") == "target":
        return f"往目标靠近容差的 {pct}"
    if (cfg or {}).get("shape") == "log":
        return f"在对数刻度上跨越 {pct}"
    return f"跨越该指标取值范围的 {pct}"


def _outcome_text(outcome: str) -> str:
    if outcome == "追平":
        return "重新评分后表现得分追平，按完整度、价格、编号排序排在前面（排名第一）"
    return "重新评分后表现得分反超（排名第一）"


def render_decision(r: Result) -> str:
    lines: list[str] = [
        f"# {r.title}",
        "",
        f"> 案例 `{r.case_id}` · 预算 ¥{r.budget} · 由 specpick 本地生成，可复现",
        "",
    ]
    if r.scene:
        lines += [f"**场景**：{r.scene}", ""]

    lines += ["## 我的需求规格", "", "| 指标 | 怎么比 | 权重 |", "| --- | --- | --- |"]
    for metric, weight in r.weights.items():
        base = "越大越好" if r.directions.get(metric) == "higher" else "越小越好"
        lines.append(f"| {_label(metric)} (`{metric}`) | {_rule_text(base, (r.shapes or {}).get(metric))} | {weight} |")
    lines.append("")
    if r.hard_rules:
        lines += ["**硬性约束**（不满足即淘汰，不参与打分）：", ""]
        for rule in r.hard_rules:
            lines.append(f"- {rule['label']}：`{rule['field']}` {rule['op']} `{rule['value']}`")
        lines.append("")

    lines += ["## 裁决", ""]
    if not r.accepted:
        lines += ["**没有候选通过硬约束。** 这不是打分问题，是要求或候选需要调整。", ""]
    else:
        metrics = list(r.weights)

        def _missing(s) -> str:
            return "、".join(_label(m) for m in s.missing_metrics) or "无"

        header = ("| 排名 | 候选 | 售价 | 表现得分 | 数据完整度 | 缺失指标 | 数据不足提醒 | "
                  + " | ".join(f"{_label(m)} · 加权得分" for m in metrics) + " |")
        sep = ("| --- | --- | --- | --- | --- | --- | --- | "
               + " | ".join("---" for _ in metrics) + " |")
        lines += [header, sep]
        for i, s in enumerate(r.accepted, 1):
            cells = " | ".join(
                "无数据" if s.parts.get(m) is None else f"{s.parts[m]:.2f}" for m in metrics
            )
            score = f"**{s.display_score:.1f}**" if s.is_scorable else "无法评分"
            comp = f"{s.data_completeness * 100:.0f}%"
            if not s.is_scorable:
                warn = "无法评分"
            elif not s.is_recommendable:
                # P0-1：有表现分但完整度 < 60%，仍展示分数但标注不具备推荐资格
                warn = "数据不足，不参与推荐"
            elif s.is_data_incomplete:
                warn = "数据不完整，结论需谨慎"
            else:
                warn = "无"
            lines.append(f"| {i} | {s.name} | ¥{s.price} | {score} | {comp} | {_missing(s)} | {warn} | {cells} |")
        # 说明口径，不把数据完整度说成概率
        lines += [
            "",
            "> 表现得分（百分制）= 有效指标加权平均 × 100；数据完整度 = 有数据的指标权重 / 适用指标总权重，"
            "只是「数据覆盖情况」，不是统计置信度。",
            "> 适用指标 = 本次比较的全部候选里至少一人有数据的指标；全体候选都缺失的指标不进分母、"
            "不降低任何人完整度。",
            "> 推荐门槛：数据完整度达到 60% 的候选才参与推荐；"
            "低于 60% 的候选仍显示表现得分，但标注「数据不足，不参与推荐」，不成为赢家或第二名。",
            "",
        ]
        # 全局不可评分指标说明：所有候选都没有可比数据（或只有 1 个有值定不出高低），
        # 表现得分上对所有人都不算分；其中至少一人有数据的指标仍计入完整度分母，
        # 全体候选都缺失的指标不进分母。
        globally_unscorable = [
            m for m in metrics
            if r.accepted and all(s.parts.get(m) is None for s in r.accepted)
        ]
        if globally_unscorable:
            names = "、".join(_label(m) for m in globally_unscorable)
            lines += [
                f"> 全局不可评分指标：{names}。这些指标在所有候选里都没有可比较的数据"
                "（或只有 1 个候选有值、一个点定不出高低），表现得分上对所有人都不算分。",
                "",
            ]
        if r.winner is None:
            # P0-1：区分「全部无法评分」与「有分数但都低于 60% 门槛」两种无推荐
            any_scorable = any(s.is_scorable for s in r.accepted)
            if any_scorable:
                lines += [
                    "**结论**：有候选可以计算表现得分，但没有候选达到 60% 数据完整度门槛，"
                    "暂不产生推荐。请先补齐缺失指标。",
                    "",
                ]
            else:
                lines += ["**结论**：没有候选能拿到正常表现得分，不产生推荐赢家。", ""]
        else:
            lines += [
                f"**结论**：{r.winner.name} 胜出（表现得分 {r.winner.display_score:.1f}，"
                f"数据完整度 {r.winner.data_completeness * 100:.0f}%）。",
                "",
            ]
            if r.winner.is_data_incomplete:
                lines += ["**提醒**：当前已知数据下领先，但数据不完整，结论需谨慎。", ""]

    if r.rejected:
        lines += ["## 淘汰清单（含逐条理由）", ""]
        for rej in r.rejected:
            lines.append(f"- **{rej.name}**")
            for reason in rej.reasons:
                lines.append(f"  - {reason}")
        lines.append("")

    if r.moves and r.runner_up and r.winner:
        gap = (r.winner.display_score or 0) - (r.runner_up.display_score or 0)
        lines += [
            "## 反事实：第二名要怎样才会赢", "",
            f"当前表现得分差距 {gap:.1f} 分（百分制）。下列每条都是「改一个字段 → 通过预算、全部硬约束、"
            "指标取值范围与数据完整度门槛复查 → 重新完整评分（含归一化范围、缺失数据与排序）→ "
            "确实排名第一」验证过的路径，按改动幅度从小到大列出：",
            "",
        ]
        for m in r.moves[:3]:
            cfg = (r.shapes or {}).get(m.metric) or {}
            if cfg.get("shape") == "target":
                verb = "调到"
            elif r.directions.get(m.metric) == "lower":
                verb = "降到"
            else:
                verb = "提到"
            lines.append(
                f"- **{_label(m.metric)}** 从 `{m.current:g}` {verb} `{m.target:g}` "
                f"（{_scale_text(cfg, m.relative)}）；{_outcome_text(m.outcome)}"
            )
        lines.append("")
        lines += [
            "> 目标值按指标精度确定（至少 4 位小数），不是固定两位；"
            "每条都用真实评分引擎重新计算，并复查预算与全部硬约束，改多个字段的组合不在 v0 范围内。",
            "",
        ]
    elif r.winner and r.runner_up:
        lines += [
            "## 反事实", "",
            "当前搜索范围内未找到合法的反超方案。在当前预算、全部硬约束、指标取值范围和数据完整度门槛下，"
            "没有能让第二名重新评分后真实胜出的单字段目标；可以调整需求/约束、补充数据，或另行分析多字段组合。",
            "",
        ]

    if r.sensitivity:
        s = r.sensitivity
        lines += [
            "## 权重敏感性", "",
            f"对每个权重做 ±25% 扰动，共 {s['trials']} 次重算，"
            f"第一名变化 {len(s['flips'])} 次 → **{s['verdict']}**。",
            "",
        ]
        if s["flips"]:
            lines += ["易翻转的权重：" + "、".join(s["flips"]), ""]

    lines += [
        "---",
        "",
        "本报告由 `python -m specpick decide` 生成：纯标准库、零 API Key、零爬虫、"
        "同样的输入永远得到同样的输出。",
        "",
    ]
    return "\n".join(lines)


def load_reviews(records_dir: Path) -> list[dict]:
    if not records_dir.is_dir():
        return []
    out: list[dict] = []
    for path in sorted(records_dir.glob("*.toml")):
        with path.open("rb") as fh:
            out.append(tomllib.load(fh))
    return out


def render_review(reviews: list[dict]) -> str:
    lines = ["# 买后回测", "", "> 决策当时写得再清楚，也要过几个月才知道判断准不准。", ""]
    if not reviews:
        lines += ["还没有回测记录。在 `records/` 下加一个 TOML 即可。", ""]
        return "\n".join(lines)

    reviewed = [r for r in reviews if r.get("would_rebuy") is not None]
    rebuy = sum(1 for r in reviewed if r["would_rebuy"])
    rate = rebuy / len(reviewed) if reviewed else 0
    uses = [r.get("used_per_week") for r in reviewed if isinstance(r.get("used_per_week"), (int, float))]
    avg_use = sum(uses) / len(uses) if uses else 0

    lines += [
        "| 指标 | 值 |", "| --- | --- |",
        f"| 已回测决策 | {len(reviewed)} / {len(reviews)} |",
        f"| 「重来还会买」比例 | {rate * 100:.0f}% |",
        f"| 平均每周使用次数 | {avg_use:.1f} |",
        "",
        "## 逐条复盘", "",
    ]
    for r in reviews:
        flag = "会再买" if r.get("would_rebuy") else ("不会" if r.get("would_rebuy") is False else "待回测")
        lines += [
            f"### {r.get('case', '未命名')} · {r.get('decided_on', '')}",
            "",
            f"- 当时选了：{r.get('picked', '—')}（{flag}）",
            f"- 回看日期：{r.get('reviewed_on', '—')}",
        ]
        if r.get("lesson"):
            lines.append(f"- 经验修正：{r['lesson']}")
        lines.append("")

    idle = [r for r in reviewed if isinstance(r.get("used_per_week"), (int, float)) and r["used_per_week"] < 1]
    if idle:
        lines += ["## 低频提醒", "", "以下东西买回来基本没用，下次同类购买的权重应该下调：", ""]
        for r in idle:
            lines.append(f"- {r.get('picked', r.get('case'))}（每周 {r['used_per_week']} 次）")
        lines.append("")
    return "\n".join(lines)
