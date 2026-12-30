import { strToU8, zipSync } from 'fflate';

export function downloadGuestDemoPack(productName = 'MaximeFX Workspace'): void {
  const safeName = productName.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'maximefx';
  const readme = [
    `MaximeFX Guest Demo Starter Pack — ${productName}`,
    '====================================================',
    '',
    'Thank you for evaluating MaximeFX.',
    'This free sample pack lets you inspect our workspace layout, MT4 preset schema,',
    'and sample historical backtest output before purchasing a full signed license.',
    '',
    'Contents:',
    '- README.txt              Quickstart overview',
    '- demo-preset.json        Sample risk & session parameter preset',
    '- sample-backtest.csv     Sample execution log schema for journal import',
    '',
    'Note: Full compiled binaries (.ex4 / desktop installers) and HMAC-signed',
    'license manifests unlock instantly upon sign-in and checkout at https://maximefx.com.',
  ].join('\r\n');

  const preset = JSON.stringify(
    {
      package: productName,
      mode: 'DEMO_READ_ONLY',
      riskPerTradePct: 1.0,
      maxOpenPositions: 3,
      preferredSessions: ['LONDON', 'NEW_YORK'],
      mt4Timeframes: ['M15', 'H1', 'H4'],
      generatedAt: new Date().toISOString(),
    },
    null,
    2,
  );

  const sampleCsv = [
    'Date (ISO),Symbol,Side,Entry Price,Exit Price,Quantity,Fees (USD),Net PnL (USD),R-Multiple,Strategy,Notes',
    '2026-12-01T14:30:00.000Z,EUR/USD,long,1.0520,1.0585,10000,4.00,61.00,2.10,Breakout,Sample London/NY overlap trade',
    '2026-12-03T09:15:00.000Z,GBP/USD,short,1.2690,1.2640,10000,4.00,46.00,1.60,Trend Pullback,Sample demo journal row',
    '2026-12-05T15:00:00.000Z,XAU/USD,long,2642.50,2635.00,1,2.00,-9.50,-1.00,Momentum,Sample stopped-out demo trade',
  ].join('\r\n');

  const zipped = zipSync(
    {
      'README.txt': strToU8(readme),
      'demo-preset.json': strToU8(preset),
      'sample-backtest.csv': strToU8(sampleCsv),
    },
    { level: 6 },
  );

  const bytes = new Uint8Array(zipped.byteLength);
  bytes.set(zipped);
  const blob = new Blob([bytes], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}-demo-pack.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
