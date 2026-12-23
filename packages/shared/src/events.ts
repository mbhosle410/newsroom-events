import { z } from 'zod';

/**
 * The article event contract, version 1, as the Newsroom API's outbox writes it.
 * Every consumer validates messages against this before acting on them.
 *
 * Rules for changing it: adding an optional field is fine within v1. Renaming or
 * removing a field, or changing its meaning, needs a v2 schema on a new topic
 * (newsroom.articles.v2), with the producer writing both until consumers move.
 */
export const ArticleEventV1 = z.object({
  eventId: z.uuid(),
  type: z.enum(['ArticlePublished', 'ArticleUpdated']),
  schemaVersion: z.literal(1),
  occurredAt: z.iso.datetime(),
  article: z.object({
    id: z.uuid(),
    slug: z.string().min(1),
    title: z.string(),
    summary: z.string(),
    body: z.string(),
    tags: z.array(z.object({ slug: z.string(), name: z.string() })),
    author: z.object({ id: z.uuid(), name: z.string() }),
    publishedAt: z.iso.datetime(),
    version: z.number().int().positive(),
  }),
});

export type ArticleEvent = z.infer<typeof ArticleEventV1>;

export const TOPIC = 'newsroom.articles.v1';
export const DEAD_LETTER_TOPIC = 'newsroom.articles.v1.dlt';

/** A message that can never be processed, however often it's retried. */
export class InvalidEventError extends Error {}

export function parseArticleEvent(value: Buffer | string | null): ArticleEvent {
  if (value === null) throw new InvalidEventError('empty message');
  let json: unknown;
  try {
    json = JSON.parse(value.toString());
  } catch {
    throw new InvalidEventError('message is not JSON');
  }
  const result = ArticleEventV1.safeParse(json);
  if (!result.success) {
    throw new InvalidEventError(`does not match ArticleEventV1: ${result.error.issues.map((i) => i.path.join('.')).join(', ')}`);
  }
  return result.data;
}
