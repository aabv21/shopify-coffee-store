import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { run } from '../../src/nodes/normalize-refund.ts';
import type { ShopifyRefundPayload } from '../../src/nodes/types.ts';
import { runCodeNode } from '../lib/code-node.ts';

const fixture = JSON.parse(readFileSync('tests/fixtures/refunds/partial.json', 'utf8')) as ShopifyRefundPayload;

it('reads the refund id, the order id, the amount, the time and the note', () =>
  expect(run(fixture)).toEqual({
    refund_id: '9000000001',
    order_id: '7000000001',
    amount: 24000,
    currency: 'COP',
    created_at: '2026-11-05T10:30:00-05:00',
    note: 'One bag arrived damaged',
  }));

it('prefers the GraphQL id and strips its prefix', () =>
  expect(run({ ...fixture, id: undefined, admin_graphql_api_id: 'gid://shopify/Refund/55' }).refund_id).toBe('55'));

it('sums every refund transaction and ignores sales, failures and errors', () => {
  const transactions = [
    { kind: 'refund', status: 'success', amount: '10000.00', currency: 'COP' },
    { kind: 'refund', status: 'pending', amount: '5000.50', currency: 'COP' },
    { kind: 'refund', status: 'failure', amount: '99999', currency: 'COP' },
    { kind: 'refund', status: 'error', amount: '99999', currency: 'COP' },
    { kind: 'sale', status: 'success', amount: '99999', currency: 'COP' },
  ];
  expect(run({ ...fixture, transactions }).amount).toBe(15000.5);
});

it('prefers the shop-currency amount of a transaction over its presentment amount', () => {
  const transactions = [{ kind: 'refund', status: 'success', amount: '12.00', currency: 'USD', amount_set: { shop_money: { amount: '48000.00', currency_code: 'COP' } } }];
  expect(run({ ...fixture, transactions }).amount).toBe(48000);
});

it('a refund with no transactions has an amount of 0', () => {
  expect(run({ ...fixture, transactions: [] }).amount).toBe(0);
  expect(run({ ...fixture, transactions: undefined }).amount).toBe(0);
});

it('a blank note and a missing time read as empty strings', () => {
  const out = run({ ...fixture, note: null, created_at: undefined });
  expect([out.note, out.created_at]).toEqual(['', '']);
});

it('throws when the payload has no refund id or no order id', () => {
  expect(() => run({ ...fixture, id: undefined, admin_graphql_api_id: undefined })).toThrow('no refund id');
  expect(() => run({ ...fixture, order_id: null })).toThrow('no order id');
});

it('throws on an amount that is not a number', () =>
  expect(() => run({ ...fixture, transactions: [{ kind: 'refund', status: 'success', amount: 'abc' }] })).toThrow('invalid amount'));

it('the built Code node does the same', () =>
  expect(runCodeNode('refund-order.json', 'Normalize refund', fixture)).toEqual([{ json: run(fixture) }]));
