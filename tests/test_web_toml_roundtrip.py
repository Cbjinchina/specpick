"""P0-2 补漏检查回归测试：

1. 系统内置/默认/模板评分量表的显式 min/max（禁止对用户标签正则猜范围）。
2. 网页 toToml() 导出 [bounds] → Python 读取与重新裁决的三向往返一致性。
3. counterfactual / counterfactual JS 所有返回路径不绕过最终 verify_with / verifyWith。
"""

from __future__ import annotations

import ast
import json
import random
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(WEB))

import verify as parity_verify  # noqa: E402  （web/verify.py，模块导入不执行 main）
from specpick import engine as eng  # noqa: E402
from specpick.engine import (  # noqa: E402
    _applicable_metrics,
    decide,
    evaluate,
    hard_reasons,
    load_case,
    score_items,
)


def _load_web_audit() -> dict:
    proc = subprocess.run(
        ["node", str(ROOT / "tests" / "toml_roundtrip_helper.js"), "all"],
        capture_output=True, text=True, encoding="utf-8", cwd=str(ROOT),
    )
    if proc.returncode != 0:
        raise AssertionError(f"网页导出辅助脚本失败：\n{proc.stderr}")
    return json.loads(proc.stdout)


def _nodes_without_nested(fn: ast.FunctionDef):
    """遍历函数体节点，但不进入内部嵌套函数（用于区分外层 return 与闭包探针 return）。"""
    for stmt in fn.body:
        stack = [stmt]
        while stack:
            cur = stack.pop()
            if isinstance(cur, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
                continue
            yield cur
            stack.extend(ast.iter_child_nodes(cur))


def _js_counterfactual_body(src: str) -> str:
    i = src.index("function counterfactual(")
    start = src.index("{", i)
    depth = 0
    for j in range(start, len(src)):
        if src[j] == "{":
            depth += 1
        elif src[j] == "}":
            depth -= 1
            if depth == 0:
                return src[start : j + 1]
    raise AssertionError("JS counterfactual 括号不配对")


class PresetScaleBoundsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        data = _load_web_audit()
        cls.scenarios = {s["name"]: s for s in data["scenarios"]}
        cls.audit = data["audit"]

    def test_blank_default_score_has_explicit_1_5_bounds(self):
        m1 = self.audit["blankFields"][0]
        self.assertEqual((m1["key"], m1["min"], m1["max"]), ("m1", 1, 5))
        s = self.scenarios["blank_default_1_5"]
        self.assertEqual(s["needs"]["bounds"], {"m1": {"min": 1, "max": 5}})
        res, errs = evaluate("blank_default_1_5", s["needs"], s["items"])
        self.assertEqual(errs, [])
        self.assertEqual(res.winner.item_id, "A")
        # 只有 1-5 这一个评分指标且第一名已满分：绝不能给 5.0001
        self.assertEqual(res.moves, [])
        self.assertNotIn("5.0001", s["tomlNeeds"])

    def test_builtin_cases_declared_scales_have_min_max(self):
        by_case = {
            k: {f["key"]: f for f in fields} for k, fields in self.audit["caseFields"].items()
        }
        self.assertEqual((by_case["kitchen"]["footprint"]["min"], by_case["kitchen"]["footprint"]["max"]), (1, 5))
        self.assertEqual((by_case["kitchen"]["easy_clean"]["min"], by_case["kitchen"]["easy_clean"]["max"]), (1, 5))
        self.assertEqual((by_case["gpu"]["tier"]["min"], by_case["gpu"]["tier"]["max"]), (0, 1))
        # 物理参数（重量/续航/显存/风扇数等）没有固定量表，不配置 min/max
        for k, key in (("laptop", "weight_kg"), ("laptop", "battery_h"),
                       ("gpu", "vram_gb"), ("gpu", "fan_count")):
            self.assertNotIn("min", by_case[k][key])
            self.assertNotIn("max", by_case[k][key])
        # 内置示例经 buildCase 后的 needs.bounds 与字段 min/max 一致
        self.assertEqual(self.scenarios["laptop_case"]["needs"].get("bounds"), None)
        self.assertEqual(self.scenarios["gpu_case"]["needs"]["bounds"], {
            "tier": {"min": 0, "max": 1, "integer": True},
            "vram_gb": {"values": [8, 16]},
            "fan_count": {"values": [2, 3]},
        })

    def test_gpu_integer_target(self):
        needs = dict(title="档位", budget=10, weights={"tier": 2, "x": 1},
                     directions={"tier": "higher", "x": "higher"},
                     bounds={"tier": self.scenarios["gpu_case"]["needs"]["bounds"]["tier"]})
        items = [dict(id=i, name=i, price=1, tier=t, x=x)
                 for i, t, x in [("A", 1, 0), ("B", 0, 1), ("C", 0, 0)]]
        result, errors = evaluate("tier", needs, items)
        self.assertFalse(errors)
        self.assertEqual([m.target for m in result.moves if m.metric == "tier"], [1])

    def test_gpu_moves_only_use_template_values(self):
        # 用网页模板的真实边界构造接近档位边缘的输入，确保从 8 直接试到 16。
        bounds = self.scenarios["gpu_case"]["needs"]["bounds"]
        for key, current, alternative in (("vram_gb", 8, 16), ("fan_count", 2, 3)):
            with self.subTest(key=key):
                needs = dict(title="显卡", budget=10, weights={key: 2, "x": 1},
                             directions={key: "higher", "x": "higher"}, bounds={key: bounds[key]})
                items = [dict(id=i, name=i, price=1, x=x, **{key: n})
                         for i, n, x in [("A", alternative, 0), ("B", current, 1), ("C", current, 0)]]
                result, errors = evaluate("board", needs, items)
                self.assertFalse(errors)
                self.assertEqual([m.target for m in result.moves if m.metric == key], [alternative])
                items[1][key] = alternative
                after, errors = evaluate("board", needs, items)
                self.assertFalse(errors)
                self.assertEqual(after.winner.item_id, "B")

    def test_plan_presets_do_not_turn_weight_range_into_metric_bounds(self):
        # PLAN_PRESETS 里出现的 1–5 是「重要度权重」的可选档位，不是指标取值范围
        for name, preset in self.audit["planPresets"].items():
            for f in preset["fields"]:
                self.assertNotIn("min", f, f"{name}.{f['key']} 不应凭空带 min")
                self.assertNotIn("max", f, f"{name}.{f['key']} 不应凭空带 max")
        self.assertEqual(self.scenarios["phone_template_apply"]["needs"].get("bounds"), None)

    def test_apply_plan_preserves_explicit_min_max_into_needs_bounds(self):
        s = self.scenarios["template_apply_bounds"]
        self.assertEqual(s["needs"]["bounds"], {"tpl_scale": {"min": 1, "max": 5}})
        self.assertEqual(s["expectedBounds"], {"tpl_scale": {"min": 1, "max": 5}})
        f = s["stateFields"][0]
        self.assertEqual((f["key"], f["min"], f["max"]), ("tpl_scale", 1, 5))

    def test_no_regex_guessing_on_user_or_auto_intake_labels(self):
        # 标签写着 1-5 / 1-10，但没有显式 min/max：一律不猜
        self.assertIsNone(self.audit["noGuessBounds"])
        for f in self.audit["autoPlanFields"]:
            self.assertNotIn("min", f)
            self.assertNotIn("max", f)
        mixed = self.scenarios["custom_mixed_bounds"]["needs"]
        self.assertIn("1-5", "用户写1-5但未配范围")
        self.assertNotIn("u_raw", mixed.get("bounds", {}))
        self.assertEqual(mixed["bounds"], {
            "s10": {"min": 1, "max": 10}, "lo_only": {"min": 0}, "hi_only": {"max": 50}
        })

    def test_web_form_exposes_editable_min_max_inputs(self):
        html = (WEB / "index.html").read_text(encoding="utf-8")
        self.assertIn('class="f-min"', html)
        self.assertIn('class="f-max"', html)
        self.assertIn("querySelectorAll('.f-min,.f-max')", html)


class TomlBoundsRoundTripTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        data = _load_web_audit()
        cls.scenarios = data["scenarios"]
        cls.tmp = tempfile.TemporaryDirectory()
        cls.dirs = {}
        for s in cls.scenarios:
            d = Path(cls.tmp.name) / s["name"]
            d.mkdir()
            (d / "needs.toml").write_text(s["tomlNeeds"], encoding="utf-8", newline="\n")
            (d / "items.toml").write_text(s["tomlItems"], encoding="utf-8", newline="\n")
            cls.dirs[s["name"]] = d

        # 准备一次性跑 verify.js：每个场景分别跑「网页直接 buildCase 配置」和「TOML 重新读取配置」
        cls.js_cases = []
        cls.case_pairs = {}
        for s in cls.scenarios:
            d = cls.dirs[s["name"]]
            py_needs, py_items = load_case(d)
            id_web = s["name"] + "__web"
            id_toml = s["name"] + "__toml"
            cls.js_cases.append({"id": id_web, "needs": s["needs"], "items": s["items"]})
            cls.js_cases.append({"id": id_toml, "needs": py_needs, "items": py_items})
            cls.case_pairs[s["name"]] = (py_needs, py_items)

        proc = subprocess.run(
            ["node", str(WEB / "verify.js")],
            input=json.dumps({"cases": cls.js_cases}, ensure_ascii=False),
            capture_output=True, text=True, encoding="utf-8", cwd=str(WEB),
        )
        if proc.returncode != 0:
            raise AssertionError(f"verify.js 执行失败：\n{proc.stderr}")
        cls.js_results = {}
        for r in json.loads(proc.stdout)["results"]:
            cls.js_results[r["case_id"]] = r

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    @staticmethod
    def _strip_id(summary: dict) -> dict:
        return {k: parity_verify.canon(v) for k, v in summary.items() if k != "case_id"}

    def test_toml_exports_bounds_section_only_when_present(self):
        for s in self.scenarios:
            has_bounds = bool(s["expectedBounds"])
            with self.subTest(scenario=s["name"]):
                if has_bounds:
                    self.assertIn("\n[bounds]\n", s["tomlNeeds"])
                else:
                    self.assertNotIn("[bounds]", s["tomlNeeds"])
                # bounds 段必须出现在 [[hard]] 之前（避免被 TOML 当成 hard 的子表）
                if "[bounds]" in s["tomlNeeds"] and "[[hard]]" in s["tomlNeeds"]:
                    self.assertLess(s["tomlNeeds"].index("[bounds]"), s["tomlNeeds"].index("[[hard]]"))

    def test_python_load_case_reads_bounds_exactly(self):
        for s in self.scenarios:
            with self.subTest(scenario=s["name"]):
                py_needs, _ = self.case_pairs[s["name"]]
                self.assertEqual(py_needs.get("bounds", {}), s["expectedBounds"])
                self.assertEqual(py_needs.get("bounds", {}), s["needs"].get("bounds", {}))

    def test_three_way_decision_parity_across_web_toml_and_python_js(self):
        for s in self.scenarios:
            name = s["name"]
            d = self.dirs[name]
            py_needs, py_items = self.case_pairs[name]
            with self.subTest(scenario=name):
                # 1) Python 直接读网页 buildCase 结果
                r_direct, e_direct = evaluate("x", s["needs"], s["items"])
                self.assertEqual(e_direct, [])
                # 2) Python 走真实 decide(case_dir) 重新读取导出 TOML 裁决
                r_toml, e_toml = decide(d)
                self.assertEqual(e_toml, [])
                # 3) Python 读入 TOML 后 evaluate
                r_eval_toml, e_eval_toml = evaluate("x", py_needs, py_items)
                self.assertEqual(e_eval_toml, [])

                sums = [
                    self._strip_id(parity_verify.summarize(r_direct, e_direct)),
                    self._strip_id(parity_verify.summarize(r_toml, e_toml)),
                    self._strip_id(parity_verify.summarize(r_eval_toml, e_eval_toml)),
                    self._strip_id(self.js_results[name + "__web"]),
                    self._strip_id(self.js_results[name + "__toml"]),
                ]
                for other in sums[1:]:
                    self.assertEqual(sums[0], other)

                # 每条返回的 move 目标都符合 bounds 且不破坏硬约束与非负价格
                for m in r_toml.moves:
                    b = py_needs.get("bounds", {}).get(m.metric, {})
                    if "min" in b:
                        self.assertGreaterEqual(m.target, b["min"])
                    if "max" in b:
                        self.assertLessEqual(m.target, b["max"])

    def test_real_cli_accepts_exported_toml_and_generates_report(self):
        for s in self.scenarios:
            name = s["name"]
            d = self.dirs[name]
            with self.subTest(scenario=name):
                chk = subprocess.run(
                    [sys.executable, "-m", "specpick", "check", str(d)],
                    cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8",
                )
                self.assertEqual(chk.returncode, 0, chk.stdout + chk.stderr)
                out_md = d / "report_cli.md"
                dec = subprocess.run(
                    [sys.executable, "-m", "specpick", "decide", str(d), "--out", str(out_md)],
                    cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8",
                )
                self.assertEqual(dec.returncode, 0, dec.stdout + dec.stderr)
                self.assertTrue(out_md.is_file() and out_md.stat().st_size > 100)
        # 默认 1-5 综合评分报告里不出现 5.0001
        blank_report = (self.dirs["blank_default_1_5"] / "report_cli.md").read_text(encoding="utf-8")
        self.assertNotIn("5.0001", blank_report)


class CounterfactualReturnGateTests(unittest.TestCase):
    """要求 3：核查所有返回路径，确保没有绕过最终 verify_with / verifyWith 的分支。"""

    def test_python_ast_return_paths_and_move_construction_gate(self):
        src = (ROOT / "specpick" / "engine.py").read_text(encoding="utf-8")
        tree = ast.parse(src)
        cf = next(
            n for n in tree.body
            if isinstance(n, ast.FunctionDef) and n.name == "counterfactual"
        )
        outer_nodes = list(_nodes_without_nested(cf))

        # 外层 return 只能是 return []（提前拒绝）或 return moves
        for node in outer_nodes:
            if isinstance(node, ast.Return):
                v = node.value
                is_empty_list = isinstance(v, ast.List) and not v.elts
                is_moves = isinstance(v, ast.Name) and v.id == "moves"
                self.assertTrue(is_empty_list or is_moves, f"非法返回语句：{ast.dump(v)}")

        # 外层只有一处构造 Move，且前面紧挨着 verify_with(final_target) 独立复查与 continue 拦截
        move_calls = [
            n for n in outer_nodes
            if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == "Move"
        ]
        self.assertEqual(len(move_calls), 1)
        append_calls = [
            n for n in outer_nodes
            if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
            and isinstance(n.func.value, ast.Name) and n.func.value.id == "moves"
            and n.func.attr == "append"
        ]
        self.assertEqual(len(append_calls), 1)
        lines = src.splitlines()
        append_node = append_calls[0]
        self.assertLessEqual(append_node.lineno, move_calls[0].lineno)
        self.assertLessEqual(move_calls[0].lineno, append_node.end_lineno)
        window = "\n".join(lines[max(0, append_node.lineno - 25): append_node.lineno - 1])
        self.assertIn("ok_final, rescored_final = verify_with(metric, final_target", window)
        self.assertIn("if not ok_final or rescored_final is None:", window)
        self.assertIn("continue", window)

        # 量化微调函数：唯一非 None 返回必须来自 verify_with 通过的分支，否则 return None, None
        qf = next(
            n for n in cf.body
            if isinstance(n, ast.FunctionDef) and n.name == "quantize_verified"
        )
        q_returns = [n for n in _nodes_without_nested(qf) if isinstance(n, ast.Return)]
        self.assertEqual(len(q_returns), 2)
        q_lines = src.splitlines()
        for ret in q_returns:
            if isinstance(ret.value, ast.Tuple) and isinstance(ret.value.elts[0], ast.Name):
                self.assertEqual(ret.value.elts[0].id, "candidate")
                ctx = "\n".join(q_lines[ret.lineno - 8: ret.lineno])
                self.assertIn("verify_with(metric, candidate, domain_lo, domain_hi)", ctx)
                self.assertIn("if ok and rescored is not None:", ctx)
            else:
                self.assertIsInstance(ret.value, ast.Tuple)
                self.assertEqual(len(ret.value.elts), 2)
                self.assertTrue(
                    all(isinstance(e, ast.Constant) and e.value is None for e in ret.value.elts)
                )

        # counterfactual 在引擎中唯一的调用点在 evaluate，直接整体赋给 moves，无二次改写
        evaluate_calls = []
        for n in ast.walk(tree):
            if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == "counterfactual":
                evaluate_calls.append(n)
        self.assertEqual(len(evaluate_calls), 1)

    def test_js_return_paths_and_single_move_gate(self):
        src = (WEB / "engine.js").read_text(encoding="utf-8")
        body = _js_counterfactual_body(src)
        self.assertEqual(body.count("moves.push("), 1)
        idx = body.index("moves.push(")
        tail = body[max(0, idx - 1200): idx]
        self.assertIn("var finalCheck = verifyWith(metric, finalTarget, domainLo, domainHi);", tail)
        self.assertIn("if (!finalCheck[0] || !finalCheck[1]) return;", tail)
        self.assertLess(
            tail.rindex("var finalCheck = verifyWith"),
            tail.rindex("if (!finalCheck[0] || !finalCheck[1]) return;"),
        )
        # 量化函数返回值同样逐个过了 verifyWith
        q_start = body.index("function quantizeVerified(")
        q_part = body[q_start:]
        self.assertIn("verifyWith(metric, candidate, domainLo, domainHi)", q_part)
        self.assertIn("return [null, null];", q_part)

    def test_randomized_python_moves_all_pass_full_rescore_and_constraints(self):
        rng = random.Random(20261227)
        ops = ["<=", ">=", "<", ">", "!=", "==", "in", "not_in"]
        total_moves = 0
        for case_idx in range(300):
            metrics = ["m1", "m2", "m3"]
            weights = {m: rng.choice([1, 2, 3, 4, 5]) for m in metrics}
            directions = {m: rng.choice(["higher", "lower"]) for m in metrics}
            needs = {
                "title": f"fuzz-{case_idx}",
                "budget": rng.choice([50, 80, 100, 120]),
                "weights": weights,
                "directions": directions,
            }
            if rng.random() < 0.4:
                needs["weights"]["price"] = rng.choice([1, 2])
                needs["directions"]["price"] = "lower"
            if rng.random() < 0.65:
                m = rng.choice(metrics)
                b = {}
                if rng.random() < 0.8:
                    b["min"] = rng.choice([0, 1, 2])
                if rng.random() < 0.8:
                    b["max"] = rng.choice([5, 8, 10])
                if b and b.get("min", -1e9) <= b.get("max", 1e9):
                    needs.setdefault("bounds", {})[m] = b
            if rng.random() < 0.3:
                needs["shapes"] = {rng.choice(metrics): {"shape": "target", "lo": 4, "hi": 6, "tol": 3}}
            if rng.random() < 0.35:
                field = rng.choice(metrics)
                op = rng.choice(ops)
                val = [2, 5, 8] if op in ("in", "not_in") else rng.choice([2, 5, 8])
                needs["hard"] = [{"field": field, "op": op, "value": val, "label": f"{field}{op}{val}"}]

            items = []
            for i, name in enumerate(("甲", "乙", "丙", "丁")):
                it = {
                    "id": chr(65 + i), "name": name,
                    "price": rng.choice([40, 60, 80, 100, 110]),
                }
                for m in metrics:
                    it[m] = None if rng.random() < 0.15 else round(rng.uniform(0, 10), 2)
                items.append(it)

            res, errors = evaluate(f"fuzz-{case_idx}", needs, items)
            if errors or not res.moves:
                continue
            # 精确复刻 evaluate 内部 eligible 与 applicable 口径
            eligible = [it for it in items if not hard_reasons(it, needs)]
            applicable = _applicable_metrics(items, needs["weights"], needs.get("ranks"))
            runner_id = res.runner_up.item_id
            for mv in res.moves:
                total_moves += 1
                trial = []
                mod = None
                for it in eligible:
                    cp = dict(it)
                    if str(cp["id"]) == str(runner_id):
                        cp[mv.metric] = mv.target
                        mod = cp
                    trial.append(cp)
                self.assertIsNotNone(mod)
                self.assertEqual(hard_reasons(mod, needs), [], f"案例 {case_idx} move={mv}")
                self.assertGreaterEqual(float(mod["price"]), 0)
                b = (needs.get("bounds") or {}).get(mv.metric)
                if b:
                    if "min" in b:
                        self.assertGreaterEqual(mv.target, b["min"])
                    if "max" in b:
                        self.assertLessEqual(mv.target, b["max"])
                rescored = score_items(
                    trial, needs["weights"], needs["directions"],
                    needs.get("ranks"), needs.get("shapes"), applicable,
                )
                top = rescored[0]
                ch = next(s for s in rescored if s.item_id == str(runner_id))
                self.assertTrue(top.is_recommendable and ch.is_recommendable)
                self.assertEqual(top.item_id, str(runner_id))
        self.assertGreater(total_moves, 100, "随机用例覆盖到的有效反事实建议过少，需调整参数")


if __name__ == "__main__":
    unittest.main()
