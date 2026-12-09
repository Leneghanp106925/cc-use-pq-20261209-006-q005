# 童装检验与放行台

本地模拟的成衣质量和仓储记录。所有物料、批号、检验项目、实验室、测量和阈值均为合成示例，不能用作实际国标合规判断。本工具不连接实验室或真实仓库。

- Node.js 22.23.4，锁定 Rollup 3.29.5、Playwright Core 1.56.0。
- `npm start`：在 http://127.0.0.1:4173 打开批次总览。可用 `?mode=full` 打开等价整包入口。
- `TEXTILE_FIXTURE=populated npm start`：载入含 48 个合法成衣批、多版报告、正式处置与出货记录的合成档案，供扫码查询演示。
- `npm test`：运行质量、仓储、恢复、查询及 HTTP 业务测试。
- `npm run build`：生成两个构建、分包清单和各资源大小。
- `npm run acceptance`：启动真实 Chromium，以冷缓存、400 像素和约 640 Kib/s 模拟下行比较两条完整业务链，并测量扫码查询的首屏字节、竞态与返回核对。浏览器路径默认 /ms-playwright/chromium-1194/chrome-linux/chrome，可通过 CHROMIUM_EXECUTABLE 指定预装程序。

档案默认存入 `var/desk.json`；可用 TEXTILE_FILE 指定独立文件。一个本地服务进程负责一份档案。默认模拟角色魏工（检验）、韩工（处置）、林工（仓储）仅供本地演示。

## 办理

登记成衣批时必须提供款式所需的全部部件及物料批号。物料报告可同时用于引用该物料的不同成衣批。一个样品、一个检验项目可以有多版报告，最新版本参与当前判断；迟来的旧版归档。同版的不同内容拒收。每项报告须使用模拟目录规定的单位与方法。

全部应检项目通过后可签发放行单；主管也可明确暂扣。凭证冻结当时所用证据并可按原版本下载。新报告可能使现有放行需要复核；此时仍能查看旧凭证，库存不得再出库。当前确认必须基于操作者看到的报告集合和处置版次。

每次出库有全局不重复的交接单、交接方、数量及所依据的处置单；只能从实际剩余数量和当前放行余额中办理。物料追查同时展示使用批次、当前库存和已经发生的流向。重复办理使用相同的操作者、请求号和业务输入取得原回执。已签凭证及出库记录不随更正重写。

## 公开 HTTP

- GET /api/catalog、/api/dashboard：模拟目录及总览。
- POST /api/batches：actor、request、id、style、manufactured、quantity 和 parts（role、lot、supplier）。
- GET /api/batches/G-101：检验矩阵、处置历史和库存。
- POST /api/reports：actor、request、target（material 或 garment）、lot、code、method、unit、value、revision、document、laboratory、tested、note。
- GET /api/reports?target=material&lot=CT-21&code=metals：报告历史。
- POST /api/batches/G-101/decision：actor、request、expectedVersion、fingerprint、outcome（released 或 held）、note。
- GET /api/batches/G-101/certificate?version=1；加 download=1 可下载原凭证。/compare?before=1&after=2 比较新旧。
- GET /api/batches/G-101/stock；POST /api/batches/G-101/ship 提交 actor、request、reference、destination、quantity、expectedRemaining、decision、fingerprint。
- GET /api/trace/CT-21；/api/trace/CT-21/export 下载同一追查范围。
- GET /api/lookup?mode=lot&q=CT-20：按来料批号查询报告身份、各版本是否被正式处置引用，以及关联成衣批的已出库与当前可出库件数。mode=document 时按报告号查询；首屏最多 20 行。
- GET /api/lookup?mode=lot&q=CT-20&batch=G-301：取得进入凭证或库存前的选择基线；再加 baseline=<JSON> 返回基线与当前事实的逐项差异（出货、处置状态、报告版次等）。

数量均为件，日期使用 YYYY-MM-DD。错误回复提供 code、message 和可选 detail。
