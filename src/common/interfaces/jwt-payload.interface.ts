export type UserRole = 'customer' | 'cashier' | 'admin';

export interface JwtPayload {
  sub: string;
  phone: string;
  role: UserRole;
  acct: string | null;
}
