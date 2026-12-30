# pin 的 sourceCommit 存在性检查（D30，2026-12-30）

任务：`scripts/check-commit-order.vendor.json` 的 pin 现在指向上游 Vue-Pro 的本地提交 `3153dfed09`（未推送）。
原 pin 用例只哈希本地副本，上游若 rebase 改写该 SHA，主仓照样绿。本次补一道检查。

## 结论

1. **原用例验了什么 / 没验什么**
   - 验：本地 `check-commit-order.mjs` 归一成 LF 后 sha256 == vendor 的 `sha256`；若有 `upstreamSha256` 则要求二者不同且带 `divergence` 说明；`sourceCommit` 只作为**字符串**出现在报错文案里。
   - 没验：`sourceCommit` 在上游是否真的存在；该提交下 `sourcePath` 的 blob 是否就是被钉的那份。（`scripts/check-commit-order.test.mjs:235-254`，改动前）
2. **新增检查**：`scripts/commit-order-pin.mjs`
   - `resolveUpstreamDir(root)`：`KEELBASE_VUE_PRO_DIR` 环境变量优先，否则 `<root>/../KeelBase-Vue-Pro`。
   - `verifyPin({vendor, upstreamDir})` 三种失败态 + ok：
     - `not-verified`：无上游检出（不折成通过）；
     - `missing-commit`：`git cat-file -e <sha>^{commit}` 失败（pin 悬空）；
     - `missing-path`：该提交下没有 `sourcePath`；
     - `content-mismatch`：`git cat-file blob <sha>:<path>` 归一 LF 后 sha256 不等于 `upstreamSha256 ?? sha256`。
   - 顺序：先存在、再路径、再内容 —— 内容一致是**更强**的检查，一并做了。
3. **测试**（`scripts/check-commit-order.test.mjs` 新增 5 条）
   - 先写红：模块未实现时 `ERR_MODULE_NOT_FOUND` 确认为红，再实现。
   - 临时上游仓造 4 种红（不存在 SHA / 摘要不符 / 偏离态比 `upstreamSha256` / 无检出），真实 pin 一条。
   - 真实 pin 用例：上游存在时断言 `ok`；不存在时 `t.skip()`，SKIP 文案含 `NOT VERIFIED … 未核`。

## 两种情形下的行为（项 3）

| 情形 | 行为 | 会否误伤 |
|------|------|----------|
| 无上游检出（别人克隆主仓） | 真实 pin 用例 **SKIP**，输出 `NOT VERIFIED — no upstream checkout found (…); the pin's sourceCommit was not checked. 未核：…`；`cli:test` 退出 0 | 不会红；不是静默通过，SKIP 在 TAP 里可见 |
| 有上游检出、断网 | 只用 `git cat-file` 读本地对象，零网络。`GIT_TRACE=1` 实测只有 `built-in: git cat-file` 两行，无 transport/fetch | 不会误伤（正常完整克隆） |
| 有上游检出、但为 partial clone 且对象只在远端、又断网 | `cat-file` 惰性取数失败 ⇒ `missing-commit` 红，文案指向「pin 悬空、须重新 vendor」 | 理论上有误红面；本仓/本机为完整克隆，未遇到。若日后用 partial clone，需在文案里补「可能是本地缺对象」 |

## 读数（2026-12-30）

- `node --test scripts/check-commit-order.test.mjs`：19 pass / 0 fail（含 5 条新用例）；`KEELBASE_VUE_PRO_DIR` 指向不存在目录时真实 pin 用例 SKIP、其余仍绿。
- `npm run cli:test`：597 pass / 0 fail / 0 skipped。
- `npm run check:all`：38/38，150.0s（提交前读数）。
- 上游 blob 摘要实测：`3153dfed09:scripts/check-commit-order.mjs` sha256 = `fd442ffa…a145` == pin 的 `sha256`（当前无 `upstreamSha256`，不走偏离分支）。

## 未做 / 边界

- 未推送、未合并、未动上游 Vue-Pro。
- 上游 SHA 未推送这一事实本身仍未解决；`missing-commit` 只会在**本机检出里对象消失**时红，上游远端是否已有该提交不在本检查射程内（那要靠推送后核对）。
- `check:all` 不含 `cli:test`，这条新检查只在 `cli:test`（含 CI `cli-test` job）里跑。
