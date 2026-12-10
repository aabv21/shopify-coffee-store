import type { NormalizedRefund, ShopifyRefundPayload } from './types.ts';

function toNumber(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === '') throw new Error('Refund payload has an invalid amount');
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error('Refund payload has an invalid amount');
  return n;
}

export function run(refund: ShopifyRefundPayload): NormalizedRefund {
  const refundId = refund.admin_graphql_api_id ? refund.admin_graphql_api_id.replace('gid://shopify/Refund/', '') : (refund.id == null ? '' : String(refund.id));
  if (refundId === '') throw new Error('Refund payload has no refund id');
  const orderId = refund.order_id == null ? '' : String(refund.order_id);
  if (orderId === '') throw new Error('Refund payload has no order id');

  // Failed and errored transactions moved no money; a sale is not a refund.
  const moved = (refund.transactions ?? []).filter((t) => t.kind === 'refund' && t.status !== 'failure' && t.status !== 'error');
  // The shop-currency amount when Shopify sends one, so a presentment currency can't skew the full-refund test.
  // Money is summed in cents so that 0.1 + 0.2 style float drift never reaches the database.
  const cents = moved.reduce((sum, t) => sum + Math.round(toNumber(t.amount_set?.shop_money?.amount ?? t.amount) * 100), 0);

  return {
    refund_id: refundId,
    order_id: orderId,
    amount: cents / 100,
    currency: moved[0]?.amount_set?.shop_money?.currency_code ?? moved[0]?.currency ?? '',
    created_at: refund.created_at ?? '',
    note: (refund.note ?? '').trim(),
  };
}
