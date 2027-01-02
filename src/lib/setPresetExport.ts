import { strToU8, zipSync } from 'fflate';
import type { LicenseRecord, TerminalPresetRecord, TerminalPresetSession } from '../types';

export interface SetPresetDownloadInput {
  productId: string;
  productName: string;
  licenseKey: string;
  terminal: 'MT4' | 'MT5';
  riskPct: number | string;
  maxSpreadPoints: number | string;
  session: TerminalPresetSession;
  enablePushAlerts?: boolean;
  presetName?: string;
}

function buildSetPresetContent(input: SetPresetDownloadInput): { fileName: string; text: string } {
  const originUrl =
    typeof window !== 'undefined' ? window.location.origin : 'https://maximefx.com';
  const verifyEndpoint = `${originUrl}/api/licenses/public-verify`;
  const cleanSlug = input.productId.replace(/[^a-z0-9_-]/gi, '_');
  const cleanName = input.presetName
    ? `-${input.presetName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32)}`
    : '';
  const riskNum = Number(input.riskPct);
  const spreadNum = Number(input.maxSpreadPoints);
  const riskVal = Number.isFinite(riskNum) ? Math.max(0.1, Math.min(10, riskNum)).toFixed(2) : '1.00';
  const spreadVal = Number.isFinite(spreadNum)
    ? Math.max(1, Math.min(200, Math.round(spreadNum)))
    : 25;

  const lines = [
    `; MaximeFX ${input.terminal} Preset Configuration`,
    `; Product: ${input.productName}`,
    ...(input.presetName ? [`; Profile: ${input.presetName}`] : []),
    `; Generated: ${new Date().toISOString()}`,
    `LicenseKey=${input.licenseKey}`,
    `VerifyUrl=${verifyEndpoint}`,
    `RiskPercent=${riskVal}`,
    `MaxSpreadPoints=${spreadVal}`,
    `TradingSession=${input.session.toUpperCase()}`,
    `EnablePushAlerts=${input.enablePushAlerts === false ? 'false' : 'true'}`,
    `EnableWebRequestLicenseCheck=true`,
  ];

  const fileName = `${cleanSlug}${cleanName}-${input.terminal.toLowerCase()}.set`;
  return { fileName, text: `${lines.join('\r\n')}\r\n` };
}

export function downloadTerminalSetFile(input: SetPresetDownloadInput): string {
  const { fileName, text } = buildSetPresetContent(input);
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
  return fileName;
}

export function downloadTerminalPresetsZip(params: {
  presets: TerminalPresetRecord[];
  licenses: LicenseRecord[];
}): number {
  const { presets, licenses } = params;
  if (presets.length === 0) return 0;

  const files: Record<string, Uint8Array> = {};
  const usedNames = new Map<string, number>();

  for (const preset of presets) {
    const matched = licenses.find((l) => l.productId === preset.productId);
    const { fileName, text } = buildSetPresetContent({
      productId: preset.productId,
      productName: matched?.productName || preset.productId,
      licenseKey: matched?.licenseKey || 'ENTER-YOUR-LICENSE-KEY',
      terminal: preset.terminal,
      riskPct: preset.riskPct,
      maxSpreadPoints: preset.maxSpreadPoints,
      session: preset.session,
      enablePushAlerts: preset.enablePushAlerts,
      presetName: preset.name,
    });
    const seen = usedNames.get(fileName) || 0;
    usedNames.set(fileName, seen + 1);
    const uniqueName = seen === 0 ? fileName : fileName.replace(/\.set$/, `-${seen + 1}.set`);
    files[`${preset.terminal.toLowerCase()}/${uniqueName}`] = strToU8(text);
  }

  files['README.txt'] = strToU8(
    [
      'MAXIMEFX MT4 / MT5 .SET PRESET ARCHIVE',
      '======================================',
      `Exported: ${new Date().toISOString()}`,
      `Profiles included: ${presets.length}`,
      '',
      'Copy mt4/*.set to MQL4/Presets/ and mt5/*.set to MQL5/Presets/.',
      'Load inside indicator/EA Inputs tab -> Load.',
    ].join('\n'),
  );

  const zipped = zipSync(files, { level: 6 });
  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  const blob = new Blob([copy.buffer], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `maximefx-set-presets-${new Date().toISOString().slice(0, 10)}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return presets.length;
}
