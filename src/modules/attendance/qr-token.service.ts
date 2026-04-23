import { Inject, Injectable } from '@nestjs/common';
import Redis from 'ioredis';
import { customAlphabet } from 'nanoid';
import { REDIS_CLIENT } from '@/redis/redis.module';

const QR_TTL_SECONDS = 15;
const KEY_PREFIX = 'qr:';
const generateTokenId = customAlphabet(
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
  16,
);

@Injectable()
export class QrTokenService {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async generate(memberId: string): Promise<{ token: string; expiresIn: number }> {
    const token = generateTokenId();
    await this.redis.setex(`${KEY_PREFIX}${token}`, QR_TTL_SECONDS, memberId);
    return { token, expiresIn: QR_TTL_SECONDS };
  }

  async consume(token: string): Promise<string | null> {
    // GETDEL is atomic: only one scanner can consume a token.
    const memberId = await this.redis.getdel(`${KEY_PREFIX}${token}`);
    return memberId;
  }
}
