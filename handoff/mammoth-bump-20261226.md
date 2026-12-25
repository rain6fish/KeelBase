# mammoth 升级到 1.12.3 — 交接件（2026-12-26）

## 1. 告警真伪：真缺陷，不是公告库漂移

- 告警：`GHSA-FP33-4HH4-XJJ5`（CWE-1333，ReDoS），`mammoth` 受影响区间 `>=1.3.0 <1.12.3`，严重度 HIGH（CVSS 7.5）。
- 门禁读数：CI `supply-chain` job 的「依赖漏洞审计（带到期日豁免）」步骤连续三天失败，日志点名：
  `Server-NestJS/package-lock.json mammoth@1.12.0 GHSA-FP33-4HH4-XJJ5 [HIGH]`，
  并报 `FAIL — 1 high/critical finding(s) that the baseline does not record`。
- 失败 run：`51775234728`（12-25）、`51592859250`（12-24）、`51342055266`（12-23）；三次均含该步骤。
- 豁免基线 `scripts/dependency-scan-baseline.json` 里**没有** mammoth 条目 —— 不是「已登记豁免到期」，也不是公告库漂移；
  是生产依赖里真有一条未修的高危。

判据：`npm audit --omit=dev` 本地同样报 `mammoth high`，`fixAvailable: true`，修复版本即 1.12.3。

## 2. 升级范围与前后版本

- 仓：`KeelBase`，只在 `Server-NestJS` 的 `package.json` / `package-lock.json` 改一处。
- 依赖声明：`"mammoth": "^1.12.0"` → `"^1.12.3"`。
- 锁文件：只改 `node_modules/mammoth` 的 `version` / `resolved` / `integrity` 与根依赖声明四处；
  `npm install` 顺手删掉的两条 `@nestjs/schematics` 嵌套 peer 条目（chokidar / readdirp）已回退，未进本次改动。
- `npm ls mammoth`：
  - 升级前：`front-server-nodejs@1.5.2 … └── mammoth@1.12.0`
  - 升级后：`front-server-nodejs@1.5.2 … └── mammoth@1.12.3`
- 用最小差异锁文件重跑 `npm ci` 通过，安装出的版本为 `1.12.3`。

## 3. 门禁与测试读数

| 项目 | 结果 |
|---|---|
| `npm run build`（worktree） | 通过（exit 0） |
| `node scripts/check-npm-audit.mjs --verbose` | `production closure: high=0 critical=0`、`gated findings: 0 (0 recorded)`、`PASS` |
| `jest src/ai/rag/document-parser.spec.ts` | 通过（9 个用例） |
| `jest src/ai/rag/knowledge.service.spec.ts` | 通过（49 个用例） |
| `jest src/app-version/app-provenance.controller.spec.ts` | **未跑通（环境原因）**：worktree 未初始化子模块 `Server-NestJS/specs/protocol`，报 `ENOENT … app-provenance.schema.json`；与 mammoth 无关 |
| OSV 依赖扫描（`check-dependency-scan.mjs`） | 本地未跑（需要联网下载扫描器与数据库）；由 CI 的 `supply-chain` job 覆盖 |

## 4. 解析行为前后对比（真实 docx）

对比方式：同一份 buffer 分别用 `mammoth@1.12.0` 与 `mammoth@1.12.3` 跑
`extractRawText({ buffer })` 与 `convertToHtml({ buffer })`，逐字节比文本、HTML 与 messages。

样本：仓外归档的 5 份真实中文 docx（16 KB – 900 KB，含标题、表格、图片、多级列表）。

| 样本 | 纯文本字数 | HTML 字数 | 纯文本 | HTML | messages |
|---|---|---|---|---|---|
| doc1 | 7668 | 12357 | 一致 | 一致 | 一致 |
| doc2 | 7262 | 1171568 | 一致 | 一致 | 一致 |
| doc3 | 7317 | 14387 | 一致 | 一致 | 一致 |
| doc4 | 8371 | 13675 | 一致 | 一致 | 一致 |
| doc5 | 18420 | 31601 | 一致 | 一致 | 一致 |

另用应用真实入口 `dist/ai/rag/document-parser.parseDocument(buffer, 'docx')` 复跑五份样本，
输出长度与 SHA-256 前缀与 1.12.0 侧完全一致（如 doc1 `7668 / a873291079acb69d`）。

## 5. ReDoS 的可证伪对比

对 `lib/styles/parser/tokeniser.js` 的 `tokenise` 直接喂入「未闭合字符串 + 大量转义」输入
（`"'" + "\\\\a".repeat(n)`），分别计时（单进程，15 秒上限）：

| n | 1.12.0 | 1.12.3 |
|---|---|---|
| 12 | 30.5 ms | 0.7 ms |
| 16 | 2663.1 ms | 23.1 ms |
| 20 | **>15 s（超时被杀）** | 0.4 ms |
| 24 | **>15 s（超时被杀）** | 0.4 ms |

两版在同一输入上都产出 2 个 token —— 输出不变，指数级回溯消失。修复点即
`stringPrefix = "'((?:\\\\(?:.|$)|[^'\\\\])*)"`。

## 6. 1.12.1–1.12.3 的其它改动（来自包内 NEWS）

- 1.12.1：Windows 下图片 content-type 含反斜杠时可能写出 `--output-dir`；`numStyleLink` 自引用的编号级别。
- 1.12.2：读文档样式时的原型污染（可被恶意文档置 `externalFileAccess`）。
- 1.12.3：上述 ReDoS；无起始字符的复杂字段分隔/结束符。
- 应用只调用 `extractRawText({ buffer })`，未使用 styleMap、外部文件访问或 CLI 输出目录，故这些修复对现有行为面影响很小；实测五份样本零差异。

## 7. 建议

- **建议升级**：真高危、修复可用、行为面实测零差异、构建与审计门本地通过。
- 落地：本分支 `claude/mammoth-1.12.3-1226`（worktree `D:/Rain6fish/KeelBase-wt-mammoth`），未推送、未合并。
- 合并后 `supply-chain` 的「依赖漏洞审计」应转绿；同一 job 里的 OSV 扫描需 CI 侧复跑确认（本机未跑）。
- 不建议走「登记豁免」路径：该告警有现成修复版本，且区间 `>=1.3.0 <1.12.3` 覆盖当前所有 1.12.x。

## 8. 复现命令

```bash
cd Server-NestJS && npm ls mammoth          # 1.12.3
cd .. && node scripts/check-npm-audit.mjs --verbose   # high=0 critical=0, PASS
```
