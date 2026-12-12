import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Response } from 'express';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

export interface ApiEnvelope<T = unknown> {
  statusCode: number;
  message: string;
  data: T;
}

interface CustomEnvelopeInput<T = unknown> {
  message: string;
  data: T;
}

function isCustomEnvelope(value: unknown): value is CustomEnvelopeInput {
  return (
    typeof value === 'object' &&
    value !== null &&
    'message' in value &&
    'data' in value &&
    typeof (value as CustomEnvelopeInput).message === 'string' &&
    Object.keys(value).length === 2
  );
}

@Injectable()
export class TransformInterceptor<T>
  implements NestInterceptor<T, ApiEnvelope<T>>
{
  intercept(
    context: ExecutionContext,
    next: CallHandler<T>,
  ): Observable<ApiEnvelope<T>> {
    const response = context.switchToHttp().getResponse<Response>();

    return next.handle().pipe(
      map((payload: T) => {
        const statusCode = response.statusCode;

        if (isCustomEnvelope(payload)) {
          return {
            statusCode,
            message: payload.message,
            data: payload.data as T,
          };
        }

        return {
          statusCode,
          message: 'Request successful.',
          data: payload,
        };
      }),
    );
  }
}
