import { expect, it } from 'vitest';
import { run, type RefundNoticeInput } from '../../src/nodes/refund-notice.ts';
import { runCodeNode } from '../lib/code-node.ts';

const base: RefundNoticeInput = {
  order_number: '#T1001',
  refund: { amount: 24000, currency: 'COP', created_at: '2026-11-05T15:30:00Z', note: 'One bag arrived damaged' },
  totals: { refunded_total: 24000, fully_refunded: false, cancelled: false },
  team_locale: 'en',
};

it('a partial refund sets "partially refunded" with the running total and writes the English notice', () =>
  expect(run(base)).toEqual({
    status: 'partially refunded',
    refunded_amount: 24000,
    subject: 'Order #T1001 partially refunded',
    text: [
      'Order #T1001 was partially refunded in Shopify.',
      'This refund: 24,000 COP',
      'Refunded so far: 24,000 COP',
      'Refunded at: 2026-11-05 10:30 America/Bogota',
      'Note: One bag arrived damaged',
      'Its Orders row now reads "partially refunded". A partial refund does not stop the reorder reminder.',
    ].join('\n'),
  }));

it('a refund that covers the order sets "refunded" and says the reminder is off', () => {
  const out = run({ ...base, totals: { refunded_total: 84000, fully_refunded: true, cancelled: false } });
  expect([out.status, out.refunded_amount, out.subject]).toEqual(['refunded', 84000, 'Order #T1001 refunded']);
  expect(out.text).toContain('Its Orders row now reads "refunded". No reorder reminder goes out for it, and a brewing guide still waiting is dropped.');
});

it('a refund on a cancelled order keeps the row "cancelled" and still reports the amount', () => {
  const out = run({ ...base, totals: { refunded_total: 84000, fully_refunded: true, cancelled: true } });
  expect(out.status).toBe('cancelled');
  expect(out.refunded_amount).toBe(84000);
  expect(out.text).toContain('Its Orders row keeps "cancelled"; the refunded amount is filled in.');
});

it('an order with no known total is never called fully or partially refunded, and the notice says so', () => {
  const out = run({ ...base, totals: { refunded_total: 84000, fully_refunded: null, cancelled: false } });
  expect([out.status, out.refunded_amount, out.subject]).toEqual(['refunded (order total unknown)', 84000, 'Order #T1001 refunded (order total unknown)']);
  expect(out.text).toContain('Order #T1001 was refunded in Shopify; its total was not recorded, so it is not known whether this covers the order.');
  expect(out.text).toContain('Its Orders row now reads "refunded (order total unknown)" with the amount refunded. The reorder reminder is not stopped.');
  const es = run({ ...base, team_locale: 'es', totals: { refunded_total: 84000, fully_refunded: null, cancelled: false } });
  expect(es.subject).toBe('Pedido #T1001 reembolsado (total del pedido desconocido)');
});

it('writes the Spanish notice when team_locale is es', () =>
  expect(run({ ...base, team_locale: 'es' })).toEqual({
    status: 'partially refunded',
    refunded_amount: 24000,
    subject: 'Pedido #T1001 reembolsado parcialmente',
    text: [
      'El pedido #T1001 se reembolsó parcialmente en Shopify.',
      'Este reembolso: 24.000 COP',
      'Reembolsado hasta ahora: 24.000 COP',
      'Reembolsado el: 2026-11-05 10:30 America/Bogota',
      'Nota: One bag arrived damaged',
      'Su fila en Orders ahora dice "partially refunded". Un reembolso parcial no detiene el recordatorio de recompra.',
    ].join('\n'),
  }));

it('omits the note line when there is no note, and a bad time reads unknown without throwing', () => {
  const out = run({ ...base, refund: { ...base.refund, note: '  ', created_at: 'nope' } });
  expect(out.text).not.toContain('Note:');
  expect(out.text).toContain('Refunded at: unknown America/Bogota');
});

it('a line break in the order number or note never reaches the subject, and the note stays on one line', () => {
  const out = run({ ...base, order_number: '#T1\r\nBcc: x', refund: { ...base.refund, note: 'a\nb' } });
  expect(out.subject).not.toMatch(/[\r\n]/);
  expect(out.text).toContain('Note: a b');
});

it('falls back to English for a locale it does not speak', () => expect(run({ ...base, team_locale: 'fr' }).subject).toBe('Order #T1001 partially refunded'));

it('the built Code node does the same', () => expect(runCodeNode('refund-order.json', 'Build refund notice', base)).toEqual([{ json: run(base) }]));
