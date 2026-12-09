export interface WorkflowEntry {
  id: string;
  name: string;
  file: string;
  publish: boolean;
  liveTrigger: boolean;
  /** A plain webhook path to poll after publishing. Never set for `shopify-orders`, whose trigger path must never be probed. */
  webhookPath?: string;
}

export interface CredentialEntry {
  id: string;
  name: string;
  type: string;
  env: readonly string[];
  data: (env: Readonly<Record<string, string>>) => Record<string, unknown>;
}

export interface CodeNodeEntry {
  file: string;
  node: string;
  source: string;
  why: string;
}

export const ERROR_WORKFLOW_ID = 'nbcErrorHandler1';

export const CONFIG_LOADER_ID = 'nbcLoadConfig001';

export const TRIGGER_WEBHOOK_ID = '4b1d2c3e-5f60-4a7b-8c9d-0e1f2a3b4c5d';

/** The cancellation trigger's own fixed webhook path segment, beside `TRIGGER_WEBHOOK_ID`. */
export const CANCEL_TRIGGER_WEBHOOK_ID = '7c2e9a14-3b5d-4f6e-8a1b-2c3d4e5f6a7b';

/** `env[key]` widened past `noUncheckedIndexedAccess`; callers only reach here once the key is known to be set. */
// eslint-disable-next-line security/detect-object-injection -- key is always one of this entry's own fixed `env` names
const readEnv = (env: Readonly<Record<string, string>>, key: string): string => env[key] ?? '';

/** The refund trigger's own fixed webhook path segment. */
export const REFUND_TRIGGER_WEBHOOK_ID = 'd4a8f1c2-6e3b-4b7a-9c5d-1e2f3a4b5c6d';

export const WORKFLOWS: readonly WorkflowEntry[] = [
  { id: CONFIG_LOADER_ID, name: 'Load config', file: 'load-config.json', publish: true, liveTrigger: false },
  { id: ERROR_WORKFLOW_ID, name: 'Error handler', file: 'error-handler.json', publish: true, liveTrigger: false },
  { id: 'nbcReorderRemind', name: 'Reorder reminder', file: 'reorder-reminder.json', publish: true, liveTrigger: false },
  { id: 'nbcProcessOrder1', name: 'Process order', file: 'process-order.json', publish: true, liveTrigger: false },
  { id: 'nbcIntakeOrder01', name: 'Intake order', file: 'intake-order.json', publish: true, liveTrigger: false },
  { id: 'nbcCancelOrder01', name: 'Cancel order', file: 'cancel-order.json', publish: true, liveTrigger: false },
  { id: 'nbcShopifyCancel', name: 'Shopify cancellations', file: 'shopify-cancellations.json', publish: true, liveTrigger: true },
  { id: 'nbcRefundOrder01', name: 'Refund order', file: 'refund-order.json', publish: true, liveTrigger: false },
  { id: 'nbcShopifyRefund', name: 'Shopify refunds', file: 'shopify-refunds.json', publish: true, liveTrigger: true },
  { id: 'nbcShopifyOrders', name: 'Shopify orders', file: 'shopify-orders.json', publish: true, liveTrigger: true },
  { id: 'nbcDevHarness001', name: 'Dev harness', file: 'dev-harness.json', publish: true, liveTrigger: false, webhookPath: 'dev' },
];

export const CREDENTIALS: readonly CredentialEntry[] = [
  {
    // The least-privilege runtime role, never APP_DB_USER, the schema owner (docs/database.md).
    id: 'nbcCredAppDb0001',
    name: 'App DB',
    type: 'postgres',
    env: ['APP_RUNTIME_DB_USER', 'APP_RUNTIME_DB_PASSWORD'],
    data: (env) => ({
      host: 'postgres',
      port: 5432,
      database: 'app',
      user: readEnv(env, 'APP_RUNTIME_DB_USER'),
      password: readEnv(env, 'APP_RUNTIME_DB_PASSWORD'),
      ssl: 'disable',
    }),
  },
  {
    id: 'nbcCredShopify01',
    name: 'Shopify Admin',
    type: 'shopifyAccessTokenApi',
    env: ['SHOPIFY_STORE', 'SHOPIFY_ACCESS_TOKEN', 'SHOPIFY_CLIENT_SECRET'],
    data: (env) => ({
      shopSubdomain: readEnv(env, 'SHOPIFY_STORE'),
      accessToken: readEnv(env, 'SHOPIFY_ACCESS_TOKEN'),
      appSecretKey: readEnv(env, 'SHOPIFY_CLIENT_SECRET'),
    }),
  },
  {
    id: 'nbcCredGSheets01',
    name: 'Google Sheets',
    type: 'googleSheetsOAuth2Api',
    env: ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET'],
    data: (env) => ({ clientId: readEnv(env, 'GOOGLE_OAUTH_CLIENT_ID'), clientSecret: readEnv(env, 'GOOGLE_OAUTH_CLIENT_SECRET') }),
  },
  {
    // Every Gmail node only sends, but n8n 2.45.6's default gmailOAuth2 scopes
    // (GmailOAuth2Api.credentials.js) also grant mailbox read and delete (https://mail.google.com/
    // and others), so this narrows consent to gmail.send.
    id: 'nbcCredGmail0001',
    name: 'Gmail',
    type: 'gmailOAuth2',
    env: ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET'],
    data: (env) => ({
      clientId: readEnv(env, 'GOOGLE_OAUTH_CLIENT_ID'),
      clientSecret: readEnv(env, 'GOOGLE_OAUTH_CLIENT_SECRET'),
      customScopes: true,
      enabledScopes: 'https://www.googleapis.com/auth/gmail.send',
    }),
  },
  {
    id: 'nbcCredDevToken1',
    name: 'Dev harness token',
    type: 'httpHeaderAuth',
    env: ['DEV_HARNESS_TOKEN'],
    data: (env) => ({ name: 'X-Dev-Token', value: readEnv(env, 'DEV_HARNESS_TOKEN') }),
  },
];

export const CODE_NODES: readonly CodeNodeEntry[] = [
  {
    file: 'intake-order.json',
    node: 'Normalize order',
    source: 'src/nodes/normalize-order.ts',
    why: 'validates the Shopify payload and applies field fallbacks no Set node can express',
  },
  {
    file: 'intake-order.json',
    node: 'Check config',
    source: 'src/nodes/check-config.ts',
    why: 'validates the hand-edited config before any order is processed',
  },
  {
    file: 'process-order.json',
    node: 'Build order row',
    source: 'src/nodes/order-row.ts',
    why: 'joins line items and converts the timestamp to Bogota time',
  },
  {
    file: 'process-order.json',
    node: 'Build owner summary',
    source: 'src/nodes/owner-summary.ts',
    why: "writes the owner's order summary from an en/es message table with locale-aware amounts",
  },
  {
    file: 'process-order.json',
    node: 'Select low-stock variants',
    source: 'src/nodes/select-low-stock.ts',
    why: 'parses the GraphQL response, de-duplicates variants, fails loudly on API errors, and words the alert in the team locale',
  },
  {
    file: 'process-order.json',
    node: 'Build guide email',
    source: 'src/nodes/select-guides.ts',
    why: "picks one guide per brew method and renders escaped HTML in the customer's language",
  },
  {
    file: 'cancel-order.json',
    node: 'Check config',
    source: 'src/nodes/check-config.ts',
    why: 'validates the hand-edited config before a cancellation touches the sheet',
  },
  {
    file: 'cancel-order.json',
    node: 'Build cancellation notice',
    source: 'src/nodes/cancel-notice.ts',
    why: "writes the owner's cancellation notice from an en/es message table with the Bogota time and a readable reason",
  },
  {
    file: 'refund-order.json',
    node: 'Normalize refund',
    source: 'src/nodes/normalize-refund.ts',
    why: 'validates the refund payload and sums the money that moved back from its transactions',
  },
  {
    file: 'refund-order.json',
    node: 'Check config',
    source: 'src/nodes/check-config.ts',
    why: 'validates the hand-edited config before a refund touches the sheet',
  },
  {
    file: 'refund-order.json',
    node: 'Build refund notice',
    source: 'src/nodes/refund-notice.ts',
    why: "decides the row's status and writes the owner's refund notice from an en/es message table with the Bogota time",
  },
  {
    file: 'reorder-reminder.json',
    node: 'Build reorder reminder',
    source: 'src/nodes/reorder-reminder.ts',
    why: "decides consent, cancellation, and reorder in one tested place and renders the branded reminder with a cart link in the customer's language",
  },
  {
    file: 'error-handler.json',
    node: 'Build error alert',
    source: 'src/nodes/error-alert.ts',
    why: 'writes the alert from an en/es message table and never throws on an unvalidated config',
  },
];
