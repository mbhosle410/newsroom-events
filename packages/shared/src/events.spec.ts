import { InvalidEventError, parseArticleEvent } from './events';
import { sampleEvent } from './test-fixtures';

describe('ArticleEventV1', () => {
  it('accepts what the Newsroom API writes', () => {
    const event = sampleEvent();
    expect(parseArticleEvent(Buffer.from(JSON.stringify(event)))).toEqual(event);
  });

  it('allows extra fields, so the producer can add optional ones within v1', () => {
    const event = { ...sampleEvent(), addedLater: true };
    expect(() => parseArticleEvent(JSON.stringify(event))).not.toThrow();
  });

  it.each([
    ['empty', null],
    ['not JSON', '{oops'],
    ['wrong version', JSON.stringify({ ...sampleEvent(), schemaVersion: 2 })],
    ['missing slug', JSON.stringify({ ...sampleEvent(), article: { ...sampleEvent().article, slug: undefined } })],
  ])('rejects %s', (_, value) => {
    expect(() => parseArticleEvent(value)).toThrow(InvalidEventError);
  });
});
