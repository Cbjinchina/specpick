# P0-2 后续整合检查项（仅记录，不在本次合并或复制）

本文记录 P0-2 补漏阶段的基线核查结论。以下事项留给后续专门整合阶段处理，本次**未合并任何其他分支、未复制其他分支源码、未推送 GitHub**。

## 1. `de12aa5` 相对 `095d1ed` 的内容与整合状态

- 提交：`de12aa5f0e4fee191e1d5893ab2f676780543822`
- 父提交：`095d1ede5e646030b2630eb9a4ba4ef904558c76`（即 `origin/main` 当前位置）
- 作者/时间：`Cbjinchina <cbjinchina@users.noreply.github.com>`，2026-12-23 12:40:05 +0800
- 提交说明：`feat(web): 新增手机预设与自定义考察方向的单位/完整度审核提示`
  - 新增「手机」预设模板（价格、重量 g、屏幕尺寸 英寸、电池容量 mAh、充电功率 W、存储 GB、刷新率 Hz，各带一句说明）。
  - 自定义比较项支持单独填单位；单位随字段保存到报告表头与缺失指标；人话说明 `why` 在表单展示。
  - 添加自定义项后提示已进入权重与完整度审核（权重大于 0 纳入完整度分母，缺数据扣完整度并列出）。
  - `build.py` 重建 `web/specpick.html`。
- 文件清单：`web/index.html`、`web/specpick.html`（各 `+47/-3` 左右，合计 `88 insertions(+), 6 deletions(-)`），**未改评分算法、未改示例与报告、未改测试**。
- 未整合状态（本次实查 Git 引用与代码确认）：
  - 仅存在于本地 `main` 与基于它派生的 `fix/p0-2-counterfactual`，远端分支没有任何一个包含 `de12aa5`。
  - 远端 `origin/codex/specpick-intake-445f122`（`af9b822`，基于 `095d1ed` + `2c17a5f`）也**不包含** `de12aa5`，且没有等价实现（按 `ph_battery`、`data-tpl="phone"`、`f-unit`、`已进入完整度审核` 检索均为 0 命中，`git log --all -S ph_battery` 仅命中 `de12aa5`）。
  - 结论：`de12aa5` 是**尚未整合到远端 main / 远端 intake 分支的网页功能提交**，后续整合 intake 分支时必须保留，不可误删。

## 2. 当前分支缺少的文件（来自远端 `origin/codex/specpick-intake-445f122`）

代码相关文件（当前分支本地均不存在）：
- `web/intake.js`
- `web/sources.js`
- `web/models.js`
- `web/local_ocr.js`
- `web/bundle_ocr.py`
- `web/model_index.py`
- `web/ocr-notices.txt`
- `web/sources_test.js`
- `web/intake_browser_test.js`
- `docs/INTAKE.md`

其他非代码文件：`docs/ppt/` 下对应演示文稿及 `.slidep/`、`.cache/` 中间产物目录（当前分支未包含）。

另：远端分支上的 `blank()` 默认 `综合评分（1-5）` 同样未配 `min/max`。后续若整合上述 intake 文件，需逐项核对：

1. **保留 `de12aa5`**：手机预设、单位输入/表头单位、完整度审核提示，以及 `b85f2d7`（若找回，注意本机与远端目前仍查不到 `b85f2d7`）。
2. **保留本次 P0-2 及补漏成果**：
   - `blank()` 默认 `min:1, max:5` 与数值字段可编辑的「范围」上下限（`.f-min` / `.f-max`）。
   - `buildCase` / `normalize` / `toToml` 对 `needs.bounds` 与 `[bounds]` 的传递和导出（含 `tKey` 键名转义）。
   - 双端 `counterfactual` 的最终 `verify_with` / `verifyWith` 出口门。
   - intake 分支若把字段生成/改写放到 `web/intake.js` 或 `sources.js` 等新文件，整合后必须重新检查这些新路径不会绕过 `min/max` → `needs.bounds` 或把缺价写成 `0`。
3. **负价修复协调**：远端 `2c17a5f` 在全局 `hard_reasons` / `hardReasons` 拒绝负价；当前分支未合并它，而是在反事实 `verify_with` / `verifyWith` 内显式要求价格非负。两者兼容，合并时需重跑 `web/verify.py` 确认双端一致。
4. **测试补齐**：合并 intake 文件后运行当前分支暂时无法运行的 `node web/sources_test.js` 与 `node web/intake_browser_test.js`（浏览器测试还需确认运行环境与依赖）。
