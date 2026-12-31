# 商品资料录入与复验

## 从录入到报告

1. 在「查型号」搜索红米 K70 至尊版。名称匹配在本机完成。选中型号才按固定资料版本从 jsDelivr 请求 JSON，读取失败再试 GitHub。资料来自 [bytecharts 整理的 GSMArena 数据](https://github.com/bytecharts/device_specs_gsmarena/tree/8be80e6dca116988484fb968add3d7a50e5f844b)。索引包含十个品牌目录的 4,766 个设备条目，有手机、平板、手表等。查不到时可改用商品页或文字。
2. 在预览中选择实际版本，可点「再比一个版本」并分别填写到手价。第三方规格受市场和版本影响。电量、实际续航时长、充电功率各用独立单位。来自同一资料的多个容量选项留待选择，型号查询不会带入参考价。
3. 在「新建对比」里填实际预算，确认商品再加入。只想补充候选时用「追加到当前对比」，核对既有比较项与数据单位，保留预算和硬条件。新建模式的初始权重可以在第 2 步调整。比如屏幕大小默认只展示，未预设越大越好。
4. 表单、报告和备份保留候选的来源标签、录入日期及可用的出处链接。网址去除查询参数和片段，部分链接因此只能回到商品目录。改动数值后，来源仍指最初的录入渠道。原图、预览原文不随备份保存。CLI 的 TOML 仅接收裁决输入。

## 在核对表中补全手机规格

试着粘贴「红米 K70 至尊版 12+256 ¥2299」。本机索引会忽略常见容量写法和部分销售标签，保留 Pro、Ultra 等型号后缀。只有明确对应单个型号时才显示「联网查缺项」。没有匹配时，可修正商品名称或用「查型号」手选。

点击后仅请求索引中的公开资料路径，不发送原图、报价、预算或核对表。该入口使用与「查型号」相同的第三方快照，无法保证覆盖新机型或所有地区版本。请核对来源和容量组合，再点「确认补充」。同一项有不同数值时保留原值。价格、运存和存储容量由你核实。断网或返回型号不符时可继续手填。新建对比会为新增规格采用默认权重，追加只补已有比较项，请在生成报告前核对权重和单位。

## 页面与图片限制

- 只输入公开的 HTTPS 链接，避免带账号、凭据或订单信息的地址。请求不带 Cookie、不跟随重定向。页面需允许跨域读取。脚本渲染、登录墙或重定向链接可能失败。浏览器中的图片和脚本不参与导入。可从文件读取不超过 3 MB 的 UTF-8 HTML 或 JSON。优先使用 Product JSON-LD，再尝试商品元数据，最后识别只有一个标题且带参数表的页面。页面出现冲突报价或缺少人民币单位时应补充价格。
- 本机识别接受 12 MB 以内的 PNG、JPEG、WebP。普通版在点击时下载 Tesseract.js、计算核心和中英文字库，计算 SHA-256 与固定清单比对后加载。所选图片在本机处理。正式应用另有云端 AI 识图，用户主动选择后发送当次图片，需联网和手机号登录。完整条件见 [使用指南](../GUIDE.md)。
- 文字解析以商品名称开头、每行一个或多个参数的版式为主。同屏多栏、跨行价格、不同计价单位、促销门槛或被裁掉的标题容易造成错误。按商品裁图，查看原文，确认单位和到手价后再加入。无法确认时留空。

## 复验与构建

普通版仅需 Python 标准库构建。Node 测试使用本地样本，不访问第三方网站。

```sh
node web/paste_test.js
node web/sources_test.js
node --test web/quote_test.js
python web/build.py
python web/build.py --check
```

浏览器回归使用已安装的 Playwright 和 Chromium。可通过环境变量 `CHROMIUM_PATH` 指定浏览器可执行文件。测试只使用模拟商品响应，覆盖添加、撤销、来源、报价、网页文件及窄屏显示。

```sh
node web/intake_browser_test.js
node web/identity_browser_test.js
node web/quote_browser_test.js
```

需要携带字库的单文件时，在仓库根目录执行以下可选构建。依赖放在已忽略的 `build` 目录中。生成的文件约 12 MB，无需另开服务器。查型号详情和读取公网商品页始终需要网络。

```sh
npm install --prefix build --no-save --ignore-scripts tesseract.js@6.0.1 tesseract.js-core@6.0.0 @tesseract.js-data/chi_sim@1.0.0 @tesseract.js-data/eng@1.0.0
python web/bundle_ocr.py build/node_modules build/SpecPick.html
node web/intake_browser_test.js build/SpecPick.html
node tests/ocr/quote_smoke.js build/SpecPick.html
```

`quote_browser_test.js` 用模拟识别文字检查手机宽度下的上传、选版、核价、重载和报告。`quote_smoke.js` 在 Chromium 中用 Noto Sans CJK SC 绘制一张合成图，经上传入口调用内置 OCR，核对一件明确标价和三件待核价商品。字形、浏览器和机器可能影响读数。这两项均不能用来估算真实购物截图的准确率。

Tesseract.js 和核心的上游许可、附加依赖声明及数据包署名随增强文件嵌入。可参阅 [Tesseract.js 的本地使用说明](https://github.com/naptha/tesseract.js/blob/master/docs/local-installation.md)。更新索引时用 `python web/model_index.py <资料仓库目录>` 从固定 Git 版本重新生成路径列表。此步骤只读取文件名。

## 多张截图一起核对

在「读截图」一次选择或连续添加最多 6 张 PNG、JPEG、WebP，每张最多 12 MB。点击「在本机识别」后按顺序处理，单张失败会显示图号，其他结果仍可核对。清空截图会移除图片预览，已识别文字和待核对商品需在对应区域单独清除。

同批截图里，名称相同且运存、存储都明确匹配的商品可以合并互补参数。不同报价、版本或已识别规格冲突时分开保留。请展开「查看原文与来源」对照图号，确认店铺、地区版本和优惠条件，再加入对比。仅凭容量不能确认是同一家店的商品。云端读图入口保持原有行为。

## 截图核价与改价

在手机上打开「读截图」，选择图片并点「在本机识别」。每张卡会显示图号、识别标价或待核原因。点「查看原文与来源」可核对原始文字和同卡重读结果。

- **对应明确**时，核对名称、配置、报价并勾选。整图文字支持一行商品名、随后每行一个明确配置和一个独立价格的排版。例如「红米 K70」下面分别写「12+256 ¥2399」和「16+512 ¥2899」，会按行分成两件。只有一个共享价格时，请核实后分别填写。
- **标价有条件**时，先在购物平台核实优惠资格和最终总价。会员专享、满减、换新、起售、分期等文字可能在另一行。无法确认时让价格留空。单独标出的「到手价」即使预填也需要核实。
- **版本有冲突**时，保留一个实际型号，填写对应的容量、显存或耳机版本。改动截图商品的运存、存储或显存字段会清空原价。名称与参数不一致时，先修正再确认。
- **核实后**点卡片内的「已核实版本与到手价，勾选」，再点「前往确认加入」。首次新建需填写预算。待核商品若只勾选，加入后仍不参与推荐。在候选区点「继续核价」找到下一件，或点「查看比较结果」。仅核实价格不会放宽预算、硬性要求或完整度门槛。

「补充报价出处」可填写对应版本的公开 HTTPS 商品页。输入链接后请重新核价，或清空链接后以待核状态加入。页面仅记录用户核实的商品、配置、金额、核价时间和清理后的网址，不访问链接，也不会把人工确认当作另一条独立报价。查询参数与片段会被去掉，路径仍会保存，请勿输入订单、登录或个人信息。加入后可在「编辑参数与来源」或报告「录入来源与日期」下展开「逐项核对」。改动商品、金额或参数后需要重新确认，旧链接只对应历史记录。

## 逐项核对来源

在同一批待核对商品中加入两份资料，展开「逐项核对」，可以查看各项的来源、采集时间、原始读数及换算值。默认显示日期，完整时间保存在备份中。可点击的来源网址会去除查询参数和片段。没有保留原单位文本的字段使用解析值。完整截图与全文不会跟随这些记录写入备份。

- 手机使用索引匹配型号，并核对运存和容量。联网读取的第三方快照需要手动确认才会加入记录。如果没有缺项，可选择「保留核对记录」。
- 显卡要求可识别的品牌、相同标题和显存，区分 Ti 和非 Ti。笔记本要求标题、内存、硬盘容量和已识别显存匹配。标题缺少厂商料号时，相同标题仍可能对应不同版本，请核实。
- 同一指标可显示「单一来源」「多处一致」「资料冲突」或「手动录入」。重复的同一条记录只记一次。多处一致不证明渠道相互独立。报价不同可能来自店铺或优惠差异。
- 例子：同一款笔记本的 1.2 kg 和 1200 g 按相同重量核对。把两款同名同容量显卡的风扇数分别填成 2 和 3 的原始资料一起导入，会提示冲突。可修改当前采用值或取消勾选候选。资料核对不会改变评分、完整度分母或推荐门槛。
- 仅对本批录入资料做比对。既有商品不会自动联网复查。手动改动不会回写原始读数。旧备份没有逐项来源记录时不推断补写。

## 厂商官网核对

四种录入方式共用核对表。先在本机按完整名称或料号匹配 34 个型号或版本。匹配快照无需联网或登录。可逐行点「联网复核官网」，也可勾选「自动查官网并补齐缺项」。开关默认关闭，本批新增或改名的商品也会核对，同型号共用查询结果。确认加入或清除预览后开关关闭。

联网只向下列对应厂商的固定网址发起匿名请求。厂商可看到访问的型号页，工具不发送原图、原始标题、报价或预算。浏览器不跟随重定向，读取上限 3 MB。只有页面标题与可用的主标题匹配，且规格区域内每个收录参数都找到一致读数，才算在线复核通过。

- **通过**时，自动模式只补空白的标准数值字段。追加到当前对比时，字段名称、类型或单位不匹配就跳过，可改为新建对比查看完整字段。
- **无法读取**可能由跨域限制、限流或断网造成。可点击型号查看原页，再点「用带日期的官网快照补缺」。快照显示核对日期，不算在线通过。
- **未通过**表示网页可读取但内容不对应、存在矛盾、缺字段或页面结构无法识别。暂停使用该型号快照。若已补入该型号的值，重新核对通过或清除后重新录入才能加入。
- **未匹配**时，可核对地区、版本和厂商料号，或自行录入。不会从相似型号猜参数。

### 收录的厂商规格

原有 12 项中，iPhone 快照核对日期为 2026-12-30，其余为 2026-12-28。

- [Redmi K70](https://www.mi.com/redmi-k70/specs)、[K70 Pro](https://www.mi.com/redmi-k70-pro/specs)、[K70 至尊版](https://www.mi.com/prod/redmi-k70-ultra/specs) 核对电池容量和充电功率。
- [iPhone 15](https://support.apple.com/zh-cn/111831)、[15 Pro](https://support.apple.com/zh-cn/111829)、[16](https://support.apple.com/zh-cn/121029)、[16 Pro](https://support.apple.com/zh-cn/121031) 核对重量和屏幕标称尺寸。
- MacBook Air M4 [13 英寸](https://support.apple.com/zh-cn/122209) 和 [15 英寸](https://support.apple.com/zh-cn/122210) 核对重量和屏幕对角线。机型名中的尺寸为约数。
- 技嘉 RTX 5060 Ti 核对显存和卡长。支持 WINDFORCE OC [8G](https://www.gigabyte.com/Graphics-Card/GV-N506TWF2OC-8GD/sp)、[16G](https://www.gigabyte.com/eu/Graphics-Card/GV-N506TWF2OC-16GD/sp) 及 GAMING OC [16G](https://www.gigabyte.com/Graphics-Card/GV-N506TGAMING-OC-16GD/sp)。只写「技嘉 RTX 5060 Ti 16G」无法确定具体板卡，需补充完整系列或料号，例如 GV-N506TWF2OC-16GD。

### 2026-12-31 新增的 22 项

在「查型号」中按品牌、机型或厂商料号搜索，也可浏览全部官网型号。点击一条快照只录入该型号的固定规格。模糊搜索结果只供选取，不自动套用。新增手机需写明国行或表中对应的进网型号。屏幕为标称尺寸，重量为厂商标称值，个体存在差异。未从可选配置推算 CPU、GPU、功耗或售价。公开规格页能在浏览器打开也可能不允许网页跨域读取。

| 厂商原页与精确型号 | 固定读数 | 核对位置 |
| --- | --- | --- |
| [iPhone 17 国行](https://support.apple.com/zh-cn/125089) | 重量 177 g，屏幕 6.3 英寸 | 中国技术规格 · 重量（克）和显示屏标称对角线（英寸） |
| [iPhone 17 Pro Max 国行](https://support.apple.com/zh-cn/125091) | 重量 231 g，屏幕 6.9 英寸 | 中国技术规格 · 重量（克）和显示屏标称对角线（英寸） |
| [MacBook Air 13 英寸 M5](https://support.apple.com/zh-cn/126320) | 重量 1230 g，屏幕 13.6 英寸 | 中国技术规格 · 重量 1.23 千克换算为克，显示屏标称对角线（英寸） |
| [MacBook Pro 14 英寸 M5](https://support.apple.com/zh-cn/125405) | 重量 1550 g，屏幕 14.2 英寸 | 中国技术规格 · 重量 1.55 千克换算为克，显示屏标称对角线（英寸） |
| [OPPO Find X8 PKB110](https://www.oppo.com/cn/smartphones/series-find-x/find-x8/specs/) | 重量 193 g，屏幕 6.59 英寸，电池 5630 mAh | 中国进网型号 PKB110 · 约重（克）、显示尺寸（英寸）、电池典型值（mAh，非额定容量） |
| [OPPO Find X8 Pro PKC110](https://www.oppo.com/cn/smartphones/series-find-x/find-x8-pro/specs/) | 重量 215 g，屏幕 6.78 英寸，电池 5910 mAh | 中国进网型号 PKC110 · 约重（克）、显示尺寸（英寸）、电池典型值（mAh，非额定容量） |
| [OPPO Find X9 PLJ110](https://www.oppo.com/cn/smartphones/series-find-x/find-x9/specs/) | 重量 203 g，屏幕 6.59 英寸，电池 7025 mAh | 中国进网型号 PLJ110 · 约重（克）、显示尺寸（英寸）、电池典型值（mAh，非额定容量） |
| [OPPO Find X9 Pro PLG110](https://www.oppo.com/cn/smartphones/series-find-x/find-x9-pro/specs/) | 重量 224 g，屏幕 6.78 英寸，电池 7500 mAh | 中国进网型号 PLG110 · 约重（克）、显示尺寸（英寸）、电池典型值（mAh，非额定容量） |
| [一加 12 国行](https://www.oneplus.com/cn/12/specs) | 屏幕 6.82 英寸，电池 5400 mAh，有线充电 100 W | 中国参数规格 · 屏幕尺寸（英寸）、双电芯等效容量（mAh）、有线快充（W） |
| [一加 13 国行](https://www.oneplus.com/cn/13/specs) | 屏幕 6.82 英寸，电池 6000 mAh，有线充电 100 W | 中国参数规格 · 屏幕尺寸（英寸）、双电芯等效容量（mAh）、有线快充（W） |
| [Redmi K80 国行](https://www.mi.com/prod/redmi-k80/specs) | 电池 6550 mAh，有线充电 90 W | 国行规格页 keywords · 金沙江电池（mAh）和有线闪充/秒充（W） |
| [Redmi K80 Pro 国行](https://www.mi.com/prod/redmi-k80-pro/specs) | 电池 6000 mAh，有线充电 120 W | 国行规格页 keywords · 金沙江电池（mAh）和有线闪充/秒充（W） |
| [Xiaomi 15 Ultra 国行](https://www.mi.com/prod/xiaomi-15-ultra/specs) | 电池 6000 mAh | 国行规格页 description · 金沙江电池（mAh） |
| [华硕 DUAL-RTX5060TI-O8G](https://www.asus.com/motherboards-components/graphics-cards/dual/dual-rtx5060ti-o8g/techspec/) | 显存 8 GB，卡长 229 mm | ASUS 全球 · Model 料号、Video Memory（GB）和 Dimensions 第一维（mm） |
| [华硕 DUAL-RTX5060TI-O16G](https://www.asus.com/motherboards-components/graphics-cards/dual/dual-rtx5060ti-o16g/techspec/) | 显存 16 GB，卡长 229 mm | ASUS 全球 · Model 料号、Video Memory（GB）和 Dimensions 第一维（mm） |
| [华硕 PRIME-RTX5070-O12G](https://www.asus.com/motherboards-components/graphics-cards/prime/prime-rtx5070-o12g/techspec/) | 显存 12 GB，卡长 304 mm | ASUS 全球 · Model 料号、Video Memory（GB）和 Dimensions 第一维（mm） |
| [华硕 PRIME-RTX5070TI-O16G](https://www.asus.com/motherboards-components/graphics-cards/prime/prime-rtx5070ti-o16g/techspec/) | 显存 16 GB，卡长 304 mm | ASUS 全球 · Model 料号、Video Memory（GB）和 Dimensions 第一维（mm） |
| [技嘉 GV-N5070WF3OC-12GD](https://www.gigabyte.com/us/Graphics-Card/GV-N5070WF3OC-12GD/sp) | 显存 12 GB，卡长 282 mm | 技嘉美国 · 对应料号的 Memory Size（GB）和 Card size L（mm） |
| [技嘉 GV-N507TWF3OC-16GD](https://www.gigabyte.com/Graphics-Card/GV-N507TWF3OC-16GD/sp) | 显存 16 GB，卡长 304 mm | 技嘉全球 · 对应料号的 Memory Size（GB）和 Card size L（mm） |
| [技嘉 GV-N5070GAMING OC-12GD](https://www.gigabyte.com/Graphics-Card/GV-N5070GAMING-OC-12GD/sp) | 显存 12 GB，卡长 327 mm | 技嘉全球 · 对应料号的 Memory Size（GB）和 Card size L（mm） |
| [七彩虹 iGame GeForce RTX 5060 Ti Ultra OC 16GB](https://www.colorful.cn/home/product?id=cde84371-4dd2-48da-9c8a-8c8376e1998b&mid=102) | 显存 16 GB | 七彩虹中国产品页 · 完整板卡标题的显存（GB），未取 FAQ 或同系列尺寸 |
| [七彩虹 iGame GeForce RTX 5070 Ultra W 12GB](https://www.colorful.cn/home/product?id=476c4100-cce2-46ff-aa74-f597e8d23135&mid=102) | 显存 12 GB | 七彩虹中国产品页 · 完整板卡标题的显存（GB），未取 FAQ 或同系列尺寸 |

七彩虹仅核对产品页显示的完整型号标题。网页核对只看唯一匹配标题，不读取 FAQ。仅为目录内这两个精确网址保留公开产品 ID。小米 15 标准版页面描述混入 Pro，未收录。上述为人工核对的页面记录，不能保证用户端在线复核一定成功。

### 来源和冲突

「逐项核对」只给匹配当前型号、标准字段、来源网址和收录值的记录标注「优先参考」。在线复核排在带日期的官网快照之前。截图、商品页、第三方或手填值继续保留供对照。删除的值不自动补回。使用官网资料时遇到非空值与官网不同，需要主动采用官网值或明确保留当前值，修改后会重新核对。多个冲突可逐项采用。板卡料号与显存矛盾时请改正，不能带着矛盾进入推荐。只有本次内置目录或联网核对产生的证据能获得优先标记，重载或导入的官网记录会标明尚未复核。确认加入后评分依照表中数值，来源记录供追溯。

此功能不验证商品真伪、实际到手价、风扇数量或可选配置，也不改变评分算法。未收录的产品仍可手填或使用原有第三方查询。

## 多栏商品截图

在「读截图」粘贴列表原图，默认按浅色列缝和商品主图位置自动分栏。多栏截图每 20 件显示一批，后续自动继续，合计最多核对 60 件（含核对表已有商品）。可以在下一批出现前停止，已读内容保留。自动分栏适合上图下文、等宽排列的商品卡。若切错，请清除错误预览，将商品区裁齐，手选行列数后重新识别。纯文字、详情页可选「整图文字」。

卡片按从左到右、从上到下的顺序读取。使用时先对照小图，核实标题、价格和容量，再勾选并确认加入。停止后续识别会等当前任务结束。卡片小图不会写入备份。

- **标价**可来自带人民币符号或「元」的独立金额行，或清晰标题末尾用空格分隔的单个金额。小数点前后的空格可自动处理。读到井号或小数残缺时，程序会在同一张卡内换尺寸重读。只有重读出现明确标价，而且可辨认的金额、型号和容量线索没有冲突，才会填价。展开「查看原文与来源」可对照两次读数。预约、起售价、定金和无法判断的报价仍需自行核实。
- **手机型号**允许「红米 REDMI K70」和「小米 Redmi K70」这类并列写法，保留 Pro、至尊版及容量。多个机型混排时，建议裁成单件再识别。
- **显卡标题**不清晰时可单独放大、增强对比度后重读。只有品牌可辨认，型号、系列和容量线索吻合时才补标题。标题重读不提供报价。若显示品牌未核实，请以原图和完整料号为准。
