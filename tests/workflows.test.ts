import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { expect, it, test } from 'vitest';
import { STORE_TIMEZONE } from '../src/lib/locale.ts';
import { CANCEL_TRIGGER_WEBHOOK_ID, CREDENTIALS, REFUND_TRIGGER_WEBHOOK_ID } from '../scripts/lib/manifest.ts';
import { CANCELLATION_SQL, ORDER_STATUS_SQL, REFUND_SQL, REFUND_TOTALS_SQL } from './lib/pglite.ts';
import { listJsonFiles } from '../scripts/lib/list-json-files.ts';
import type { WorkflowJson, WorkflowNode } from '../scripts/lib/workflow-types.ts';

const wf = (f: string) => JSON.parse(readFileSync(`workflows/${f}`, 'utf8')) as WorkflowJson;
const node = (f: string, name: string): WorkflowNode => {
  const n = wf(f).nodes.find((x) => x.name === name);
  if (!n) throw new Error(`${f}: no node ${name}`);
  return n;
};
const params = (f: string, name: string) => JSON.stringify(node(f, name).parameters);
const allWorkflows = () => listJsonFiles('workflows').map((path) => ({ file: basename(path), wf: JSON.parse(readFileSync(path, 'utf8')) as WorkflowJson }));

it('load-config reads the mounted config file', () => expect(params('load-config.json', 'Read config file')).toContain('/files/config/config.json'));
it('load-config accepts all caller data on its trigger', () => expect(params('load-config.json', 'When called')).toContain('"inputSource":"passthrough"'));
it('load-config names no error workflow, because error-handler calls it and would loop', () =>
  expect((wf('load-config.json').settings as Record<string, unknown>).errorWorkflow).toBeUndefined());
it('load-config reads the config file loudly instead of silently skipping a missing one', () => {
  const n = node('load-config.json', 'Read config file');
  expect(n.alwaysOutputData).toBe(true);
  expect(n.executeOnce).toBe(true);
});

it('error emails reach the owner, built in the team locale by a Code node from the error data', () => {
  const p = params('error-handler.json', 'Email owner');
  expect(p).toContain("$('Load config').first().json.config.owner_email");
  // A failed Code node (task runner down) still sends an English alert from the trigger data.
  expect(node('error-handler.json', 'Build error alert').onError).toBe('continueRegularOutput');
  expect(node('error-handler.json', 'Email owner').parameters).toMatchObject({
    subject: "={{ $json.subject ?? '[Nubandina demo] Workflow failed: ' + ($('On workflow error').first().json.workflow?.name ?? 'unknown') }}",
    message:
      "={{ $json.text ?? 'The alert could not be built in the team language. Error: ' + ($('On workflow error').first().json.execution?.error?.message ?? $('On workflow error').first().json.trigger?.error?.message ?? 'unknown') }}",
    emailType: 'text',
  });
  expect(p).toContain('"appendAttribution":false');
  const collect = params('error-handler.json', 'Collect alert input');
  expect(collect).toContain("$('On workflow error').first().json");
  expect(collect).toContain("$json.config.team_locale ?? ''");
  expect(collect).toContain(`$now.setZone('${STORE_TIMEZONE}').toFormat('yyyy-LL-dd HH:mm')`);
  const connections = wf('error-handler.json').connections as Record<string, { main?: { node: string }[][] }>;
  expect(connections['Load config']?.main?.[0]?.map((c) => c.node)).toEqual(['Collect alert input']);
  expect(connections['Collect alert input']?.main?.[0]?.map((c) => c.node)).toEqual(['Build error alert']);
  expect(connections['Build error alert']?.main?.[0]?.map((c) => c.node)).toEqual(['Email owner']);
});

it('the entry trigger is the HMAC-checking Shopify Trigger on orders/create', () => {
  const t = node('shopify-orders.json', 'Receive order');
  expect([t.type, t.webhookId, t.parameters.topic, t.parameters.authentication, t.credentials?.shopifyAccessTokenApi?.id])
    .toEqual(['n8n-nodes-base.shopifyTrigger', '4b1d2c3e-5f60-4a7b-8c9d-0e1f2a3b4c5d', 'orders/create', 'accessToken', 'nbcCredShopify01']);
});
it('the entry hands every order to intake-order, waiting, with no mapping and no retry', () => {
  const n = node('shopify-orders.json', 'Hand to intake');
  expect(JSON.stringify(n.parameters)).toContain('nbcIntakeOrder01');
  expect(n.parameters.options).toMatchObject({ waitForSubWorkflow: true });
  expect(n.parameters.workflowInputs).toBeUndefined();
  expect(n.retryOnFail).not.toBe(true);
});

it('the idempotency gate inserts on the primary key and tests the returned id', () => {
  const recordOrder = params('intake-order.json', 'Record order');
  expect(recordOrder).toContain("VALUES ($1, $2, NULLIF($3, ''), NULLIF($4, '')::numeric)");
  expect(recordOrder).toContain('ON CONFLICT (order_id) DO NOTHING RETURNING order_id');
  expect(node('intake-order.json', 'Record order').parameters.options).toMatchObject({
    queryReplacement: "={{ $json.order_id }},{{ $json.order_number }},{{ $json.customer_id ?? '' }},{{ $('When called').first().json.total_price_set?.shop_money?.amount ?? $json.total ?? '' }}",
  });
  const gate = node('intake-order.json', 'Is new order?').parameters;
  const conditions = gate.conditions as { conditions: { leftValue: string; operator: { operation: string } }[] };
  expect(conditions.conditions).toMatchObject([{ leftValue: '={{ $json.order_id }}', operator: { operation: 'notEmpty' } }]);
  expect(conditions.conditions).toHaveLength(1);
});
it('a new order reaches Load config and a duplicate reaches nothing else', () => {
  const connections = wf('intake-order.json').connections as Record<string, { main?: { node: string }[][] }>;
  const outputs = connections['Is new order?']?.main ?? [];
  expect(outputs[0]?.map((c) => c.node)).toEqual(['Load config']);
  expect(outputs[1] ?? []).toEqual([]);
});

it('the core runs without holding the entry execution', () => {
  const p = node('intake-order.json', 'Process order').parameters;
  expect(JSON.stringify(p)).toContain('nbcProcessOrder1');
  expect(p.options).toMatchObject({ waitForSubWorkflow: false });
});
it('Process order calls once per order and passes order and config as objects with nulls intact', () => {
  const n = node('intake-order.json', 'Process order');
  expect(n.parameters.mode).toBe('each');
  const inputs = n.parameters.workflowInputs as { attemptToConvertTypes?: boolean; convertFieldsToString?: boolean; value?: Record<string, string> };
  expect(inputs.attemptToConvertTypes).toBe(false);
  expect(inputs.convertFieldsToString).toBe(false);
  expect(inputs.value?.order).toContain("$('Normalize order').first().json");
  expect(inputs.value?.config).toBe('={{ $json.config }}');
});

it('every Postgres node across the workflows is pinned at 2.8 or later', () => {
  let seen = 0;
  for (const { file, wf: w } of allWorkflows()) {
    for (const n of w.nodes) {
      if (n.type === 'n8n-nodes-base.postgres') {
        seen += 1;
        expect(n.typeVersion, `${file} › ${n.name}`).toBeGreaterThanOrEqual(2.8);
      }
    }
  }
  expect(seen).toBeGreaterThan(0);
});
// n8n 2.45.6's Gmail node calls GET users/me/profile when options.senderName is set, which the
// gmail.send-only credential can't authorize, so the send would fail with a 403.
it('no Gmail node sets senderName while its credential is scoped to gmail.send only', () => {
  const gmailCred = CREDENTIALS.find((c) => c.type === 'gmailOAuth2');
  if (!gmailCred) throw new Error('no gmailOAuth2 credential in the manifest');
  const scopeData = gmailCred.data({});
  expect(scopeData.customScopes).toBe(true);
  expect(scopeData.enabledScopes).toBe('https://www.googleapis.com/auth/gmail.send');

  let seen = 0;
  for (const { file, wf: w } of allWorkflows()) {
    for (const n of w.nodes) {
      if (n.type !== 'n8n-nodes-base.gmail') continue;
      if (n.credentials?.gmailOAuth2?.id !== gmailCred.id) continue;
      seen += 1;
      const options = n.parameters.options as Record<string, unknown> | undefined;
      expect(options?.senderName, `${file} › ${n.name}`).toBeUndefined();
    }
  }
  expect(seen).toBeGreaterThan(0);
});

it('no Execute Workflow node retries, across all workflows', () => {
  let seen = 0;
  for (const { file, wf: w } of allWorkflows()) {
    for (const n of w.nodes) {
      if (n.type === 'n8n-nodes-base.executeWorkflow') {
        seen += 1;
        expect(n.retryOnFail, `${file} › ${n.name}`).not.toBe(true);
      }
    }
  }
  expect(seen).toBeGreaterThan(0);
});

// A saved manual execution keeps every node's input and output, and every workflow here can
// receive order data, so none may save one; docs/database.md "Retention" explains.
const workflowFiles = listJsonFiles('workflows').map((path) => basename(path));

it('workflows/ is not empty, so the check below covers something', () => {
  expect(workflowFiles.length).toBeGreaterThan(0);
});

test.each(workflowFiles)('%s runs in the store time zone', (file) => {
  expect((wf(file).settings as Record<string, unknown>).timezone).toBe(STORE_TIMEZONE);
});

test.each(workflowFiles)('%s never saves a manual execution', (file) => {
  expect((wf(file).settings as Record<string, unknown>).saveManualExecutions).toBe(false);
});

it('the sheet upsert is keyed by order number and writes raw values', () => {
  const p = node('process-order.json', 'Upsert order row').parameters;
  expect(p.operation).toBe('appendOrUpdate');
  expect((p.columns as { matchingColumns: string[] }).matchingColumns).toEqual(['order_number']);
  expect(p.sheetName).toMatchObject({ mode: 'name' });
  expect(p.documentId).toMatchObject({ mode: 'id' });
  expect(p.options).toMatchObject({ cellFormat: 'RAW' });
  expect(JSON.stringify(p)).toContain('config.google.orders_sheet_id');
});
it('the owner email is plain text to the configured owner, built in the team locale after the upsert', () => {
  const p = node('process-order.json', 'Email owner').parameters;
  expect([p.emailType, JSON.stringify(p).includes('config.owner_email')]).toEqual(['text', true]);
  expect(p).toMatchObject({ subject: '={{ $json.subject }}', message: '={{ $json.text }}' });
  expect(p.options).toMatchObject({ appendAttribution: false });
  const collect = params('process-order.json', 'Collect summary input');
  expect(collect).toContain("$('Build order row').first().json");
  expect(collect).toContain("config.team_locale ?? ''");
  const connections = wf('process-order.json').connections as Record<string, { main?: { node: string }[][] }>;
  expect(connections['Upsert order row']?.main?.[0]?.map((c) => c.node)).toEqual(['Collect summary input']);
  expect(connections['Collect summary input']?.main?.[0]?.map((c) => c.node)).toEqual(['Build owner summary']);
  expect(connections['Build owner summary']?.main?.[0]?.map((c) => c.node)).toEqual(['Email owner']);
});
// An execution already past these Set nodes, or a config from before the locale keys, carries no
// locale at all: '' reaches the Code node, which reads it as English.
it('the low-stock alert follows the team locale and the guide falls back to the default locale', () => {
  expect(params('process-order.json', 'Collect stock input')).toContain("config.team_locale ?? ''");
  expect(params('process-order.json', 'Collect guide input')).toContain("config.default_locale ?? ''");
});
it('stock and brew methods come from one authenticated GraphQL call', () => {
  const n = node('process-order.json', 'Read stock and brew methods');
  expect(n.type).toBe('n8n-nodes-base.graphql');
  const p = n.parameters;
  expect([p.authentication, p.nodeCredentialType]).toEqual(['predefinedCredentialType', 'shopifyAccessTokenApi']);
  for (const s of ['/graphql.json', 'inventoryQuantity', 'brew_method', 'variant_gids']) expect(JSON.stringify(p)).toContain(s);
});
it('the low-stock gate checks the report length with a plain greater-than', () => {
  const gate = node('process-order.json', 'Any low stock?').parameters;
  const conditions = gate.conditions as { conditions: { leftValue: string; operator: { operation: string }; rightValue: unknown }[] };
  expect(conditions.conditions).toMatchObject([{ leftValue: '={{ $json.low_stock.length }}', operator: { operation: 'gt' }, rightValue: 0 }]);
  expect(conditions.conditions).toHaveLength(1);
});
it('the stock check chains from Email owner to the low-stock gate, and both branches reach the wait', () => {
  const connections = wf('process-order.json').connections as Record<string, { main?: { node: string }[][] }>;
  expect(connections['Email owner']?.main?.[0]?.map((c) => c.node)).toEqual(['Read stock and brew methods']);
  expect(connections['Read stock and brew methods']?.main?.[0]?.map((c) => c.node)).toEqual(['Collect stock input']);
  expect(connections['Collect stock input']?.main?.[0]?.map((c) => c.node)).toEqual(['Select low-stock variants']);
  expect(connections['Select low-stock variants']?.main?.[0]?.map((c) => c.node)).toEqual(['Any low stock?']);
  const gateOutputs = connections['Any low stock?']?.main ?? [];
  expect(gateOutputs[0]?.map((c) => c.node)).toEqual(['Email low-stock alert']);
  expect(gateOutputs[1]?.map((c) => c.node)).toEqual(['Wait before guide']);
  expect(connections['Email low-stock alert']?.main?.[0]?.map((c) => c.node)).toEqual(['Wait before guide']);
});

it('the guide waits a persisted, configurable number of minutes', () => {
  const p = node('process-order.json', 'Wait before guide').parameters;
  expect(p.resume ?? 'timeInterval').toBe('timeInterval');
  expect(p.unit).toBe('minutes');
  expect(String(p.amount)).toContain('guide_delay_minutes');
});
it('the guides are read from the mounted file after the wait and sent as HTML', () => {
  expect(params('process-order.json', 'Read brewing guides')).toContain('/files/data/brewing-guides.json');
  const readNode = node('process-order.json', 'Read brewing guides');
  expect(readNode.alwaysOutputData).toBe(true);
  const p = node('process-order.json', 'Email brewing guide').parameters;
  expect(p.emailType ?? 'html').toBe('html');
  expect(p.options).toMatchObject({ appendAttribution: false });
});
it('the guide chain runs from the wait to the conditional send, with the no-guide branch going straight to the reminder gate', () => {
  const connections = wf('process-order.json').connections as Record<string, { main?: { node: string }[][] }>;
  expect(connections['Wait before guide']?.main?.[0]?.map((c) => c.node)).toEqual(['Check order status']);
  expect(connections['Still active?']?.main?.[0]?.map((c) => c.node)).toEqual(['Read brewing guides']);
  expect(connections['Read brewing guides']?.main?.[0]?.map((c) => c.node)).toEqual(['Parse guides']);
  expect(connections['Parse guides']?.main?.[0]?.map((c) => c.node)).toEqual(['Collect guide input']);
  expect(connections['Collect guide input']?.main?.[0]?.map((c) => c.node)).toEqual(['Build guide email']);
  expect(connections['Build guide email']?.main?.[0]?.map((c) => c.node)).toEqual(['Has guide email?']);
  const guideGateOutputs = connections['Has guide email?']?.main ?? [];
  expect(guideGateOutputs[0]?.map((c) => c.node)).toEqual(['Email brewing guide']);
  expect(guideGateOutputs[1]?.map((c) => c.node)).toEqual(['Wants reminder?']);
});
it('the guide gate checks a plain boolean is true', () => {
  const gate = node('process-order.json', 'Has guide email?').parameters;
  const conditions = gate.conditions as { conditions: { leftValue: string; operator: { type: string; operation: string } }[] };
  expect(conditions.conditions).toMatchObject([{ leftValue: '={{ $json.send }}', operator: { type: 'boolean', operation: 'true' } }]);
  expect(conditions.conditions).toHaveLength(1);
});

it('the dev harness hands intake-order the order payload as the trigger would emit it', () => {
  const n = node('dev-harness.json', 'Call intake-order');
  expect(JSON.stringify(n.parameters)).toContain('nbcIntakeOrder01');
  expect(n.parameters.workflowInputs).toBeUndefined();
  expect(n.retryOnFail).not.toBe(true);

  const shape = node('dev-harness.json', 'Shape order item');
  expect(shape.parameters.mode).toBe('raw');
  expect(shape.parameters.jsonOutput).toBe('={{ $json.body.input }}');
  // includeOtherFields must not be true: it would leak the webhook's own headers, query, and body
  // wrapper onto the item instead of letting the raw order payload stand alone.
  expect(shape.parameters.includeOtherFields).not.toBe(true);

  const route = node('dev-harness.json', 'Route by target');
  const rules = (route.parameters.rules as { values: { outputKey: string }[] }).values;
  const intakeOrderOutputIndex = rules.findIndex((r) => r.outputKey === 'intake-order');
  expect(intakeOrderOutputIndex).toBeGreaterThanOrEqual(0);
  const connections = wf('dev-harness.json').connections as Record<string, { main?: { node: string }[][] }>;
  expect(connections['Route by target']?.main?.[intakeOrderOutputIndex]?.map((c) => c.node)).toEqual(['Shape order item']);
});

const connectionsOf = (f: string) => wf(f).connections as Record<string, { main?: { node: string }[][] }>;
const targets = (f: string, from: string, output = 0) => (connectionsOf(f)[from]?.main?.[output] ?? []).map((c) => c.node);

it('the cancellation entry is the HMAC-checking Shopify Trigger on orders/cancelled with its own webhook id', () => {
  const t = node('shopify-cancellations.json', 'Receive cancellation');
  expect([t.type, t.webhookId, t.parameters.topic, t.parameters.authentication, t.credentials?.shopifyAccessTokenApi?.id])
    .toEqual(['n8n-nodes-base.shopifyTrigger', CANCEL_TRIGGER_WEBHOOK_ID, 'orders/cancelled', 'accessToken', 'nbcCredShopify01']);
  expect(CANCEL_TRIGGER_WEBHOOK_ID).not.toBe(node('shopify-orders.json', 'Receive order').webhookId);
});
it('the cancellation entry hands every payload to cancel-order, waiting, with no mapping and no retry', () => {
  const n = node('shopify-cancellations.json', 'Hand to cancel-order');
  expect(JSON.stringify(n.parameters)).toContain('nbcCancelOrder01');
  expect(n.parameters.options).toMatchObject({ waitForSubWorkflow: true });
  expect(n.parameters.workflowInputs).toBeUndefined();
  expect(n.retryOnFail).not.toBe(true);
  expect(targets('shopify-cancellations.json', 'Receive cancellation')).toEqual(['Hand to cancel-order']);
});
it('cancel-order records the cancellation behind a gate, and a repeat or unknown order reaches nothing else', () => {
  expect(targets('cancel-order.json', 'Record cancellation')).toEqual(['Is first cancellation?']);
  const gate = node('cancel-order.json', 'Is first cancellation?').parameters.conditions as { conditions: { leftValue: string; operator: { operation: string } }[] };
  expect(gate.conditions).toMatchObject([{ leftValue: '={{ $json.order_id }}', operator: { operation: 'notEmpty' } }]);
  expect(targets('cancel-order.json', 'Is first cancellation?', 0)).toEqual(['Load config']);
  expect(targets('cancel-order.json', 'Is first cancellation?', 1)).toEqual([]);
});
it('cancel-order marks the Orders row by order_number, then emails the owner in plain text', () => {
  const mark = node('cancel-order.json', 'Mark order cancelled').parameters;
  expect(mark.operation).toBe('update');
  expect((mark.columns as { matchingColumns: string[] }).matchingColumns).toEqual(['order_number']);
  expect(mark.options).toMatchObject({ cellFormat: 'RAW' });
  expect(JSON.stringify(mark)).toContain('config.google.orders_sheet_id');
  expect(params('cancel-order.json', 'Collect cancelled row')).toContain('"value":"cancelled"');
  const mail = node('cancel-order.json', 'Email owner').parameters;
  expect(mail).toMatchObject({ emailType: 'text', subject: '={{ $json.subject }}', message: '={{ $json.text }}' });
  expect(mail.options).toMatchObject({ appendAttribution: false });
  expect(JSON.stringify(mail)).toContain('config.owner_email');
  expect(targets('cancel-order.json', 'Mark order cancelled')).toEqual(['Collect notice input']);
  expect(targets('cancel-order.json', 'Build cancellation notice')).toEqual(['Email owner']);
});
it('after the wait, process-order checks the order status and a cancelled or fully refunded order reaches neither the guide nor the reminder', () => {
  expect(targets('process-order.json', 'Wait before guide')).toEqual(['Check order status']);
  expect(targets('process-order.json', 'Check order status')).toEqual(['Still active?']);
  expect(targets('process-order.json', 'Still active?', 0)).toEqual(['Read brewing guides']);
  expect(targets('process-order.json', 'Still active?', 1)).toEqual([]);
  const gate = node('process-order.json', 'Still active?').parameters.conditions as { conditions: { leftValue: string; operator: { type: string; operation: string } }[] };
  expect(gate.conditions).toMatchObject([
    { leftValue: '={{ $json.cancelled }}', operator: { type: 'boolean', operation: 'false' } },
    { leftValue: '={{ $json.refunded }}', operator: { type: 'boolean', operation: 'false' } },
  ]);
});
it("Record cancellation and process-order's Check order status run exactly CANCELLATION_SQL and ORDER_STATUS_SQL", () => {
  expect(node('cancel-order.json', 'Record cancellation').parameters.query).toBe(CANCELLATION_SQL);
  expect(node('process-order.json', 'Check order status').parameters.query).toBe(ORDER_STATUS_SQL);
  expect(node('process-order.json', 'Check order status').parameters.options).toMatchObject({ queryReplacement: "={{ $('When called').first().json.order.order_id }}" });
});
it('every workflow names nbcErrorHandler1 except error-handler and load-config', () => {
  for (const { file, wf: w } of allWorkflows()) {
    const expected = file === 'error-handler.json' || file === 'load-config.json' ? undefined : 'nbcErrorHandler1';
    expect((w.settings as Record<string, unknown>).errorWorkflow, file).toBe(expected);
  }
});
it('the order row ends with status and from_finder columns, and the dev harness reaches cancel-order', () => {
  const schema = (node('process-order.json', 'Upsert order row').parameters.columns as { schema: { id: string }[] }).schema.map((c) => c.id);
  expect(schema.slice(-2)).toEqual(['status', 'from_finder']);
  const rules = (node('dev-harness.json', 'Route by target').parameters.rules as { values: { outputKey: string }[] }).values;
  const index = rules.findIndex((r) => r.outputKey === 'cancel-order');
  expect(index).toBeGreaterThanOrEqual(0);
  expect(targets('dev-harness.json', 'Route by target', index)).toEqual(['Shape cancellation item']);
  expect(targets('dev-harness.json', 'Shape cancellation item')).toEqual(['Call cancel-order']);
  expect(targets('dev-harness.json', 'Call cancel-order')).toEqual(['Respond with result']);
  expect(JSON.stringify(node('dev-harness.json', 'Call cancel-order').parameters)).toContain('nbcCancelOrder01');
});

it('the refund entry is the HMAC-checking Shopify Trigger on refunds/create with its own webhook id', () => {
  const t = node('shopify-refunds.json', 'Receive refund');
  expect([t.type, t.webhookId, t.parameters.topic, t.parameters.authentication, t.credentials?.shopifyAccessTokenApi?.id])
    .toEqual(['n8n-nodes-base.shopifyTrigger', REFUND_TRIGGER_WEBHOOK_ID, 'refunds/create', 'accessToken', 'nbcCredShopify01']);
  expect(new Set([REFUND_TRIGGER_WEBHOOK_ID, CANCEL_TRIGGER_WEBHOOK_ID, node('shopify-orders.json', 'Receive order').webhookId]).size).toBe(3);
});
it('the refund entry hands every payload to refund-order, waiting, with no mapping and no retry', () => {
  const n = node('shopify-refunds.json', 'Hand to refund-order');
  expect(JSON.stringify(n.parameters)).toContain('nbcRefundOrder01');
  expect(n.parameters.options).toMatchObject({ waitForSubWorkflow: true });
  expect(n.parameters.workflowInputs).toBeUndefined();
  expect(n.retryOnFail).not.toBe(true);
  expect(targets('shopify-refunds.json', 'Receive refund')).toEqual(['Hand to refund-order']);
});
it('refund-order records the refund behind a gate on the refund id, and a repeat, unknown order or zero refund reaches nothing else', () => {
  expect(targets('refund-order.json', 'Normalize refund')).toEqual(['Record refund']);
  expect(targets('refund-order.json', 'Record refund')).toEqual(['Is first refund?']);
  const gate = node('refund-order.json', 'Is first refund?').parameters.conditions as { conditions: { leftValue: string; operator: { operation: string } }[] };
  expect(gate.conditions).toMatchObject([{ leftValue: '={{ $json.refund_id }}', operator: { operation: 'notEmpty' } }]);
  expect(targets('refund-order.json', 'Is first refund?', 0)).toEqual(['Load config']);
  // The sum is read after the config checks, as late as possible before the sheet write, so two refunds in flight write the latest total.
  expect(targets('refund-order.json', 'Check config')).toEqual(['Read refund totals']);
  expect(targets('refund-order.json', 'Read refund totals')).toEqual(['Collect notice input']);
  expect(targets('refund-order.json', 'Is first refund?', 1)).toEqual([]);
});
it('refund-order marks the Orders row by order_number with status and refunded_amount, then emails the owner in plain text', () => {
  const mark = node('refund-order.json', 'Mark order refunded').parameters;
  expect(mark.operation).toBe('update');
  const columns = mark.columns as { matchingColumns: string[]; schema: { id: string }[] };
  expect(columns.matchingColumns).toEqual(['order_number']);
  expect(columns.schema.map((c) => c.id)).toEqual(['order_number', 'status', 'refunded_amount']);
  expect(mark.options).toMatchObject({ cellFormat: 'RAW' });
  expect(JSON.stringify(mark)).toContain('config.google.orders_sheet_id');
  // Explicit, not the node's default: a missing refunded_amount header is appended on the first refund.
  expect(mark.options).toMatchObject({ handlingExtraData: 'insertInNewColumn' });
  const row = params('refund-order.json', 'Collect refunded row');
  expect(row).toContain('$json.status');
  expect(row).toContain('$json.refunded_amount');
  const mail = node('refund-order.json', 'Email owner').parameters;
  expect(mail).toMatchObject({ emailType: 'text' });
  expect(mail.options).toMatchObject({ appendAttribution: false });
  expect(JSON.stringify(mail)).toContain('config.owner_email');
  expect(targets('refund-order.json', 'Build refund notice')).toEqual(['Collect refunded row']);
  expect(targets('refund-order.json', 'Mark order refunded')).toEqual(['Email owner']);
});
it("Record refund and Read refund totals run exactly REFUND_SQL and REFUND_TOTALS_SQL, and both status checks run ORDER_STATUS_SQL", () => {
  expect(node('refund-order.json', 'Record refund').parameters.query).toBe(REFUND_SQL);
  expect(node('refund-order.json', 'Read refund totals').parameters.query).toBe(REFUND_TOTALS_SQL);
  expect(node('reorder-reminder.json', 'Check order status').parameters.query).toBe(ORDER_STATUS_SQL);
});
it('intake-order stores the order total in the shop currency when Shopify sends one, and the dev harness reaches refund-order', () => {
  const replacement = (node('intake-order.json', 'Record order').parameters.options as { queryReplacement: string }).queryReplacement;
  expect(replacement).toContain('total_price_set?.shop_money?.amount');
  expect(replacement).toContain('$json.total');
  const rules = (node('dev-harness.json', 'Route by target').parameters.rules as { values: { outputKey: string }[] }).values;
  const index = rules.findIndex((r) => r.outputKey === 'refund-order');
  expect(index).toBeGreaterThanOrEqual(0);
  expect(targets('dev-harness.json', 'Route by target', index)).toEqual(['Shape refund item']);
  expect(targets('dev-harness.json', 'Shape refund item')).toEqual(['Call refund-order']);
  expect(targets('dev-harness.json', 'Call refund-order')).toEqual(['Respond with result']);
  expect(JSON.stringify(node('dev-harness.json', 'Call refund-order').parameters)).toContain('nbcRefundOrder01');
});

test.each(workflowFiles)('%s gives every node its own id, which n8n requires on import', (file) => {
  const ids = wf(file).nodes.map((n) => n.id);
  expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
});

it('process-order starts the reminder only with marketing consent, without waiting and without retry', () => {
  const gate = node('process-order.json', 'Wants reminder?').parameters.conditions as { conditions: { leftValue: string; operator: { type: string; operation: string } }[] };
  expect(gate.conditions).toMatchObject([{ leftValue: "={{ $('When called').first().json.order.accepts_marketing === true }}", operator: { type: 'boolean', operation: 'true' } }]);
  // The guide step ends in this gate whether or not a guide email was sent.
  expect(targets('process-order.json', 'Email brewing guide')).toEqual(['Wants reminder?']);
  expect(targets('process-order.json', 'Has guide email?', 1)).toEqual(['Wants reminder?']);
  expect(targets('process-order.json', 'Wants reminder?', 0)).toEqual(['Start reorder reminder']);
  expect(targets('process-order.json', 'Wants reminder?', 1)).toEqual([]);
  const start = node('process-order.json', 'Start reorder reminder');
  expect(JSON.stringify(start.parameters)).toContain('nbcReorderRemind');
  expect(start.parameters.options).toMatchObject({ waitForSubWorkflow: false });
  expect(start.parameters.mode).toBe('once');
  expect(start.retryOnFail).not.toBe(true);
  expect(JSON.stringify(start.parameters.workflowInputs)).toContain("$('Select low-stock variants').first().json.variants");
});
it('the reminder waits reorder_reminder_days in days, re-checks the order status, and emails only when Build reorder reminder says send', () => {
  expect(node('reorder-reminder.json', 'Wait before reminder').parameters).toMatchObject({ unit: 'days', amount: "={{ $('When called').first().json.config.reorder_reminder_days }}" });
  expect(targets('reorder-reminder.json', 'Wait before reminder')).toEqual(['Check order status']);
  expect(targets('reorder-reminder.json', 'Check order status')).toEqual(['Collect reminder input']);
  expect(targets('reorder-reminder.json', 'Collect reminder input')).toEqual(['Build reorder reminder']);
  expect(targets('reorder-reminder.json', 'Build reorder reminder')).toEqual(['Has reminder?']);
  const gate = node('reorder-reminder.json', 'Has reminder?').parameters.conditions as { conditions: { leftValue: string; operator: { type: string; operation: string } }[] };
  expect(gate.conditions).toMatchObject([{ leftValue: '={{ $json.send }}', operator: { type: 'boolean', operation: 'true' } }]);
  expect(targets('reorder-reminder.json', 'Has reminder?', 0)).toEqual(['Email reorder reminder']);
  expect(targets('reorder-reminder.json', 'Has reminder?', 1)).toEqual([]);
  const mail = node('reorder-reminder.json', 'Email reorder reminder').parameters;
  expect(mail).toMatchObject({ emailType: 'html', sendTo: '={{ $json.to }}', subject: '={{ $json.subject }}', message: '={{ $json.html }}' });
  expect(mail.options).toMatchObject({ appendAttribution: false });
  expect(params('reorder-reminder.json', 'When called')).toContain('"inputSource":"workflowInputs"');
});
it('process-order stays at 25 non-sticky nodes or fewer', () => {
  expect(wf('process-order.json').nodes.filter((n) => n.type !== 'n8n-nodes-base.stickyNote').length).toBeLessThanOrEqual(25);
});
it("the reminder's Check order status runs exactly ORDER_STATUS_SQL", () => {
  expect(node('reorder-reminder.json', 'Check order status').parameters.query).toBe(ORDER_STATUS_SQL);
  expect(node('reorder-reminder.json', 'Check order status').parameters.options).toMatchObject({ queryReplacement: "={{ $('When called').first().json.order.order_id }}" });
});
it('the reminder hands Build reorder reminder the status the query read, recorded and refunded included', () => {
  const p = params('reorder-reminder.json', 'Collect reminder input');
  expect(p).toContain('recorded: $json.recorded');
  expect(p).toContain('refunded: $json.refunded');
});
