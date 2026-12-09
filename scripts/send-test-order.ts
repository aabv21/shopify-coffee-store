// The only way to exercise shopify-orders' real HMAC check before a live store exists; the dev
// harness bypasses it.
import { createHmac } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadDotEnv } from './lib/compose.ts';
import { CANCEL_TRIGGER_WEBHOOK_ID, REFUND_TRIGGER_WEBHOOK_ID, TRIGGER_WEBHOOK_ID } from './lib/manifest.ts';
import type { ShopifyOrderPayload, ShopifyRefundPayload } from '../src/nodes/types.ts';

const ORDER_ID_RE = /^\d+$/;
const AMOUNT_RE = /^\d+$|^\d+\.\d{1,2}$/;

const API_VERSION = '2026-10';

export function signShopifyBody(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body, 'utf8').digest('base64');
}

export function buildTestOrder(fixture: ShopifyOrderPayload, orderId: string): ShopifyOrderPayload {
  return {
    ...fixture,
    id: Number(orderId),
    admin_graphql_api_id: `gid://shopify/Order/${orderId}`,
    name: `#T${orderId}`,
  };
}

/** A refund fixture for a test order: `amount`, when given, replaces the fixture's refund transaction amount. */
export function buildTestRefund(fixture: ShopifyRefundPayload, orderId: string, refundId: string, amount?: string): ShopifyRefundPayload {
  return {
    ...fixture,
    id: Number(refundId),
    admin_graphql_api_id: `gid://shopify/Refund/${refundId}`,
    order_id: Number(orderId),
    transactions: (fixture.transactions ?? []).map((t) => (amount === undefined ? t : { ...t, amount })),
  };
}

export interface WebhookRequest {
  headers: Record<string, string>;
  body: string;
}

/** `tamper` changes the body after signing, so the signature no longer matches what's sent. */
export function buildWebhookRequest(o: { body: string; secret: string; store: string; tamper: boolean; topic: 'orders/create' | 'orders/cancelled' | 'refunds/create' }): WebhookRequest {
  const signature = signShopifyBody(o.body, o.secret);
  return {
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Topic': o.topic,
      'X-Shopify-Hmac-Sha256': signature,
      'X-Shopify-Shop-Domain': `${o.store}.myshopify.com`,
      'X-Shopify-API-Version': API_VERSION,
    },
    body: o.tamper ? `${o.body} ` : o.body,
  };
}

/** A Shopify Trigger's fixed webhook path: the order trigger's by default, the cancellation trigger's, or the refund trigger's. */
export function webhookUrl(n8nUrl: string, webhookId: string = TRIGGER_WEBHOOK_ID): string {
  return `${n8nUrl}/webhook/${webhookId}/webhook`;
}

function readFlagValue(argv: readonly string[], index: number, flag: string): string {
  const value = argv[index + 1];
  if (value === undefined) throw new Error(`${flag} needs a value`);
  return value;
}

export interface SendArgs {
  fixture: string;
  orderId: string;
  tamper: boolean;
  cancel: boolean;
  refund: boolean;
  refundId: string;
  /** Overrides the refund fixture's amount; digits with an optional decimal part. */
  amount?: string;
}

export function parseArgs(argv: readonly string[]): SendArgs {
  let fixture: string | undefined;
  let orderId = String(Date.now());
  let tamper = false;
  let cancel = false;
  let refund = false;
  let refundId = String(Date.now());
  let amount: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    // eslint-disable-next-line security/detect-object-injection -- i walks argv's own indices, not user-controlled keys
    const arg = argv[i];
    if (arg === undefined) continue; // unreachable while i < argv.length; narrows arg to string below
    if (arg === '--fixture') {
      fixture = readFlagValue(argv, i, '--fixture');
      i += 1;
    } else if (arg === '--order-id') {
      orderId = readFlagValue(argv, i, '--order-id');
      i += 1;
    } else if (arg === '--tamper') {
      tamper = true;
    } else if (arg === '--cancel') {
      cancel = true;
    } else if (arg === '--refund') {
      refund = true;
    } else if (arg === '--refund-id') {
      refundId = readFlagValue(argv, i, '--refund-id');
      i += 1;
    } else if (arg === '--amount') {
      amount = readFlagValue(argv, i, '--amount');
      i += 1;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  if (!ORDER_ID_RE.test(orderId)) throw new Error('--order-id must be all digits');
  if (!ORDER_ID_RE.test(refundId)) throw new Error('--refund-id must be all digits');
  if (amount !== undefined && !AMOUNT_RE.test(amount)) throw new Error('--amount must be digits with an optional decimal part');
  if (cancel && refund) throw new Error('--cancel and --refund are exclusive');
  const fallback = refund ? 'partial' : cancel ? 'cancelled' : 'below-threshold';
  return { fixture: fixture ?? fallback, orderId, tamper, cancel, refund, refundId, ...(amount === undefined ? {} : { amount }) };
}

/** The path to a fixture order, throwing a clear message instead of letting a typo surface as an ENOENT. */
export function fixturePath(fixture: string, kind: 'orders' | 'refunds' = 'orders'): string {
  const path = `tests/fixtures/${kind}/${fixture}.json`;
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- path is built from a CLI argument the operator passes on purpose, not user input
  if (!existsSync(path)) throw new Error(`unknown fixture: ${fixture}`);
  return path;
}

async function main(): Promise<void> {
  loadDotEnv();
  const n8nUrl = process.env.N8N_URL;
  const store = process.env.SHOPIFY_STORE;
  const secret = process.env.SHOPIFY_CLIENT_SECRET;
  if (!n8nUrl || !store || !secret) throw new Error('N8N_URL, SHOPIFY_STORE, and SHOPIFY_CLIENT_SECRET must all be set in .env');

  const { fixture, orderId, tamper, cancel, refund, refundId, amount } = parseArgs(process.argv.slice(2));
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- path comes from fixturePath, which only ever reads under tests/fixtures/
  const raw = JSON.parse(readFileSync(fixturePath(fixture, refund ? 'refunds' : 'orders'), 'utf8')) as ShopifyOrderPayload & ShopifyRefundPayload;
  const body = JSON.stringify(refund ? buildTestRefund(raw, orderId, refundId, amount) : buildTestOrder(raw, orderId));

  const topic = refund ? 'refunds/create' : cancel ? 'orders/cancelled' : 'orders/create';
  const request = buildWebhookRequest({ body, secret, store, tamper, topic });
  console.log(refund ? `order id: ${orderId}, refund id: ${refundId}` : `order id: ${orderId}`);

  const webhookId = refund ? REFUND_TRIGGER_WEBHOOK_ID : cancel ? CANCEL_TRIGGER_WEBHOOK_ID : TRIGGER_WEBHOOK_ID;
  const res = await fetch(webhookUrl(n8nUrl, webhookId), { method: 'POST', headers: request.headers, body: request.body });
  console.log(`HTTP ${String(res.status)}: ${await res.text()}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
