import pino from 'pino';
import { Registry } from 'prom-client';
import { consumerMetrics, Handler, processMessage } from './consumer';
import { DEAD_LETTER_TOPIC } from './events';
import { sampleEvent } from './test-fixtures';

function setup() {
  const sent: Array<{ topic: string; messages: Array<{ headers?: Record<string, unknown> }> }> = [];
  const registry = new Registry();
  const deps = {
    producer: { send: async (record: (typeof sent)[number]) => (sent.push(record), []) },
    logger: pino({ level: 'silent' }),
    metrics: consumerMetrics(registry),
    retry: { attempts: 3, baseDelayMs: 1 },
    groupId: 'search-indexer',
  };
  return { sent, deps, registry };
}

const message = (value: string | null) => ({ key: Buffer.from('k'), value: value === null ? null : Buffer.from(value), headers: {}, offset: '42' });
const source = { topic: 'newsroom.articles.v1', partition: 1 };

describe('processMessage', () => {
  it('hands a valid event to the handler', async () => {
    const { deps } = setup();
    const handle = jest.fn<ReturnType<Handler>, Parameters<Handler>>().mockResolvedValue('processed');
    const result = await processMessage(message(JSON.stringify(sampleEvent())), source, handle, deps as never);
    expect(result).toBe('processed');
    expect(handle).toHaveBeenCalledTimes(1);
  });

  it('retries a failing handler, then succeeds', async () => {
    const { deps, sent } = setup();
    const handle = jest
      .fn<ReturnType<Handler>, Parameters<Handler>>()
      .mockRejectedValueOnce(new Error('db blip'))
      .mockResolvedValue('processed');
    expect(await processMessage(message(JSON.stringify(sampleEvent())), source, handle, deps as never)).toBe('processed');
    expect(handle).toHaveBeenCalledTimes(2);
    expect(sent).toHaveLength(0);
  });

  it('dead-letters after the last retry, keeping the error and where it came from', async () => {
    const { deps, sent, registry } = setup();
    const handle = jest.fn<ReturnType<Handler>, Parameters<Handler>>().mockRejectedValue(new Error('db down'));
    expect(await processMessage(message(JSON.stringify(sampleEvent())), source, handle, deps as never)).toBe('dead-lettered');
    expect(handle).toHaveBeenCalledTimes(3);
    expect(sent[0].topic).toBe(DEAD_LETTER_TOPIC);
    expect(sent[0].messages[0].headers).toMatchObject({
      'dlt-error': 'db down',
      'dlt-attempts': '3',
      'dlt-source': 'newsroom.articles.v1/1/42',
      'dlt-group': 'search-indexer',
    });
    expect(await registry.getSingleMetricAsString('events_handled_total')).toContain('result="dead-lettered"} 1');
  });

  it('dead-letters an invalid message at once, without calling the handler', async () => {
    const { deps, sent } = setup();
    const handle = jest.fn();
    expect(await processMessage(message('not json'), source, handle, deps as never)).toBe('dead-lettered');
    expect(handle).not.toHaveBeenCalled();
    expect(sent[0].messages[0].headers).toMatchObject({ 'dlt-attempts': '0' });
  });
});
