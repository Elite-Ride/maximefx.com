import { strToU8, zipSync } from 'fflate';
import { formatFirestoreDate } from './firestoreStore';
import type { LicenseRecord, OrderRecord } from '../types';

export interface SignedLicPayload {
  schema: 'maximefx.lic.v1';
  productId: string;
  productName: string;
  planType: LicenseRecord['planType'];
  status: LicenseRecord['status'];
  licenseKey: string;
  signatureAlgorithm: 'HMAC-SHA256';
  keySignature: string;
  seatLimit: number;
  issuedAt: string;
  expiresAt: string;
  orderId: string;
  receiptRef: string;
  ownerEmail: string;
  verifyEndpoint: string;
  generatedAt: string;
}

export function buildSignedLicObject(params: {
  license: LicenseRecord;
  order?: OrderRecord;
  ownerEmail: string;
}): SignedLicPayload {
  const { license, order, ownerEmail } = params;
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://maximefx.com';
  return {
    schema: 'maximefx.lic.v1',
    productId: license.productId,
    productName: license.productName,
    planType: license.planType,
    status: license.status,
    licenseKey: license.licenseKey,
    signatureAlgorithm: 'HMAC-SHA256',
    keySignature: license.keySignature,
    seatLimit: license.seatLimit,
    issuedAt: formatFirestoreDate(license.createdAt),
    expiresAt:
      license.planType === 'lifetime'
        ? 'PERPETUAL'
        : formatFirestoreDate(license.expiresAt),
    orderId: license.orderId,
    receiptRef: order?.receiptRef || 'starter_onboarding',
    ownerEmail,
    verifyEndpoint: `${origin}/api/licenses/public-verify`,
    generatedAt: new Date().toISOString(),
  };
}

export function buildCertificateText(params: {
  license: LicenseRecord;
  order?: OrderRecord;
  ownerEmail: string;
}): string {
  const { license, order, ownerEmail } = params;
  return [
    'MAXIMEFX SOFTWARE LICENSE CERTIFICATE',
    '======================================',
    `Product:            ${license.productName}`,
    `Product ID:         ${license.productId}`,
    `Plan Type:          ${license.planType}`,
    `Status:             ${license.status.toUpperCase()}`,
    `Serial Key:         ${license.licenseKey}`,
    `HMAC-SHA256 Sig:    ${license.keySignature}`,
    `Order ID:           ${license.orderId}`,
    `Receipt Ref:        ${order?.receiptRef || 'starter_onboarding'}`,
    `Licensed To:        ${ownerEmail}`,
    `Seats Allowed:      ${license.seatLimit}`,
    `Issued At:          ${formatFirestoreDate(license.createdAt)}`,
    `Expires At:         ${license.planType === 'lifetime' ? 'Perpetual' : formatFirestoreDate(license.expiresAt)}`,
    '',
    'Keep this certificate private. Bound to your MaximeFX member account.',
  ].join('\n');
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function downloadSignedLicFile(params: {
  license: LicenseRecord;
  order?: OrderRecord;
  ownerEmail: string;
}): void {
  const payload = buildSignedLicObject(params);
  const safeId = params.license.productId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const suffix = params.license.licenseKey.slice(-4).replace(/[^a-zA-Z0-9]/g, 'X');
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  triggerDownload(blob, `maximefx-${safeId}-${suffix}.lic`);
}

export function downloadBatchCertificatesZip(params: {
  licenses: LicenseRecord[];
  orders: OrderRecord[];
  ownerEmail: string;
}): number {
  const { licenses, orders, ownerEmail } = params;
  const files: Record<string, Uint8Array> = {};
  const manifestEntries: SignedLicPayload[] = [];

  for (const lic of licenses) {
    const order = orders.find((o) => o.id === lic.orderId);
    const safeId = lic.productId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const suffix = lic.licenseKey.slice(-4).replace(/[^a-zA-Z0-9]/g, 'X');
    const baseName = `${safeId}-${suffix}`;
    files[`certificates/${baseName}.txt`] = strToU8(
      buildCertificateText({ license: lic, order, ownerEmail }),
    );
    const licObj = buildSignedLicObject({ license: lic, order, ownerEmail });
    manifestEntries.push(licObj);
    files[`offline_lic/${baseName}.lic`] = strToU8(JSON.stringify(licObj, null, 2));
  }

  files['manifest.json'] = strToU8(
    JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        ownerEmail,
        totalLicenses: manifestEntries.length,
        licenses: manifestEntries,
      },
      null,
      2,
    ),
  );
  files['README.txt'] = strToU8(
    [
      'MAXIMEFX LICENSE ARCHIVE',
      '========================',
      `Exported: ${new Date().toISOString()}`,
      `Licenses included: ${manifestEntries.length}`,
      '',
      'Folders:',
      '  certificates/  - Human-readable text certificates',
      '  offline_lic/   - Signed JSON .lic files for MT4/MT5 offline activation',
      '  manifest.json  - Combined inventory with HMAC-SHA256 signatures',
      '',
      'Copy the matching .lic file into MQL4/Files/ or MQL5/Files/ inside your terminal.',
    ].join('\n'),
  );

  const zipped = zipSync(files, { level: 6 });
  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  const blob = new Blob([copy.buffer], { type: 'application/zip' });
  triggerDownload(blob, `maximefx-licenses-${new Date().toISOString().slice(0, 10)}.zip`);
  return manifestEntries.length;
}

export function buildMqlLicenseSnippet(params: {
  license: LicenseRecord;
  dialect: 'mql4' | 'mql5';
}): string {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://maximefx.com';
  const endpoint = `${origin}/api/licenses/public-verify`;
  const key = params.license.licenseKey;
  const sig = params.license.keySignature;
  const header = params.dialect === 'mql5' ? 'MQL5 (MetaTrader 5)' : 'MQL4 (MetaTrader 4)';

  return `// MaximeFX ${header} License Verification Snippet
// Add "${origin}" to Tools -> Options -> Expert Advisors -> Allow WebRequest
input string InpLicenseKey = "${key}";
input string InpKeySignature = "${sig}";

bool VerifyMaximeFxLicense()
{
   string url = "${endpoint}";
   string headers = "Content-Type: application/json\\r\\n";
   string payload = StringFormat(
      "{\\"licenseKey\\":\\"%s\\",\\"keySignature\\":\\"%s\\"}",
      InpLicenseKey,
      InpKeySignature
   );

   char postData[];
   char result[];
   string resultHeaders;
   StringToCharArray(payload, postData, 0, WHOLE_ARRAY, CP_UTF8);
   ArrayResize(postData, ArraySize(postData) - 1);

   int status = WebRequest("POST", url, headers, 5000, postData, result, resultHeaders);
   if(status != 200)
   {
      Print("MaximeFX license check failed. HTTP=", status, " Err=", GetLastError());
      return false;
   }

   string body = CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8);
   bool ok = (StringFind(body, "\\"status\\":\\"active\\"") >= 0 &&
              StringFind(body, "\\"signatureValid\\":true") >= 0);
   if(!ok)
      Print("MaximeFX license rejected: ", body);
   return ok;
}

int OnInit()
{
   if(!VerifyMaximeFxLicense())
      return(INIT_FAILED);
   Print("MaximeFX license verified for ${params.license.productName}.");
   return(INIT_SUCCEEDED);
}`;
}

function escapeHtmlCert(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function printLicenseCertificatePdf(params: {
  license: LicenseRecord;
  order?: OrderRecord;
  ownerEmail: string;
}): void {
  const { license, order, ownerEmail } = params;
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://maximefx.com';
  const issuedAt = formatFirestoreDate(license.createdAt);
  const expiresAt =
    license.planType === 'lifetime'
      ? 'Perpetual License'
      : formatFirestoreDate(license.expiresAt);
  const statusColor = license.status === 'active' ? '#047857' : '#b91c1c';
  const planLabel =
    license.planType === 'lifetime'
      ? 'Lifetime License'
      : license.planType === 'monthly'
        ? 'Monthly Subscription'
        : 'Starter Trial';
  const receiptRef = order?.receiptRef || 'starter_onboarding';
  const seatCount = `${license.activations.length} / ${license.seatLimit} seats bound`;

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>MaximeFX License Certificate — ${escapeHtmlCert(license.productName)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 28px; color: #0f172a; background: #fff; }
    .card { max-width: 720px; margin: 0 auto; border: 2px solid #0f172a; padding: 28px 32px; position: relative; }
    .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1.5px solid #cbd5e1; padding-bottom: 16px; margin-bottom: 20px; }
    .brand { font-size: 20px; font-weight: 800; letter-spacing: -0.02em; }
    .sub { font-size: 11px; color: #475569; text-transform: uppercase; letter-spacing: 0.12em; margin-top: 2px; }
    .status { display: inline-block; padding: 4px 10px; border: 1.5px solid ${statusColor}; color: ${statusColor}; font-family: monospace; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; }
    .product { font-size: 22px; font-weight: 700; margin: 0 0 4px; }
    .plan { font-size: 12px; color: #475569; margin: 0 0 18px; }
    .key-box { background: #f8fafc; border: 1px solid #94a3b8; padding: 14px 16px; margin-bottom: 18px; }
    .label { font-size: 10px; font-family: monospace; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b; margin-bottom: 4px; }
    .key { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 18px; font-weight: 700; letter-spacing: 0.08em; color: #0f172a; }
    .sig { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px; color: #334155; word-break: break-all; margin-top: 8px; }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 14px 20px; font-size: 12px; margin-bottom: 18px; }
    .val { font-weight: 600; color: #0f172a; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .footer { border-top: 1px solid #e2e8f0; padding-top: 12px; font-size: 10px; color: #64748b; display: flex; justify-content: space-between; gap: 12px; }
    @media print { body { margin: 12px; } .card { border-width: 1.5px; } }
  </style>
</head>
<body>
  <div class="card">
    <div class="top">
      <div>
        <div class="brand">MaximeFX Trading Systems</div>
        <div class="sub">Official Software License Certificate</div>
      </div>
      <div class="status">${escapeHtmlCert(license.status.toUpperCase())}</div>
    </div>

    <h1 class="product">${escapeHtmlCert(license.productName)}</h1>
    <p class="plan">${escapeHtmlCert(planLabel)} · Product ID: <span class="mono">${escapeHtmlCert(license.productId)}</span></p>

    <div class="key-box">
      <div class="label">Licensed Serial Key</div>
      <div class="key">${escapeHtmlCert(license.licenseKey)}</div>
      <div class="sig"><strong>HMAC-SHA256:</strong> ${escapeHtmlCert(license.keySignature)}</div>
    </div>

    <div class="grid">
      <div>
        <div class="label">Licensed Holder</div>
        <div class="val">${escapeHtmlCert(ownerEmail)}</div>
      </div>
      <div>
        <div class="label">Workstation Allocation</div>
        <div class="val">${escapeHtmlCert(seatCount)}</div>
      </div>
      <div>
        <div class="label">Issued Date</div>
        <div class="val mono">${escapeHtmlCert(issuedAt)}</div>
      </div>
      <div>
        <div class="label">Validity / Expiry</div>
        <div class="val mono">${escapeHtmlCert(expiresAt)}</div>
      </div>
      <div>
        <div class="label">Order ID</div>
        <div class="val mono">${escapeHtmlCert(license.orderId)}</div>
      </div>
      <div>
        <div class="label">Receipt Reference</div>
        <div class="val mono">${escapeHtmlCert(receiptRef)}</div>
      </div>
    </div>

    <div class="footer">
      <span>Verify Endpoint: ${escapeHtmlCert(`${origin}/api/licenses/public-verify`)}</span>
      <span>Keep this certificate confidential.</span>
    </div>
  </div>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const docObj = iframe.contentDocument || iframe.contentWindow?.document;
  if (!docObj) {
    iframe.remove();
    return;
  }
  docObj.open();
  docObj.write(html);
  docObj.close();

  const win = iframe.contentWindow;
  window.setTimeout(() => {
    try {
      win?.focus();
      win?.print();
    } finally {
      window.setTimeout(() => iframe.remove(), 1500);
    }
  }, 200);
}

export function printLicensePortfolioPdf(params: {
  licenses: LicenseRecord[];
  orders: OrderRecord[];
  ownerEmail: string;
}): void {
  const { licenses, orders, ownerEmail } = params;
  const activeCount = licenses.filter((l) => l.status === 'active').length;
  const totalSeats = licenses.reduce((s, l) => s + (l.seatLimit || 0), 0);
  const usedSeats = licenses.reduce((s, l) => s + (l.activations?.length || 0), 0);
  const generated = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  const rowsHtml = licenses
    .map((lic) => {
      const ord = orders.find((o) => o.id === lic.orderId);
      const statusColor = lic.status === 'active' ? '#047857' : '#b91c1c';
      const exp =
        lic.planType === 'lifetime' ? 'Perpetual' : formatFirestoreDate(lic.expiresAt);
      const masked = lic.licenseKey.replace(
        /^([A-Z]+-[A-Z0-9]{4})-[A-Z0-9]{4}-([A-Z0-9]{4})$/,
        '$1-••••-$2',
      );
      return `
        <tr>
          <td style="padding:8px;border-bottom:1px solid #e2e8f0;font-weight:600;">${escapeHtmlCert(lic.productName)}</td>
          <td style="padding:8px;border-bottom:1px solid #e2e8f0;">${escapeHtmlCert(lic.planType)}</td>
          <td style="padding:8px;border-bottom:1px solid #e2e8f0;font-family:monospace;font-size:11px;">${escapeHtmlCert(masked)}</td>
          <td style="padding:8px;border-bottom:1px solid #e2e8f0;font-family:monospace;font-size:11px;">${lic.activations.length}/${lic.seatLimit}</td>
          <td style="padding:8px;border-bottom:1px solid #e2e8f0;font-family:monospace;font-size:11px;">${escapeHtmlCert(exp)}</td>
          <td style="padding:8px;border-bottom:1px solid #e2e8f0;font-family:monospace;font-size:10px;color:${statusColor};font-weight:700;">${escapeHtmlCert(lic.status.toUpperCase())}</td>
          <td style="padding:8px;border-bottom:1px solid #e2e8f0;font-family:monospace;font-size:10px;">${escapeHtmlCert(ord?.receiptRef || 'starter')}</td>
        </tr>`;
    })
    .join('');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>MaximeFX License Portfolio Summary</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 28px; }
    .hdr { display: flex; justify-content: space-between; border-bottom: 2px solid #0f172a; padding-bottom: 14px; margin-bottom: 18px; }
    .kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 18px; }
    .kpi { border: 1px solid #cbd5e1; padding: 10px 12px; }
    .label { font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; color: #64748b; }
    .val { font-size: 18px; font-weight: 700; font-family: monospace; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th { text-align: left; font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; color: #475569; padding: 8px; border-bottom: 1.5px solid #0f172a; background: #f8fafc; }
    @media print { body { margin: 12px; } }
  </style>
</head>
<body>
  <div class="hdr">
    <div>
      <div style="font-size:18px;font-weight:800;">MaximeFX License Portfolio Summary</div>
      <div style="font-size:12px;color:#475569;">Account: ${escapeHtmlCert(ownerEmail)}</div>
    </div>
    <div style="text-align:right;font-size:11px;color:#64748b;font-family:monospace;">
      Generated ${escapeHtmlCert(generated)}
    </div>
  </div>
  <div class="kpis">
    <div class="kpi"><div class="label">Active Licenses</div><div class="val">${activeCount} / ${licenses.length}</div></div>
    <div class="kpi"><div class="label">Bound Seats</div><div class="val">${usedSeats} / ${totalSeats}</div></div>
    <div class="kpi"><div class="label">Completed Orders</div><div class="val">${orders.length}</div></div>
  </div>
  <table>
    <thead>
      <tr>
        <th>Product</th>
        <th>Plan</th>
        <th>License Key</th>
        <th>Seats</th>
        <th>Expiry</th>
        <th>Status</th>
        <th>Ref</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const docObj = iframe.contentDocument || iframe.contentWindow?.document;
  if (!docObj) {
    iframe.remove();
    return;
  }
  docObj.open();
  docObj.write(html);
  docObj.close();

  const win = iframe.contentWindow;
  window.setTimeout(() => {
    try {
      win?.focus();
      win?.print();
    } finally {
      window.setTimeout(() => iframe.remove(), 1500);
    }
  }, 200);
}
