// Types only, with no Node imports, so every Code-node source can compile against them.
import type { Locale } from '../lib/locale.ts';

/** The subset of Shopify's `orders/create` webhook payload normalize-order.ts reads. */
export interface ShopifyOrderPayload {
  id?: number | null;
  admin_graphql_api_id?: string;
  name: string;
  created_at: string;
  email?: string | null;
  contact_email?: string | null;
  currency: string;
  /** The customer's language at checkout, such as `en`, `es-CO`, or `fr-CA`; nullable. */
  customer_locale?: string | null;
  subtotal_price: string;
  total_price: string;
  total_shipping_price_set?: { shop_money?: { amount?: string } };
  /** Marketing consent given at checkout; only an explicit `true` counts. */
  buyer_accepts_marketing?: boolean | null;
  /** Set on an `orders/cancelled` payload. */
  cancelled_at?: string | null;
  cancel_reason?: string | null;
  customer?: { id?: number | null; first_name?: string | null; last_name?: string | null } | null;
  shipping_address?: { first_name?: string | null; name?: string | null; city?: string | null } | null;
  billing_address?: { first_name?: string | null; name?: string | null; city?: string | null } | null;
  shipping_lines?: { title?: string; price?: string }[];
  line_items?: {
    variant_id?: number | string | null;
    title: string;
    variant_title?: string | null;
    sku?: string | null;
    quantity: number;
    /** Line-item properties; the coffee finder adds the hidden `_source: coffee-finder`. */
    properties?: { name: string; value: string }[] | null;
  }[];
}

/** The subset of Shopify's `refunds/create` webhook payload normalize-refund.ts reads. */
export interface ShopifyRefundPayload {
  id?: number | string | null | undefined;
  admin_graphql_api_id?: string | undefined;
  order_id?: number | string | null | undefined;
  created_at?: string | undefined;
  note?: string | null | undefined;
  transactions?: {
    kind?: string | undefined;
    status?: string | undefined;
    amount?: string | number | null | undefined;
    currency?: string;
    /** The amount in the shop's currency, when Shopify sends it; `amount` is in the transaction's own currency. */
    amount_set?: { shop_money?: { amount?: string | number | null; currency_code?: string } };
  }[] | undefined;
}

export interface NormalizedRefund {
  refund_id: string;
  order_id: string;
  /** Money that moved back to the customer: refund transactions that did not fail. 0 when none did. */
  amount: number;
  currency: string;
  created_at: string;
  note: string;
}

export interface OrderLine {
  variant_id: string | null;
  variant_gid: string | null;
  product_title: string;
  variant_title: string | null;
  sku: string | null;
  quantity: number;
  /** True when the coffee finder's Add button put this line in the cart. */
  from_finder: boolean;
}

export interface NormalizedOrder {
  order_id: string;
  order_number: string;
  created_at: string;
  email: string | null;
  first_name: string | null;
  customer_name: string;
  city: string;
  /**
   * The customer's language, or null when the order carries none this store speaks; readers then
   * use `config.default_locale`. An order normalized before this field existed has none at all.
   */
  locale: Locale | null;
  /** The Shopify customer's id, or null for a guest checkout. */
  customer_id: string | null;
  /** True only when Shopify sent `buyer_accepts_marketing: true`. */
  accepts_marketing: boolean;
  currency: string;
  subtotal: number;
  shipping: number;
  total: number;
  free_shipping: boolean;
  lines: OrderLine[];
  variant_gids: string[];
}

export interface OrderRow {
  date: string;
  order_number: string;
  customer: string;
  city: string;
  products: string;
  units: number;
  subtotal: number;
  shipping: number;
  total: number;
  free_shipping: 'yes' | 'no';
  status: 'placed';
  /** `yes` when any line of the order came from the coffee finder. */
  from_finder: 'yes' | 'no';
}

export interface VariantInfo {
  variant_gid: string;
  product_title: string;
  variant_title: string;
  sku: string | null;
  tracked: boolean;
  available: number;
  roast: string | null;
  brew_method: string | null;
}

export interface LowStockItem {
  product_title: string;
  variant_title: string;
  sku: string | null;
  available: number;
}

export interface StockReport {
  variants: VariantInfo[];
  low_stock: LowStockItem[];
  subject: string;
  text: string;
}

export interface GuideText {
  name: string;
  ratio: string;
  steps: [string, string, string];
}

/** English stays at the top level, the shape a waiting execution's older workflow version reads. */
export interface BrewingGuide extends GuideText {
  translations?: Partial<Record<Exclude<Locale, 'en'>, GuideText>>;
}

export type BrewingGuides = Record<string, BrewingGuide>;

export interface GuideEmail {
  send: boolean;
  locale: Locale;
  to: string | null;
  subject: string;
  html: string;
  methods: string[];
}
