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

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();

    let status: number = HttpStatus.INTERNAL_SERVER_ERROR;
    let payload: Record<string, unknown> | string = { message: 'Internal server error' };

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const resp = exception.getResponse();
      payload = typeof resp === 'string' ? { message: resp } : (resp as Record<string, unknown>);
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        status = HttpStatus.CONFLICT;
        payload = {
          message: 'Resource already exists',
          fields: exception.meta?.target,
        };
      } else if (exception.code === 'P2003') {
        status = HttpStatus.BAD_REQUEST;
        payload = { message: 'Referenced resource not found' };
      } else if (exception.code === 'P2025') {
        status = HttpStatus.NOT_FOUND;
        payload = { message: 'Resource not found' };
      } else if (
        exception.code === 'P2010' ||
        (exception.message || '').toLowerCase().includes('exclusion')
      ) {
        status = HttpStatus.CONFLICT;
        payload = { message: 'Time slot already booked' };
      } else {
        this.logger.error(exception);
      }
    } else {
      this.logger.error(exception);
    }

    const body =
      typeof payload === 'string'
        ? { message: payload }
        : payload;

    res.status(status).json({
      ...body,
      timestamp: new Date().toISOString(),
      path: req.url,
    });
  }
}
