// SPDX-License-Identifier: Apache-2.0

import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
  Optional,
  Inject,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { ApiResponse } from '../interfaces/api-response.interface';
import { API_ERROR_CODES } from '../errors/api-error-codes';
import { BusinessException } from '../errors/business.exception';
import { pickLanguageFromHeader } from '../errors/denial-guidance';
import { AlertWebhookService } from '../../alert-webhook/alert-webhook.service';

/** body-parser/raw-body 的请求体拒绝错误：不是 HttpException，但带 413 状态（type=entity.too.large）。 */
function isPayloadTooLarge(
  exception: unknown,
): exception is Error & { status?: number; statusCode?: number; type?: string } {
  if (typeof exception !== 'object' || exception === null) return false;
  const e = exception as { status?: unknown; statusCode?: unknown; type?: unknown };
  return e.type === 'entity.too.large' || e.status === 413 || e.statusCode === 413;
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(
    @Optional() private readonly alertWebhook?: AlertWebhookService,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const lang = pickLanguageFromHeader(request.headers['accept-language']);

    let httpStatus = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = lang === 'zh' ? '服务器内部错误' : 'Internal server error';
    let code = HttpStatus.INTERNAL_SERVER_ERROR;
    let errorCode: string | undefined;
    let logDetail = message;
    // NC-2 DX 错误可执行化：为什么/影响/下一步（业务码带则透传，缺省省略）
    let reason: string | undefined;
    let impact: string | undefined;
    let nextStep: string | undefined;

    if (exception instanceof BusinessException) {
      // 业务错误码：按 Accept-Language 本地化；显式覆盖 message 时用覆盖值
      const def = API_ERROR_CODES[exception.errorCode];
      httpStatus = exception.getStatus();
      code = httpStatus;
      errorCode = exception.errorCode;
      message =
        exception.customMessage ??
        (def ? (lang === 'zh' ? def.zh : def.en) : exception.message);
      if (def) {
        reason = lang === 'zh' ? def.reason?.zh : def.reason?.en;
        impact = lang === 'zh' ? def.impact?.zh : def.impact?.en;
        nextStep = lang === 'zh' ? def.nextStep?.zh : def.nextStep?.en;
      }
      logDetail = message;
    } else if (exception instanceof HttpException) {
      httpStatus = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      if (typeof exceptionResponse === 'string') {
        message = exceptionResponse;
      } else if (typeof exceptionResponse === 'object') {
        const resp = exceptionResponse as Record<string, unknown>;
        message =
          (resp.message as string) ||
          (resp.error as string) ||
          exception.message;

        // class-validator 返回的 message 可能是数组
        if (Array.isArray(resp.message)) {
          message = (resp.message as string[]).join('; ');
        }
      }

      code = httpStatus;
      logDetail = message;
    } else if (isPayloadTooLarge(exception)) {
      // body-parser / raw-body 的拒绝错误不是 HttpException，但带 413；
      // 不识别会让客户端错误被报成 500（并触发 5xx 告警）。
      httpStatus = HttpStatus.PAYLOAD_TOO_LARGE;
      code = httpStatus;
      message = lang === 'zh' ? '请求体过大' : 'Request entity too large';
      logDetail = exception.message;
    } else if (exception instanceof Error) {
      // CR-5：通用 Error 不向客户端泄漏内部错误（SQL/路径/连接串），原文只进日志/告警
      logDetail = exception.message;
    }

    this.logger.error(
      `${request.method} ${request.url} - ${httpStatus}: ${logDetail}`,
      exception instanceof Error ? exception.stack : '',
    );

    // RG-4：5xx 服务端异常 → 主动推送钉钉/飞书/Slack（不阻塞响应）
    if (httpStatus >= HttpStatus.INTERNAL_SERVER_ERROR) {
      const webhook = this.alertWebhook;
      if (webhook) {
        void webhook
          .sendAlert(
            `${httpStatus} ${request.method} ${request.url}`,
            logDetail.slice(0, 500),
            { ip: request.ip },
          )
          .catch(() => undefined);
      }
    }

    const body: Record<string, unknown> = {
      code,
      message,
      data: null,
      timestamp: new Date().toISOString(),
    };

    if (errorCode != null) {
      body.errorCode = errorCode;
    }

    // NC-2：把「报错」变「向导」——原因/影响/下一步（业务码带则透传）
    if (reason != null) body.reason = reason;
    if (impact != null) body.impact = impact;
    if (nextStep != null) body.nextStep = nextStep;

    // Pass through extra fields from the exception (e.g. retryAfter, explanation)
    if (exception instanceof HttpException) {
      const resp = exception.getResponse();
      if (typeof resp === 'object' && resp !== null) {
        const record = resp as Record<string, unknown>;
        if (record.retryAfter != null) {
          body.retryAfter = record.retryAfter;
        }
        // W5-⑦ Explainable Authz：403 附「为何阻止」依据
        if (record.explanation != null) {
          body.explanation = record.explanation;
        }
      }
    }

    response.status(httpStatus).json(body);
  }
}
