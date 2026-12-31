# 断网时 check-contract-release-gate 假红：评估、方案与落地（2026-12-31）

> 评估阶段为只读；方案 A 已经用户同意后实施，落地记录见文末。

1. **UNVERIFIED 走哪条路径**：`unverified()`（`scripts/check-contract-release-gate.mjs:201-204`）同时把判据 id 推进 `unverifiable` 与 `failures`，`finish()`（:645-660）只判 `failures.length>0` 就 `process.exit(1)`（:656）；C1 在 :340-344、C2 在 :401-402 因 `readRemote()` 失败（:238-255）走这条路；其余 UNVERIFIED：C0 :314-319、C3 :438-443 与 :452-457、C4 :515 与 :541、C5 :583-591。
2. **是刻意还是遗留**：**刻意**。头注释 :17/:44 写「远端读不出 = 未核验 = 红」，收尾注释 :179-186 写「They still fail — a release must not ship a claim nobody can verify」，测试 :235-246 钉死「unreadable remote is UNVERIFIED, not skipped: exit 1」与「不放行」；发布预检 `docs/manual/release-precheck.md:72/:79/:90/:95-98` 把它写成硬规则（重试后仍 UNVERIFIED 即报「不是绿」并停）。
3. **它是不是发版唯一凭据**：不是唯一，但确是发布凭据——`scripts/release-gate.sh:85-89`（确定性发版闸）、`.github/workflows/ci.yml:770-771`（`java-vector-drift` job 内一步）、`docs/manual/release-precheck.md:58/:193`（发布窗口两个时点都必须 PASS 且 pin == 契约远端 main）。
4. **改 exit 4 会不会放水**：**对发布路径不会**。这三处都是「非零即失败」：`release-gate.sh:85` 是 `if node …; then pass else fail`（4 照样 FAIL）、CI step 非零即红、预检要求 PASS。唯一会把 4 读成「不算红」的消费者是 `check:all`（`scripts/check-all-core.mjs:73-77`、:118-124、:187-189），而它自述射程只是「推送前这棵树干不干净」（`check-all.mjs:12-14`），不是发版凭据；夜间推送 `KeelBase-Private/scripts/push-all-repos.sh` 不读 check:all（grep 无引用）。
5. **整体改 4 的真代价**：C5 的「Java 检出不在」（:583-591）也是 UNVERIFIED，会一并变成未覆盖——在 check:all 里由红变「未覆盖」，等于让没装同级 `KeelBase4J` 的机器看不见 C5。发布路径仍红，但这是唯一会被 exit 4 掩盖的判据，故不建议整刀切。
6. **推荐方案 A（三态退出）**：判了不过 ⇒ 1；**只**因远端读不出而 UNVERIFIED（`origin` 存在、`ls-remote` 失败，即 C1 :340-344 / C2 :401-402）⇒ 4；其余 UNVERIFIED（C0、C3、C4、C5、no-origin）⇒ 仍 1。`finish()` 收尾块对 4 打印「NOT VERIFIED / 未核验」而非 FAIL；UNVERIFIED 文本与「发布不得以未核验放行」的规则一字不改。改点：`readRemote` 增 `kind`（no-origin / unreadable）、C1/C2 登记进单独的 `unverifiableRemote`、`finish()` 三分支。
7. **方案 B（备选，不改）**：断网红按已知环境红处理——预检已有重试窗口（每 5 分钟、至多 40 分钟，`release-precheck.md:98`）。代价是断网期间每天 check:all 红一格，长期训练人忽略红；12-30 已把「未观测」定为 4（`check-all-core.mjs:63-73`），不改属于同类不同判。
8. **反例测试（采纳 A 时必加）**：① 把 bare 远端目录删掉、其余干净 ⇒ exit 4，stdout 仍出现「无法核验 / UNVERIFIED」，收尾块「0 条判了不过，2 条无法核验」；② 远端不可读 **且** C5 缺实现方（`javaImplemented:false`）⇒ **exit 1**（真失败不得被掩盖，这是防放水关键用例）；③ `origin:false` ⇒ 仍 exit 1（现有用例 :235-246 不改）；④ 缺 Java 检出 ⇒ 仍 exit 1；⑤ 远端可达 ⇒ exit 0（现有 5 个用例全绿）；⑥ `scripts/check-all.test.mjs` 加一步桩 exit 4，断言汇总为「○ not covered」且 check:all 退出 0。
9. **若采纳 A 要同步的文本**：`docs/manual/release-precheck.md:79/:90`（「两种红的退出码都是 1」）、`docs/manual/release-cadence.md:93-94/:272-273`（「未核验 = 红」）、闸头注释 :17/:44 与 :179-186、测试 :235-246、CHANGELOG 一笔。
10. **结论**：UNVERIFIED 现在算 fail 是刻意的设计，不是 12-30 那类遗留；但「退出码 1」与「发布不放行」在实现上是两件事——发布靠的是 PASS 语义与非零退出，不依赖具体码为 1。故可安全地把**只因断网**的未核验降为 4，同时把缺依赖类 UNVERIFIED 留在 1。

## 落地（2026-12-31）

- 采纳方案 A，提交 `897068a2`（6 文件）：闸改三态退出（0/1/4，`finish()` 只在「全部未核验均为远端读取且无判据被判不过」时退 4，打印 `NOT VERIFIED`）；测试新增 3 例；`release-precheck.md` 与 `release-cadence.md` 删去「两种红都退 1」；`check-all-core.mjs` 把「未覆盖」扩为「没有输入，或输入读不出」；`release-gate.sh` 注释同步。
- 读数：`node --test scripts/check-all.test.mjs scripts/check-contract-release-gate.test.mjs` **20/20**；真仓跑闸 **PASS, exit 0**。
- **真机断网复现（2026-12-31 21:22）**：GitHub 443 不通时 `npm run check:all` **36/38 通过、2 项未覆盖、0 失败、EXIT=0（219.6s）**——未覆盖两项为 `check:commit-order`（推送后区间为空）与 `check:contract-release-gate`（**exit 4 / 44.4s，NOT VERIFIED**，C1/C2 读不到远端）。同一棵树、同一时刻，旧版这里会是唯一一条红。日志 `D:/Rain6fish/handoff/checkall-after-exit4-20261231.log`。
- **网络恢复后复跑（同日 21:30 后）**：**37/38 通过、1 项未覆盖、0 失败、EXIT=0（63.4s）**；契约闸 **✓ 4.1s** 转绿，唯一未覆盖仍是空区间的 `check:commit-order`。日志 `D:/Rain6fish/handoff/checkall-after-github-recovery-20261231.log`。
- 未做：CHANGELOG（仓内暂无 Unreleased 段，按发版流程补）；断网端到端已由上面的真机复现补上。
