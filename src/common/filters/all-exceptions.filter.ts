import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Request, Response } from 'express';

const HTTP_STATUS_TITLES: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: 'Bad Request',
  [HttpStatus.UNAUTHORIZED]: 'Unauthorized',
  [HttpStatus.FORBIDDEN]: 'Forbidden',
  [HttpStatus.NOT_FOUND]: 'Not Found',
  [HttpStatus.CONFLICT]: 'Conflict',
  [HttpStatus.UNPROCESSABLE_ENTITY]: 'Unprocessable Entity',
  [HttpStatus.LOCKED]: 'Locked',
  [HttpStatus.TOO_MANY_REQUESTS]: 'Too Many Requests',
  [HttpStatus.INTERNAL_SERVER_ERROR]: 'Internal Server Error',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'Service Unavailable',
};

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const path = request.originalUrl || request.url;
    const timestamp = new Date().toISOString();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let errorCode = 'INTERNAL_SERVER_ERROR';
    let message: string | string[] = 'An internal server error occurred.';
    let retryAfterSeconds: number | undefined;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      if (typeof exceptionResponse === 'string') {
        message = exceptionResponse;
        errorCode = this.toErrorCode(HTTP_STATUS_TITLES[status] ?? 'ERROR');
      } else if (
        typeof exceptionResponse === 'object' &&
        exceptionResponse !== null
      ) {
        const body = exceptionResponse as Record<string, unknown>;
        if (typeof body.error === 'string' && body.error.trim().length > 0) {
          errorCode = body.error.includes(' ')
            ? this.toErrorCode(body.error)
            : body.error;
        } else {
          errorCode = this.toErrorCode(HTTP_STATUS_TITLES[status] ?? 'ERROR');
        }

        if (typeof body.message === 'string' || Array.isArray(body.message)) {
          message = body.message as string | string[];
        } else {
          message = exception.message;
        }

        if (
          typeof body.retryAfterSeconds === 'number' &&
          Number.isFinite(body.retryAfterSeconds) &&
          body.retryAfterSeconds > 0
        ) {
          retryAfterSeconds = Math.ceil(body.retryAfterSeconds);
        }
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      const mapped = this.mapPrismaError(exception);
      status = mapped.status;
      errorCode = mapped.errorCode;
      message = mapped.message;
    } else if (
      exception instanceof Prisma.PrismaClientValidationError ||
      exception instanceof Prisma.PrismaClientInitializationError ||
      exception instanceof Prisma.PrismaClientRustPanicError ||
      exception instanceof Prisma.PrismaClientUnknownRequestError
    ) {
      status = HttpStatus.INTERNAL_SERVER_ERROR;
      errorCode = 'INTERNAL_SERVER_ERROR';
      message = 'A database error occurred while processing the request.';
      this.logger.error(
        `Prisma error on ${request.method} ${path}: ${exception.message}`,
      );
    } else if (exception instanceof Error) {
      this.logger.error(
        `Unhandled exception on ${request.method} ${path}: ${exception.message}`,
        exception.stack,
      );
    } else {
      this.logger.error(
        `Unknown exception thrown on ${request.method} ${path}`,
      );
    }

    const title = HTTP_STATUS_TITLES[status] ?? 'Error';
    const detail = Array.isArray(message) ? message.join('; ') : message;
    const typeSlug = errorCode.toLowerCase().replace(/_/g, '-');

    if (
      retryAfterSeconds !== undefined &&
      typeof response.setHeader === 'function'
    ) {
      response.setHeader('Retry-After', String(retryAfterSeconds));
    }

    response.status(status).json({
      type: `https://pocketly.ph/errors/${typeSlug}`,
      title,
      status,
      statusCode: status,
      error: errorCode,
      detail,
      message,
      instance: path,
      path,
      timestamp,
    });
  }

  private mapPrismaError(exception: Prisma.PrismaClientKnownRequestError): {
    status: number;
    errorCode: string;
    message: string;
  } {
    switch (exception.code) {
      case 'P2002':
        return {
          status: HttpStatus.CONFLICT,
          errorCode: 'CONFLICT',
          message: 'A record with the provided unique value already exists.',
        };
      case 'P2025':
        return {
          status: HttpStatus.NOT_FOUND,
          errorCode: 'NOT_FOUND',
          message: 'The requested resource was not found.',
        };
      case 'P2003':
        return {
          status: HttpStatus.BAD_REQUEST,
          errorCode: 'INVALID_REFERENCE',
          message: 'The referenced resource does not exist.',
        };
      case 'P2023':
        return {
          status: HttpStatus.BAD_REQUEST,
          errorCode: 'INVALID_IDENTIFIER',
          message: 'Invalid identifier format provided.',
        };
      default:
        this.logger.error(
          `Unmapped Prisma known error (${exception.code}): ${exception.message}`,
        );
        return {
          status: HttpStatus.INTERNAL_SERVER_ERROR,
          errorCode: 'INTERNAL_SERVER_ERROR',
          message: 'A database error occurred while processing the request.',
        };
    }
  }

  private toErrorCode(label: string): string {
    return label
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  }
}
