# KeelBase 矩阵红修复 — 2026-12-19

## 结果

- 红因：`93711000` 的 Contract matrix 报 Java `main` 行写 v1.28.0，而契约 pin tag 为 v1.29.0。
- 修法：`node scripts/sync-4j-matrix.mjs --write --4j D:/Rain6fish/KeelBase4J`，只改两版 README 的 Java `main` 行；`v0.1.24` 行保持 v1.28.0（该发布即取自 v1.28.0）。
- 提交：`f54ecca6`（`README.md`、`README.zh-CN.md`，2 文件 +2/−2）。

## 门禁读数

- `node scripts/check-contract-matrix.mjs`：exit 0（`main` 行 = pin 的 tag = v1.29.0）。
- `node scripts/sync-4j-matrix.mjs --check --4j D:/Rain6fish/KeelBase4J`：exit 0（两版 3 行均一致）。
- `node scripts/check-readme-parity.mjs`：exit 0（两版各 54 条相对链接、集合一致、全部解析）。

## 环境

- worktree：`D:/Rain6fish/KeelBase-wt-matrix`，分支 `claude/kb-matrix-fix`，基于 main `93711000`。
- 首次检出需 `git -c protocol.file.allow=always submodule update --init --recursive`，契约 submodule 落在 `bc46931`（v1.29.0）。

## 边界

- 未推送、未合并、未打 tag；主检出未动。
- 认领行已追加到 `KeelBase-Private/notes/会话认领约定.md`（未提交）。
