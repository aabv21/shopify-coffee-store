// Never throws: a bad time or a missing note still produces a notice for the owner.
import { messagesFor, STORE_TIMEZONE, type Locale } from '../lib/locale.ts';

export interface RefundNoticeInput {
  order_number: string;
  refund: { amount: number; currency: string; created_at: string; note: string };
  /** `Read refund totals`: `fully_refunded` is null for an order recorded without a total. */
  totals: { refunded_total: number; fully_refunded: boolean | null; cancelled: boolean };
  team_locale?: string;
}

export interface RefundNotice {
  /** The Orders row's new status. A cancelled order keeps `cancelled`. */
  status: 'refunded' | 'partially refunded' | 'cancelled';
  refunded_amount: number;
  subject: string;
  text: string;
}

interface Messages {
  numberLocale: string;
  subject: (n: string, full: boolean) => string;
  line1: (n: string, full: boolean) => string;
  thisRefund: string;
  total: string;
  at: string;
  note: string;
  unknown: string;
  rowLine: (status: RefundNotice['status']) => string;
}

const MESSAGES: Record<Locale, Messages> = {
  en: {
    numberLocale: 'en-US',
    subject: (n, full) => `Order ${n} ${full ? 'refunded' : 'partially refunded'}`,
    line1: (n, full) => `Order ${n} was ${full ? 'refunded' : 'partially refunded'} in Shopify.`,
    thisRefund: 'This refund',
    total: 'Refunded so far',
    at: 'Refunded at',
    note: 'Note',
    unknown: 'unknown',
    rowLine: (status) =>
      status === 'cancelled'
        ? 'Its Orders row keeps "cancelled"; the refunded amount is filled in.'
        : status === 'refunded'
          ? 'Its Orders row now reads "refunded". No reorder reminder goes out for it.'
          : 'Its Orders row now reads "partially refunded". The reorder reminder still goes out.',
  },
  es: {
    numberLocale: 'es-CO',
    subject: (n, full) => `Pedido ${n} ${full ? 'reembolsado' : 'reembolsado parcialmente'}`,
    line1: (n, full) => `El pedido ${n} se reembolsó ${full ? 'por completo' : 'parcialmente'} en Shopify.`,
    thisRefund: 'Este reembolso',
    total: 'Reembolsado hasta ahora',
    at: 'Reembolsado el',
    note: 'Nota',
    unknown: 'desconocida',
    rowLine: (status) =>
      status === 'cancelled'
        ? 'Su fila en Orders conserva "cancelled"; se completó el monto reembolsado.'
        : status === 'refunded'
          ? 'Su fila en Orders ahora dice "refunded". No se enviará el recordatorio de recompra.'
          : 'Su fila en Orders ahora dice "partially refunded". El recordatorio de recompra se envía igual.',
  },
};

const oneLine = (value: string): string => value.replace(/\s*[\r\n]+\s*/g, ' ').trim();

export function run(input: RefundNoticeInput): RefundNotice {
  const m = messagesFor(MESSAGES, input.team_locale);
  const { refund, totals } = input;
  const number = oneLine(input.order_number);
  const full = totals.fully_refunded === true;
  const status = totals.cancelled ? 'cancelled' : full ? 'refunded' : 'partially refunded';
  const currency = refund.currency === '' ? 'COP' : refund.currency;
  const amount = (value: number): string => `${value.toLocaleString(m.numberLocale)} ${currency}`;
  const parsed = DateTime.fromISO(refund.created_at);
  const time = parsed.isValid ? parsed.setZone(STORE_TIMEZONE).toFormat('yyyy-LL-dd HH:mm') : m.unknown;
  const note = oneLine(refund.note);

  const lines = [
    m.line1(number, full),
    `${m.thisRefund}: ${amount(refund.amount)}`,
    `${m.total}: ${amount(totals.refunded_total)}`,
    `${m.at}: ${time} ${STORE_TIMEZONE}`,
    ...(note === '' ? [] : [`${m.note}: ${note}`]),
    m.rowLine(status),
  ];
  return { status, refunded_amount: totals.refunded_total, subject: m.subject(number, full), text: lines.join('\n') };
}
