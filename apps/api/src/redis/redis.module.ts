import { Global, Module, type OnApplicationShutdown, Inject } from "@nestjs/common";
import Redis from "ioredis";

export const REDIS = Symbol("REDIS");
export const REDIS_SUB = Symbol("REDIS_SUB");

const url = () => process.env.REDIS_URL ?? "redis://localhost:6382";

/**
 * Two connections: a normal one for commands, and a dedicated one in subscriber mode
 * (a connection that has SUBSCRIBEd can't issue regular commands).
 */
@Global()
@Module({
  providers: [
    { provide: REDIS, useFactory: () => new Redis(url(), { maxRetriesPerRequest: 3, lazyConnect: false }) },
    { provide: REDIS_SUB, useFactory: () => new Redis(url(), { maxRetriesPerRequest: null }) },
  ],
  exports: [REDIS, REDIS_SUB],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(REDIS_SUB) private readonly sub: Redis,
  ) {}
  async onApplicationShutdown() {
    await Promise.allSettled([this.redis.quit(), this.sub.quit()]);
  }
}
