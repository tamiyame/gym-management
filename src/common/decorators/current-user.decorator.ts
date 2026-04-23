import { ExecutionContext, createParamDecorator } from '@nestjs/common';

export interface RequestUser {
  sub: string;
  role: string;
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): RequestUser | undefined => {
    const req = ctx.switchToHttp().getRequest();
    return req.user;
  },
);
