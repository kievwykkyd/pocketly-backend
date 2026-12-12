import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from './roles.guard';

describe('RolesGuard', () => {
  let reflector: Reflector;
  let guard: RolesGuard;

  const createContext = (user?: { role: string }): ExecutionContext =>
    ({
      getHandler: () => jest.fn(),
      getClass: () => jest.fn(),
      switchToHttp: () => ({
        getRequest: () => ({ user }),
      }),
    }) as unknown as ExecutionContext;

  beforeEach(() => {
    reflector = new Reflector();
    guard = new RolesGuard(reflector);
  });

  it('allows @Public() routes even without a user or @Roles()', () => {
    jest
      .spyOn(reflector, 'getAllAndOverride')
      .mockReturnValueOnce([])
      .mockReturnValueOnce(true);

    expect(guard.canActivate(createContext())).toBe(true);
  });

  it('denies non-public routes that fail to declare @Roles() (deny by default)', () => {
    jest
      .spyOn(reflector, 'getAllAndOverride')
      .mockReturnValueOnce(undefined)
      .mockReturnValueOnce(false);

    expect(() => guard.canActivate(createContext({ role: 'customer' }))).toThrow(
      ForbiddenException,
    );
  });

  it('allows access when user role matches @Roles()', () => {
    jest
      .spyOn(reflector, 'getAllAndOverride')
      .mockReturnValueOnce(['cashier', 'admin'])
      .mockReturnValueOnce(false);

    expect(guard.canActivate(createContext({ role: 'cashier' }))).toBe(true);
  });

  it('throws ForbiddenException when user role is not in @Roles()', () => {
    jest
      .spyOn(reflector, 'getAllAndOverride')
      .mockReturnValueOnce(['admin'])
      .mockReturnValueOnce(false);

    expect(() => guard.canActivate(createContext({ role: 'customer' }))).toThrow(
      ForbiddenException,
    );
  });
});
