import { Global, Logger, Module, OnModuleDestroy, Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

export const REDIS_CLIENT = 'REDIS_CLIENT';

const redisProvider: Provider = {
  provide: REDIS_CLIENT,
  inject: [ConfigService],
  useFactory: (cfg: ConfigService) => {
    const logger = new Logger('Redis');
    const client = new Redis({
      host: cfg.get<string>('redis.host') ?? 'localhost',
      port: cfg.get<number>('redis.port') ?? 6379,
      password: cfg.get<string>('redis.password') || undefined,
      lazyConnect: false,
      maxRetriesPerRequest: 3,
    });
    client.on('error', (err) => logger.error(`Redis error: ${err.message}`));
    client.on('connect', () => logger.log('Redis connected'));
    return client;
  },
};

@Global()
@Module({
  providers: [redisProvider],
  exports: [REDIS_CLIENT],
})
export class RedisModule implements OnModuleDestroy {
  constructor() {}

  async onModuleDestroy() {
    // Connection cleanup happens in Nest lifecycle via app close.
  }
}
