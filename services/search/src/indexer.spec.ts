import { sampleEvent } from '@newsroom/shared/test-fixtures';
import { Pool } from 'pg';
import { migrate } from './db';
import { indexEvent, search } from './indexer';

/** Uses TEST_DATABASE_URL if set (CI), otherwise a throwaway Postgres container. */
describe('search indexer', () => {
  let pool: Pool;
  let stop: () => Promise<unknown> = async () => undefined;

  beforeAll(async () => {
    let url = process.env.TEST_DATABASE_URL;
    if (!url) {
      const { PostgreSqlContainer } = await import('@testcontainers/postgresql');
      const pg = await new PostgreSqlContainer('postgres:16-alpine').start();
      stop = () => pg.stop();
      url = pg.getConnectionUri();
    }
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(pool);
  });
  beforeEach(() => pool.query('TRUNCATE search_documents, processed_events'));
  afterAll(async () => {
    await pool.end();
    await stop();
  });

  it('indexes an article and finds it by words in its body', async () => {
    expect(await indexEvent(pool, sampleEvent())).toBe('processed');
    const [hit] = await search(pool, 'heavy rain');
    expect(hit.slug).toBe('monsoon-reaches-mumbai');
    expect(hit.snippet).toContain('<b>');
  });

  it('skips an event it has already handled (redelivery)', async () => {
    const event = sampleEvent();
    await indexEvent(pool, event);
    expect(await indexEvent(pool, event)).toBe('duplicate');
  });

  it('keeps the newer version when an older event arrives late', async () => {
    await indexEvent(pool, sampleEvent({ version: 5, title: 'Newest title' }));
    expect(await indexEvent(pool, sampleEvent({ version: 4, title: 'Older title' }))).toBe('stale');
    const [{ title }] = (await pool.query('SELECT title FROM search_documents')).rows;
    expect(title).toBe('Newest title');
  });

  it('replaces the document on a newer update', async () => {
    await indexEvent(pool, sampleEvent({ version: 1, title: 'Monsoon reaches Mumbai' }));
    await indexEvent(pool, sampleEvent({ version: 2, title: 'Monsoon reaches Pune' }, 'ArticleUpdated'));
    expect(await search(pool, 'pune')).toHaveLength(1);
    expect((await pool.query('SELECT count(*)::int AS n FROM search_documents')).rows[0].n).toBe(1);
  });

  it('ranks a title match above a body-only match, and supports -exclusions and tags', async () => {
    await indexEvent(pool, sampleEvent({ id: 'aaaaaaaa-0000-4000-8000-000000000001', slug: 'in-body', title: 'Local news', body: 'The cricket match was rained off.', version: 1 }));
    await indexEvent(pool, sampleEvent({ id: 'aaaaaaaa-0000-4000-8000-000000000002', slug: 'in-title', title: 'Cricket final tonight', body: 'Tickets are sold out.', tags: [{ slug: 'sport', name: 'Sport' }], version: 1 }));
    expect((await search(pool, 'cricket')).map((h) => h.slug)).toEqual(['in-title', 'in-body']);
    expect((await search(pool, 'cricket -tickets')).map((h) => h.slug)).toEqual(['in-body']);
    expect((await search(pool, 'cricket', 10, 'sport')).map((h) => h.slug)).toEqual(['in-title']);
  });

  it('uses the GIN index for full-text matches', async () => {
    await pool.query('SET enable_seqscan = off'); // the table is tiny, so force the planner's hand
    const { rows } = await pool.query(
      "EXPLAIN SELECT slug FROM search_documents WHERE document @@ websearch_to_tsquery('english', 'rain')",
    );
    await pool.query('SET enable_seqscan = on');
    expect(rows.map((r) => r['QUERY PLAN']).join('\n')).toContain('ix_search_documents_document');
  });
});
