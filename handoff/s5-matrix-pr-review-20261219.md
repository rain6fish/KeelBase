# S-5 矩阵 PR 模式评审（BL-104/87，`a1eff12e`）

- 评审对象：`a1eff12e`（main 与 origin/main 均含，`git merge-base --is-ancestor` exit 0）
- 唯一改动文件：`.github/workflows/matrix-refresh.yml`（+42/−9）
- 评审人：s5-pr-review 会话；日期 2026-12-19

## 结论

四点全部 PASS，无需改码。另附两条备注（非阻断）。

| # | 评审点 | 结论 | 证据 |
|---|---|---|---|
| ① | 矩阵更新不再直推 main | PASS | `matrix-refresh.yml:67-84` 提交落在 `$BRANCH` 后 `git push --force-with-lease origin "$BRANCH"`；diff 已删除旧 `git push origin HEAD:main`；全仓 workflow 无其它 `HEAD:main` 推送（`tag-lineage.yml:36` 只是 fetch） |
| ② | 复用现有 PR 或新建 | PASS | `matrix-refresh.yml:91-93` 先查同 head 的 open PR；存在则只打印不新建（:92），不存在才 `gh pr create`（:94-107）；分支已先 force-push，旧 PR 自动更新 |
| ③ | 分支 dispatch 行为 | PASS | `matrix-refresh.yml:114` `gh workflow run contract-matrix.yml --ref "$BRANCH"`；`contract-matrix.yml:16` 已声明 `workflow_dispatch`；其 checkout 未钉 ref（`contract-matrix.yml:26-30`），默认检出 dispatch 分支 ⇒ 读到刷新后的 README |
| ④ | 权限最小 | PASS | `matrix-refresh.yml:18-21` 仅 `contents: write`（推分支）、`pull-requests: write`（开/更新 PR）、`actions: write`（dispatch）；无 `id-token`/`packages` 等额外 scope |

## 逐点说明

### ① 不直推 main

- 新流程：改 README → 在 `chore/matrix-refresh` 上提交 → force-with-lease 推分支 → 开/更新 PR → 人合并才落 main（`matrix-refresh.yml:3-8` 注释与实现一致）。
- 手动从其它分支触发时作业显式拒绝：`if: github.ref == 'refs/heads/main'`（:32），避免「以为在分支上跑、实际检出 main」。
- 调度本身只有 `schedule` + `workflow_dispatch`（:11-16），分支推送不会重复触发。

### ② PR 复用

- 以 `--head "$BRANCH" --state open` 计数（:91）；已开 PR 时只输出提示，不重复创建。
- 已关闭（closed）的 PR 不阻塞新建；GitHub 只在存在 open PR 时拒绝 `pr create`。此项为平台行为，未在真实仓实测（未核）。

### ③ 分支 dispatch

- `contract-matrix.yml` 的 `workflow_dispatch` 于本次提交前已存在；`--ref "$BRANCH"` 使检出点为刷新分支尖端，`--check` 因而是对「刷新后的 README + 分支自身 submodule pin」做的校验。
- 备注：刷新分支开 PR 后，`pull_request: branches: [main]`（`contract-matrix.yml:12-13`）也会自动跑同一检查，dispatch 属冗余但无害，且能让分支上先出一次逐 job 读数。

### ④ 权限

- 三个 scope 与三个动作一一对应；未授予 `contents: write` 之外的仓库级写权限。
- 备注：`contents: write` 覆盖整个仓库内容（workflow 级无法按分支收窄），这是 `git push` 所需的最小粒度。

## 备注（非阻断，供后续决定）

1. `--force-with-lease` 的注释「若别人动过它，会拒绝」（:82-83）仅在**本次 fetch 之后**成立：若有人在上一次运行与本轮 fetch 之间直接向 `chore/matrix-refresh` 提交，本轮会 fetch 到新尖端并以 lease 匹配成功，force-push 会覆盖该提交。当前约定「只有本工作流写此分支」，可接受；若要收紧，可在 push 前比对 PR head 与本次提交的父节点。
2. 首轮无远端分支时 `--force-with-lease` 是否可用：已在临时裸仓实测，分支不存在时首次 push 成功（exit 0），:72 的 `git fetch ... || true` + 后续 force-with-lease 组合安全。

## 未核

- 真实 GitHub 上 `chore/matrix-refresh` 是否设了分支保护（若保护禁止 force-push，则本流程会在 push 步失败）。
- 真实仓一次完整调度运行的逐 job 读数（本轮只做静态评审，未触发 Actions）。
