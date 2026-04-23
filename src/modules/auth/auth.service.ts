import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '@/prisma/prisma.service';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly cfg: ConfigService,
  ) {}

  async login(email: string, password: string) {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Invalid credentials');
    }
    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) {
      throw new UnauthorizedException('Invalid credentials');
    }
    return this.issueTokens(user.id, user.role);
  }

  async refresh(refreshToken: string) {
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string; role: string }>(refreshToken, {
        secret: this.cfg.get<string>('jwt.refreshSecret') ?? this.cfg.get<string>('JWT_REFRESH_SECRET'),
      });
      return this.issueTokens(payload.sub, payload.role);
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }
  }

  private async issueTokens(userId: string, role: string) {
    const payload = { sub: userId, role };
    const accessSecret = this.cfg.get<string>('jwt.secret') ?? this.cfg.get<string>('JWT_SECRET');
    const refreshSecret =
      this.cfg.get<string>('jwt.refreshSecret') ?? this.cfg.get<string>('JWT_REFRESH_SECRET');
    const accessExpires =
      this.cfg.get<string>('jwt.expiresIn') ?? this.cfg.get<string>('JWT_EXPIRES_IN') ?? '15m';
    const refreshExpires =
      this.cfg.get<string>('jwt.refreshExpiresIn') ??
      this.cfg.get<string>('JWT_REFRESH_EXPIRES_IN') ??
      '7d';

    const accessToken = await this.jwt.signAsync(payload, {
      secret: accessSecret,
      expiresIn: accessExpires,
    });
    const refreshToken = await this.jwt.signAsync(payload, {
      secret: refreshSecret,
      expiresIn: refreshExpires,
    });
    return { accessToken, refreshToken };
  }
}
