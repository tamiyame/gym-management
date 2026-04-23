import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '@/prisma/prisma.service';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  let service: AuthService;
  let prisma: { user: { findUnique: jest.Mock } };
  let jwt: { signAsync: jest.Mock; verifyAsync: jest.Mock };

  const configMap: Record<string, string> = {
    'jwt.secret': 'test-access-secret',
    'jwt.refreshSecret': 'test-refresh-secret',
    'jwt.expiresIn': '15m',
    'jwt.refreshExpiresIn': '7d',
  };

  beforeEach(async () => {
    prisma = { user: { findUnique: jest.fn() } };
    jwt = {
      signAsync: jest.fn().mockImplementation(async (_p, opts) => `token-${opts.secret}`),
      verifyAsync: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prisma },
        { provide: JwtService, useValue: jwt },
        {
          provide: ConfigService,
          useValue: { get: (k: string) => configMap[k] },
        },
      ],
    }).compile();

    service = module.get(AuthService);
  });

  it('throws on unknown email', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(service.login('x@y.com', 'password')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('throws on wrong password', async () => {
    const hash = await bcrypt.hash('correct', 4);
    prisma.user.findUnique.mockResolvedValue({
      id: 'u1',
      email: 'x@y.com',
      passwordHash: hash,
      role: 'ADMIN',
      isActive: true,
    });
    await expect(service.login('x@y.com', 'wrong-pass')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('throws on inactive user', async () => {
    const hash = await bcrypt.hash('correct', 4);
    prisma.user.findUnique.mockResolvedValue({
      id: 'u1',
      email: 'x@y.com',
      passwordHash: hash,
      role: 'ADMIN',
      isActive: false,
    });
    await expect(service.login('x@y.com', 'correct')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('returns tokens on successful login', async () => {
    const hash = await bcrypt.hash('correct', 4);
    prisma.user.findUnique.mockResolvedValue({
      id: 'u1',
      email: 'x@y.com',
      passwordHash: hash,
      role: 'ADMIN',
      isActive: true,
    });
    const result = await service.login('x@y.com', 'correct');
    expect(result).toEqual({
      accessToken: 'token-test-access-secret',
      refreshToken: 'token-test-refresh-secret',
    });
    expect(jwt.signAsync).toHaveBeenCalledTimes(2);
  });

  it('issues new tokens from valid refresh token', async () => {
    jwt.verifyAsync.mockResolvedValue({ sub: 'u1', role: 'ADMIN' });
    const result = await service.refresh('some-refresh');
    expect(result.accessToken).toBe('token-test-access-secret');
    expect(result.refreshToken).toBe('token-test-refresh-secret');
  });

  it('rejects invalid refresh token', async () => {
    jwt.verifyAsync.mockRejectedValue(new Error('jwt expired'));
    await expect(service.refresh('bad')).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
