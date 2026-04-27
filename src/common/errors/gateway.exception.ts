import { HttpException, HttpStatus } from '@nestjs/common';
import { ErrorCode, ErrorResponseBody } from './error-codes';

/**
 * 网关统一异常对象，确保所有接口返回一致错误结构。
 */
export class GatewayException extends HttpException {
  constructor(
    code: ErrorCode,
    message: string,
    status: HttpStatus = HttpStatus.BAD_REQUEST,
    requestId?: string,
  ) {
    const body: ErrorResponseBody = {
      error: {
        code,
        message,
        requestId,
      },
    };
    super(body, status);
  }
}
