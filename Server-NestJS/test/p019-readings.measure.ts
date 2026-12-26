// SPDX-License-Identifier: Apache-2.0

/**
 * P0-19 ② — the two readings, taken on three event classes.
 *
 * This file is a **measurement instrument**, not a test: it asserts almost nothing and its exit code
 * says "the instrument ran", not "the product is good". It drives three events on an isolated app
 * (per-process temporary sqlite, see `test/helpers.ts`) and then counts, from the durable record,
 * what a reader could restore.
 *
 * It is deliberately NOT named `*.e2e-spec.ts`: the suite's `testRegex` is `.e2e-spec.ts$`, so `jest`
 * in CI never picks it up. Adding a 60-second-class wait to every CI run to answer a one-off
 * measurement question would be a cost with no gate behind it. Run it by hand:
 *
 *     npx jest --config test/jest-e2e.json --testRegex 'p019-readings\\.measure\\.ts$'
 *
 * The two dimensions are the ones the architecture plan named (P0-19 ②). Each is turned into a
 * **count over a fixed list**, so the answer is a number and two people running the same command get
 * the same number:
 *
 *   - Action Recoverability (AR) — of the six questions the product's own language asks
 *     (who did it / what was done / why it was allowed / who approved / what came of it / how it is
 *     proved), how many are answerable from **structured columns alone**, without parsing free text.
 *     Denominator per class = questions that apply to that class. Since 2026-10-30 there is a
 *     **seventh** question, `who-approved-second`, asked only of classes that require a second
 *     person: widening `who-approved` to the decider (operator or approver) made a missing
 *     `approver_id` invisible there, so the second-person credential now has its own count.
 *   - Lifecycle Coverage (LC) — of the stages the class **should** leave a durable trace of, how many
 *     actually have one. Denominator per class = stages required for that class.
 *
 * P0-19 ② —— 两维读数，对三类事件各取一次。
 *
 * 本文件是**测量仪器**，不是测试：几乎不做断言，退出码的含义是「仪器跑完了」，不是「产品好」。
 * 它在一个隔离的 app 上驱动三类事件（每进程独立临时 sqlite，见 `test/helpers.ts`），再从**持久记录**
 * 里数出「一个读者能还原什么」。
 *
 * 它**故意不叫** `*.e2e-spec.ts`：套件的 `testRegex` 是 `.e2e-spec.ts$`，故 CI 里的 `jest` 不会收它。
 * 为一次性的测量问题给每一轮 CI 加一段分钟级的等待，是只有成本、背后没有闸。
 *
 * 两维取自架构计划点名的 P0-19 ②。每一维都化成**固定清单上的计数**，所以答案是**数字**，
 * 两个人跑同一条命令得到同一个数。
 *
 * 「可还原」的口径是**只读结构化列、不解析自由文本** —— 这正是 C-3 要消掉的那件事：
 * 若一个事实只能从 `detail` / `error_message` 这类散文里读出来，它**不算**可还原。
 *
 * 2026-10-30 起有**第七问** `who-approved-second`，只问那些**需要第二个人**的类：把 `who-approved`
 * 放宽到「裁决人」（操作人或审批人）之后，`approver_id` 掉了在那里已经看不出来，所以第二人凭据
 * 现在自己有了一格计数。
 *
 * **2026-11-06, an eighth class** — `offline-expired`, the exit the earlier classes never covered: a
 * confirmation whose 24-hour window ended with nobody deciding, swept to `timeout` by the hourly task.
 * Until then that path was simply absent from the instrument, and "absent" reads as "nothing wrong" in
 * every report it appears in. It was first pinned as `uncovered` (the sweep wrote only `status` +
 * `decided_at`), and the same day closed: the row now carries the basis parked at issue time, and the
 * sweep writes a chained `tool_confirmation`/`timeout` record from it. The class is still driven
 * through the product's own issue point and its own sweep — now with the record in the slice, so the
 * three cells that used to be unanswerable have a source.
 *
 * **2026-11-06，第八类** —— `offline-expired`，此前各类从未覆盖的那个出口：确认的 24 小时窗口到期、
 * 无人裁决，由每小时任务扫成 `timeout`。在此之前，这条路径在仪器里**根本不存在**，而它出现在任何一份
 * 报告里时，「不存在」都会被读成「没问题」。它先被钉成 `uncovered`（清扫当时只写 `status` 与
 * `decided_at`），当天又补上：行上现在停着签发时的依据，清扫据此写一条带链的
 * `tool_confirmation`/`timeout` 记录。这一类仍走产品自己的签发点与自己的清扫 —— 只是切片里现在有那条
 * 记录，原本答不出的三格有了来源。
 */

import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp, registerUser, loginAs, authHeader } from './helpers';
import { SettingsService, SETTING_KEYS } from '../src/settings/settings.service';
import { ConfirmationStore } from '../src/ai/confirmation/confirmation.store';
import { MaintenanceTasksService } from '../src/maintenance-tasks/maintenance-tasks.service';
import { AiAuditLog } from '../src/governance-shared/entities/ai-audit-log.entity';
import { AiConfirmationRequest } from '../src/governance-shared/entities/ai-confirmation-request.entity';
import { AiToolSideEffect } from '../src/governance-shared/entities/ai-tool-side-effect.entity';
import { SEALED_ARGS_PREFIX } from '../src/ai/confirmation/pending-args';
import { EncryptionService } from '../src/common/utils/encryption';

/** The in-stream wait used for the timeout class. The class does not depend on its length. */
const TIMEOUT_TTL_SECONDS = 3;

/** A parsed SSE frame: `{ type: 'confirmation_request', confirmation: {...} }` and friends. */
interface SseEvent {
  type?: string;
  [k: string]: unknown;
}

/**
 * Drive one chat turn over the SSE endpoint and collect its frames.
 *
 * `onConfirmation` is called the moment the stream asks for one, and its promise is awaited **inside
 * the read loop** — the server is parked on that confirmation, so the stream cannot advance until the
 * decision is posted. Returning without a decision from this hook is how the timeout class is made.
 *
 * 驱动一轮对话并收集它的事件帧。`onConfirmation` 在流请求确认的那一刻被调用，且其 promise 在
 * **读循环内**被 await —— 服务端正停在那次确认上，裁决不投递，流就不会前进。钩子直接返回、
 * 不做裁决，就是「超时」那一类的造法。
 */
async function runStream(opts: {
  port: number;
  token: string;
  message: string;
  onConfirmation?: (confirmation: Record<string, unknown>) => Promise<void>;
}): Promise<SseEvent[]> {
  const res = await fetch(`http://localhost:${opts.port}/api/v1/ai/chat/stream`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${opts.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: opts.message }),
  });
  if (!res.ok) {
    throw new Error(`stream ${res.status} ${res.statusText}: ${await res.text()}`);
  }
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const events: SseEvent[] = [];

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });

    let sep: number;
    while ((sep = buf.indexOf('\n\n')) >= 0) {
      const frame = buf.slice(0, sep);
      buf = buf.slice(sep + 2);
      const dataLine = frame.split('\n').find((l) => l.startsWith('data: '));
      if (!dataLine) continue;
      let evt: SseEvent;
      try {
        evt = JSON.parse(dataLine.slice('data: '.length)) as SseEvent;
      } catch {
        continue;
      }
      events.push(evt);
      if (evt.type === 'confirmation_request' && opts.onConfirmation) {
        await opts.onConfirmation(evt.confirmation as Record<string, unknown>);
      }
    }
  }
  return events;
}

/** Everything a class left behind, selected by id range so runs cannot bleed into each other. */
interface Slice {
  audits: AiAuditLog[];
  confirmations: AiConfirmationRequest[];
  effects: AiToolSideEffect[];
}

/**
 * The app's own encryption service, used the way the product uses it. Pending confirmation arguments
 * are sealed at rest (`enc:v1:`, 2026-12-22) because they must survive a restart and still be
 * executable offline; a raw read of that column is therefore ciphertext, not "no arguments". Measuring
 * the column without opening it made every "what was done" answer fall through to the weaker effect
 * hash while the real arguments sat in the same row — the evidence label and the source it claimed
 * disagreed. Assigned once in `beforeAll`, before any slice is read.
 *
 * 应用自己的加密服务，按产品的用法用一次。待确认参数（2026-12-22 起）在库里加密存放（`enc:v1:`），
 * 因为它们要跨重启、要能离线执行；直接读那一列拿到的是密文，不是「没有参数」。不打开就测量，
 * 会让每一格「做了什么」都滑到更弱的副作用哈希上，而真参数明明还在同一行里 —— 证据标签与它自称的
 * 来源就此对不上。在 `beforeAll` 里、任何切片被读之前赋值一次。
 */
let encryption: EncryptionService | undefined;

/**
 * Open a confirmation row's `args` for measurement. An empty column stays empty — that is honest
 * absence, and the reading is free to fall through. A sealed payload with no opener, or one that
 * fails to open, is evidence that was written and could not be read; it throws instead of becoming
 * "no arguments", because "unreadable" must never be counted as "absent".
 *
 * 为测量打开确认行的 `args`。空列保持空 —— 那是诚实的缺失，读数可以继续回落。密文却打不开
 * （没有解密器，或解密失败）属于「写了但读不出来」的证据；它抛错，而不是变成「没有参数」——
 * 「读不出」绝不能算成「不存在」。
 */
function openRowArgs(raw: string | undefined | null): string {
  if (!raw) return '';
  if (!raw.startsWith(SEALED_ARGS_PREFIX)) return raw;
  if (!encryption) {
    throw new Error(
      'confirmation arguments are sealed at rest but no EncryptionService was available to open them',
    );
  }
  return encryption.decrypt(raw.slice(SEALED_ARGS_PREFIX.length));
}

/** Poll until the slice is quiescent: awaited rows land before the stream ends, the chat row may not. */
async function settle(
  ds: DataSource,
  floors: { audit: number; conf: number; effect: number },
  expect: (s: Slice) => boolean,
): Promise<Slice> {
  const deadline = Date.now() + 5000;
  for (;;) {
    const slice = await readSlice(ds, floors.audit, floors.conf, floors.effect);
    if (expect(slice) || Date.now() > deadline) return slice;
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function readSlice(ds: DataSource, auditFloorId: number, confFloorId = 0, effectFloorId = 0): Promise<Slice> {
  const audits = await ds
    .getRepository(AiAuditLog)
    .createQueryBuilder('a')
    .where('a.id > :floor', { floor: auditFloorId })
    .orderBy('a.id', 'ASC')
    .getMany();
  const confirmations = (
    await ds
      .getRepository(AiConfirmationRequest)
      .createQueryBuilder('c')
      .where('c.id > :floor', { floor: confFloorId })
      .orderBy('c.id', 'ASC')
      .getMany()
  ).map((c) => ({ ...c, args: openRowArgs(c.args) }));
  const effects = await ds
    .getRepository(AiToolSideEffect)
    .createQueryBuilder('e')
    .where('e.id > :floor', { floor: effectFloorId })
    .orderBy('e.id', 'ASC')
    .getMany();
  return { audits, confirmations, effects };
}

/**
 * The six questions, in the product's own words (P0-20 §六问), plus one the product's language does
 * not ask but governance does: `who-approved-second` — was there a **second person**, the credential
 * R4's two-person approval turns on. It is asked only of classes that require one, so it enters no
 * other class's denominator.
 *
 * 产品自己语言里的六问（P0-20 §六问），加一问产品语言不问、治理要问的：`who-approved-second` ——
 * 有没有**第二个人**，也就是 R4 双人审批赖以判定的那份凭据。只对需要双人审批的类提问，故不进别的类
 * 的分母。
 */
const AR_QUESTIONS = [
  'who',
  'what',
  'why-allowed',
  'who-approved',
  'who-approved-second',
  'result',
  'how-proved',
] as const;
type ArQuestion = (typeof AR_QUESTIONS)[number];

/**
 * Answer each question from structured columns only.
 *
 * A question is a fact of the **event's whole record set** (audit rows + confirmation row + effect
 * row), not of one row: a reader restoring the event may join. `detail` / `error_message` are never
 * consulted — reading them is exactly the parsing C-3 exists to remove.
 *
 * `who-approved` is **not applicable** to a class that never had a confirmation asked: there is no
 * person whose approval could be recorded, and counting it as missing would charge the record for a
 * stage the event never had. It is dropped from that class's denominator instead.
 */
/**
 * The row that says how the event ended.
 *
 * One event can leave more than one `tool_call` row: the R4 door writes one when the proposal is
 * parked for approval (`pending`) and a *second* one when the approver's execution lands
 * (`executed`). Taking the first would report the parked state as the ending, which is exactly the
 * reading error this instrument exists to avoid. Later id = later fact.
 *
 * 一次事件可能留下**不止一行** `tool_call`：R4 那扇门在「挂起等审批」时写一行（`pending`），
 * 审批人执行时**再写一行**（`executed`）。取第一行就会把「挂起」当成结局 —— 正是本仪器要避免的
 * 读数错误。id 更大 = 更晚的事实。
 */
/**
 * The row that says how the event ended.
 *
 * One event can leave more than one `tool_call` row: the R4 door writes one when the proposal is
 * parked for approval (`pending`) and a *second* one when the approver's execution lands
 * (`executed`). Taking the first would report the parked state as the ending, which is exactly the
 * reading error this instrument exists to avoid. Later id = later fact.
 *
 * ⚠ **Ruler change, 2026-11-06** — `tool_confirmation` rows count too. The offline sweep writes one
 * (`timeout`) because no `tool_call` row will ever exist for the call it expires; requiring
 * `tool_call` would make that path unmeasurable by construction. Ordering keeps every other class
 * identical: on every path that has both kinds, the `tool_call` row is written *after* the
 * `tool_confirmation` one (`ai.service.ts` writes the confirmation row on decision and the call row
 * after the execution attempt), so the last row is the same row it was before.
 *
 * 一次事件可能留下**不止一行** `tool_call`：R4 那扇门在「挂起等审批」时写一行（`pending`），
 * 审批人执行时**再写一行**（`executed`）。取第一行就会把「挂起」当成结局 —— 正是本仪器要避免的
 * 读数错误。id 更大 = 更晚的事实。
 *
 * ⚠ **尺子变更（2026-11-06）** —— `tool_confirmation` 行也算。离线清扫会写这样一行（`timeout`），因为
 * 它到期的那次调用**永远不会**有 `tool_call` 行；只认 `tool_call` 会让那条路在构造上就量不出来。
 * 其余各类不变，因为凡是两种行都有的路径，`tool_call` 都写在 `tool_confirmation` **之后**
 * （`ai.service.ts` 在裁决时写确认行、在执行尝试之后写调用行），故「最后一行」还是原来那一行。
 */
function finalToolRow(slice: Slice) {
  const toolRows = slice.audits.filter(
    (a) => a.action === 'tool_call' || a.action === 'tool_confirmation',
  );
  return toolRows[toolRows.length - 1];
}

interface ArAnswer {
  value: boolean | null;
  /** Which column answered it — so a reader can re-run the predicate instead of trusting this file. */
  from: string;
}

/**
 * Which classes must have a **second person** approve. Only R4 does: the other classes ask the
 * operator to confirm their own action, which is a decision but not a second approval. Anything not
 * listed here answers `null` to `who-approved-second` and drops out of that class's denominator.
 *
 * 哪些类必须有**第二个人**批准。只有 R4：其余各类是操作人确认自己的动作，那是裁决，但不是第二人
 * 批准。没列在这里的类对 `who-approved-second` 答 `null`，不进该类分母。
 */
const SECOND_APPROVER_REQUIRED: Record<ClassKind, boolean> = {
  success: false,
  blocked: false,
  timeout: false,
  'offline-expired': false,
  'mcp-blocked': false,
  'mcp-held': false,
  'mcp-read': false,
  'r4-approved': true,
};

function answerAr(klass: ClassKind, slice: Slice): { asked: boolean; answers: Record<ArQuestion, ArAnswer> } {
  const toolRow = finalToolRow(slice);
  const conf = slice.confirmations[0];
  const eff = slice.effects[0];
  const asked = Boolean(conf);

  // A sealed value the instrument never opened is **evidence that was written and not read**, not
  // absent evidence. Letting it fall through would take the answer from the weaker effect hash while
  // the real arguments are still in the confirmation row, so the reading would name a source that is
  // not the one it used. Refuse instead: no evidence read = no pass.
  //
  // 仪器没打开的密文，是**写了却没读**的证据，不是缺失的证据。让它回落会把答案取自更弱的副作用
  // 哈希，而真参数还在确认行里 —— 读数就会报出一个它其实没用的来源。这里直接拒绝：读不到证据 =
  // 不通过。
  if (conf?.args?.startsWith(SEALED_ARGS_PREFIX)) {
    throw new Error(
      'confirmation arguments are sealed at rest and were not opened — open them the way the ' +
        'execution point does (EncryptionService + SEALED_ARGS_PREFIX) instead of measuring the raw column',
    );
  }

  // Arguments count as structured only when they are a machine-shaped column: the audit row's own
  // `tool_args`, the confirmation row's JSON args, or the effect row's args hash. `ai_audit_logs.detail`
  // spells them inside prose — `tool({...})` — and reading that is the parsing this measurement exists
  // to price.
  //
  // ⚠ **Predicate change, 2026-10-28**: `ai_audit_logs.tool_args` was added to this list when the
  // column was added. Before that the predicate named only the two places arguments could live, because
  // those were the only two; a row that had neither was unanswerable by construction. This is a change
  // to the **ruler**, not to the count it takes — re-pin any baseline taken before it.
  //
  // 参数只有在**机器形状的列**里才算结构化：审计行自己的 `tool_args`、确认行的 JSON args，或副作用行的
  // args 哈希。`ai_audit_logs.detail` 把参数拼在散文里 —— `tool({...})` —— 去读它正是本次测量要计价的解析。
  //
  // ⚠ **谓词变更（2026-10-28）**：加这一列时把 `ai_audit_logs.tool_args` 列进了这份清单。此前它只点名
  // 参数可能存在的两处，因为那时只有那两处；两处都没有的行是**构造上答不出**。这是改**尺子**、不是改
  // 它量出的数 —— 此前取的基线都要重钉。
  //
  // ⚠ **Source read, 2026-12-26**: the confirmation column is sealed at rest since 2026-12-22. The
  // instrument opens it in `readSlice` with the app's own EncryptionService, so this predicate still
  // reads the column the product writes — it does not slide to the effect hash. A sealed value that
  // reaches this point unopened already threw above. No re-pin: the opened value is the JSON that was
  // written.
  //
  // ⚠ **读取来源（2026-12-26）**：确认行自 2026-12-22 起在库里加密。仪器在 `readSlice` 用应用自己的
  // EncryptionService 打开它，故这条谓词读的仍是产品真正写入的那一列 —— 不会滑到副作用哈希。没打开的
  // 密文走到这里之前已经抛错。无须重钉：打开后的值就是当初写入的 JSON。
  const auditArgs = toolRow && safeJson(toolRow.toolArgs) ? 'ai_audit_logs.tool_args' : null;
  const structuredArgs =
    auditArgs ??
    (conf && safeJson(conf.args) ? 'ai_confirmation_requests.args' : eff?.argsHash ? 'ai_tool_side_effects.args_hash' : null);

  return {
    asked,
    answers: {
      // ⚠ **Predicate change, 2026-11-06** — both fall back to the confirmation row when there is no
      // audit row at all. An event whose turn never completed (the process died inside the wait) leaves
      // only that row, and it does name the operator and the tool: reporting "no who / no what" there
      // would be a false negative of the kind this instrument already fixed once for `who-approved`.
      // The fallback is weaker on purpose and says so in `from` — `operator_id` is an id, not the
      // username snapshot the audit row carries. Every class that has an audit row is unaffected: the
      // order stays audit-first, and `!toolRow` is what lets a later audit row win again the moment one
      // is written.
      //
      // ⚠ **谓词变更（2026-11-06）** —— 两问在**完全没有审计行**时回落到确认行。轮次没走完（进程死在
      // 等待窗口内）的事件只剩那一行，而它确实点着操作人与工具：在那里报「没有谁 / 没有什么」，正是本
      // 仪器已经为 `who-approved` 修过一次的那类假阴性。回落**有意更弱**，并在 `from` 里说出来 ——
      // `operator_id` 只是 id，不是审计行带的用户名快照。有审计行的类不受影响：顺序仍是审计行优先，
      // 而 `!toolRow` 使「一旦写了审计行就以它为准」成立。
      who: {
        value: Boolean(toolRow?.userId && toolRow?.username) || Boolean(!toolRow && conf?.operatorId),
        from: toolRow
          ? 'ai_audit_logs.user_id + username'
          : 'ai_confirmation_requests.operator_id (id only — no username snapshot)',
      },
      what: {
        value: Boolean(toolRow?.tool || conf?.toolName) && Boolean(structuredArgs),
        from: `${toolRow?.tool ? 'ai_audit_logs.tool' : 'ai_confirmation_requests.tool_name'}${
          structuredArgs ? ` + ${structuredArgs}` : ' (no structured args column)'
        }`,
      },
      'why-allowed': {
        value: Boolean(toolRow?.authorization),
        from: 'ai_audit_logs.authorization',
      },
      'who-approved': {
        // Not applicable when no confirmation was ever asked: there is no person whose approval
        // could be recorded, so charging the record for it would be measuring a stage the event
        // never had. A pending row (timeout) IS applicable, and answers "no one decided".
        //
        // 没有问过确认就没有「谁批准」可言（把不存在的阶段算进分母是在罚记录）。但**待批行**
        // （超时）是适用的，它答「无人裁决」。
        //
        // ⚠ **Predicate change, 2026-10-30** — this used to read `approver_id` alone, and that
        // column does not mean "who decided". It is the **second person** credential R4's two-person
        // approval turns on (`ConfirmationStore.isSecondPersonApproval`, consulted at the execution
        // point by `ToolGate.assertApprovalRequirementHolds`), and the in-stream and out-of-band
        // decision paths deliberately leave it null: a person confirming their own R3 action lands
        // `approved` too, but is not a second approver. So the old predicate reported a **false
        // negative** — it said "who approved" was unanswerable for a self-confirmed action even
        // though the record names the decider exactly (`operator_id` + `decided_at`). Widening it
        // does not touch the writer, and must not: writing `approver_id` where a person confirms
        // their own action would satisfy the second-person gate for every self-approval, which is a
        // way around it.
        //
        // The status test is what keeps "nobody decided" answered as **nobody**: `expireStale` writes
        // `decided_at` on a row that timed out, so `decided_at` alone would call an expired hold
        // approved. A class that ended in `timeout` still answers false — that is its answer, not a
        // missing fact.
        //
        // ⚠ **谓词变更（2026-10-30）** —— 此前只读 `approver_id`，而那一列的意思不是「谁裁决」。
        // 它是 R4 双人审批赖以判定的**第二个人**凭据（`isSecondPersonApproval`，执行点
        // `assertApprovalRequirementHolds` 会查），而对话内与离线裁决两条路**有意留空**：本人确认
        // 自己的 R3 动作同样落 `approved`，但不是第二审批人。所以旧谓词报的是**假阴性** —— 自批的
        // 动作它答不出「谁批准」，尽管记录精确地点着裁决人（`operator_id` + `decided_at`）。放宽这一问
        // **不碰写入端**，而且不能碰：在本人自批处写 `approver_id`，会让每一次自批都满足第二人判定，
        // 那就是绕过它的一条路。
        //
        // 状态判断是为了让「无人裁决」仍然答成**没人**：`expireStale` 会给超时行也写 `decided_at`，
        // 只看它会把一个到期的等待当成已批准。收场为 `timeout` 的类照样答 false —— 那是它的答案，
        // 不是缺一个事实。
        value: asked
          ? Boolean(
              conf &&
                (conf.status === 'approved' || conf.status === 'declined') &&
                conf.decidedAt &&
                (conf.approverId ?? conf.operatorId),
            )
          : null,
        from: 'ai_confirmation_requests.status + decided_at + (approver_id ?? operator_id)',
      },
      'who-approved-second': {
        // The same predicate the execution point uses — `ConfirmationStore.isSecondPersonApproval`
        // answers `status === 'approved' && approverId != null`, and `ToolGate` refuses the run when
        // it answers false. Measuring the gate's own condition (rather than a near-miss) is the point:
        // if this reading goes to 0, a class that requires a second person is running without the
        // credential the gate wants.
        //
        // `null` for every class that does not require one, so the question enters no other
        // denominator — asking "was there a second person" of a self-confirmed R3 action would be
        // charging the record for a stage the event never had.
        //
        // 与执行点**同一个**谓词：`ConfirmationStore.isSecondPersonApproval` 答的是
        // `status === 'approved' && approverId != null`，`ToolGate` 在它为假时拒绝执行。量闸自己那条
        // 条件（而不是一个近似值）才是要害：这一读若掉到 0，就是某个要求双人的类正在没有闸要的那份凭据
        // 的情况下跑。
        //
        // 不需要第二人的类一律答 `null`，故这一问不进它们的分母 —— 对一个自批的 R3 动作问「有没有第二
        // 个人」，是在罚记录一个它从未有过的阶段。
        value: SECOND_APPROVER_REQUIRED[klass]
          ? Boolean(conf?.status === 'approved' && conf?.approverId)
          : null,
        from: 'ai_confirmation_requests.status + approver_id (second person only)',
      },
      result: {
        value: Boolean(toolRow?.outcome),
        from: 'ai_audit_logs.outcome',
      },
      'how-proved': {
        value: Boolean(toolRow?.hash),
        from: 'ai_audit_logs.hash (+ prev_hash chain)',
      },
    },
  };
}

function safeJson(s: string | undefined): unknown {
  if (!s) return undefined;
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}

/** Lifecycle stages, in the order an event traverses them. */
const LC_STAGES = [
  'turn', // the request/turn itself is recorded
  'proposal', // a structured row names the tool
  'policy-decision', // a structured allow/deny basis
  'confirmation-asked', // a durable confirmation row
  'human-decision', // that row reached a terminal decision, with approver + instant
  'execution', // an execution was attempted and recorded
  'side-effect', // the change it made, with before/after
  'outcome', // the structured outcome of the turn's tool call
  'revocability', // whether that change can be undone, as a column
] as const;
type LcStage = (typeof LC_STAGES)[number];

/**
 * Which entry the event came through.
 *
 * The six core numbers were taken on one door — the chat stream. The same event kind reached
 * through another door is a *different record*: the MCP door writes its audit row by hand and
 * refuses to execute anything that needs confirmation; the R4 door executes in a *later request*,
 * by a *different person*. Measuring one door describes the door, not the product.
 *
 * 事件是从哪扇门进来的。六个核心数只在一扇门（对话流）上取过。同一个事件类换一扇门进来，
 * 留下的记录就不同：MCP 那扇自己手拼审计行、且需确认的工具一律不执行；R4 那扇是在**另一个请求、
 * 另一个人**手里执行的。只测一扇门，描述的是门，不是产品。
 */
type Entry = 'chat' | 'mcp' | 'r4';

type ClassKind =
  | 'success'
  | 'blocked'
  | 'timeout'
  | 'offline-expired'
  | 'mcp-blocked'
  | 'mcp-held'
  | 'mcp-read'
  | 'r4-approved';

const ENTRY_OF: Record<ClassKind, Entry> = {
  success: 'chat',
  blocked: 'chat',
  timeout: 'chat',
  'offline-expired': 'chat',
  'mcp-blocked': 'mcp',
  'mcp-held': 'mcp',
  'mcp-read': 'mcp',
  'r4-approved': 'r4',
};

/**
 * Classes the instrument can **drive** but cannot **cover**.
 *
 * `uncovered` is not a zero and not a pass: it says the path leaves no structured source for part of
 * what the class exists to answer, so the counts below are a statement about the record, not a
 * verdict about the product. It is a fact about today's code, so it is written here rather than
 * derived; closing the gap means deleting the entry and re-pinning the baseline, and that diff is the
 * review.
 *
 * 仪器**能驱动**但**覆盖不到**的类。
 *
 * `uncovered` 既不是零、也不是通过：它说的是这条路径对「该类存在就是要回答」的那部分**没有结构化来源**，
 * 故下面的计数是对**记录**的陈述，不是对产品的判断。它是今天代码的事实，所以写在这里而不是推出来；
 * 补上缺口意味着删掉这一条并重钉基线，那份 diff 就是评审。
 */
const UNCOVERED: Partial<Record<ClassKind, string>> = {
  // Empty on purpose since 2026-11-06: `offline-expired` was the only entry, and the sweep now writes
  // a structured, chained record carrying the basis parked at issue time, so the class answers the
  // questions it exists for. The mechanism stays — the next path someone adds a class for, and cannot
  // yet cover, has somewhere honest to be pinned.
  //
  // 2026-11-06 起**有意为空**：`offline-expired` 曾是唯一的条目，而清扫现在会写一条带签发时依据的
  // 结构化、带链记录，故这一类答得出它存在就是要回答的问题。机制保留 —— 下一条「加了类、还覆盖不到」
  // 的路径，有一个诚实的地方可以钉。
};

/**
 * Which stages each class **should** leave a durable trace of.
 *
 * The denominators follow what the event is, not a wish: a read has no side effect to record, and
 * an event the door refused to run has no execution stage. But where the door *claims* to have
 * asked for a confirmation — `mcp-held` tells the caller "requires confirmation" — that stage is
 * required: an artifact you cannot point at is not an artifact.
 *
 * 分母跟着事件本身走，不跟着愿望走：读没有副作用可记，被扣下的事件也没有执行阶段。但凡入口
 * **声称**问过确认（`mcp-held` 就告诉调用方「requires confirmation」），那一阶段就算必填 ——
 * 指不出来的东西不算留痕。
 */
const LC_REQUIRED: Record<ClassKind, LcStage[]> = {
  success: [...LC_STAGES],
  blocked: ['turn', 'proposal', 'policy-decision', 'outcome'],
  timeout: ['turn', 'proposal', 'policy-decision', 'confirmation-asked', 'outcome'],
  // Same denominator as `timeout` on purpose: this is the same event (a confirmation nobody
  // decided) reached through the other exit — the 24 h window instead of the in-stream wait. Keeping
  // the required list identical is what makes the two counts comparable, so the difference in
  // `present` is exactly what the offline exit costs.
  //
  // 有意与 `timeout` 用**同一分母**：这是同一个事件（无人裁决的确认）走另一个出口 —— 24 小时窗口而
  // 不是对话内等待。要求清单一致，两个计数才可比，`present` 的差就是离线出口的代价。
  'offline-expired': ['turn', 'proposal', 'policy-decision', 'confirmation-asked', 'outcome'],
  'mcp-blocked': ['turn', 'proposal', 'policy-decision', 'outcome'],
  'mcp-held': ['turn', 'proposal', 'policy-decision', 'confirmation-asked', 'outcome'],
  'mcp-read': ['turn', 'proposal', 'execution', 'outcome'],
  'r4-approved': [...LC_STAGES],
};

function answerLc(slice: Slice): Record<LcStage, boolean> {
  const toolRow = finalToolRow(slice);
  const conf = slice.confirmations[0];
  const eff = slice.effects[0];
  return {
    turn: slice.audits.some((a) => a.action === 'chat' || a.action === 'delegate' || a.action === 'tool_call'),
    proposal: Boolean(toolRow?.tool) || Boolean(conf?.toolName),
    // A structured **basis**, not merely an outcome: an `outcome` says how it ended, never why it
    // was allowed or refused. Keeping the two apart is what makes the timeout gap visible.
    //
    // 要的是结构化的**依据**，不是结局：`outcome` 说的是怎么结束的，从不说为何放行或拒绝。
    // 把两者分开，超时那一类的缺口才看得出来。
    'policy-decision': Boolean(toolRow?.authorization),
    'confirmation-asked': Boolean(conf),
    // ⚠ **Predicate change, 2026-11-06** — `!== 'pending'` counted `timeout` as a human decision,
    // because the sweep writes `decided_at` on the rows it expires. So a row nobody ever looked at
    // reported "a person decided". The AR side already refuses this reading (`who-approved` carries
    // the same status test, added 2026-10-30); this is the LC half catching up. Only the two human
    // outcomes count — approved and declined — which is exactly what the confirmation-lifecycle v2
    // value set calls a decision.
    //
    // ⚠ **谓词变更（2026-11-06）** —— `!== 'pending'` 把 `timeout` 也算成了人的裁决，因为清扫会给它
    // 扫掉的行写 `decided_at`。于是**没有任何人看过**的一行会报「有人裁决了」。AR 那一侧早就拒绝这种
    // 读法（`who-approved` 带同一个状态判断，2026-10-30 加的）；这里只是 LC 跟上。只有两种**人的**结局
    // 算数 —— approved 与 declined，正是 confirmation-lifecycle v2 取值集里叫「裁决」的那两个。
    'human-decision': Boolean(conf && (conf.status === 'approved' || conf.status === 'declined') && conf.decidedAt),
    execution: Boolean(conf?.executedAt) || toolRow?.outcome === 'executed' || toolRow?.outcome === 'failed',
    'side-effect': Boolean(eff && (eff.beforeSnapshot || eff.afterSnapshot)),
    outcome: Boolean(toolRow?.outcome),
    revocability: Boolean(eff?.revokeClass),
  };
}

interface Reading {
  klass: ClassKind;
  /** Carried into the machine line so the pinned baseline can name a door, not only a class. */
  door: Entry;
  /**
   * Whether the class's record set actually covers what the class asks. `uncovered` rides into the
   * machine line and the baseline for the same reason `door` does: a reader must be able to tell
   * "measured, and here is the number" from "driven, but the record cannot answer".
   *
   * 这一类的记录集是否真的覆盖了它所问的东西。`uncovered` 与 `door` 同理进机读行与基线：读者必须能
   * 分清「量过，数字是这样」与「驱动了，但记录答不出」。
   */
  coverage: { status: 'measured' | 'uncovered'; reason?: string };
  ar: {
    numerator: number;
    denominator: number;
    detail: Record<ArQuestion, boolean | null>;
    evidence: Record<ArQuestion, string>;
  };
  lc: { present: number; required: number; detail: Record<string, boolean>; missing: string[] };
}

function readingsFor(klass: ClassKind, slice: Slice): Reading {
  const ar = answerAr(klass, slice);
  const applicable = AR_QUESTIONS.filter((q) => ar.answers[q].value !== null);
  const arNum = applicable.filter((q) => ar.answers[q].value === true).length;

  const lcDetail = answerLc(slice);
  const required = LC_REQUIRED[klass];
  const presentStages = required.filter((s) => lcDetail[s]);
  const missing = required.filter((s) => !lcDetail[s]);

  const detail = Object.fromEntries(AR_QUESTIONS.map((q) => [q, ar.answers[q].value])) as Record<
    ArQuestion,
    boolean | null
  >;
  const evidence = Object.fromEntries(AR_QUESTIONS.map((q) => [q, ar.answers[q].from])) as Record<
    ArQuestion,
    string
  >;

  const uncoveredReason = UNCOVERED[klass];

  return {
    klass,
    door: ENTRY_OF[klass],
    coverage: uncoveredReason ? { status: 'uncovered', reason: uncoveredReason } : { status: 'measured' },
    ar: { numerator: arNum, denominator: applicable.length, detail, evidence },
    lc: {
      present: presentStages.length,
      required: required.length,
      detail: lcDetail as unknown as Record<string, boolean>,
      missing: missing as unknown as string[],
    },
  };
}

describe('P0-19 ② readings — Action Recoverability × Lifecycle Coverage, eight event classes', () => {
  let app: INestApplication;
  let ds: DataSource;
  let port: number;
  let token: string;
  let ownerId: string;
  let adminToken: string;
  const readings: Reading[] = [];
  const observed: Record<string, unknown> = {};
  const slices: Partial<Record<ClassKind, Slice>> = {};

  jest.setTimeout(180_000);

  beforeAll(async () => {
    app = await createTestApp();
    const reg = await registerUser(app, {
      username: 'p019owner',
      email: 'p019owner@test.com',
      password: 'P019abcd1',
      nickname: 'P019Owner',
    });
    token = reg.accessToken;
    const ownMe = await request(app.getHttpServer()).get('/api/v1/auth/me').set(authHeader(token)).expect(200);
    ownerId = String(ownMe.body.data.id);
    ds = app.get(DataSource);
    // Before any slice is read: confirmation arguments are sealed at rest (see `openRowArgs`).
    // 在任何切片被读之前：确认参数在库里是密文（见 `openRowArgs`）。
    encryption = app.get(EncryptionService);
    // Bind a real socket: the SSE path streams over `fetch`, unlike the buffered supertest calls.
    await app.listen(0);
    port = (app.getHttpServer().address() as { port: number }).port;

    // The demo provider's write intent resolves the customer from the turn, defaulting to id 1.
    await request(app.getHttpServer())
      .post('/api/v1/crm/customers')
      .set(authHeader(token))
      .send({ name: '辰光建材', company: '辰光集团', status: 'active', riskLevel: 'high' })
      .expect(201);

    // The R4 door needs a second person: the approver. Same shape the other suites use.
    const adminReg = await registerUser(app, {
      username: 'p019approver',
      email: 'p019approver@test.com',
      password: 'P019abcd2',
      nickname: 'P019Approver',
    });
    const me = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set(authHeader(adminReg.accessToken))
      .expect(200);
    await ds.getRepository('users').update(Number(me.body.data.id), { role: 'admin' });
    // Re-login so the token carries the promoted role — the registration token does not have it.
    adminToken = (await loginAs(app, 'p019approver', 'P019abcd2')).accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  /** Highest id currently in each table — the floor for the next class's slice. */
  async function floors(): Promise<{ audit: number; conf: number; effect: number }> {
    const q = async (table: string) => {
      const r = await ds.query(`SELECT COALESCE(MAX(id), 0) AS m FROM ${table}`);
      return Number(r[0].m);
    };
    return { audit: await q('ai_audit_logs'), conf: await q('ai_confirmation_requests'), effect: await q('ai_tool_side_effects') };
  }

  it('① 成功 — approve a write in-stream, then read what the record keeps', async () => {
    const f = await floors();
    const events = await runStream({
      port,
      token,
      message: '帮我为这个客户创建跟进任务',
      onConfirmation: async (confirmation) => {
        const res = await request(app.getHttpServer())
          .post(`/api/v1/ai/confirmations/${String(confirmation.token)}`)
          .set(authHeader(token))
          .send({ decision: 'approve' })
          .expect(200);
        observed['success.confirmResponse'] = res.body;
      },
    });
    const decision = events.find((e) => e.type === 'confirmation_decision');
    observed['success.confirmationDecision'] = decision?.confirmationDecision ?? null;

    const slice = await settle(ds, f, (s) =>
      s.audits.some((a) => a.action === 'tool_call' && a.outcome === 'executed'),
    );
    slices.success = slice;
    readings.push(readingsFor('success', slice));
    observed['success.slice'] = summarize(slice);
  });

  it('② 被拒 — R5 policy block, no confirmation asked', async () => {
    const f = await floors();
    const events = await runStream({ port, token, message: '删除客户' });
    observed['blocked.toolEnd'] = events.find((e) => e.type === 'tool_end') ?? null;

    const slice = await settle(ds, f, (s) => s.audits.some((a) => a.action === 'tool_call'));
    slices.blocked = slice;
    readings.push(readingsFor('blocked', slice));
    observed['blocked.slice'] = summarize(slice);
  });

  it('③ 超时失败 — confirmation asked, no decision inside the window', async () => {
    // Shorten the in-stream wait so the instrument stays cheap; the class does not depend on its length.
    const settings = app.get(SettingsService);
    await settings.set(SETTING_KEYS.CONFIRMATION_TTL, TIMEOUT_TTL_SECONDS, 'number');

    const f = await floors();
    const events = await runStream({ port, token, message: '帮我为这个客户创建跟进任务' });
    const decision = events.find((e) => e.type === 'confirmation_decision');
    observed['timeout.confirmationDecision'] = decision?.confirmationDecision ?? null;

    await settings.set(SETTING_KEYS.CONFIRMATION_TTL, 60, 'number');

    const slice = await settle(ds, f, (s) => s.audits.some((a) => a.action === 'tool_call'));
    slices.timeout = slice;
    readings.push(readingsFor('timeout', slice));
    observed['timeout.slice'] = summarize(slice);
  });

  /** One MCP `tools/call`, in the shape the export endpoint parses. */
  const mcpCall = (name: string, args: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/api/v1/mcp')
      .set(authHeader(token))
      .send({ jsonrpc: '2.0', id: Date.now(), method: 'tools/call', params: { name, arguments: args } });

  it('④ MCP · 被拒 — R5 through the other door', async () => {
    const f = await floors();
    const res = await mcpCall('delete_customer', { customerId: 1 }).expect(201);
    observed['mcp.blocked.response'] = res.body;

    const slice = await settle(ds, f, (s) => s.audits.some((a) => a.action === 'tool_call'));
    slices['mcp-blocked'] = slice;
    readings.push(readingsFor('mcp-blocked', slice));
    observed['mcp.blocked.slice'] = summarize(slice);
  });

  it('⑤ MCP · 被扣下 — the door says "requires confirmation" and stops', async () => {
    const f = await floors();
    const res = await mcpCall('create_event', { title: 'p019-held' }).expect(201);
    observed['mcp.held.response'] = res.body;

    const slice = await settle(ds, f, (s) => s.audits.some((a) => a.action === 'tool_call'));
    slices['mcp-held'] = slice;
    readings.push(readingsFor('mcp-held', slice));
    observed['mcp.held.slice'] = summarize(slice);
  });

  it('⑥ MCP · 只读成功 — a read really runs, so "success" means something else here', async () => {
    const f = await floors();
    const res = await mcpCall('query_events', {}).expect(201);
    observed['mcp.read.response'] = res.body;

    const slice = await settle(ds, f, (s) => s.audits.some((a) => a.action === 'tool_call'));
    slices['mcp-read'] = slice;
    readings.push(readingsFor('mcp-read', slice));
    observed['mcp.read.slice'] = summarize(slice);
  });

  it('⑦ R4 · 双人审批通过 — proposed by the operator, executed by another person', async () => {
    // The demo provider cannot emit an R4 tool, so the approval tier is reached the way the product
    // lets an administrator reach it: by policy. This makes a tool the demo provider *can* propose
    // (create_followup_task) require a second person — no product code changes, one product feature.
    //
    // Demo provider 造不出 R4 工具，故按产品**自己给的**入口进入审批档：用治理策略把 demo 能提议的
    // 工具（create_followup_task）升档为「需第二人审批」。不改产品码，用的是产品功能。
    await request(app.getHttpServer())
      .put('/api/v1/ai/governance/policy')
      .set(authHeader(adminToken))
      .send({ tools: { create_followup_task: { mode: 'approval' } }, audit: { granularity: 'all' } })
      .expect(200);

    const f = await floors();
    let approvalToken = '';
    const events = await runStream({
      port,
      token,
      message: '帮我为这个客户创建跟进任务',
      onConfirmation: async (confirmation) => {
        // R4 parks the request; the operator does not decide it. Nothing to post here on purpose.
        approvalToken = String(confirmation.token);
        observed['r4.mode'] = confirmation.mode ?? null;
      },
    });
    observed['r4.proposalEvents'] = events.map((e) => e.type);

    const approved = await request(app.getHttpServer())
      .post(`/api/v1/ai/confirmations/${approvalToken}/approve-by`)
      .set(authHeader(adminToken))
      .send({ decision: 'approve' })
      .expect(200);
    observed['r4.approveResponse'] = approved.body;

    const slice = await settle(ds, f, (s) =>
      s.audits.some((a) => a.action === 'tool_call' && a.outcome === 'executed'),
    );
    slices['r4-approved'] = slice;
    readings.push(readingsFor('r4-approved', slice));
    observed['r4.slice'] = summarize(slice);

    // Put the policy back so nothing below (or a re-run) sees a raised tier.
    await request(app.getHttpServer())
      .put('/api/v1/ai/governance/policy')
      .set(authHeader(adminToken))
      .send({ tools: {}, audit: { granularity: 'all' } })
      .expect(200);
  });

  it('⑧ 离线窗口到期 — issued, never decided, swept by the hourly task', async () => {
    // The seventh class measures the confirmation **in flight**; this one measures what is left when
    // the conversation never gets its turn back. Reproduced through the product's own issue point and
    // its own sweep — nothing here writes the row by hand:
    //
    //   1. `ConfirmationStore.create()` — the call `chatStreamImpl` makes before parking on the wait,
    //      now handed the same allow basis the stream got from the gate. It persists `pending` (and
    //      that basis) and then the caller would await. **Nothing else is called**, which is precisely
    //      what a crash inside that wait leaves behind: the `tool_call` audit row (with its
    //      authorization snapshot and outcome) and the turn's own `chat` row are both written *after*
    //      the wait resolves, so neither exists.
    //   2. the in-stream timer fires with nobody deciding — it only resolves the in-memory promise,
    //      it does not touch the DB (confirmation-lifecycle v2).
    //   3. `MaintenanceTasksService.expireStaleConfirmations()` — the hourly cron **itself**, not a
    //      re-enactment of it: it reads the window from the single source, sweeps, and writes one
    //      chained record per expiry from the basis parked in step 1. The window is shortened to a
    //      second, the way the timeout class shortens the in-stream wait; the class does not depend on
    //      its length.
    //
    // 第七类量的是**在途**的确认；这一类量的是对话再也拿不回那一轮之后还剩什么。走的是产品自己的签发点
    // 与自己的清扫，没有一行是手写的：① `ConfirmationStore.create()`（`chatStreamImpl` 停在等待之前
    // 的那次调用，现在连同一份门给的放行依据一起传），落 `pending` 与那份依据；之后**什么都不再调用**
    // —— 这正是崩溃在等待里留下的形状：带授权快照与结局的 `tool_call` 审计行、以及轮次自己的 `chat` 行，
    // 都是在等待解决**之后**才写的；② 对话内定时器到期、无人裁决，它只 resolve 内存 promise、不碰 DB；
    // ③ `MaintenanceTasksService.expireStaleConfirmations()`，即每小时那个 cron **本身**，不是把它的
    // 步骤再演一遍：它从单源读窗口、清扫，并据第 ① 步停下的依据为每次到期写一条带链记录。窗口被缩短到
    // 一秒，与超时类缩短对话内等待同理 —— 这一类不取决于窗口多长。
    const store = app.get(ConfirmationStore);
    const task = app.get(MaintenanceTasksService);
    const settings = app.get(SettingsService);
    await settings.set(SETTING_KEYS.CONFIRMATION_OFFLINE_TTL, 1, 'number');

    const f = await floors();
    const conversationId = 'p019-offline-expired';
    const created = await store.create(
      ownerId,
      'create_followup_task',
      { customerId: 1 },
      1000,
      conversationId,
      undefined,
      undefined,
      JSON.stringify({ allowed: true, tool: 'create_followup_task', riskLevel: 'R3', checks: [] }),
    );
    await new Promise((r) => setTimeout(r, 1200));

    await task.expireStaleConfirmations();
    await settings.set(SETTING_KEYS.CONFIRMATION_OFFLINE_TTL, 86_400, 'number');

    const read = await settle(
      ds,
      f,
      (s) =>
        s.confirmations.some((c) => c.token === created.token && c.status === 'timeout') &&
        s.audits.some((a) => a.conversationId === conversationId),
    );
    // Narrowed to **this** event: the id floor is how the other classes are separated on a shared
    // door, but a `chat` row from the previous class is fire-and-forget and could land after the floor
    // was taken. The conversation id is the event's own name, so using it cannot hide a row this event
    // wrote — it only refuses to charge this class for another event's.
    //
    // 收窄到**这一次**事件：其余各类靠 id 下限在同一扇门上分开，可上一类的 `chat` 行是 fire-and-forget，
    // 可能在下限取到之后才落。会话 id 是这次事件自己的名字，用它不会藏掉本次写的行 —— 只是不把别的
    // 事件的行算到这一类头上。
    const slice: Slice = {
      audits: read.audits.filter((a) => a.conversationId === conversationId),
      confirmations: read.confirmations.filter((c) => c.token === created.token),
      effects: read.effects.filter((e) => e.conversationId === conversationId),
    };
    slices['offline-expired'] = slice;
    readings.push(readingsFor('offline-expired', slice));
    observed['offlineExpired'] = {
      ...summarize(slice),
      token: created.token,
      auditRowsForThisEvent: slice.audits.length,
      // What the sweep wrote, as opposed to what the door asked for: the record's own outcome word and
      // whether the basis survived the 24 h gap. Recorded here, asserted in ⑩.
      //
      // 清扫**写了什么**，与门当初问了什么，是两件事：记录自己的结局词，以及依据有没有熬过那 24 小时。
      // 这里只记录，断言在 ⑩。
      recordOutcome: slice.audits.map((a) => a.outcome ?? null),
      recordHasBasis: slice.audits.map((a) => Boolean(a.authorization)),
    };
  });

  it('⑨ 读数 — the numbers, by door and by event class', () => {
    const pad = (s: string, n: number) => s + ' '.repeat(Math.max(0, n - s.length));
    const lines = [
      '',
      '=== P0-19 ② readings — by door, by event class ===',
      `${pad('door', 6)} ${pad('class', 14)} ${pad('AR (structured-only)', 24)} ${pad('LC (present/required)', 24)} ${pad('uncovered', 40)} coverage`,
      '-'.repeat(120),
      ...readings.map(
        (r) =>
          `${pad(ENTRY_OF[r.klass], 6)} ${pad(r.klass, 14)} ${pad(`${r.ar.numerator}/${r.ar.denominator}`, 24)} ${pad(`${r.lc.present}/${r.lc.required}`, 24)} ${pad(r.lc.missing.join(',') || '-', 40)} ${r.coverage.status}`,
      ),
      '',
      'per-question (AR): ' +
        JSON.stringify(readings.map((r) => ({ door: ENTRY_OF[r.klass], class: r.klass, ...r.ar.detail }))),
      'per-stage (LC): ' +
        JSON.stringify(readings.map((r) => ({ door: ENTRY_OF[r.klass], class: r.klass, ...r.lc.detail }))),
      '',
      ...readings
        .filter((r) => r.coverage.status === 'uncovered')
        .map((r) => `NOT COVERED — ${r.klass}: ${r.coverage.reason}`),
      '',
      `MACHINE ${JSON.stringify({ readings, observed })}`,
      '',
    ];
    console.log(lines.join('\n'));
    expect(readings).toHaveLength(8);
  });

  /**
   * Reverse proof: the counters must move when the column they claim to read goes away.
   *
   * A reading that cannot fall is not a reading — it is a constant that happens to look like one.
   * These two mutations are applied to in-memory copies of the slices just measured; nothing in the
   * database is touched.
   *
   * 反向可证：所读的那一列没了，计数必须跟着掉。**掉不下来的读数不是读数**，只是长得像数字的常数。
   * 两处改动都施加在刚测出来的切片的内存副本上，不碰数据库。
   */
  it('⑩ 反向可证 — 抹掉一列，读数必须掉；补上缺失的列，读数必须回来', () => {
    const success = slices.success!;

    // (a) Drop `outcome` from the tool row: "what came of it" and the `outcome` stage must both fall.
    const withoutOutcome: Slice = {
      ...success,
      audits: success.audits.map((a) => (a.action === 'tool_call' ? { ...a, outcome: null } : a)),
    };
    const afterDrop = readingsFor('success', withoutOutcome);
    expect(afterDrop.ar.numerator).toBe(5); // 6 → 5
    // Two stages fall, not one: `execution` is reachable only through `outcome` as well, because
    // `ai_confirmation_requests.executed_at` stays null on this path even though the tool did run.
    // That coupling is a finding of its own, and this assertion pins it.
    //
    // 掉的是**两个**阶段，不是一个：`execution` 也只能从 `outcome` 读到 —— 这条路上
    // `ai_confirmation_requests.executed_at` 一直是 null，尽管工具确实执行了。这一耦合本身是一条读数。
    expect(afterDrop.lc.present).toBe(7); // 9 → 7

    // (b) Record a decider on the confirmation row: "who approved" must come back.
    const withoutConfirmation = { ...slices.timeout!, confirmations: [] };
    const timeoutNoConfirmation = readingsFor('timeout', withoutConfirmation);
    // Pinned as "one less than the real reading", not as a literal: the class's total moves whenever
    // a gap is closed (2026-10-28 closed `policy-decision`), and what this proof has to show is
    // **which** stage the mutation removes, not what today's total happens to be.
    //
    // 钉「比真实读数少一阶」，不钉字面总数：这一类的总数会随缺口被补上而变（2026-10-28 补上了
    // `policy-decision`），而这条证明要说明的是**掉的是哪一阶**，不是某个时刻的总数。
    expect(timeoutNoConfirmation.lc.present).toBe(readingsFor('timeout', slices.timeout!).lc.present - 1);
    expect(timeoutNoConfirmation.lc.detail['confirmation-asked']).toBe(false);

    // (c) Blank the decider: "who approved" must fall. Since 2026-10-30 the predicate reads
    // `approver_id ?? operator_id`, so removing **both** is what makes it unanswerable — setting
    // `approver_id` alone no longer moves this reading, because the operator already names the
    // decider. Asserting the fall keeps the widened predicate falsifiable instead of always-true.
    //
    // (c) 抹掉裁决人：「谁批准」必须掉。2026-10-30 起谓词读 `approver_id ?? operator_id`，所以要使它
    // 答不出，得把**两个都**抹掉 —— 只设 `approver_id` 已经不移动这一读了，因为操作人本就点着裁决人。
    // 断言它会掉，是为了让放宽后的谓词仍然可证伪，而不是恒真。
    expect(readingsFor('success', success).ar.detail['who-approved']).toBe(true);
    const withoutDecider: Slice = {
      ...success,
      confirmations: success.confirmations.map((c) => ({ ...c, approverId: undefined, operatorId: '' })),
    };
    expect(readingsFor('success', withoutDecider).ar.detail['who-approved']).toBe(false);

    // (d) The status test: a row that ended `timeout` is **not** an approval even when it carries a
    // decider — `expireStale` writes `decided_at` on it. Without this clause the reading would call
    // an expired hold "approved", which is the one way the widened predicate could lie.
    //
    // (d) 状态判断：收场为 `timeout` 的行**不是**批准，即使它带着裁决人 —— `expireStale` 会给它写
    // `decided_at`。没有这一条，读数会把一个到期的等待读成「已批准」，那正是放宽后的谓词唯一会撒谎
    // 的方式。
    const timeout = slices.timeout!;
    const timedOutWithDecider: Slice = {
      ...timeout,
      confirmations: timeout.confirmations.map((c) => ({ ...c, approverId: '91001' })),
    };
    expect(readingsFor('timeout', timeout).ar.detail['who-approved']).toBe(false);
    expect(readingsFor('timeout', timedOutWithDecider).ar.detail['who-approved']).toBe(false);

    // (e) The second-person question is the one that **must** fall when `approver_id` alone goes away,
    // and this is exactly the case widening `who-approved` made invisible: `who-approved` still
    // answers true through the operator, so only `who-approved-second` reports the missing credential.
    //
    // (e) 第二人那一问，正是在 `approver_id` 单独消失时**必须**掉的那一格 —— 而这恰恰是放宽
    // `who-approved` 之后看不见的那种情况：`who-approved` 由操作人顶着仍答 true，只有
    // `who-approved-second` 报出凭据没了。
    const r4 = slices['r4-approved']!;
    expect(readingsFor('r4-approved', r4).ar.detail['who-approved-second']).toBe(true);
    const r4NoApprover: Slice = {
      ...r4,
      confirmations: r4.confirmations.map((c) => ({ ...c, approverId: undefined })),
    };
    const r4NoApproverReading = readingsFor('r4-approved', r4NoApprover);
    expect(r4NoApproverReading.ar.detail['who-approved-second']).toBe(false);
    expect(r4NoApproverReading.ar.detail['who-approved']).toBe(true); // the operator still names a decider
    expect(r4NoApproverReading.ar.numerator).toBe(readingsFor('r4-approved', r4).ar.numerator - 1);

    // (f) The R4 door's arguments are read from the audit row's own column, which that door's
    // executor started writing on 2026-11-01; blanking that column must fall back to the confirmation
    // row's `args` instead of losing the answer, because the confirmation row still writes them. The
    // two-way pin is what separates "the reading moved to a better source" from "a source stopped
    // being written" — the second is the failure this instrument exists for.
    //
    // (f) R4 这扇门的参数读自审计行自己的列（该门的执行器自 2026-11-01 起写它）；把这列抹掉，答案必须
    // 回落到确认行的 `args`，而不是变得答不出 —— 确认行仍在写它们。这条双向钉住，正是「读数换到了更好的
    // 来源」与「某个来源不再被写」之间的分界 —— 后者才是本仪器存在的理由。
    expect(readingsFor('r4-approved', r4).ar.evidence['what']).toBe(
      'ai_audit_logs.tool + ai_audit_logs.tool_args',
    );
    const r4WithoutArgsColumn: Slice = {
      ...r4,
      audits: r4.audits.map((a) => (a.action === 'tool_call' ? { ...a, toolArgs: undefined } : a)),
    };
    expect(readingsFor('r4-approved', r4WithoutArgsColumn).ar.evidence['what']).toBe(
      'ai_audit_logs.tool + ai_confirmation_requests.args',
    );

    // (f2) Take the confirmation column away as well: the arguments are then named only by the effect
    // row's hash, and the label must move there. Emptying a source while the label stayed on it would
    // claim arguments that are no longer in that column.
    //
    // （f2）再把确认行那一列也拿走：此时参数只剩副作用行的哈希点名，标签必须移动过去。抹掉一个来源、
    // 标签却还停在原地，等于声称那里还有已经不存在的参数。
    const r4WithoutAnyArgs: Slice = {
      ...r4WithoutArgsColumn,
      confirmations: r4.confirmations.map((c) => ({ ...c, args: '' })),
    };
    expect(readingsFor('r4-approved', r4WithoutAnyArgs).ar.evidence['what']).toBe(
      'ai_audit_logs.tool + ai_tool_side_effects.args_hash',
    );

    // (f3) A sealed payload the instrument never opened is evidence that was written and not read.
    // Counting it as absent would let the answer slide to the hash while the real arguments sit in the
    // same row — the mismatched-source failure this fix closes. The old read path is pinned as an
    // error, so reverting to a raw column read goes red here instead of drifting silently.
    //
    // （f3）仪器没打开的密文，是「写了却没读」的证据。当成缺失，答案就会在真参数还在同一行的情况下
    // 滑到哈希上 —— 正是这次修掉的「读数来源对不上」。旧的读取路径在这里被钉成一个错误：退回直接读
    // 原始列，这一格就红，而不是静默漂移。
    const r4UnopenedSealed: Slice = {
      ...r4,
      confirmations: r4.confirmations.map((c) => ({ ...c, args: `${SEALED_ARGS_PREFIX}never-opened` })),
    };
    expect(() => readingsFor('r4-approved', r4UnopenedSealed)).toThrow(/sealed at rest and were not opened/);

    // (g) The timeout class's `policy-decision` is not an inference: it is the audit row's
    // `authorization` column, and the chat path writes the allow snapshot on the **unconfirmed**
    // branch too — a timeout is "allowed to reach a person's desk, then nobody decided"
    // (`ai.service.ts`, the `result.success || pendingApproval || unconfirmed` condition). The
    // snapshot comes from the `authz` captured when the call started rather than being re-evaluated
    // at expiry, so it is the decision-time basis, not today's policy. Blanking it must make the
    // stage disappear and the class name it as missing; a class that stayed covered after the column
    // went away would be reporting a stage it cannot point at.
    //
    // (g) 超时那一类的 `policy-decision` 不是推断：它就是审计行的 `authorization` 列，而对话路径在
    // **未执行**那一支也写放行快照 —— 超时是「允许它走到人面前、然后无人裁决」
    // （`ai.service.ts` 里 `result.success || pendingApproval || unconfirmed` 那个条件）。快照取自
    // 调用开始时的 `authz`，不是到期时重算，所以它是**决策时点**的依据，不是今天的策略。把它抹掉，
    // 该阶段必须消失、该类必须把它列为缺项；抹掉之后仍然「已覆盖」的类，等于在报一个自己指不出来的阶段。
    const timeoutWithoutAuthz: Slice = {
      ...timeout,
      audits: timeout.audits.map((a) => (a.action === 'tool_call' ? { ...a, authorization: undefined } : a)),
    };
    const afterDropAuthz = readingsFor('timeout', timeoutWithoutAuthz);
    expect(readingsFor('timeout', timeout).lc.detail['policy-decision']).toBe(true);
    expect(afterDropAuthz.lc.detail['policy-decision']).toBe(false);
    expect(afterDropAuthz.lc.missing).toContain('policy-decision');
    expect(afterDropAuthz.lc.present).toBe(readingsFor('timeout', timeout).lc.present - 1);
    // (h) The offline-expiry class used to be pinned `uncovered`; since the sweep writes a record it is
    // `measured`, and that has to be shown to mean something rather than a label that flipped with the
    // code. Two mutations say so: taking the whole record away must cost three answers, and blanking
    // only the basis must cost exactly one. If either held still, the numbers would be a constant that
    // happens to look like a reading — the thing this instrument exists to refuse.
    //
    // (h) 离线到期这一类原先钉为 `uncovered`；清扫开始写记录之后它是 `measured`，而这必须能被证明是有
    // 意义的，而不是一个跟着代码翻过来的标签。两处改动说明这件事：整条记录拿走，要掉三个答案；只抹依据，
    // 要恰好掉一个。若两处之一纹丝不动，那这些数就是长得像读数的常数 —— 正是本仪器拒绝接受的东西。
    const offline = slices['offline-expired']!;
    const offlineReading = readingsFor('offline-expired', offline);
    expect(offlineReading.coverage.status).toBe('measured');
    expect(offlineReading.ar.detail.who).toBe(true);
    expect(offlineReading.ar.detail.what).toBe(true);
    expect(offlineReading.ar.detail['why-allowed']).toBe(true); // the basis parked at issue time
    expect(offlineReading.ar.detail.result).toBe(true); // the record's own `timeout`
    expect(offlineReading.ar.detail['how-proved']).toBe(true); // the record is chained
    // An answer, not a gap: nobody decided. — 这是答案，不是缺口：没人裁决。
    expect(offlineReading.ar.detail['who-approved']).toBe(false);
    // `turn` is the one stage still missing, and it is honest: the turn's own row is written at the end
    // of the turn, which this event never reached. — `turn` 是仍缺的那一阶，且如实：轮次自己的行在轮次
    // 末尾才写，而这一次没走到末尾。
    expect(offlineReading.lc.missing).toEqual(['turn']);
    // The sweep writes `decided_at`; that is not a person deciding. Pinned here because this is the only
    // driven class where the two differ — everywhere else a non-pending row got there by someone's
    // decision. — 清扫会写 `decided_at`，那不是有人裁决。钉在这里，因为在仪器驱动的类里只有这一类的
    // 两者不同：别处一行「非 pending」都是某个人裁决出来的。
    expect(offlineReading.lc.detail['human-decision']).toBe(false);

    // The reverse: take the record away and the three answers must go with it. Removing the whole row
    // costs `why-allowed`, `result` and `how-proved`; blanking only the basis costs `why-allowed` alone
    // — which is what separates "the basis is on the record" from "the record happens to exist".
    //
    // 反向：拿走那条记录，三个答案必须跟着消失。整行拿掉，`why-allowed`、`result`、`how-proved` 一起掉；
    // 只抹依据，只有 `why-allowed` 掉 —— 这正是「依据在记录上」与「记录恰好存在」的分界。
    const withoutRecord = readingsFor('offline-expired', { ...offline, audits: [] });
    expect(withoutRecord.ar.detail['why-allowed']).toBe(false);
    expect(withoutRecord.ar.detail.result).toBe(false);
    expect(withoutRecord.ar.detail['how-proved']).toBe(false);
    expect(withoutRecord.ar.detail.who).toBe(true); // still answered, by the confirmation row
    expect(withoutRecord.ar.numerator).toBe(offlineReading.ar.numerator - 3);
    expect(withoutRecord.lc.present).toBe(offlineReading.lc.present - 2); // policy-decision + outcome

    const withoutBasis = readingsFor('offline-expired', {
      ...offline,
      audits: offline.audits.map((a) => ({ ...a, authorization: undefined }) as AiAuditLog),
    });
    expect(withoutBasis.ar.detail['why-allowed']).toBe(false);
    expect(withoutBasis.ar.detail.result).toBe(true);
    expect(withoutBasis.ar.detail['how-proved']).toBe(true);
    expect(withoutBasis.ar.numerator).toBe(offlineReading.ar.numerator - 1);
  });
});

function summarize(slice: Slice) {
  return {
    auditRows: slice.audits.map((a) => ({
      id: a.id,
      action: a.action,
      userId: a.userId,
      username: a.username ?? null,
      tool: a.tool ?? null,
      outcome: a.outcome ?? null,
      isError: a.isError,
      hasAuthorization: Boolean(a.authorization),
      hasHash: Boolean(a.hash),
      hasUsername: Boolean(a.username),
    })),
    confirmations: slice.confirmations.map((c) => ({
      id: c.id,
      tool: c.toolName,
      status: c.status,
      riskLevel: c.riskLevel,
      approverId: c.approverId ?? null,
      decidedAt: c.decidedAt ?? null,
      executedAt: c.executedAt ?? null,
    })),
    effects: slice.effects.map((e) => ({
      id: e.id,
      tool: e.toolName,
      resultType: e.resultType,
      resultId: e.resultId,
      revokeClass: e.revokeClass ?? null,
      revokeStatus: e.revokeStatus ?? null,
      hasSnapshot: Boolean(e.beforeSnapshot || e.afterSnapshot),
    })),
  };
}
