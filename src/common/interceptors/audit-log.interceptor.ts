import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { PrismaService } from '../../modules/prisma/prisma.service';
import {
  AUDIT_METADATA_KEY,
  AuditMetadata,
} from '../decorators/audit-action.decorator';
import { JwtPayload } from '../interfaces/jwt-payload.interface';
import { extractClientIp } from '../utils/ip.util';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Injectable()
export class AuditLogInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AuditLogInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const auditMeta = this.reflector.getAllAndOverride<AuditMetadata>(
      AUDIT_METADATA_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!auditMeta) {
      return next.handle();
    }

    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: JwtPayload }>();
    const ipAddress = extractClientIp(request);
    const paramId =
      typeof request.params?.id === 'string' &&
      UUID_REGEX.test(request.params.id)
        ? request.params.id
        : null;

    return next.handle().pipe(
      tap((result) => {
        const userId = request.user?.sub ?? null;
        let entityId = paramId;

        if (!entityId && result && typeof result === 'object') {
          const record = result as Record<string, unknown>;
          const candidate =
            typeof record.id === 'string'
              ? record.id
              : record.data &&
                  typeof record.data === 'object' &&
                  typeof (record.data as Record<string, unknown>).id ===
                    'string'
                ? ((record.data as Record<string, unknown>).id as string)
                : null;
          if (candidate && UUID_REGEX.test(candidate)) {
            entityId = candidate;
          }
        }

        void this.prisma.auditLog
          .create({
            data: {
              user_id: userId,
              action: auditMeta.action,
              entity: auditMeta.entity ?? null,
              entity_id: entityId,
              ip_address: ipAddress,
            },
          })
          .catch((err: Error) => {
            this.logger.warn(
              `Failed to write audit log for ${auditMeta.action}: ${err.message}`,
            );
          });
      }),
    );
  }
}
