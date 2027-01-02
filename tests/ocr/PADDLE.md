# 京东显卡截图离线对照

仅开发实验。Python 3.12，Node 24，RapidOCR 加载包内 PP-OCRv4 中文检测和识别 ONNX 模型，无需密钥。在仓库根目录的独立虚拟环境中执行以下命令。

```sh
python -m pip install rapidocr-onnxruntime==1.4.4
python tests/ocr/paddle_trial.py > result.json
python tests/ocr/paddle_check.py result.json
```

仅核查已保存结果可运行 `python tests/ocr/paddle_check.py tests/ocr/paddle-jd.json`。

使用 jd-gpu.json 的四个裁剪框和固定 6×2 排版，按标题位置拼接断行、修正显卡字段粘连，保留促销条件。沿用 score.js 计分。对照为 prices-2026-12-30.json 中已有 Tesseract.js 整图记录，解析器版本、分栏与预处理不同，无法单独归因于模型。样本用于调试，包含重复商品，尚无独立验证集。

| 指标 | 历史记录 | 本次 |
|---|---:|---:|
| 型号关键字 |11/13|13/13|
| 单版本显存 |12/12|12/12|
| 型号、显存、标价同时命中 |10/12|12/12|
| 标价填入正确 |47/47|46/47|
| 多版本拦截 |1/1|1/1|
| 无价留空 |1/1|1/1|

第 5 卡原文含 ￥4899.00 和两个容量。历史记录保留标价并拦截，本次解析留空并拦截。标价不能证明 16GB 到手价。云端 CPU 单次 37.75 秒，不含模型初始化和 JS 计分。未测手机速度、内存、真实手机商品截图或自动分栏。下一步需独立多布局样本和相同预处理对照。
