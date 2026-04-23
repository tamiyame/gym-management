import { Test, TestingModule } from '@nestjs/testing';
import { REDIS_CLIENT } from '@/redis/redis.module';
import { QrTokenService } from './qr-token.service';

describe('QrTokenService', () => {
  let service: QrTokenService;
  let redis: { setex: jest.Mock; getdel: jest.Mock };

  beforeEach(async () => {
    redis = {
      setex: jest.fn().mockResolvedValue('OK'),
      getdel: jest.fn(),
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [QrTokenService, { provide: REDIS_CLIENT, useValue: redis }],
    }).compile();
    service = module.get(QrTokenService);
  });

  it('generates a 16-char token and stores with 15s TTL', async () => {
    const { token, expiresIn } = await service.generate('mb1');
    expect(token).toHaveLength(16);
    expect(expiresIn).toBe(15);
    expect(redis.setex).toHaveBeenCalledWith(`qr:${token}`, 15, 'mb1');
  });

  it('consume returns memberId and deletes the key atomically', async () => {
    redis.getdel.mockResolvedValue('mb1');
    const r = await service.consume('abc123');
    expect(r).toBe('mb1');
    expect(redis.getdel).toHaveBeenCalledWith('qr:abc123');
  });

  it('consume returns null on expired/unknown token', async () => {
    redis.getdel.mockResolvedValue(null);
    expect(await service.consume('ghost')).toBeNull();
  });

  it('consuming twice returns null on second attempt (atomic GETDEL)', async () => {
    redis.getdel.mockResolvedValueOnce('mb1').mockResolvedValueOnce(null);
    expect(await service.consume('x')).toBe('mb1');
    expect(await service.consume('x')).toBeNull();
  });
});
