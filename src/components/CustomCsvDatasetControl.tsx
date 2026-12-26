import { useRef, useState } from 'react';
import { AlertCircle, Download, FileSpreadsheet, Upload, X } from 'lucide-react';
import {
  MAX_CSV_BYTES,
  downloadSampleOhlcCsv,
  parseOhlcCsv,
  type CustomCsvDataset,
} from '../lib/customDataset';

interface CustomCsvDatasetControlProps {
  dataset: CustomCsvDataset | null;
  onDatasetLoaded: (dataset: CustomCsvDataset) => void;
  onClearDataset: () => void;
}

export function CustomCsvDatasetControl({
  dataset,
  onDatasetLoaded,
  onClearDataset,
}: CustomCsvDatasetControlProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setErrorMsg(null);
    const lowerName = file.name.toLowerCase();
    if (!lowerName.endsWith('.csv') && !lowerName.endsWith('.txt') && file.type && !file.type.includes('csv') && !file.type.includes('text')) {
      setErrorMsg('Please select a valid .csv or delimited .txt OHLC dataset file.');
      return;
    }
    if (file.size > MAX_CSV_BYTES) {
      setErrorMsg('Dataset exceeds the 5 MB browser limit. Trim or sample the file and retry.');
      return;
    }

    setParsing(true);
    try {
      const text = await file.text();
      const { dataset: parsed, error } = parseOhlcCsv(text, file.name);
      if (error || !parsed) {
        setErrorMsg(error || 'Unable to parse CSV dataset.');
        return;
      }
      onDatasetLoaded(parsed);
    } catch {
      setErrorMsg('Unable to read the selected file. Please check permissions and retry.');
    } finally {
      setParsing(false);
    }
  };

  return (
    <div className="space-y-2">
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,text/csv,.txt"
        onChange={(e) => void handleFileChange(e)}
        className="hidden"
        aria-label="Upload custom OHLC CSV test dataset"
      />

      <div className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-2 bg-[#0B0E14] border border-white/[0.08] rounded-md text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <FileSpreadsheet
            className={`w-3.5 h-3.5 shrink-0 ${dataset ? 'text-[#14B87A]' : 'text-[#8E98A8]'}`}
          />
          {dataset ? (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
              <span className="font-medium text-[#14B87A] truncate max-w-[200px]">
                {dataset.fileName}
              </span>
              <span className="font-mono tabular-nums text-[11px] text-[#D6DCE6]">
                {dataset.candles.length.toLocaleString('en-US')} bars
              </span>
              <span className="text-[11px] text-[#8E98A8] hidden sm:inline">
                {dataset.dateStart} → {dataset.dateEnd}
              </span>
              {dataset.skippedRows > 0 && (
                <span className="text-[10px] text-[#D99B26]">
                  ({dataset.skippedRows} skipped)
                </span>
              )}
            </div>
          ) : (
            <span className="text-[#8E98A8]">
              Custom Test Dataset: upload your own OHLC CSV (supports MT4/MT5, TradingView, Yahoo CSV)
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={downloadSampleOhlcCsv}
            className="px-2.5 py-1 text-[11px] font-medium text-[#A5AEBD] bg-[#111620] border border-white/[0.1] rounded hover:text-[#F3F5F8] inline-flex items-center gap-1 whitespace-nowrap"
          >
            <Download className="w-3 h-3" />
            Sample CSV
          </button>
          <button
            type="button"
            disabled={parsing}
            onClick={() => fileInputRef.current?.click()}
            className="px-2.5 py-1 text-[11px] font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded hover:bg-[#1F2738] inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-60"
          >
            <Upload className="w-3 h-3 text-[#14B87A]" />
            {parsing ? 'Parsing...' : dataset ? 'Replace CSV' : 'Upload CSV'}
          </button>
          {dataset && (
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                onClearDataset();
              }}
              aria-label="Clear custom CSV dataset"
              className="px-2 py-1 text-[11px] font-medium text-[#E05260] border border-[#E05260]/30 rounded hover:bg-[#E05260]/10 inline-flex items-center gap-1 whitespace-nowrap"
            >
              <X className="w-3 h-3" />
              Clear
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="px-3 py-2 text-[11px] text-[#F4B6BD] bg-[#E05260]/10 border border-[#E05260]/30 rounded flex items-start gap-2"
        >
          <AlertCircle className="w-3.5 h-3.5 text-[#E05260] shrink-0 mt-0.5" />
          <span className="flex-1">{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            aria-label="Dismiss dataset error"
            className="text-[#8E98A8] hover:text-[#F3F5F8]"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}
    </div>
  );
}
