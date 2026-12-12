import {
  ArgumentsHost,
  BadRequestException,
  HttpStatus,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AllExceptionsFilter } from './all-exceptions.filter';

describe('AllExceptionsFilter', () => {
  let filter: AllExceptionsFilter;
  let statusMock: jest.Mock;
  let jsonMock: jest.Mock;
  let host: ArgumentsHost;

  beforeEach(() => {
    filter = new AllExceptionsFilter();
    jsonMock = jest.fn();
    statusMock = jest.fn().mockReturnValue({ json: jsonMock });
    host = {
      switchToHttp: () => ({
        getResponse: () => ({ status: statusMock }),
        getRequest: () => ({
          method: 'POST',
          originalUrl: '/api/transactions/transfer',
          url: '/api/transactions/transfer',
        }),
      }),
    } as unknown as ArgumentsHost;
  });

  it('maps Prisma P2002 unique violation to HTTP 409 Conflict', () => {
    const err = new Prisma.PrismaClientKnownRequestError(
      'Unique constraint failed on the fields: (`phone_number`)',
      { code: 'P2002', clientVersion: '6.19.0' },
    );

    filter.catch(err, host);

    expect(statusMock).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    const body = jsonMock.mock.calls[0][0];
    expect(body.statusCode).toBe(409);
    expect(body.error).toBe('CONFLICT');
    expect(body.type).toBe('https://pocketly.ph/errors/conflict');
    expect(body.detail).not.toContain('phone_number');
  });

  it('maps Prisma P2025 record not found to HTTP 404 Not Found', () => {
    const err = new Prisma.PrismaClientKnownRequestError('Record not found', {
      code: 'P2025',
      clientVersion: '6.19.0',
    });

    filter.catch(err, host);

    expect(statusMock).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
    const body = jsonMock.mock.calls[0][0];
    expect(body.statusCode).toBe(404);
    expect(body.error).toBe('NOT_FOUND');
  });

  it('maps Prisma P2003 foreign key violation to HTTP 400 INVALID_REFERENCE', () => {
    const err = new Prisma.PrismaClientKnownRequestError('FK failed', {
      code: 'P2003',
      clientVersion: '6.19.0',
    });

    filter.catch(err, host);

    expect(statusMock).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    const body = jsonMock.mock.calls[0][0];
    expect(body.error).toBe('INVALID_REFERENCE');
  });

  it('preserves custom HttpException error codes (e.g. DAILY_CAP_EXCEEDED)', () => {
    const err = new BadRequestException({
      error: 'DAILY_CAP_EXCEEDED',
      message: 'Daily spending cap exceeded.',
    });

    filter.catch(err, host);

    expect(statusMock).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    const body = jsonMock.mock.calls[0][0];
    expect(body.error).toBe('DAILY_CAP_EXCEEDED');
    expect(body.type).toBe('https://pocketly.ph/errors/daily-cap-exceeded');
    expect(body.instance).toBe('/api/transactions/transfer');
  });

  it('sanitizes unhandled internal errors without leaking SQL or stack traces', () => {
    const err = new Error('SELECT * FROM users WHERE secret_sql_leak = 1');

    filter.catch(err, host);

    expect(statusMock).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    const body = jsonMock.mock.calls[0][0];
    expect(body.statusCode).toBe(500);
    expect(body.message).toBe('An internal server error occurred.');
    expect(JSON.stringify(body)).not.toContain('secret_sql_leak');
    expect(body.stack).toBeUndefined();
  });
});
