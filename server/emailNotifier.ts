import nodemailer from 'nodemailer';
import type { IngredientUnit } from '../src/types/ledger';

export interface LowStockEmailItem {
  ingredientName: string;
  unit: IngredientUnit;
  remainingQty: number;
  minThreshold: number;
}

export interface EmailDispatchParams {
  to: string;
  kitchenName: string;
  batchCode: string;
  productName: string;
  items: LowStockEmailItem[];
}

export interface EmailDispatchResult {
  status: 'sent' | 'logged_preview' | 'failed';
  subject: string;
  body: string;
  recipient: string;
  errorMessage?: string;
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

export function buildLowStockEmailContent(params: EmailDispatchParams): {
  subject: string;
  body: string;
} {
  const safeKitchen = sanitizeHeaderValue(params.kitchenName);
  const safeBatch = sanitizeHeaderValue(params.batchCode);
  const subject = `[MapiLedger Low-Stock Alert] ${safeKitchen}: ${params.items.length} ingredient${params.items.length > 1 ? 's' : ''} below minimum after ${safeBatch}`;

  const itemLines = params.items
    .map(
      (item) =>
        `- ${item.ingredientName}: ${item.remainingQty} ${item.unit} remaining (Minimum level: ${item.minThreshold} ${item.unit})`
    )
    .join('\n');

  const body = [
    `Hello ${safeKitchen},`,
    '',
    `Logging production batch ${safeBatch} (${params.productName}) reduced the following ingredient(s) to or below their defined minimum stock threshold:`,
    '',
    itemLines,
    '',
    'Please schedule a vendor restock before your next baking shift.',
    '',
    '— MapiLedger Kitchen Ledger',
  ].join('\n');

  return { subject, body };
}

export async function dispatchLowStockAlertEmail(
  params: EmailDispatchParams
): Promise<EmailDispatchResult> {
  const recipient = sanitizeHeaderValue(params.to);
  const { subject, body } = buildLowStockEmailContent(params);

  const smtpHost = process.env.SMTP_HOST?.trim();
  const smtpPort = Number(process.env.SMTP_PORT || '587');
  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.trim();
  const smtpFrom =
    process.env.SMTP_FROM?.trim() || 'MapiLedger Alerts <alerts@mapiledger.in>';

  if (!smtpHost || !smtpUser || !smtpPass) {
    // Preview / sandbox fallback when external SMTP credentials are not configured
    return {
      status: 'logged_preview',
      subject,
      body,
      recipient,
    };
  }

  try {
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: Number.isFinite(smtpPort) ? smtpPort : 587,
      secure: smtpPort === 465,
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
    });

    await transporter.sendMail({
      from: smtpFrom,
      to: recipient,
      subject,
      text: body,
    });

    return {
      status: 'sent',
      subject,
      body,
      recipient,
    };
  } catch (err) {
    return {
      status: 'failed',
      subject,
      body,
      recipient,
      errorMessage: err instanceof Error ? err.message : 'SMTP delivery failed',
    };
  }
}
