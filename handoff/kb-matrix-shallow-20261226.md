# Matrix 刷新守卫浅克隆误判 — 失败关闭修复（2026-12-26）

## 结论

- 误判点：`.github/workflows/matrix-refresh.yml` 的 `Commit the refreshed rows` 步骤，守卫用
  `git log --format=%an "origin/$BRANCH" --not HEAD` 判「刷新分支上有没有人为提交」。
- 修法：显式用 `git rev-parse --is-shallow-repository` 检测历史；浅则先 `git fetch --unshallow origin main`，
  **unshallow 失败或补全后仍是浅历史 ⇒ 打印「历史不足、无法判定」并 `exit 1`**，绝不把「历史缺失」读成
  「没有外来提交」。补全成功后守卫逻辑不变，仍按作者判定。
- 读数：浅克隆 + 坏远端 ⇒ 修复前 `exit 0`（放行覆盖）或误报继承作者；修复后 `exit 1` 且消息可读。
  完整 clone ⇒ 仅 bot 分支 `exit 0`、分支上有人为提交 `exit 1` 并点名作者，与修复前一致。

## 1. 事故与现状

- 2026-12-25 run `51692589278`（Matrix refresh）红在提交步骤：
  `Refusing to overwrite commits by: Rain / dependabot[bot] / rain6fish`。
  这些提交都在 `main` 里（例如 `46c18d18`），分支 `chore/matrix-refresh` 真正独有的只有 bot 的 `48c6b1cc`。
  根因是作业以 `fetch-depth: 1` 检出，HEAD 没有祖先图，`--not HEAD` 无法排除继承来的提交。
- 已有修复 `32740ee0`（2026-12-25 13:06）在守卫前加了
  `git fetch --unshallow origin main 2>/dev/null || true`。网络正常时有效；但仍有三个缺口：
  1. **unshallow 失败被吞掉**（`|| true`），守卫继续在浅历史上判定；
  2. 分支历史完全不可见时 `foreign` 为空 ⇒ `exit 0`，**放行强推覆盖**（失败开放）；
  3. 分支历史部分可见时，从 main 继承的作者仍被误报为外来 ⇒ 假红且理由错误。
- 本次修的是这三个缺口，不改守卫的判定口径（仍以作者是否为 `github-actions[bot]` 区分）。

## 2. 复现

临时实验仓（仓外 `D:/Rain6fish/tmp/kbms-lab`）构造：`main` 上有 `Rain Human`、`rain6fish`、
`dependabot[bot]` 的提交；`chore/matrix-refresh` 从 `main` 某个祖先分出并只有 bot 提交；`main` 又前进一条。
然后：

```bash
git clone --depth=1 file:///…/origin shallow
git -C shallow fetch --depth=4 origin chore/matrix-refresh:refs/remotes/origin/chore/matrix-refresh
# 12-25 事故前的守卫（无 unshallow）
git -C shallow log --format=%an origin/chore/matrix-refresh --not HEAD | sort -u | grep -v '^github-actions\[bot\]$'
```

输出与 CI 日志同型：

```
Rain Human
dependabot[bot]
rain6fish
```

即：这些作者全部来自 `main` 祖先，却被判为「外来提交」。

真实仓数据（本地 `file://` 浅克隆 + 真实分支 `github/chore/matrix-refresh` @ `48c6b1cc`、
按 depth 6 取分支历史）同样复现：

```
depth=1 + 真实分支历史 / 事故前守卫
→ exit 1 | Refusing to overwrite commits by: Rain
```

`Rain` 是 `main` 上的作者，分支真正独有的只有 bot 的 `48c6b1cc`；CI 里 `--depth` 更深时
`dependabot[bot]`、`rain6fish` 也一并出现，与 run `51692589278` 的日志一致。

## 3. 修法选择

采用「**要求调用方补全历史，补全后仍浅就失败关闭**」：

```yaml
if [ "$(git rev-parse --is-shallow-repository)" = "true" ]; then
  if ! git fetch --unshallow origin main; then
    echo "Refusing to judge authorship: … still has shallow history …" >&2
    exit 1
  fi
fi
if [ "$(git rev-parse --is-shallow-repository)" = "true" ]; then
  echo "Refusing to judge authorship: …" >&2
  exit 1
fi
git fetch origin "$BRANCH" || true
```

**为什么不用「换一个可判定的依据」**：没有历史时没有一个可判定的替代依据——

- 按作者名白名单/黑名单：`main` 上的提交同样由人写成，改名过滤正是这次误判的来源；
- 按提交 SHA 是否在 `main` 里：比较同样需要 `main` 的祖先图，缺失的正是这张图；
- 「历史不可见就当没有外来提交」：这是失败开放，会让刷新静默覆盖人为提交，违反硬约束。

因此唯一安全的答案是先把历史补齐，补不齐就拒绝判定。

**为什么不在 checkout 上直接写 `fetch-depth: 0`**：那会让每次定时运行都付全历史克隆的代价，
即使矩阵行没有变化；现有设计只在「行有改动」的提交步骤里补历史。保留这一取舍，同时加显式检查：
即使以后有人改回浅检出，判定也会失败关闭而不是静默放行。

## 4. 读数

| 输入 | 修复前（含 `32740ee0`） | 修复后 |
|---|---|---|
| `depth=1` + 分支历史完全不可见 + 远端不可达 | `exit 0`（**放行覆盖**） | `exit 1`：`Refusing to judge authorship: … still has shallow history …` |
| `depth=1` + 分支历史部分可见 + 远端不可达 | `exit 1`，但误报 `dependabot[bot]` | `exit 1`：同上，说明历史不足 |
| `depth=1` + 分支历史部分可见 + 远端可用 | `exit 0`（unshallow 成功） | `exit 0`（unshallow 成功后判定为仅 bot） |
| `depth=1` + 分支上有 `Alice Human` 提交 + 远端可用 | — | `exit 1`：`Refusing to overwrite commits by: Alice Human`（补全后正常判定） |
| 完整 clone + 仅 bot 分支 | `exit 0` | `exit 0` |
| 完整 clone + 分支上有人为提交 | `exit 1` 并点名作者 | `exit 1` 并点名作者 |
| **真实仓** `depth=1` + 分支历史部分可见 | `exit 1`：`Refusing to overwrite commits by: Rain` | `exit 0`（unshallow 成功，仅 bot） |
| **真实仓** `depth=1` + 远端不可达 | — | `exit 1`：`Refusing to judge authorship: … still has shallow history …` |

浅历史下修复后不再出现「把继承作者当外来」的读数；完整历史下判定结果与修复前一致。

## 5. 测试

- `node --test scripts/sync-4j-matrix.test.mjs`：3/3 通过。
- `node --test scripts/check-contract-matrix.test.mjs`：12/12 通过。
- `npm run cli:test`：549/549 通过（worktree 需先初始化契约子模块，否则 21 条会因
  `Server-NestJS/specs/protocol` 缺失而假红；本次用主检出的本地源
  `git -c protocol.file.allow=always submodule update --init -- Server-NestJS/specs/protocol` 初始化到 `858045f`）。
- `python -c "yaml.safe_load(...)"`：workflow 解析通过（10 个 step）。
- 提取出的守卫脚本 `bash -n` 语法通过；六组合成输入 + 三组真实仓输入按上表实测。

## 6. 边界与后续

- 未推送、未合并；未改 workflow 调度（cron/`workflow_dispatch`/`if` 均未动）；没有为绿放行 bot。
- 只改 `.github/workflows/matrix-refresh.yml` 的提交步骤。
- 若后续希望把这条判定纳入自动回归，可把守卫抽成脚本并用临时 git 仓做用例；本次未加，
  因为工作流内联步骤是现状，抽层需要同时改 workflow 与调用方，超出本项范围。
