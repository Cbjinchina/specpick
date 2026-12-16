# SpecPick P0 边界修复报告

- 日期：2026-12-16
- 基线提交：`7d27382`（体检报告 `docs/HEALTHCHECK-2026-12-16.md`）
- 范围：只修引擎边界与对应测试、`web/verify.py` 双端校验；未改网页 UI、未重构无关模块、未新增功能。
- 推送状态：**未推送 GitHub**（按要求等验收）。

## 一、三个阶段与 Commit ID

| 阶段 | 内容 | Commit ID |
| --- | --- | --- |
| P0-1 | 价格排序统一（平局按规范化数值价格，未知价格排后） | `a9153be` |
| P0-2 | 未知价格不能绕过预算筛选（与超预算分开给理由） | `0df8fcd` |
| P0-3 | 缺失比较项不弃赛（缺 key 不判格式错误，按有效权重折算） | `19c8034` |

## 二、修改文件

| 文件 | 改了什么 |
| --- | --- |
| `specpick/engine.py` | `score_items` 排序键；`_price_text` 新增、`hard_reasons` 预算分支；`validate_case` 去掉「候选缺少指标」报错 |
| `web/engine.js` | 与 Python 完全对应的三处改动 |
| `tests/test_engine.py` | 新增 `PriceSortingTests`(3)、`UnknownPriceBudgetTests`(3)、`MissingMetricTests`(4) 共 10 个用例 |
| `web/verify.py` | 新增 5 个双端一致性案例（价格排序 3、未知价格 1、缺指标 1） |
| `web/specpick.html` | 由 `web/build.py` 重建，与源码一致 |
| `docs/P0-FIX-REPORT.md` | 本报告 |

未改动：`web/index.html`（网页界面）、`web/plan_test.js` 等前端逻辑、CLI 参数、营养模块。

## 三、各问题修复前后行为

### P0-1 价格排序与类型统一

**修改前**
- Python 排序键是 `s.price` 原值：`"9"` 与 `"10"` 按字典序排（`"10"` 在 `"9"` 前）；数字 9 与字符串 `"10"` 同批平局时 Python 抛 `TypeError: '<' not supported between instances of 'str' and 'int'`。
- JS 用 `a.price - b.price`，字符串会被隐式转数字，与 Python 结果不一致；未知价格（`"暂无报价"`）相减为 `NaN`，排序位置不稳定。

**修改后（两端同一规则）**
- 平局时先 `to_num(price)` 取数值再比：`"9"` < `"10"`。
- 读不出数字的价格（`"暂无报价"`、`""`、`None`）统一排在有数字价格之后。
- 仍平局用 `item_id` 字典序兜底。
- 混合类型不再抛异常。

### P0-2 未知价格与预算筛选

**修改前**
- `hard_reasons` 中 `if price is not None and price > budget`：「暂无报价」「空字符串」读不出数字 → 直接跳过预算判断 → 通过筛选继续打分，可能胜出。
- 未区分「明确超预算」和「价格未知」。

**修改后**
- 预算存在但价格读不出数字 → 淘汰理由明确写：
  `价格填的是「暂无报价」，读不出数字，无法确认是否在预算内`（空值显示为「空」）。
- 明确超预算 → 仍写 `价格 ¥150 超出预算 ¥100`，两种理由分开。
- 未知价格不再视为符合预算，不会进入候选池。
- JS 侧 `hardReasons` 行为与文案一致。

### P0-3 缺失指标处理

**修改前**
- `validate_case` 对每个权重指标检查 `metric in item`，任一候选缺一个 key 就报「候选 X 缺少指标 Y」，整组比较被放弃（`decide` 直接返回空结果 + errors）。
- 网页端缺 key 时 `item.get(m)` 为 `None` 照常计算，命令行与网页端行为相反。
- 打分函数本身其实已支持缺失值（`parts[metric]=None`、按 `avail` 折算），只是被校验拦死。

**修改后（两端一致）**
- 缺比较项 key 不再算格式错误（Python / JS `validateCase` 均移除该报错）。
- 缺失项不参与评分、不扣分、不编造：`parts[metric] = None`。
- 有效权重折算保持原有公式：`total = round(known * total_w / avail, 4)`（该候选只在有数据的项上按权重等比折算到满分刻度），没有改变原有打分语义。
- 缺 key 与显式 `None` 结果完全相同（有单测锁定）。
- **硬约束字段缺失仍报格式错误**：硬条件必须有数据才能验证，不能靠缺省蒙混；`hard_reasons` 里「缺少字段数据无法验证」的运行时分支保留。若希望改成「该候选因无法验证被淘汰、其余照常比较」，属于产品规则变更，需你确认后再动。

## 四、新增测试案例

**Python 单测（`tests/test_engine.py`，+10）**
- `PriceSortingTests`：字符串价格按数值排；数字与字符串混用不崩；未知价格排最后。
- `UnknownPriceBudgetTests`：未知价格永不过预算（覆盖 `"暂无报价"`、`""`、空白、`"面议"`、`None`）；超预算保留自己的理由；已知价格在预算内通过。
- `MissingMetricTests`：缺指标 key 不是格式错误；缺硬约束字段仍是格式错误；缺失项 `parts=None`、不扣分、按有效权重折算（甲 1.0×2/1=2.0，乙 0.5，丙 1.0，甲胜）；缺 key 与显式 `None` 结果一致。

**双端一致性（`web/verify.py`，+5 案例）**
- `price_sort_strings`、`price_sort_mixed_types`、`price_sort_unknown_last`（P0-1）
- `unknown_price_not_budget_fit`（P0-2）
- `missing_metric_key`（P0-3）

每个案例 Python 结果与 JS 结果逐字段比对（errors、winner、总分、parts、rejected 理由、moves、sensitivity），包括错误信息文本。

## 五、测试执行结果（P0-3 完成后全量）

| 项目 | 结果 |
| --- | --- |
| `python -m unittest discover -s tests` | 41 tests OK |
| `python web/verify.py` | 23 个裁决案例 + 5 个营养案例，失败 0 |
| `node web/plan_test.js` | 66 项，通过 66 |
| `node web/paste_test.js` | 19 项，通过 19 |
| `node web/login_test.js` | 15 项，通过 15 |
| `python web/build.py --check` | OK，单文件版与源码一致 |

## 六、尚未解决 / 待确认

1. **硬约束字段缺失的处理**：目前保持「格式错误、整组不计算」。是否改为「该候选淘汰并说明无法验证，其余正常比」——待产品负责人确认。
2. **缺指标只在结果里体现为 `parts=None`**，报告/界面暂未加「该候选该项无数据」的显式提示文案（不属于 P0 边界，可在 T3–T4 报告改造时补）。
3. 本地提交尚未推送到 GitHub；验收后执行 `GIT_SSL_NO_VERIFY=true git push origin main`。

## 七、给初学者的一句话解释

- 排序键用函数 `_price_key` 把「价格原文」统一翻译成「有无数字 + 数字」再比，而不是直接拿原文比——原文是字符串就会按字母顺序比，数字和字符串混在一起还会报错。
- 预算检查先问「这个价格读得出数字吗」，读不出就明说「没法确认」，而不是悄悄放行——**没有证据不能当作合格**。
- 缺指标时校验放行、打分跳过该项并只按有数据的权重折算——**不知道的不算分，但也不冤枉它**。
