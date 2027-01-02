export interface LicenseEmailItem {
  productName: string;
  planType: 'starter_trial' | 'monthly' | 'lifetime';
  licenseKey: string;
  seatLimit: number;
  expiresAt: string;
}

export interface EmailDeliveryStatus {
  status: 'sent' | 'already_sent' | 'skipped_unconfigured' | 'failed';
  recipient: string;
  sentAt?: string;
  messageId?: string;
  error?: string;
}

const EMAIL_API_KEY = String(process.env.RESEND_API_KEY || '').trim();
const EMAIL_FROM = String(process.env.EMAIL_FROM || 'MaximeFX <licenses@maximefx.com>').trim();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const deliveryLogByRef = new Map<string, EmailDeliveryStatus>();

export function isEmailConfigured(): boolean {
  return EMAIL_API_KEY.startsWith('re_') && EMAIL_API_KEY.length >= 12;
}

export function getEmailDeliveryStatus(externalRef: string): EmailDeliveryStatus | undefined {
  return deliveryLogByRef.get(externalRef);
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatUsd(cents: number): string {
  return `$${(Math.max(0, cents) / 100).toFixed(2)} USD`;
}

function buildLicenseEmailHtml(params: {
  billingName: string;
  receiptRef: string;
  totalCents: number;
  licenses: LicenseEmailItem[];
  dashboardUrl: string;
}): string {
  const rows = params.licenses
    .map((lic) => {
      const planLabel =
        lic.planType === 'lifetime'
          ? 'Lifetime License'
          : lic.planType === 'monthly'
            ? 'Monthly Plan'
            : 'Starter License';
      const expiryLabel =
        lic.planType === 'lifetime' ? 'Perpetual (No Expiry)' : lic.expiresAt.slice(0, 10);
      return `
        <tr>
          <td style="padding:14px 12px;border-bottom:1px solid #e5e7eb;">
            <div style="font-weight:600;color:#111827;font-size:14px;">${escapeHtml(lic.productName)}</div>
            <div style="font-size:12px;color:#6b7280;margin-top:2px;">${escapeHtml(planLabel)} · ${lic.seatLimit} workstation seat${lic.seatLimit === 1 ? '' : 's'} · ${escapeHtml(expiryLabel)}</div>
            <div style="margin-top:8px;padding:8px 10px;background:#f3f4f6;border:1px solid #d1d5db;border-radius:4px;font-family:'SFMono-Regular',Consolas,monospace;font-size:13px;font-weight:700;color:#047857;letter-spacing:0.06em;">
              ${escapeHtml(lic.licenseKey)}
            </div>
          </td>
        </tr>`;
    })
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Your MaximeFX License Keys</title>
</head>
<body style="margin:0;padding:24px;background:#f9fafb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111827;">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:580px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden;">
    <tr>
      <td style="background:#0B0E14;padding:22px 24px;border-bottom:3px solid #14B87A;">
        <div style="font-size:18px;font-weight:700;color:#F3F5F8;letter-spacing:-0.01em;">MaximeFX Trading Systems</div>
        <div style="font-size:12px;color:#8E98A8;margin-top:3px;">Order Confirmation &amp; Automated License Delivery</div>
      </td>
    </tr>
    <tr>
      <td style="padding:24px;">
        <p style="margin:0 0 12px;font-size:14px;line-height:1.5;">
          Hi ${escapeHtml(params.billingName || 'Trader')},
        </p>
        <p style="margin:0 0 18px;font-size:14px;color:#374151;line-height:1.5;">
          Thank you for your purchase. Your payment has been confirmed and your unique software license key${params.licenses.length === 1 ? ' is' : 's are'} ready below.
        </p>
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:6px;margin-bottom:18px;font-size:12px;">
          <tr>
            <td style="padding:10px 12px;color:#6b7280;">Receipt Reference</td>
            <td style="padding:10px 12px;text-align:right;font-family:monospace;font-weight:600;color:#111827;">${escapeHtml(params.receiptRef)}</td>
          </tr>
          <tr>
            <td style="padding:10px 12px;border-top:1px solid #e5e7eb;color:#6b7280;">Amount Paid</td>
            <td style="padding:10px 12px;border-top:1px solid #e5e7eb;text-align:right;font-family:monospace;font-weight:700;color:#047857;">${escapeHtml(formatUsd(params.totalCents))}</td>
          </tr>
        </table>
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border:1px solid #e5e7eb;border-radius:6px;overflow:hidden;">
          ${rows}
        </table>
        <div style="margin-top:22px;text-align:center;">
          <a href="${escapeHtml(params.dashboardUrl)}" style="display:inline-block;padding:11px 22px;background:#14B87A;color:#06140E;text-decoration:none;font-size:13px;font-weight:700;border-radius:6px;">
            Open Member Dashboard &amp; Download
          </a>
        </div>
        <p style="margin:20px 0 0;font-size:12px;color:#6b7280;line-height:1.5;">
          Keep your license key private. You can download installers, generate MT4/MT5 setup presets, and manage workstation seats anytime inside your Member Dashboard.
        </p>
      </td>
    </tr>
    <tr>
      <td style="padding:14px 24px;background:#f9fafb;border-top:1px solid #e5e7eb;font-size:11px;color:#6b7280;">
        MaximeFX Trading Systems · Automated Fulfillment · Questions? Reply or contact support via our website.
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function buildLicenseEmailText(params: {
  billingName: string;
  receiptRef: string;
  totalCents: number;
  licenses: LicenseEmailItem[];
  dashboardUrl: string;
}): string {
  const lines = [
    `Hi ${params.billingName || 'Trader'},`,
    '',
    'Thank you for your MaximeFX purchase! Your payment is confirmed and your license keys are below:',
    '',
    `Receipt Reference: ${params.receiptRef}`,
    `Amount Paid: ${formatUsd(params.totalCents)}`,
    '',
    ...params.licenses.flatMap((lic) => [
      `${lic.productName} (${lic.planType})`,
      `License Key: ${lic.licenseKey}`,
      `Seats: ${lic.seatLimit} | Expires: ${lic.planType === 'lifetime' ? 'Never (Lifetime)' : lic.expiresAt.slice(0, 10)}`,
      '',
    ]),
    `Open your Member Dashboard & Downloads: ${params.dashboardUrl}`,
    '',
    'Keep your license key private.',
  ];
  return lines.join('\n');
}

export async function sendLicenseConfirmationEmail(params: {
  externalRef: string;
  toEmail: string;
  billingName: string;
  receiptRef: string;
  totalCents: number;
  licenses: LicenseEmailItem[];
  dashboardUrl: string;
  forceResend?: boolean;
}): Promise<EmailDeliveryStatus> {
  const recipient = String(params.toEmail || '').trim();
  if (!EMAIL_RE.test(recipient)) {
    const status: EmailDeliveryStatus = {
      status: 'failed',
      recipient,
      error: 'No valid recipient email address available for this order.',
    };
    deliveryLogByRef.set(params.externalRef, status);
    return status;
  }

  const previous = deliveryLogByRef.get(params.externalRef);
  if (!params.forceResend && previous && previous.status === 'sent') {
    return {
      ...previous,
      status: 'already_sent',
    };
  }

  if (!isEmailConfigured()) {
    const status: EmailDeliveryStatus = {
      status: 'skipped_unconfigured',
      recipient,
      error: 'RESEND_API_KEY is not configured yet in server environment secrets.',
    };
    deliveryLogByRef.set(params.externalRef, status);
    return status;
  }

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${EMAIL_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: EMAIL_FROM,
        to: [recipient],
        subject: `Your MaximeFX License Keys — Receipt ${params.receiptRef}`,
        html: buildLicenseEmailHtml(params),
        text: buildLicenseEmailText(params),
      }),
    });

    const data = (await response.json().catch(() => ({}))) as {
      id?: string;
      message?: string;
      error?: { message?: string } | string;
    };

    if (!response.ok) {
      const errMsg =
        (typeof data.error === 'string' ? data.error : data.error?.message) ||
        data.message ||
        `Email provider responded with HTTP ${response.status}.`;
      const status: EmailDeliveryStatus = {
        status: 'failed',
        recipient,
        error: errMsg,
      };
      deliveryLogByRef.set(params.externalRef, status);
      return status;
    }

    const status: EmailDeliveryStatus = {
      status: 'sent',
      recipient,
      sentAt: new Date().toISOString(),
      messageId: data.id,
    };
    deliveryLogByRef.set(params.externalRef, status);
    return status;
  } catch (err) {
    const status: EmailDeliveryStatus = {
      status: 'failed',
      recipient,
      error: err instanceof Error ? err.message : 'Unable to reach email provider.',
    };
    deliveryLogByRef.set(params.externalRef, status);
    return status;
  }
}
