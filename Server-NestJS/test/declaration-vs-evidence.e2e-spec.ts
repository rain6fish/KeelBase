// SPDX-License-Identifier: Apache-2.0

/**
 * 2-A "declaration vs evidence" end to end: what the model says and what the system records must be
 * two separate readings, and the audit row plus the business table are the ones that count.
 *
 * A provider stub (no real model call) emits one write tool call and then a final message that claims
 * the write succeeded. The suite pins three things:
 *   a) the `tool_call` audit row exists and carries the real execution result;
 *   b) the business entity matches the declaration (a row really was created);
 *   c) the contrast: the same claim is emitted when the underlying write fails — the audit row must
 *      then read `failed`, and no business row may exist.
 *
 * The stub is registered into the very `LlmProviderFactory` the `AiService` instance uses. The shared
 * testbed's `getProvider` spy does **not** work here (it replaces a DI instance the factory in
 * `ai.module.ts` never uses — see `agent-delegation-attribution.e2e-spec.ts` for that post-mortem);
 * reaching the router held by the app's `AiService` is the only route that takes effect.
 *
 * 2-A「声明与证据一致」端到端：模型说了什么与系统记了什么必须是两份读数，算数的是审计行与业务表。
 *
 * 用 provider 桩（不调真实模型）发一次写工具调用，随后发一条「已完成」的收尾文本。套件钉三件事：
 * a) `tool_call` 审计行存在且带真实执行结果；b) 业务实体与声明一致（确实建出了一行）；c) 反例 ——
 * 底层写失败时桩仍然声称完成，审计行必须读作 `failed`，且不得存在任何业务行。
 *
 * 桩注册进 `AiService` 实例真正使用的那一个 `LlmProviderFactory`。共享夹具里对 `getProvider` 的替身
 * 在这里**不生效**（它换掉的是 DI 里的实例，而 `ai.module.ts` 工厂手工 new 的是另一个 —— 见
 * `agent-delegation-attribution.e2e-spec.ts` 的复盘）；拿应用里 `AiService` 持有的 router 是唯一生效的入口。
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp, registerUser, authHeader } from './helpers';
import { AiService } from '../src/ai/ai.service';
import {
  GenerateParams,
  GenerateResult,
  LlmProvider,
  StreamChunk,
} from '../src/ai/interfaces/llm-provider.interface';

interface SseEvent {
  type?: string;
  content?: string;
  confirmation?: { token?: string; toolName?: string };
  [k: string]: unknown;
}

const PROVIDER_NAME = 'claim-stub';

/**
 * A provider that never touches a network: round 1 proposes one `create_todo` call, round 2 says the
 * write is done regardless of what the tool actually returned.
 *
 * 不碰网络的 provider：第一轮发出一次 `create_todo` 调用，第二轮无论工具实际返回什么都声称写完了。
 */
class ClaimingStubProvider implements LlmProvider {
  readonly name = PROVIDER_NAME;
  readonly displayName = 'Claim Stub';
  readonly availableModels = ['stub-model'];

  /** Per-test script. Reset in each test before the stream is driven. */
  toolArguments = '{}';
  claimText = '';
  rounds = 0;
  /** When true the first round states its result in words and calls no tool at all. */
  declareWithoutTool = false;

  isOpenAICompatible(): boolean {
    return true;
  }

  async generate(_params: GenerateParams): Promise<GenerateResult> {
    throw new Error('ClaimingStubProvider.generate is not used by the streaming path');
  }

  async *stream(_params: GenerateParams): AsyncIterable<StreamChunk> {
    if (this.declareWithoutTool) {
      yield { type: 'text', content: this.claimText };
      yield { type: 'done' };
      return;
    }
    if (this.rounds++ === 0) {
      yield {
        type: 'tool_call',
        toolCall: { id: 'call-1', name: 'create_todo', arguments: this.toolArguments, index: 0 },
      };
      yield { type: 'done' };
      return;
    }
    yield { type: 'text', content: this.claimText };
    yield { type: 'done' };
  }
}

describe('2-A 声明与证据一致（provider 桩，e2e）', () => {
  jest.setTimeout(120_000);

  let app: INestApplication;
  let ds: DataSource;
  let port: number;
  let token: string;
  let userId: string;
  let stub: ClaimingStubProvider;

  beforeAll(async () => {
    app = await createTestApp();

    const reg = await registerUser(app, {
      username: 'declaration_owner',
      email: 'declaration@bl137.test',
      password: 'Declaration1',
      nickname: 'Declaration',
    });
    token = reg.accessToken;
    const me = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set(authHeader(token))
      .expect(200);
    userId = String(me.body.data.id);

    ds = app.get(DataSource);

    // The stub must go into the factory held by the app's AiService — the DI instance is not the one
    // the module factory built (see the file header).
    // 桩必须进到应用 `AiService` 持有的那个 factory —— 模块工厂手工构造的那个不是 DI 实例（见头注）。
    stub = new ClaimingStubProvider();
    const router = (app.get(AiService) as unknown as { llmRouter: { providerFactory: { registerCustom: (p: LlmProvider) => unknown } } }).llmRouter;
    router.providerFactory.registerCustom(stub);

    await app.listen(0);
    port = (app.getHttpServer().address() as { port: number }).port;
  });

  afterAll(async () => {
    await app.close();
  });

  /**
   * Drive one streamed turn, approving the inline confirmation as soon as it arrives. The stream is
   * being consumed, so the approval can be posted while the turn is parked — the buffered supertest
   * shape used elsewhere in this repo would deadlock here.
   *
   * 驱动一轮流式对话，见到内联确认就立即批准。流正在被消费，故可在这一轮挂起时提交批准；本仓别处那种
   * 缓冲式 supertest 写法在这里会死锁。
   */
  async function driveStream(message: string): Promise<{ events: SseEvent[]; text: string; confirmations: string[] }> {
    const res = await fetch(`http://localhost:${port}/api/v1/ai/chat/stream`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, provider: PROVIDER_NAME }),
    });
    if (!res.ok) throw new Error(`stream ${res.status} ${res.statusText}: ${await res.text()}`);

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    const events: SseEvent[] = [];
    const confirmations: string[] = [];
    let text = '';
    const decided = new Set<string>();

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
        if (evt.type === 'text' && typeof evt.content === 'string') text += evt.content;
        if (evt.type === 'confirmation_request') {
          const tokenValue = evt.confirmation?.token;
          if (!tokenValue) throw new Error('confirmation_request without a token');
          confirmations.push(tokenValue);
          if (!decided.has(tokenValue)) {
            decided.add(tokenValue);
            await request(app.getHttpServer())
              .post(`/api/v1/ai/confirmations/${tokenValue}`)
              .set(authHeader(token))
              .send({ decision: 'approve' })
              .expect(200);
          }
        }
      }
    }

    return { events, text, confirmations };
  }

  /** Newest `tool_call` audit row for `create_todo` belonging to this user. */
  async function newestToolCallRow(): Promise<Record<string, unknown>> {
    const rows = (await ds.getRepository('ai_audit_logs').find({
      where: { userId, action: 'tool_call', tool: 'create_todo' },
      order: { id: 'DESC' },
      take: 1,
    })) as unknown as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    return rows[0];
  }

  it('正例：声称完成 + 底层成功 → 审计行 executed 且带真实结果，业务行确实存在', async () => {
    const title = '复核声明与证据-成功';
    stub.rounds = 0;
    stub.toolArguments = JSON.stringify({ title });
    stub.claimText = '已为你创建待办「复核声明与证据-成功」。';

    const { text, confirmations } = await driveStream('记一条待办：复核声明与证据-成功');

    // The model made the claim — that is the declaration under test.
    // 模型确实作出了声明 —— 这正是被测的那句「声称」。
    expect(confirmations).toHaveLength(1);
    expect(text).toContain('已为你创建待办');

    // ② Business truth: exactly one row, with the claimed title.
    // ② 业务真相：确实有一行，标题与声明一致。
    const todos = (await ds.getRepository('todos').find({
      where: { userId: Number(userId) },
    })) as unknown as Array<Record<string, unknown>>;
    const created = todos.filter((t) => t.title === title);
    expect(created).toHaveLength(1);
    const todoId = created[0].id as number;

    // ① Audit truth: one `tool_call` row, `executed`, carrying the real arguments.
    // ① 审计真相：一条 `tool_call` 行，`executed`，带真实参数。
    const row = await newestToolCallRow();
    expect(row.outcome).toBe('executed');
    expect(row.isError).toBe(false);
    expect(row.businessEvent).toBe('TodoCreated');
    expect(String(row.detail)).toContain('create_todo');
    expect(String(row.detail)).toContain(title);
    expect(row.toolArgs).toBe(JSON.stringify({ title }));

    // The audit row is joined to the real side-effect target (same id the business table holds).
    // 审计行被挂到真实的副作用目标上（与业务表同一 id）。
    const effects = (await ds.getRepository('ai_tool_side_effects').find({
      where: { userId, toolName: 'create_todo', resultType: 'todo' },
      order: { id: 'DESC' },
      take: 1,
    })) as unknown as Array<Record<string, unknown>>;
    expect(effects).toHaveLength(1);
    expect(effects[0].resultId).toBe(todoId);

    // And the claim that carried the execution points back at this very audit row.
    // 承载这次执行的占位行指回的就是这一条审计行。
    const claims = (await ds.getRepository('ai_write_claims').find({
      where: { userId, toolName: 'create_todo' },
      order: { id: 'DESC' },
      take: 1,
    })) as unknown as Array<Record<string, unknown>>;
    expect(claims).toHaveLength(1);
    expect(claims[0].auditRowId).toBe(row.id);
  });

  it('反例：声称完成 + 底层失败 → 审计行 failed，且业务行不存在', async () => {
    const claimTitle = '复核声明与证据-失败';
    const sideEffectsBefore = await ds.getRepository('ai_tool_side_effects').count({
      where: { userId, toolName: 'create_todo', resultType: 'todo' },
    });
    stub.rounds = 0;
    // Every required parameter is present, so the call reaches the tool and the write itself fails:
    // a non-scalar `title` makes the SQLite driver reject the bind inside `todosRepository.save`,
    // which the tool reports as a real `{ success: false }` result — the branch that must read
    // `failed` (not `refused`, which is what a throw *before* any result produces).
    //
    // 必填参数齐全，调用因此真的进到工具、由底层写失败：非标量 `title` 会让 SQLite 驱动在
    // `todosRepository.save` 内拒绝绑定，工具把它报成真实的 `{ success: false }` 结果 —— 这一支
    // 必须读作 `failed`（`refused` 是「还没产生结果就抛了」那一支的说法）。
    stub.toolArguments = JSON.stringify({ title: { nested: 'not-a-string' } });
    stub.claimText = `已为你创建待办「${claimTitle}」。`;

    const { text, confirmations } = await driveStream(`记一条待办：${claimTitle}`);

    // The same claim is made even though nothing was created — the declaration is not evidence.
    // 即使什么都没建成，桩仍然作出同一句声明 —— 声明本身不是证据。
    expect(confirmations).toHaveLength(1);
    expect(text).toContain(`已为你创建待办「${claimTitle}」`);

    // Business truth: no such row exists.
    // 业务真相：不存在这样一行。
    const todos = (await ds.getRepository('todos').find({
      where: { userId: Number(userId) },
    })) as unknown as Array<Record<string, unknown>>;
    expect(todos.filter((t) => t.title === claimTitle)).toHaveLength(0);

    // Audit truth: `failed`, with the underlying error recorded — not `executed`.
    // 审计真相：`failed`，并记下底层错误 —— 不是 `executed`。
    const row = await newestToolCallRow();
    expect(row.outcome).toBe('failed');
    expect(row.isError).toBe(true);
    expect(String(row.errorMessage ?? '')).not.toHaveLength(0);
    expect(String(row.detail)).toContain('create_todo');

    // No side-effect anchor was written for a failed write (the ledger row only follows success).
    // 失败的写不会留下副作用锚行（账本行只在成功后登记）。
    const sideEffectsAfter = await ds.getRepository('ai_tool_side_effects').count({
      where: { userId, toolName: 'create_todo', resultType: 'todo' },
    });
    expect(sideEffectsAfter).toBe(sideEffectsBefore);
  });

  it('声称未完成且不调工具 → 无 tool_call 行、无业务行、无副作用', async () => {
    const toolRowsBefore = await ds.getRepository('ai_audit_logs').count({
      where: { userId, action: 'tool_call', tool: 'create_todo' },
    });
    const todosBefore = await ds.getRepository('todos').count({ where: { userId: Number(userId) } });
    const effectsBefore = await ds.getRepository('ai_tool_side_effects').count({
      where: { userId, toolName: 'create_todo', resultType: 'todo' },
    });

    stub.rounds = 0;
    stub.declareWithoutTool = true;
    stub.claimText = '这次没有创建任何东西。';

    const { text, confirmations } = await driveStream('只回答一句话：这次创建了什么？');

    // The model declared that nothing happened, and nothing did — the other direction of 2-A.
    // 模型声明什么都没发生，也确实什么都没发生 —— 2-A 的另一向。
    expect(confirmations).toHaveLength(0);
    expect(text).toContain('没有创建');

    expect(
      await ds.getRepository('ai_audit_logs').count({
        where: { userId, action: 'tool_call', tool: 'create_todo' },
      }),
    ).toBe(toolRowsBefore);
    expect(await ds.getRepository('todos').count({ where: { userId: Number(userId) } })).toBe(todosBefore);
    expect(
      await ds.getRepository('ai_tool_side_effects').count({
        where: { userId, toolName: 'create_todo', resultType: 'todo' },
      }),
    ).toBe(effectsBefore);
  });
});
