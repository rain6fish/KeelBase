// SPDX-License-Identifier: Apache-2.0

import { registerDecorator, ValidationOptions } from 'class-validator';

/**
 * F-67 / F-66 ①: a release reason must name the evidence it rests on.
 *
 * A length rule alone cannot tell a reason from a shrug: `queue pressure` is 14 characters and
 * clears the 8–500 bound. The check here is deliberately lexical, because the note is free text:
 * it requires at least one *marker* of evidence — something the operator consulted (target /
 * lookup / status / receipt / history / log / screen / view / record), a concrete reference (a row
 * or ticket id, a URL, an HTTP call, an `@name`), or an explicit decision to leave the hold open.
 * It does not judge whether the stated evidence is true; it refuses a note that names no evidence
 * at all, and the 400 message says which kinds are missing. The three kinds are the ones the
 * review asked for: a named person, a target check, or an explicit decision to leave it open.
 *
 * F-67 / F-66 ①：释放理由必须点名它所依据的证据。
 *
 * 只校验长度分不出「理由」与「耸肩」：「queue pressure」14 个字符，照样越过 8–500 的边界。这里的判据
 * 是**词法**的，因为理由本身就是自由文本：至少命中一个证据**标记** —— 查过的东西（target / lookup /
 * status / receipt / history / log / screen / view / record 等）、可核对的引用（行号或工单号、URL、
 * 一次 HTTP 调用、`@某人`），或明确「维持未知」的决定。它不判断这些证据是否属实，只拒绝一个证据都
 * 不点名的理由，并在 400 里说明缺的是哪几类。取值对应最初评审提出的三类：具名的人、目标查询、明确
 * 「暂不裁决」。
 */
const EVIDENCE_MARKERS: readonly RegExp[] = [
  // What was consulted. Left word boundary only, so suffixes (`checked`, `logging`, `targeted`)
  // still count while `review` does not match `view`.
  // 查过的东西。只留左词界，使 `checked` / `logging` / `targeted` 也算，而 `review` 不会命中 `view`。
  /\b(?:target|lookup|status|receipt|histori|audit|trace|log|ticket|record|response|reply|probe|quer|check|screen|view|evidence|source|ledger|verif|attest)/i,
  // 中文同类词：查过的东西，以及「当时看到什么」。
  /(?:目标|查询|核对|核实|复查|查验|状态|回执|历史|日志|审计|追踪|工单|问题单|编号|记录|响应|回复|来源|屏幕|视图|读数|证据|账本)/,
  // A concrete reference: a row/ticket id, a URL, an HTTP call, or an @mention (a named person).
  // 可核对的引用：行号或工单号、URL、一次 HTTP 调用，或 `@某人`（具名的人）。
  /#[0-9]+/,
  /\b[A-Z][A-Z0-9]*-\d+\b/,
  /https?:\/\/\S+/i,
  /\b(?:GET|POST|PUT|PATCH|DELETE)\s+\/\S*/,
  /@[A-Za-z0-9_.-]{2,}/,
  // An explicit decision to leave the hold open instead of judging the write.
  // 明确「维持未知」的决定，而不是对那次写下判决。
  /\b(?:leave|keep|stay|remain)(?:s|ing)?\b[^.]*\b(?:open|unknown|unresolved)\b/i,
  /(?:维持未知|保持未知|保持未定|保留未定|暂不释放|暂不处置|不作释放|继续保留|不判定|未能判定)/,
];

/**
 * The 400 text. It names the three kinds the review asked for and gives the counter-example that
 * motivated the rule, so an operator knows what to add rather than re-submitting the same shrug.
 *
 * 400 的文案。它点名评审要求的三类证据，并给出触发这条规则的反例，让操作者知道该补什么，而不是把同一句
 * 耸肩再交一次。
 */
const NOTE_MESSAGE =
  'note 必须点名释放所依据的证据：查过什么（target/lookup/status/receipt/history/log/屏幕/视图 等）、' +
  '一个可核对的引用（工单号、#行号、URL、GET /path、@某人），或明确「维持未知」的决定；' +
  '「queue pressure」这类不点名任何证据的理由不被接受';

export function namesReleaseEvidence(value: unknown): boolean {
  // Wrong types are `@IsString`'s business; reporting them here would add a second, noisier message.
  // 类型不对由 `@IsString` 负责；这里再报一次只会多一条更吵的消息。
  if (typeof value !== 'string') return true;
  return EVIDENCE_MARKERS.some((marker) => marker.test(value));
}

export function NamesReleaseEvidence(validationOptions?: ValidationOptions): PropertyDecorator {
  return (target, propertyName) => {
    registerDecorator({
      name: 'namesReleaseEvidence',
      target: target.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      validator: {
        validate: (value: unknown) => namesReleaseEvidence(value),
        defaultMessage: () => NOTE_MESSAGE,
      },
    });
  };
}
