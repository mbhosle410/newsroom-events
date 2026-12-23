import { ArticleEvent, HandleResult } from '@newsroom/shared';
import Redis from 'ioredis';

/** Must match the key the Newsroom API caches under (ArticleCacheService.key). */
export const cacheKey = (slug: string) => `article:slug:${slug}`;

/**
 * Deletes the cached copy of a changed article. The API already deletes it right
 * after its own commit; this is the dependable second path, and the place to add
 * a CDN purge (CloudFront invalidation or a Fastly surrogate-key purge).
 * Deleting twice is harmless, so redelivered events need no special care.
 */
export async function invalidate(redis: Redis, event: ArticleEvent): Promise<HandleResult> {
  await redis.del(cacheKey(event.article.slug));
  return 'processed';
}
