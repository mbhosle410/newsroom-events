-- The search service owns this database. It is built only from events, so it
-- can be dropped and rebuilt by replaying the topic from the beginning.

CREATE TABLE search_documents (
  article_id   uuid PRIMARY KEY,
  slug         varchar NOT NULL,
  title        text NOT NULL,
  summary      text NOT NULL,
  body         text NOT NULL,
  tags         text[] NOT NULL DEFAULT '{}',
  author_name  text NOT NULL,
  published_at timestamptz NOT NULL,
  version      integer NOT NULL,
  -- Weighted so a match in the title ranks above one in the body.
  document     tsvector GENERATED ALWAYS AS (
                 setweight(to_tsvector('english', title), 'A') ||
                 setweight(to_tsvector('english', summary), 'B') ||
                 setweight(to_tsvector('english', body), 'C')
               ) STORED
);

-- GIN (an inverted index: word -> rows) makes @@ full-text matches fast.
CREATE INDEX ix_search_documents_document ON search_documents USING gin (document);

-- Every event ID handled, so a redelivered event is skipped.
CREATE TABLE processed_events (
  event_id     uuid PRIMARY KEY,
  processed_at timestamptz NOT NULL DEFAULT now()
);
