# SpecPick 三个 P0 问题修复方案（外部审查稿）

- 日期：2026-12-22
- 仓库：`https://github.com/Cbjinchina/specpick`
- 基线：`9351b7b24f1f44aad5f6dcf1a30b7bfbafd19064`
- 当前阶段：**只写方案，不修改实现、测试或现有说明文档**。
- 实施约束：三个 P0 必须分别实施、分别回归、分别提交；前一项审查通过后再开始下一项。

## 0. 共同原则

1. Python 与 JavaScript 是同一套算法的两个实现。涉及评分或反事实的修改必须同时落到 `specpick/engine.py` 与 `web/engine.js`，并由 `web/verify.py` / `web/verify.js` 做真实引擎的逐字段交叉校验。
2. 不用展示文案掩盖引擎问题。不能推荐时就明确输出“暂无推荐”，不能达到目标时就不输出该反事实建议。
3. 保留现有确定性、输入不可变和缺失数据口径。本方案不引入缺失值自动补全、随机搜索、多变量反事实或新的第三方运行依赖。
4. `web/specpick.html` 是构建产物。后续若改动 `web/index.html` 或 `web/engine.js`，必须用 `python web/build.py` 重建，不手工编辑生成文件。
5. 历史修复报告保持原样；本方案要求修改的是当前对外说明与当前行为，不改写历史记录。

---

## P0-1：缺失数据评分必须增加“可推荐完整度门槛”

### 1. 问题与根因

当前 `score_items()` / `scoreItems()` 已把表现得分和数据完整度分开，但推荐条件仍只有 `is_scorable`：只要 `avail > 0` 就可能有正常表现得分。排序首先比较表现得分，完整度只在同分时作为 tiebreak。

因此，一个只覆盖约 9% 权重的候选，可以在已有指标上得到 1.0，并压过覆盖 100% 权重、表现得分低于 1.0 的候选。现有“数据不完整，结论需谨慎”只是提示，不能阻止它成为 `winner`。

根因不是完整度公式本身，而是**“可以计算分数”被错误地等同于“可以被推荐”**。

### 2. 涉及文件和函数

| 文件 | 函数 / 位置 | 需要改什么 |
| --- | --- | --- |
| `specpick/engine.py` | 模块常量、`Scored`、`score_items()` | 增加固定推荐门槛和独立的 `is_recommendable`；调整排序分组 |
| `specpick/engine.py` | `Result.winner`、`Result.runner_up` | 只允许达到完整度门槛的候选成为赢家和第二名 |
| `specpick/engine.py` | `_scorable_only()`、`sensitivity()`、`evaluate()` | 将推荐、反事实和敏感性使用的候选集统一改为“可推荐候选” |
| `specpick/engine.py` | `counterfactual()` 内的重评分成功条件 | 挑战者必须在修改后仍可推荐，不能只检查 `is_scorable` |
| `web/engine.js` | `scoreItems()`、`decide()`、`counterfactual()`、`sensitivity()` | 与 Python 同步门槛、字段、排序和触发条件 |
| `specpick/report.py` | `render_decision()` | 区分“无法评分”和“有分数但完整度不足”；无达标候选时不得仍写“都缺少可评分数据” |
| `specpick/cli.py` | `_cmd_decide()` | 无达标候选时输出明确的“暂无推荐”及补数提示 |
| `web/index.html` | `scoreText()`、`decisiveMetrics()`、`renderReport()`、`markdown()`、`aiFacts()`、`missingNotes()` | 同步状态、门槛说明、无推荐原因；删项分析只基于可推荐候选 |
| `web/verify.py` / `web/verify.js` | `synthetic()`、`summarize()` | 增加双端案例；把 `is_recommendable` 纳入逐字段比较 |
| `tests/test_engine.py` | 评分、反事实、敏感性、报告相关测试 | 新增门槛回归，并修改与旧“低完整度仍可赢”假设冲突的用例 |
| `README.md`、`GUIDE.md`、`docs/PRD-1.0.md` | 缺失数据、报告和反事实说明 | 写明 60% 推荐门槛及“分数仍可查看，但不参与推荐” |
| `examples/kitchen-rack/report.md` | 生成报告 | 若新引擎输出有变化，重新生成并核对 CI diff |
| `web/specpick.html` | 构建产物 | 后续由 `web/build.py` 重建 |

### 3. 具体改法

#### 3.1 固定本轮产品规则：完整度至少 60%

在两端分别定义语义一致的常量 `MIN_RECOMMENDATION_COMPLETENESS = 0.6`。本轮不新增用户配置项，避免不同输入文件因隐含配置产生不同裁决；60% 是产品推荐政策，不解释为统计置信度。

保留现有完整度公式和分母口径：

- `data_completeness = R4(avail / total_w)`，继续用于展示和既有同分排序。
- 推荐门槛使用**未舍入的** `avail / total_w >= 0.6`，避免 R4 把略低于 60% 的值抬过门槛。
- `total_w` 仍是当前候选池中实际可评分指标的权重和；全局不可评分指标的处理不在本 P0 中另改公式。

#### 3.2 把“可评分”和“可推荐”拆成两个状态

在 `Scored` 和 JS 评分对象中新增：

- `is_scorable`：维持原义，只表示能否算出表现得分。
- `is_recommendable = is_scorable && 未舍入完整度 >= 0.6`。

低于门槛的候选仍保留在 `accepted` 中，继续显示表现得分、完整度和缺失指标，便于用户补数；不要把它悄悄塞进 `rejected`，因为它并未违反预算或硬约束。

#### 3.3 所有推荐链路只消费可推荐候选

排序分为三组，组内仍按“表现得分降序 → 完整度降序 → 价格 → `item_id`”确定性排序：

1. 可推荐候选；
2. 可评分但完整度不足候选；
3. 无法评分候选。

随后统一修改：

- `Result.winner` / `runner_up` 和 JS `decide()`：只从第一组取前两名。
- `evaluate()`：至少两个可推荐候选才运行反事实和敏感性。
- `sensitivity()`：基线和每次扰动都使用同一可推荐筛选，不能在某次扰动中让低完整度候选成为“第一名”。
- `counterfactual()`：修改后挑战者必须同时满足真实排序第一和 `is_recommendable`。
- `decisiveMetrics()`：可推荐候选不足两个时返回 `null`，不对低完整度候选做“删项换冠军”分析。

#### 3.4 展示必须说明“为什么没有推荐”

报告和网页分别处理三种空结果：

- 没有候选通过预算/硬约束；
- 有候选通过硬约束，但全部无法评分；
- 有候选能评分，但全部低于 60% 完整度门槛。

第三种明确显示：“有候选可计算表现得分，但没有候选达到 60% 数据完整度门槛，暂不产生推荐。请先补齐缺失指标。”低完整度候选的状态写成“数据不足，不参与推荐”，不再只写“结论需谨慎”。

### 4. 副作用与风险

1. **推荐数量会减少。** 数据稀疏的案例可能从“有赢家”变成“暂无推荐”，这是预期的安全变化，不应为了保留旧输出而降低门槛。
2. **60% 是产品政策，不是统计定律。** 必须在 README/GUIDE 明示；后续若要改成可配置门槛，需要另做输入校验、UI、序列化和双端方案，不在本 P0 顺手扩展。
3. **门槛附近展示可能产生疑惑。** 原始值略低于 60% 时，R4 展示值可能看起来已到 60%。报告同时保留有效权重/总权重，并增加门槛边界测试，不能改用展示值决定资格。
4. **结果结构发生扩展。** `is_recommendable` 必须加入双端摘要和缺失 key 等价快照，否则可能只修一端。
5. **旧测试包含旧产品假设。** 特别是 50% 完整度候选仍获胜、反事实仍生成、敏感性仍运行的断言，必须逐项判断是保留公式断言还是更新推荐断言，不能整批删测试。
6. **反事实与敏感性联动。** 若只改 `winner` 属性而不改这些派生分析，会出现“无推荐但结论稳健”或低完整度挑战者翻盘的矛盾。

### 5. 需要新增或修改的回归测试

#### 新增 Python 测试：`RecommendationCompletenessTests`

- `test_nine_percent_completeness_cannot_win`：构造权重 1:10 的三个候选，使只覆盖 `1/11 ≈ 9.09%` 的候选表现得分为 1.0；断言它仍可评分但不可推荐，完整候选成为赢家。
- `test_exactly_sixty_percent_is_recommendable`：未舍入完整度恰好 0.6 时可推荐。
- `test_just_below_threshold_cannot_be_rounded_into_recommendation`：原始完整度略低于 0.6、R4 展示值接近或等于 0.6 时仍不可推荐。
- `test_all_below_threshold_has_no_winner_or_derived_verdict`：`winner = runner_up = None`、`moves = []`、`sensitivity = {}`，报告不得误写“全部无法评分”。
- `test_low_completeness_item_remains_visible_but_not_rejected`：低完整度候选仍在 `accepted`，有表现得分和缺失列表，不在硬约束 `rejected` 中。
- `test_single_recommendable_skips_counterfactual_sensitivity_and_decisive_metrics`：即使另有多个低完整度可评分候选，也不生成翻盘、稳健或删项分析结论。
- `test_complete_candidates_keep_existing_order`：完整候选的公式、同分规则和顺序不变。

#### 修改现有测试

- `MissingMetricTests.test_missing_metric_does_not_inflate_score`：保留表现分/完整度公式断言，更新“50% 完整度候选排第一”的旧推荐顺序断言。
- `MissingMetricTests.test_missing_key_equals_explicit_none`：快照加入 `is_recommendable`。
- `CounterfactualVerificationTests.test_missing_metric_and_incomplete_candidate`：不再把 50% 完整度候选作为合法赢家；拆成“门槛下不生成反事实”和“达到门槛后正常生成”两部分。
- `CounterfactualVerificationTests._verify`：成功条件由 `is_scorable` 改为 `is_recommendable`。
- `ReportDisplayTests.test_incomplete_winner_gets_warning`：赢家夹具改为达到门槛但仍非 100% 完整度；另加低于门槛无赢家测试。
- 所有直接构造 `Result` 或检查 `winner/runner_up/sensitivity` 的相关测试，按新资格规则更新，不通过 mock 绕过真实引擎。

#### 双端与展示回归

在 `web/verify.py::synthetic()` 增加与上述 9%、恰好 60%、略低于 60%、全部低于门槛、仅一个达标候选对应的案例；两端 `summarize()` 增加每个候选的 `is_recommendable`。网页测试还需断言三种无推荐原因互不混用，且 `aiFacts()` 不把低完整度高分候选说成“该选”。

---

## P0-2：反事实目标必须重新通过预算和全部硬约束

### 1. 问题与根因

`evaluate()` / `decide()` 只在原始候选进入评分前调用一次 `hard_reasons()` / `hardReasons()`。随后 `counterfactual()` 只接收拆开的 `weights/directions/ranks/shapes`，没有完整 `needs`；其 `rescore_with()` / `rescoreWith()` 只修改副本并重新评分、排序。

所以，若某个字段同时参与软评分和预算/硬约束，搜索可能给出“分数上能赢、实际上不允许”的目标。例如：

- 指标越高越好，但硬规则要求该指标 `<= 10`，搜索却建议改到大于 10；
- `price` 参与评分且方向为 `higher`，搜索建议第二名涨价到预算之上；
- 目标恰好命中 `!=` / `not_in` 的禁止值。

P0.6 的“重新完整评分验证”只覆盖了归一化、缺失、完整度和排序，没有覆盖预算与硬约束。

### 2. 涉及文件和函数

| 文件 | 函数 / 位置 | 需要改什么 |
| --- | --- | --- |
| `specpick/engine.py` | `counterfactual()`、`rescore_with()`、`quantize_verified()`、最终 `Move` 写入前检查 | 接收完整 `needs`；增加预算/硬约束最终验证门 |
| `specpick/engine.py` | `evaluate()` | 调用反事实时传完整 `needs`，不再只传拆开的配置 |
| `web/engine.js` | `counterfactual()`、`rescoreWith()`、`quantizeVerified()`、`decide()` | 与 Python 同步完整约束验证和签名 |
| `specpick/report.py` | `render_decision()` 的反事实说明与无解文案 | 明确“通过预算、硬约束、重评分和推荐资格验证”；无解不再笼统暗示只需多改几个字段 |
| `web/index.html` | `moveOutcomeText()`、`renderReport()`、`markdown()`、`aiFacts()` | 同步验证口径和当前约束下无解说明 |
| `tests/test_engine.py` | `CounterfactualVerificationTests._solve()`、`_verify()` 及相关用例 | 传完整 `needs`；逐条复算预算/硬约束、推荐资格、排序和输入不可变 |
| `web/verify.py` / `web/verify.js` | 反事实合成案例与摘要 | 增加非法目标和合法边界案例，双端结果必须一致 |
| `README.md`、`GUIDE.md`、`docs/PRD-1.0.md` | 反事实设计与用户说明 | 把“重新完整评分”扩展为“约束复查 + 重评分 + 推荐资格 + 排名” |
| `examples/kitchen-rack/report.md`、`web/specpick.html` | 生成物 | 如输出变化则重新生成；单文件版必须重建 |

### 3. 具体改法

#### 3.1 反事实必须持有完整需求

将两端反事实入口收敛为接收完整 `needs` 的形式，例如 `counterfactual(items, winner, runner_up, needs)`，在函数内部读取权重、方向、档位和比法。`needs` 为必传参数，不保留“没传就跳过约束”的默认分支。

这样可避免调用方传入彼此不一致的两份配置，也避免未来新增约束时再次漏传。所有直接调用点和测试 helper 同步修改。

#### 3.2 搜索与最终验证分层，最终出口强制复查

保留现有 span/log/target 的单调搜索思路，但把两个概念分开：

- **评分探测**：用于寻找分数上可能胜出的目标，不重写 P0.6 的归一化和量化算法。
- **可行目标验证**：任何目标在进入成功结果前，都必须在挑战者副本上重新执行 `hard_reasons(modified_challenger, needs)` / `hardReasons(...)`。该函数已包含预算和所有硬约束操作符，不能另写一套只检查部分规则的简化逻辑。

具体出口约束：

1. `quantize_verified()` / `quantizeVerified()` 的候选格点必须通过完整可行目标验证，向外微调时也不能绕过。
2. 最终生成 `Move` 前再独立验证一次：挑战者副本的 `hard_reasons` 为空；候选池重新评分后挑战者真实第一；挑战者满足 P0-1 的 `is_recommendable`。
3. 目标违反预算或任何硬约束时，直接判为该目标不可行，**不截断到预算、不放宽约束、不附带警告后仍展示**。
4. 原始 `items` 和 `needs` 不变，所有检查只作用于副本。原始候选在 `evaluate()` 中已通过约束，因此每次只需对被修改的挑战者重新判定；其余候选池保持原样。

不把硬约束结果直接混入所有二分探针的单调谓词：`==`、`!=`、`in`、`not_in` 等规则会让“可行性”不再单调，简单混入会破坏二分依据。本轮优先保证**绝不输出不可行目标**；评分搜索找到的候选若未通过最终门，就放弃或在既有限量格点中继续验证，不能把未验证值返回。

#### 3.3 无解文案要反映约束存在

当没有合法目标时，统一说明：

> 在当前预算、硬约束和数据完整度门槛下，没有找到能让第二名真实胜出的单字段目标。可以调整需求/约束、补充数据，或另行分析多字段组合。

不再固定写“需要同时调整多个条件”，因为某些情况下多改字段也仍不可能满足原约束。

### 4. 副作用与风险

1. **建议会变少。** 以前违反约束的目标会消失；这是修复目标，不是回归。
2. **可能漏掉部分合法目标。** 非单调硬约束与现有连续搜索结合时，本轮不保证穷举所有合法格点。可接受“无解”的假阴性，但不接受“不可行建议”的假阳性；约束感知穷举应另立任务。
3. **内部函数签名是破坏性变化。** 所有 Python/JS 调用和测试必须同步，不能保留一个无 `needs` 的旁路继续对外产生建议。
4. **与 P0-1 有顺序依赖。** P0-2 的最终验证必须复用 `is_recommendable`，因此先完成并审查 P0-1，避免两个 P0 同时改同一函数。
5. **性能会略增。** 每个最终候选增加一次约束检查，但当前候选和指标规模很小；不能为省去检查而只在展示层过滤。
6. **无解含义变化。** 文案、AI 事实清单和测试都要区分“分数上不能赢”和“分数上能赢但不满足约束”，否则用户会被误导去改错误的条件。

### 5. 需要新增或修改的回归测试

#### 新增 Python 测试

- `test_counterfactual_rejects_target_violating_hard_upper_bound`：沿用“B 必须大于 10 才能赢”的 span 案例，新增 `m <= 10`；断言不返回大于 10 的 `Move`。
- `test_counterfactual_rejects_target_over_budget`：`price` 为评分指标且 `higher`，第二名只有涨价到预算之上才能赢；断言不返回超预算目标。
- `test_counterfactual_allows_target_exactly_on_legal_boundary`：目标恰好等于预算或硬约束边界且能靠既有平分规则胜出时，仍应返回，证明没有误伤合法边界。
- `test_counterfactual_never_returns_forbidden_exact_value`：评分阈值恰好命中 `!=` / `not_in` 禁止值时，只能返回经验证的邻近合法值，否则返回空；绝不能返回禁止值。
- `test_every_returned_move_passes_constraints_and_recommendation_gate`：统一逐条应用 `move.target`，断言 `hard_reasons(...) == []`、挑战者 `is_recommendable`、重排第一，并深比较原始 `items/needs` 未改变。
- `test_no_feasible_target_wording_mentions_current_constraints`：Python 报告和网页文字版不得再声称唯一出路是“同时调整多个条件”。

#### 修改现有测试

- `CounterfactualVerificationTests._solve()` 改为构造并传完整 `needs`，`_verify()` 同时接收 `needs` 并执行约束复查。
- `ExampleCase.test_counterfactual_is_actionable` 和 `ReportDisplayTests.test_counterfactual_wording_is_verified_not_overclaimed` 增加“预算与硬约束已复查”的断言。
- 现有 span/log/target、平分、大数、高精度案例不能因签名调整而丢失，继续验证原数值结果；只在确实违反新增约束的夹具上更新预期。

#### 双端回归

在 `web/verify.py::synthetic()` 增加 `cf_hard_upper_bound`、`cf_budget_upper_bound`、`cf_hard_boundary_allowed`、`cf_forbidden_exact_value`。JS 必须通过真实 `Specpick.decide()` 得到相同的 `moves` 空/非空状态、目标值和 `outcome`，不能在验证脚本中另写约束判断代替引擎。

---

## P0-3：首屏和公开说明必须如实描述云端、登录、密钥与 SDK

### 1. 问题与事实边界

当前首屏存在绝对化宣称：

- `README.md` 首屏：“全部逻辑是纯函数”“网页版是零依赖的纯 JS”“零 API Key”。
- `README.md` 手机使用说明：“不用注册”“数据只存在本机”“断网也能用”。
- `GUIDE.md` 首屏：“不用注册、不联网、不用 API Key”。
- 后文还有“仓库里没有任何模型调用、没有 API Key、没有第三方依赖”“没有模型”等绝对表述。

但实际 `web/index.html` 已包含：

- `CLOUD_CFG` 中的云端 endpoint、OAuth relay 和硬编码 `publishableKey`；
- `ensureSdk()` 加载同域 `web/sdk/wb-cloud.js`，失败后加载 CDN 上的 WorkBuddy Cloud SDK；
- 手机号验证码登录/自动注册与会话；
- 云端识图、AI 定比较项、一句话拆规则、AI 解读与追问；
- 使用 AI 时发送当次所需图片、文本、结构化需求或报告事实。

因此，“用户不用自己申请模型 API Key”可以成立，“整个项目没有 Key、没有模型调用、没有第三方 SDK、所有功能无需注册和联网”不成立。手动填写的数据默认存入本机 `localStorage`，也不能被扩大成“任何操作都不会把内容发到云端”。

### 2. 涉及文件和函数

| 文件 | 函数 / 位置 | 需要改什么 |
| --- | --- | --- |
| `README.md` | 首屏第 7、13 行附近；AI 对比表；图片辅助录入架构边界；“边界”章节 | 将零依赖/无模型/离线等声明限定到 CLI 与规则引擎，首屏增加线上 AI 条件 |
| `GUIDE.md` | 首屏第 5 行；打开方式；登录与 AI 章节；常见问题“上传”“没有模型”等回答 | 用普通用户能看懂的话先区分规则报告与 AI，再列各环境能力 |
| `web/index.html` | 首屏 `hero-meta`、页脚隐私说明、登录框说明 | 消除“数据只存这台设备”等无条件表述；说明 AI 主动触发时发送当次所需内容 |
| `web/index.html` | `CLOUD_CFG`、`ensureSdk()`、`getCloud()`、登录和各 AI 调用函数 | 本 P0 只把它们作为事实核对依据，**不改运行行为、不移除或更换 Key** |
| `web/sdk/wb-cloud.js` | 同域 SDK 副本 | 作为第三方 SDK 证据核对；本 P0 不改供应商代码 |
| `docs/PRD-1.0.md` | 当前能力、架构图、边界和路线 | 保持“模型不参与裁决”，同时明确当前已有云端 AI 与账号能力，不把账号能力全部写成未来 |
| `docs/talk-5min.md` | “不用注册、数据只存在本机”等公开讲稿 | 与当前产品口径同步 |
| `docs/ppt/specpick项目介绍/DESIGN.md`、`slides/04.slide` | 第 4 页公开宣称 | 改为“规则报告无需注册；AI 功能需联网和登录”等限定语；如交付 PPT 仍维护，需重新导出对应 `.pptx` |
| `web/specpick.html` | 单文件构建产物 | `web/index.html` 文案变更后重建；说明“规则功能离线可用，AI 不可用”，不是声称文件内不存在云代码 |
| `tests/test_docs.py`（新增） | 文档契约测试 | 防止绝对化宣称重新出现，并确保云端能力存在时披露不缺失 |

历史 `docs/P0*.md` 中当时的命令输出和修复记录不作为本轮对外说明修订对象。

### 3. 具体改法

#### 3.1 统一两层产品口径

所有当前公开文档统一区分：

- **确定性规则层**：`specpick/` CLI 和 `web/engine.js` 的评分、排序、预算/硬约束、反事实与敏感性不调用模型；CLI 只用 Python 标准库，规则引擎不需要用户申请模型 API Key。
- **可选线上 AI 层**：正式线上应用的识图、比较项生成、自然语言拆规则、报告解读/追问需要联网和手机号验证码登录，使用云端模型及 WorkBuddy Cloud SDK。用户无需自行申请模型 API Key，但前端配置了公开的 publishable key，不能再写成“没有 Key”。

README 首屏建议改为含义明确的短句：

> 核心裁决由确定性规则完成，不让模型打分。CLI 使用 Python 标准库；手动填写和规则报告无需注册。正式线上应用的可选 AI 功能需要联网和手机号登录，用户无需自行申请模型 API Key。

GUIDE 首屏使用更直接的用户语言：

> 只用手填和规则报告：不用注册，离线单文件也能算。使用 AI 识图、AI 起手或 AI 解读：需要联网并用手机验证码登录；不用自己申请模型 Key。

#### 3.2 增加“使用环境 / 功能条件”表

README 和 GUIDE 均在首屏附近放同一张小表，至少覆盖：

| 使用方式 | 规则报告 | AI 功能 | 账号 / 网络 | 数据说明 |
| --- | --- | --- | --- | --- |
| CLI | 可用 | 不属于 CLI 功能 | 无需账号；本地运行 | 本地 TOML / 报告 |
| `web/specpick.html` 离线单文件 | 可用 | 离线不可用 | 规则功能无需登录 | 手动数据在本机浏览器 |
| GitHub Pages | 规则功能可用 | 按当前 Origin 限制不可用 | 规则功能无需登录 | 手动数据在本机浏览器 |
| 正式线上应用 | 可用 | 可用 | AI 需联网和手机号登录 | AI 主动触发时发送当次所需内容 |

表下明确两点：

- 项目没有自建商品库，也不把手动对比表默认上传为云端方案；但云端登录本身会处理手机号和会话信息。
- WorkBuddy Cloud SDK 有同域副本并可能回退 CDN；publishable key 是前端公开配置，不是用户私有模型密钥，文档不得复制完整 Key 值，也不得把它包装成“完全没有 Key”。

#### 3.3 按功能说明会发送什么

GUIDE 的隐私问答和网页页脚按实际调用分别说明，不再只提“那张截图”：

- AI 识图：发送用户当次选择/粘贴的图片及必要识别请求；
- AI 定比较项：发送当次品类、需求文本及生成所需上下文；
- 一句话拆规则：发送当次输入文本和当前字段上下文；
- AI 解读与追问：发送当次报告事实、用户问题及必要对话上下文。

“只用于本次识别”“不保存”等涉及云端保留策略的绝对承诺，只有在平台明确保证时才保留；否则改为描述本项目页面自身行为，并指向平台实际隐私/数据处理说明，不自行作超出证据的承诺。

#### 3.4 清理其余绝对化表述

- README 的“不用 LLM”改为“核心裁决不用 LLM；可选 AI 负责录入和转述”。
- “不联网”限定为“不抓电商平台数据；规则功能可离线”，不能覆盖 AI 功能。
- “仓库里没有任何模型调用/没有第三方依赖”改为准确的模块边界：`specpick/` 与 `web/engine.js` 无模型调用，`web/index.html` 的线上 AI 功能使用云 SDK。
- GUIDE 的“没有模型”改为“同样输入的规则裁决没有随机数、不是模型生成；AI 转述是独立可选步骤”。
- `web/index.html` 首屏“数据只存这台设备”改为“手动填写的数据默认保存在此浏览器；使用 AI 时，当次所需内容会发送到云端”。

本 P0 是**披露与行为一致性修复**，不顺手删除云功能、轮换 publishable key、调整登录或修改供应商 SDK。若审查发现该 Key 实际并非可公开 publishable key，应另开安全事件处理，而不是用文案掩盖。

### 4. 副作用与风险

1. **首屏卖点会变长。** 优先真实和可理解，用“规则报告 / AI 功能”两行和一张环境表，不堆实现术语。
2. **不同部署环境能力不同。** GitHub Pages、离线文件和正式线上应用不能混写成同一个“网页版”；后续发布流程也要避免只更新其中一份说明。
3. **隐私措辞需要证据。** 本地存储、项目不自建方案数据库与云端是否留存是三件事；文档测试只能检查披露存在，不能证明云端 retention。
4. **publishable key 是公开客户端配置，不等于私密 API Key。** 文档应准确分类，同时避免泄露完整值或暗示它具有保密性；Origin 限制也不能被描述成通用安全边界。
5. **文档契约测试可能偏脆。** 测试应检查关键语义和必要披露，不锁定整段排版；新增合法措辞时可审查后更新契约。
6. **生成物与演示稿容易漏同步。** `web/specpick.html` 必须通过构建检查；PPT 源与导出文件若继续作为当前宣传材料，应一起更新，否则仍会在仓库对外页面传播旧宣称。

### 5. 需要新增或修改的回归测试

新增 `tests/test_docs.py`（由现有 `python -m unittest discover -s tests -v` 自动发现）：

- `test_readme_first_screen_scopes_offline_and_no_key_claims`：首屏必须区分规则层与线上 AI，包含联网/登录条件，不得出现无限定的“整个网页版零 API Key/零依赖”。
- `test_guide_first_screen_discloses_ai_login_and_network`：GUIDE 首屏必须让新用户在阅读后文前看到 AI 需联网和登录。
- `test_cloud_integration_has_matching_document_disclosure`：只要 `web/index.html` 仍含 `createWorkBuddyCloud`、`publishableKey` 和 SDK 加载，README/GUIDE 必须披露 WorkBuddy Cloud SDK、公开 publishable key 和云端模型；不得输出完整 Key 到测试日志。
- `test_absolute_legacy_claims_are_removed`：禁止“仓库里没有任何模型调用”“网页版是零依赖”“不用注册、不联网”这类无限定旧句重新出现；允许明确限定到 CLI/规则引擎的表述。
- `test_ai_payload_categories_are_documented`：说明中至少覆盖图片、需求/规则文本、报告事实与追问上下文，以及手机号登录信息，不再只披露截图。
- `test_offline_claim_is_scoped_to_rule_features`：离线说明必须同时说明 AI 离线不可用，不能把整个线上 AI 能力宣称为离线。
- `test_web_first_screen_matches_docs`：网页 `hero-meta` 和页脚不得继续只写“数据只存这台设备”，必须包含 AI 主动触发时的数据传输提示。

沿用现有 `python web/build.py --check` 作为生成物回归；若更新幻灯片，另做一次源文件与导出 PPT 的人工目检。文档测试不发起真实登录或模型请求。

---

## 4. 分项实施与验收顺序

严格按以下顺序，不在一个提交中同时修三个 P0：

1. **P0-1 单独提交**：完整度门槛 + 双端 + 展示 + 回归；审查通过后再继续。
2. **P0-2 单独提交**：反事实约束复查 + 双端 + 无解文案 + 回归；不得回改 P0-1 的既定门槛来迁就反事实结果。
3. **P0-3 单独提交**：当前公开说明、网页首屏和演示材料口径 + 文档契约测试；不夹带评分或反事实代码变化。

每个涉及引擎的阶段至少运行：

```bash
python -m unittest discover -s tests -v
python web/verify.py
node web/paste_test.js
node web/plan_test.js
node web/login_test.js
python web/build.py --check
python -m specpick decide examples/kitchen-rack --out /tmp/specpick-report.md
diff -u examples/kitchen-rack/report.md /tmp/specpick-report.md
```

Windows 本地可把最后两步的输出路径换到临时目录后比较；CI 仍按 `.github/workflows/ci.yml` 执行。若某项引擎修改导致示例报告变化，应在同一 P0 提交中重新生成并说明，不能留到下一 P0。

## 5. 外部审查重点

- 是否认可“60% 固定推荐门槛、分数保留展示但低完整度不参与推荐”这一产品规则。
- 是否认可 P0-2 本轮优先杜绝不可行建议、允许复杂非单调约束下出现保守无解，而不在本轮扩展成约束求解器。
- 是否所有赢家、第二名、反事实、敏感性、删项分析和 AI 事实都已改用同一推荐资格，没有残留 `is_scorable` 旁路。
- 是否每个返回的反事实目标都能用原始 `needs` 独立复算通过预算和全部硬约束。
- 是否 README、GUIDE、网页首屏、讲稿和幻灯片不再把“用户无需申请私有模型 Key”写成“项目没有 Key/没有 SDK/没有云调用”。

本文件只是修复方案与验收契约，不代表上述代码修复或测试已经完成。
