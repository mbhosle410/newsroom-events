import { sampleEvent } from '@newsroom/shared/test-fixtures';
import Redis from 'ioredis';
import { cacheKey, invalidate } from './invalidate';

describe('cache invalidator', () => {
  let redis: Redis;
  let stop: () => Promise<unknown> = async () => undefined;

  beforeAll(async () => {
    let url = process.env.TEST_REDIS_URL;
    if (!url) {
      const { RedisContainer } = await import('@testcontainers/redis');
      const container = await new RedisContainer('redis:7-alpine').start();
      stop = () => container.stop();
      url = container.getConnectionUrl();
    }
    redis = new Redis(url);
  });
  afterAll(async () => {
    redis.disconnect();
    await stop();
  });

  it('deletes the cached article, and a second delete is harmless', async () => {
    const event = sampleEvent();
    await redis.set(cacheKey(event.article.slug), '{"title":"old"}');
    expect(await invalidate(redis, event)).toBe('processed');
    expect(await redis.exists(cacheKey(event.article.slug))).toBe(0);
    expect(await invalidate(redis, event)).toBe('processed');
  });
});
