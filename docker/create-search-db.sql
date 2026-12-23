-- The search service gets its own database: it owns its data, and could move
-- to another server without touching the Newsroom API's tables.
CREATE DATABASE search OWNER newsroom;
