# 商品资料录入与复验

## 从录入到报告

1. 在「查型号」搜索红米 K70 至尊版。名称匹配在本机完成。选中型号才按固定资料版本从 jsDelivr 请求 JSON，读取失败再试 GitHub。资料来自 [bytecharts 整理的 GSMArena 数据](https://github.com/bytecharts/device_specs_gsmarena/tree/8be80e6dca116988484fb968add3d7a50e5f844b)。索引包含十个品牌目录的 4,766 个设备条目，有手机、平板、手表等。查不到时可改用商品页或文字。
2. 在预览中选择实际版本，可点「再比一个版本」并分别填写到手价。第三方规格受市场和版本影响。电量、实际续航时长、充电功率各用独立单位。来自同一资料的多个容量选项留待选择，型号查询不会带入参考价。
3. 在「新建对比」里填实际预算，确认商品再加入。只想补充候选时用「追加到当前对比」，核对既有比较项与数据单位，保留预算和硬条件。新建模式的初始权重可以在第 2 步调整。比如屏幕大小默认只展示，未预设越大越好。
4. 表单、报告和备份保留候选的来源标签、录入日期及可用的出处链接。网址去除查询参数和片段，部分链接因此只能回到商品目录。改动数值后，来源仍指最初的录入渠道。原图、预览原文不随备份保存。CLI 的 TOML 仅接收裁决输入。

## 页面与图片限制

- 只输入公开的 HTTPS 链接，避免带账号、凭据或订单信息的地址。请求不带 Cookie、不跟随重定向。页面需允许跨域读取。脚本渲染、登录墙或重定向链接可能失败。浏览器中的图片和脚本不参与导入。可从文件读取不超过 3 MB 的 UTF-8 HTML 或 JSON。优先使用 Product JSON-LD，再尝试商品元数据，最后识别只有一个标题且带参数表的页面。页面出现冲突报价或缺少人民币单位时应补充价格。
- 本机识别接受 12 MB 以内的 PNG、JPEG、WebP。普通版在点击时下载 Tesseract.js、计算核心和中英文字库，计算 SHA-256 与固定清单比对后加载。所选图片在本机处理。正式应用另有云端 AI 识图，用户主动选择后发送当次图片，需联网和手机号登录。完整条件见 [使用指南](../GUIDE.md)。
- 文字解析以商品名称开头、每行一个或多个参数的版式为主。同屏多栏、跨行价格、不同计价单位、促销门槛或被裁掉的标题容易造成错误。按商品裁图，查看原文，确认单位和到手价后再加入。无法确认时留空。

## 复验与构建

普通版仅需 Python 标准库构建。Node 测试使用本地样本，不访问第三方网站。

```sh
node web/paste_test.js
node web/sources_test.js
python web/build.py
python web/build.py --check
```

浏览器回归使用已安装的 Playwright 和 Chromium。可通过环境变量 `CHROMIUM_PATH` 指定浏览器可执行文件。测试只使用模拟商品响应，覆盖添加、撤销、来源、报价、网页文件及窄屏显示。

```sh
node web/intake_browser_test.js
```

需要携带字库的单文件时，在仓库根目录执行以下可选构建。依赖放在已忽略的 `build` 目录中。生成的文件约 12 MB，无需另开服务器。查型号详情和读取公网商品页始终需要网络。

```sh
npm install --prefix build --no-save --ignore-scripts tesseract.js@6.0.1 tesseract.js-core@6.0.0 @tesseract.js-data/chi_sim@1.0.0 @tesseract.js-data/eng@1.0.0
python web/bundle_ocr.py build/node_modules build/SpecPick.html
node web/intake_browser_test.js build/SpecPick.html
```

Tesseract.js 和核心的上游许可、附加依赖声明及数据包署名随增强文件嵌入。可参阅 [Tesseract.js 的本地使用说明](https://github.com/naptha/tesseract.js/blob/master/docs/local-installation.md)。更新索引时用 `python web/model_index.py <资料仓库目录>` 从固定 Git 版本重新生成路径列表。此步骤只读取文件名。

## 多张截图一起核对

在「读截图」一次选择或连续添加最多 6 张 PNG、JPEG、WebP，每张最多 12 MB。点击「在本机识别」后按顺序处理，单张失败会显示图号，其他结果仍可核对。清空截图会移除图片预览，已识别文字和待核对商品需在对应区域单独清除。

同批截图里，名称相同且运存、存储都明确匹配的商品可以合并互补参数。不同报价、版本或已识别规格冲突时分开保留。请展开「查看原文与来源」对照图号，确认店铺、地区版本和优惠条件，再加入对比。仅凭容量不能确认是同一家店的商品。云端读图入口保持原有行为。
