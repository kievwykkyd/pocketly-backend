import { SetMetadata } from '@nestjs/common';

export const AUDIT_METADATA_KEY = 'audit_metadata';

export interface AuditMetadata {
  action: string;
  entity?: string;
}

export const AuditAction = (action: string, entity?: string) =>
  SetMetadata(AUDIT_METADATA_KEY, { action, entity } as AuditMetadata);
