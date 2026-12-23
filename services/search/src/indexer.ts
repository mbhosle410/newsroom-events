import { ArticleEvent, HandleResult } from '@newsroom/shared';
import { Pool } from 'pg';

/**
 * Puts an article event into the search index. Safe to call twice with the
 * same event, and safe when events arrive out of order:
 *
 * - duplicate: the event ID is already in processed_events, so skip it
 * - stale: we already hold a newer version of the article, so keep it
 *
 * Both checks and the write happen in one transaction.
 */
export async function indexEvent(pool: Pool, event: ArticleEvent): Promise<HandleResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const fresh = await client.query(
      'INSERT INTO processed_events (event_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING event_id',
      [event.eventId],
    );
    if (fresh.rowCount === 0) {
      await client.query('ROLLBACK');
      return 'duplicate';
    }

    const a = event.article;
    const written = await client.query(
      `INSERT INTO search_documents (article_id, slug, title, summary, body, tags, author_name, published_at, version)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (article_id) DO UPDATE
         SET slug = EXCLUDED.slug, title = EXCLUDED.title, summary = EXCLUDED.summary, body = EXCLUDED.body,
             tags = EXCLUDED.tags, author_name = EXCLUDED.author_name, published_at = EXCLUDED.published_at,
             version = EXCLUDED.version
         WHERE search_documents.version < EXCLUDED.version`,
      [a.id, a.slug, a.title, a.summary, a.body, a.tags.map((t) => t.slug), a.author.name, a.publishedAt, a.version],
    );
    await client.query('COMMIT');
    return written.rowCount === 0 ? 'stale' : 'processed';
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export interface SearchHit {
  slug: string;
  title: string;
  snippet: string;
  tags: string[];
  publishedAt: string;
  rank: number;
}

/**
 * websearch_to_tsquery understands what people type: "monsoon mumbai",
 * "\"live updates\"", "rain -pune". Results are ranked by ts_rank, which uses
 * the A/B/C weights, then by recency.
 */
export async function search(pool: Pool, q: string, limit = 10, tag?: string): Promise<SearchHit[]> {
  const { rows } = await pool.query(
    `SELECT slug, title, tags, published_at,
            ts_rank(document, query) AS rank,
            ts_headline('english', body, query, 'MaxWords=25, MinWords=10') AS snippet
       FROM search_documents, websearch_to_tsquery('english', $1) AS query
      WHERE document @@ query
        AND ($3::text IS NULL OR $3 = ANY (tags))
      ORDER BY rank DESC, published_at DESC
      LIMIT $2`,
    [q, limit, tag ?? null],
  );
  return rows.map((r) => ({
    slug: r.slug,
    title: r.title,
    snippet: r.snippet,
    tags: r.tags,
    publishedAt: new Date(r.published_at).toISOString(),
    rank: Number(Number(r.rank).toFixed(4)),
  }));
}
