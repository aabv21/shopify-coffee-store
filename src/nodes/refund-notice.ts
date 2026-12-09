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
  status: 'refunded' | 'partially refunded' | 'refunded (order total unknown)' | 'cancelled';
  refunded_amount: number;
  subject: string;
  text: string;
}

type Kind = 'full' | 'partial' | 'unknown';

interface Messages {
  numberLocale: string;
  subject: (n: string, kind: Kind) => string;
  line1: (n: string, kind: Kind) => string;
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
    subject: (n, kind) => `Order ${n} ${new Map<Kind, string>([['full', 'refunded'], ['partial', 'partially refunded'], ['unknown', 'refunded (order total unknown)']]).get(kind) ?? ''}`,
    line1: (n, kind) =>
      kind === 'unknown'
        ? `Order ${n} was refunded in Shopify; its total was not recorded, so it is not known whether this covers the order.`
        : `Order ${n} was ${kind === 'full' ? 'refunded' : 'partially refunded'} in Shopify.`,
    thisRefund: 'This refund',
    total: 'Refunded so far',
    at: 'Refunded at',
    note: 'Note',
    unknown: 'unknown',
    rowLine: (status) =>
      status === 'cancelled'
        ? 'Its Orders row keeps "cancelled"; the refunded amount is filled in.'
        : status === 'refunded'
          ? 'Its Orders row now reads "refunded". No reorder reminder goes out for it, and a brewing guide still waiting is dropped.'
          : status === 'partially refunded'
            ? 'Its Orders row now reads "partially refunded". A partial refund does not stop the reorder reminder.'
            : 'Its Orders row now reads "refunded (order total unknown)" with the amount refunded. The reorder reminder is not stopped.',
  },
  es: {
    numberLocale: 'es-CO',
    subject: (n, kind) => `Pedido ${n} ${new Map<Kind, string>([['full', 'reembolsado'], ['partial', 'reembolsado parcialmente'], ['unknown', 'reembolsado (total del pedido desconocido)']]).get(kind) ?? ''}`,
    line1: (n, kind) =>
      kind === 'unknown'
        ? `El pedido ${n} se reembolsó en Shopify; no se guardó su total, así que no se sabe si esto cubre el pedido.`
        : `El pedido ${n} se reembolsó ${kind === 'full' ? 'por completo' : 'parcialmente'} en Shopify.`,
    thisRefund: 'Este reembolso',
    total: 'Reembolsado hasta ahora',
    at: 'Reembolsado el',
    note: 'Nota',
    unknown: 'desconocida',
    rowLine: (status) =>
      status === 'cancelled'
        ? 'Su fila en Orders conserva "cancelled"; se completó el monto reembolsado.'
        : status === 'refunded'
          ? 'Su fila en Orders ahora dice "refunded". No se enviará el recordatorio de recompra, y se descarta una guía de preparación que siga en espera.'
          : status === 'partially refunded'
            ? 'Su fila en Orders ahora dice "partially refunded". Un reembolso parcial no detiene el recordatorio de recompra.'
            : 'Su fila en Orders ahora dice "refunded (order total unknown)" con el monto reembolsado. El recordatorio de recompra no se detiene.',
  },
};

const oneLine = (value: string): string => value.replace(/\s*[\r\n]+\s*/g, ' ').trim();

export function run(input: RefundNoticeInput): RefundNotice {
  const m = messagesFor(MESSAGES, input.team_locale);
  const { refund, totals } = input;
  const number = oneLine(input.order_number);
  const kind: Kind = totals.fully_refunded === null ? 'unknown' : totals.fully_refunded ? 'full' : 'partial';
  const status: RefundNotice['status'] = totals.cancelled ? 'cancelled' : kind === 'full' ? 'refunded' : kind === 'partial' ? 'partially refunded' : 'refunded (order total unknown)';
  const currency = refund.currency === '' ? 'COP' : refund.currency;
  const amount = (value: number): string => `${value.toLocaleString(m.numberLocale)} ${currency}`;
  const parsed = DateTime.fromISO(refund.created_at);
  const time = parsed.isValid ? parsed.setZone(STORE_TIMEZONE).toFormat('yyyy-LL-dd HH:mm') : m.unknown;
  const note = oneLine(refund.note);

  const lines = [
    m.line1(number, kind),
    `${m.thisRefund}: ${amount(refund.amount)}`,
    `${m.total}: ${amount(totals.refunded_total)}`,
    `${m.at}: ${time} ${STORE_TIMEZONE}`,
    ...(note === '' ? [] : [`${m.note}: ${note}`]),
    m.rowLine(status),
  ];
  return { status, refunded_amount: totals.refunded_total, subject: m.subject(number, kind), text: lines.join('\n') };
}
