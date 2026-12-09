# 校园志愿工时核验台

在本机用合成出勤资料登记工时申请，按主管组织核验。申请与证明的交集才可认定。同一个志愿者同一天的有效认定不能相交。审核员可查看所有已占用时间和还可使用的区段。

- `npm start` 打开 http://127.0.0.1:4173，默认使用按需加载。加 `?mode=full` 可使用整包比较。
- `npm test` 执行出勤、工时切分、审核与 HTTP 的业务测试。
- `npm run build` 生成两种构建及校验清单。
- `npm run acceptance` 在 Chromium 1194 运行实际办理并测量冷缓存中脚本传输、布局偏移和任务用时。可用 `CHROMIUM_EXECUTABLE` 改用本机同类可执行文件。

运行时 Node.js 22.23.4，使用锁定的 Rollup 与 Playwright Core。通过 `HOURS_FILE` 指定档案；一个本地进程负责一个文件。演示角色和合成数据只供本机使用。

## 办理约定

先收录一个活动的出勤证明再申报。每位志愿者每个活动只有一份申请，但可以有多次核验。活动起止是当天零时起算的分钟数。证明收录只接受新的修订，原版本仍可查。认定提交会同时核对案卷票面、证明版本和操作者看到的可认定区段。如果另一组织先认定了重叠时长，过时的提交会要求刷新。有效认定经确认后才进入个人月度合计；新证明收录只提示待复核。更正后重新签发一版，原正式凭证仍然可下载。可从同日分布、凭证对照、个人月度和组织清册分别回查。

## 本机 HTTP

- `GET /api/evidence?student=jia&event=shelf` 查看证明历史。以 JSON 向此入口提交 `actor`、`request`、`student`、`event`、`rev`、`start`、`end`、`note` 可收录。
- `POST /api/students/jia/apply` 登记，包含 `request`、`event` 和申报范围 `start`、`end` 及 `note`。
- `GET /api/claims/H1` 提供当前证明、待选区段及历史。在同一路径下 `POST /confirm` 提交 `actor`、`request`、`status`、`version`、`proofRev`、`expectedMinutes`、`segments`、`note`。未认定和撤回时提交零分钟和空区段。
- `GET /api/claims/H1/certificate?version=1` 下载一份历史凭证。使用 `/compare?left=1&right=2` 比较两版。
- `GET /api/students/jia/day?day=2026-11-20` 查看当日分布。月度及组织信息通过 `/api/students/jia/report?month=2026-11` 与 `/api/offices/library?month=2026-11` 获取。组织清册还可在组织路径后加 `/export` 下载。

## 评奖证明

评奖只看指定月份的有效志愿工时。学生在“评奖证明”里按月份与门槛（例如十一月 220 分钟）出具证明；只有当前有效工时达到门槛才能签发。每份证明固化签发时支持资格的认定（申请、凭证版本、分钟与区段），评审可逐条核对当时依据，并看到它当前是否还能用于该用途：

- `仍然有效`：签发依据未变化，当前工时仍达到门槛。
- `待重新确认`：证明所依据的认定已重新认定（版本变化）。若当前工时回落到门槛下同时标注当前不满足，回落期间不能出具新证明；恢复达标后可出具更正后的新证明，旧证明保留原状态、原签发依据且仍可下载。
- 无关月份的工时更正不会使证明失效：依据只含证明月份的认定，十二月的变化不影响十一月证明。

接口：

- `GET /api/students/jia/awards?month=2026-11` 列出该生当月所有评奖证明及实时核验状态。
- 以 JSON POST 到 `/api/students/jia/awards/issue`，提交 `request`、`month`、`threshold`、`purpose` 出具证明，未达门槛返回 409。
- `GET /api/awards/A1` 核验一份证明；`GET /api/awards/A1/certificate` 下载含原签发记录与当前状态的原件。

冷开从默认入口进入档案至月度合计出现，按需脚本（入口、共享与月度三个分块）总量硬上限 11 KiB，由 `npm run acceptance` 实测守护；评奖证明是独立的按需分块，不计入月度路径。
