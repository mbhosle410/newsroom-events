import { randomUUID } from 'node:crypto';
import { ArticleEvent } from './events';

/** A valid event, for tests. Override any part of it. */
export function sampleEvent(overrides: Partial<ArticleEvent['article']> = {}, type: ArticleEvent['type'] = 'ArticlePublished'): ArticleEvent {
  return {
    eventId: randomUUID(),
    type,
    schemaVersion: 1,
    occurredAt: new Date().toISOString(),
    article: {
      id: '7d9f5c1e-2b4a-4c8e-9f1a-0b2c3d4e5f60',
      slug: 'monsoon-reaches-mumbai',
      title: 'Monsoon reaches Mumbai',
      summary: 'The rains arrived two days early.',
      body: 'Heavy rain fell across Mumbai on Tuesday as the monsoon arrived ahead of schedule.',
      tags: [{ slug: 'weather', name: 'Weather' }],
      author: { id: '1c2b3a4d-5e6f-4a1b-8c9d-0e1f2a3b4c5d', name: 'Asha Writer' },
      publishedAt: '2026-06-09T06:00:00.000Z',
      version: 3,
      ...overrides,
    },
  };
}
