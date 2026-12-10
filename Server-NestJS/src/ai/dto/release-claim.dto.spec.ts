// SPDX-License-Identifier: Apache-2.0

import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { ReleaseClaimDto } from './release-claim.dto';

// Same options as the global pipe in app.module (whitelist + forbidNonWhitelisted + transform).
// 与 app.module 全局管道一致（whitelist + forbidNonWhitelisted + transform）。
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: false },
});

const view = { decisionState: 'open', lastLookupId: null };

async function validate(body: Record<string, unknown>): Promise<ReleaseClaimDto> {
  return (await pipe.transform(body, { metatype: ReleaseClaimDto, type: 'body' })) as ReleaseClaimDto;
}

/** The text the client sees: `AllExceptionsFilter` joins the class-validator array with `; `. */
async function rejectionMessage(body: Record<string, unknown>): Promise<string> {
  try {
    await validate(body);
  } catch (error) {
    const response = (error as { getResponse: () => unknown }).getResponse() as {
      message: string | string[];
    };
    return Array.isArray(response.message) ? response.message.join('; ') : response.message;
  }
  throw new Error('expected validation to fail');
}

describe('ReleaseClaimDto — F-67 / F-66 ①：理由必须点名证据', () => {
  it('「queue pressure」被拒，且 400 文案点名缺的是哪几类证据', async () => {
    const message = await rejectionMessage({ note: 'queue pressure', view });

    // 缺的证据种类要在文案里，而不只是「太短 / 不合法」。
    expect(message).toContain('证据');
    expect(message).toContain('target/lookup/status/receipt/history/log');
    expect(message).toContain('维持未知');
    expect(message).toContain('queue pressure');
  });

  it('纯长度凑数与「清队列」式理由同样被拒', async () => {
    for (const note of [
      'xxxxxxxxxxxxxxxx',
      '1234567890',
      'the queue is long',
      'just in case the queue grows',
      'release it now please',
      'it is old enough',
    ]) {
      await expect(validate({ note, view })).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('点名目标查询的理由通过', async () => {
    for (const note of [
      'target has no record for this request',
      'checked the target, no matching record (lookup #41)',
      'GET /api/v1/todos/42 returned 404, leaving unknown',
      '历史查询显示没有对应记录，释放',
      '核实过目标状态：不存在该写入',
    ]) {
      await expect(validate({ note, view })).resolves.toBeInstanceOf(ReleaseClaimDto);
    }
  });

  it('点名具名的人（@某人）通过', async () => {
    await expect(
      validate({ note: 'asked @ops-alice, she confirmed the write never landed', view }),
    ).resolves.toBeInstanceOf(ReleaseClaimDto);
  });

  it('明确「维持未知」的决定通过', async () => {
    for (const note of [
      'could not query the target; leave it open as unknown',
      '无法查询目标，维持未知，不裁决这次写',
    ]) {
      await expect(validate({ note, view })).resolves.toBeInstanceOf(ReleaseClaimDto);
    }
  });

  it('R-4 既有的屏幕/视图措辞不被误伤', async () => {
    // 这几个是既有 e2e 里真正提交过的释放理由（`视图只给了一半` 只有 7 字，本来就过不了长度下限，
    // 那条用例断言的是视图缺字段的 400，与理由无关）。
    for (const note of [
      '按屏幕上看到的在途行释放（视图已过期）',
      '第一次提交用的是过期视图',
      '刷新之后用新的视图再次提交',
      '没有带视图的释放请求',
    ]) {
      await expect(validate({ note, view })).resolves.toBeInstanceOf(ReleaseClaimDto);
    }
  });

  it('词界：`reviewer` 不算 `view`，`targeted` 算 `target`', async () => {
    await expect(validate({ note: 'a reviewer looked at it once', view })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(validate({ note: 'targeted lookup returned nothing', view })).resolves.toBeInstanceOf(
      ReleaseClaimDto,
    );
  });

  it('evidenceRef 不能替代 note 里的证据点名（本项校验的是理由本身）', async () => {
    await expect(
      validate({ note: 'queue pressure', evidenceRef: 'TICKET-42', view }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('边界长度与空值仍按原规则', async () => {
    // 8 字符（MinLength 下界）且点名证据 ⇒ 通过；501 字符 ⇒ 被 MaxLength 拒；空串 ⇒ 被拒。
    await expect(validate({ note: 'log ok!!', view })).resolves.toBeInstanceOf(ReleaseClaimDto);
    await expect(validate({ note: `target ${'x'.repeat(493)}`, view })).resolves.toBeInstanceOf(
      ReleaseClaimDto,
    );
    await expect(validate({ note: `target ${'x'.repeat(494)}`, view })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(validate({ note: '', view })).rejects.toBeInstanceOf(BadRequestException);
    await expect(validate({ note: 'queue!!', view })).rejects.toBeInstanceOf(BadRequestException);
  });
});
