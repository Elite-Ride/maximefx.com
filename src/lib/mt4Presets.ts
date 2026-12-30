import type { IndicatorItem } from '../shared/indicators';

export function downloadMt4PresetFile(indicator: IndicatorItem): void {
  const slug = indicator.shortTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  const lines = [
    `; MaximeFX MT4 Preset Configuration`,
    `; Indicator: ${indicator.title}`,
    `; Category: ${indicator.category}`,
    `MagicNumber=457701`,
    `Timeframe=0`,
    `SignalMode=1`,
    `RiskPercent=1.50`,
    `MaxSpreadPips=2.0`,
    `EnableAlerts=true`,
    `AlertPopup=true`,
    `AlertPush=true`,
    `AlertSound=alert2.wav`,
    `AlertCooldownMinutes=15`,
    `ShowChartLabels=true`,
    `PresetVersion=2026.12`,
  ];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slug || 'maximefx_indicator'}_preset.set`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function buildIndicatorAlertTemplate(indicator: IndicatorItem): string {
  return `[MaximeFX Alert] ${indicator.shortTitle} (${indicator.category}): {{symbol}} triggered at {{price}} on {{timeframe}}. Check spread <= 2.0 pips and risk <= 1.5%.`;
}
