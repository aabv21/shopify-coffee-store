import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { run as reminder } from '../../src/nodes/reorder-reminder.ts';
import { run as normalize } from '../../src/nodes/normalize-order.ts';
import { fx } from '../lib/orders.ts';
import { CANCELLATION_SQL, freshAppDb, ORDER_STATUS_SQL, REFUND_SQL, REFUND_TOTALS_SQL, workflowQuery } from '../lib/pglite.ts';

const RECORD_ORDER = workflowQuery('intake-order.json', 'Record order');

let db: PGlite | undefined;
const fresh = async (): Promise<PGlite> => (db = await freshAppDb());
afterEach(async () => {
  await db?.close();
  db = undefined;
});

const record = (pg: PGlite, orderId: string, total: string): Promise<unknown> => pg.query(RECORD_ORDER, [orderId, `#T${orderId}`, '8000000001', total]);
const refund = async (pg: PGlite, refundId: string, orderId: string, amount: string): Promise<unknown[]> =>
  (await pg.query(REFUND_SQL, [refundId, orderId, amount])).rows;
const totals = async (pg: PGlite, orderId: string): Promise<unknown[]> => (await pg.query(REFUND_TOTALS_SQL, [orderId])).rows;
const refundedFlag = async (pg: PGlite, orderId: string): Promise<boolean> =>
  (await pg.query<{ refunded: boolean }>(ORDER_STATUS_SQL, [orderId])).rows[0]?.refunded ?? false;

describe('recording a refund', () => {
  it('records a refund of a recorded order once and returns its id', async () => {
    const pg = await fresh();
    await record(pg, '7000000001', '84000');
    expect(await refund(pg, '9000000001', '7000000001', '24000')).toEqual([{ refund_id: '9000000001' }]);
  });

  it('a second delivery of the same refund records nothing', async () => {
    const pg = await fresh();
    await record(pg, '7000000001', '84000');
    await refund(pg, '9000000001', '7000000001', '24000');
    expect(await refund(pg, '9000000001', '7000000001', '24000')).toEqual([]);
    expect((await pg.query('SELECT count(*)::int AS n FROM order_refunds')).rows).toEqual([{ n: 1 }]);
  });

  it('a refund for an order the store never recorded records nothing', async () => {
    const pg = await fresh();
    expect(await refund(pg, '9000000001', '9999999999999', '24000')).toEqual([]);
    expect((await pg.query('SELECT count(*)::int AS n FROM order_refunds')).rows).toEqual([{ n: 0 }]);
  });

  it('a refund that moved no money records nothing', async () => {
    const pg = await fresh();
    await record(pg, '7000000001', '84000');
    expect(await refund(pg, '9000000001', '7000000001', '0')).toEqual([]);
  });

  it('deleting an order removes its refunds', async () => {
    const pg = await fresh();
    await record(pg, '7000000001', '84000');
    await refund(pg, '9000000001', '7000000001', '24000');
    await pg.query('DELETE FROM orders WHERE order_id = $1', ['7000000001']);
    expect((await pg.query('SELECT count(*)::int AS n FROM order_refunds')).rows).toEqual([{ n: 0 }]);
  });

  it('the order total is stored at intake, and blank when the payload has none', async () => {
    const pg = await fresh();
    await record(pg, '7000000001', '84000.50');
    await record(pg, '7000000002', '');
    expect((await pg.query('SELECT order_id, total_amount::float8 AS t FROM orders ORDER BY order_id')).rows).toEqual([
      { order_id: '7000000001', t: 84000.5 },
      { order_id: '7000000002', t: null },
    ]);
  });
});

describe('the refund totals', () => {
  it('a partial refund sums what was refunded and is not full', async () => {
    const pg = await fresh();
    await record(pg, '7000000001', '84000');
    await refund(pg, '9000000001', '7000000001', '24000');
    expect(await totals(pg, '7000000001')).toEqual([{ order_number: '#T7000000001', refunded_total: 24000, fully_refunded: false, cancelled: false }]);
  });

  it('refunds that add up to the total make a full refund, across several refunds', async () => {
    const pg = await fresh();
    await record(pg, '7000000001', '84000');
    await refund(pg, '9000000001', '7000000001', '24000');
    await refund(pg, '9000000002', '7000000001', '60000');
    expect(await totals(pg, '7000000001')).toEqual([{ order_number: '#T7000000001', refunded_total: 84000, fully_refunded: true, cancelled: false }]);
  });

  it('an order recorded before totals were kept is never called fully refunded', async () => {
    const pg = await fresh();
    await record(pg, '7000000001', '');
    await refund(pg, '9000000001', '7000000001', '84000');
    expect(await totals(pg, '7000000001')).toEqual([{ order_number: '#T7000000001', refunded_total: 84000, fully_refunded: null, cancelled: false }]);
  });

  it('reports a cancelled order as cancelled', async () => {
    const pg = await fresh();
    await record(pg, '7000000001', '84000');
    await pg.query(CANCELLATION_SQL, ['7000000001']);
    await refund(pg, '9000000001', '7000000001', '84000');
    expect(await totals(pg, '7000000001')).toEqual([{ order_number: '#T7000000001', refunded_total: 84000, fully_refunded: true, cancelled: true }]);
  });
});

describe('the status check', () => {
  it('reads refunded only once the refunds cover the whole order', async () => {
    const pg = await fresh();
    await record(pg, '7000000001', '84000');
    expect(await refundedFlag(pg, '7000000001')).toBe(false);
    await refund(pg, '9000000001', '7000000001', '24000');
    expect(await refundedFlag(pg, '7000000001')).toBe(false);
    await refund(pg, '9000000002', '7000000001', '60000');
    expect(await refundedFlag(pg, '7000000001')).toBe(true);
  });

  it('an order with no known total never reads refunded', async () => {
    const pg = await fresh();
    await record(pg, '7000000001', '');
    await refund(pg, '9000000001', '7000000001', '84000');
    expect(await refundedFlag(pg, '7000000001')).toBe(false);
  });

  it('an order the store never recorded reads not refunded', async () => {
    const pg = await fresh();
    expect(await refundedFlag(pg, '9999999999999')).toBe(false);
  });
});

describe('the reminder and the guide, end to end from the status query', () => {
  const assignment = (file: string, node: string, name: string): string => {
    const wf = JSON.parse(readFileSync(`workflows/${file}`, 'utf8')) as { nodes: { name: string; parameters: { assignments?: { assignments: { name: string; value: string }[] } } }[] };
    const value = wf.nodes.find((n) => n.name === node)?.parameters.assignments?.assignments.find((a) => a.name === name)?.value ?? '';
    return value.replace(/^=\{\{\s*/, '').replace(/\s*\}\}$/, '');
  };
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- evaluates this repo's own committed workflow expression, never input
  const evaluate = (expression: string, $json: unknown): unknown => (new Function('$json', `return (${expression});`) as (json: unknown) => unknown)($json);

  it('a fully refunded order reaches the reminder as skipped, a partly refunded one does not', async () => {
    const pg = await fresh();
    await record(pg, '7000000001', '84000');
    const order = { ...normalize(fx('two-methods')), order_id: '7000000001', customer_id: '8000000001' };
    const send = async (): Promise<string> => {
      const row = (await pg.query(ORDER_STATUS_SQL, ['7000000001'])).rows[0];
      const status = evaluate(assignment('reorder-reminder.json', 'Collect reminder input', 'status'), row) as Parameters<typeof reminder>[0]['status'];
      const out = reminder({ order, variants: [], status, store: 'nubandina-demo', days: 21 });
      return out.reason;
    };
    await refund(pg, '9000000001', '7000000001', '24000');
    expect(await send()).not.toBe('refunded');
    await refund(pg, '9000000002', '7000000001', '60000');
    expect(await send()).toBe('refunded');
  });
});
