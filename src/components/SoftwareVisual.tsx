import { useState } from 'react';
import type { SoftwareProduct } from '../shared/catalog';

interface SoftwareVisualProps {
  product: SoftwareProduct;
  className?: string;
}

function GeometricFallback({ product }: { product: SoftwareProduct }) {
  if (product.id === 'full-desk-bundle') {
    return (
      <div className="w-full h-full bg-[#121824] flex flex-col justify-between p-6 select-none relative overflow-hidden">
        <div className="grid grid-cols-3 gap-2 opacity-80">
          {[42, 68, 54, 86, 62, 91].map((h, i) => (
            <div key={i} className="h-16 bg-[#1A2232] border border-white/[0.06] rounded-sm p-2 flex flex-col justify-end">
              <div
                className="w-full rounded-[1px]"
                style={{
                  height: `${h * 0.55}%`,
                  background: i % 2 === 0 ? 'rgba(20,184,122,0.55)' : 'rgba(142,152,168,0.35)',
                }}
              />
            </div>
          ))}
        </div>
        <div className="flex items-end justify-between border-t border-white/[0.08] pt-3">
          <div>
            <p className="font-mono text-[11px] text-[#8E98A8] tracking-wide">ALL-ACCESS SUITE</p>
            <p className="text-sm font-semibold text-[#F3F5F8] mt-0.5">5 Desktop Applications</p>
          </div>
          <span className="font-mono text-xs text-[#14B87A]">5 Seats</span>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full h-full bg-[#121824] flex flex-col justify-between p-6 select-none relative overflow-hidden">
      <svg viewBox="0 0 320 120" className="w-full h-28" aria-hidden="true">
        <defs>
          <linearGradient id={`grad-${product.id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#14B87A" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#14B87A" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[20, 50, 80, 110].map((y) => (
          <line key={y} x1="0" y1={y} x2="320" y2={y} stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
        ))}
        <path
          d={
            product.category === 'forex'
              ? 'M0,92 L36,80 L74,86 L112,60 L152,66 L192,42 L236,52 L278,28 L320,34 L320,120 L0,120 Z'
              : 'M0,98 L40,84 L80,88 L120,66 L160,72 L200,48 L240,56 L280,32 L320,24 L320,120 L0,120 Z'
          }
          fill={`url(#grad-${product.id})`}
        />
        <path
          d={
            product.category === 'forex'
              ? 'M0,92 L36,80 L74,86 L112,60 L152,66 L192,42 L236,52 L278,28 L320,34'
              : 'M0,98 L40,84 L80,88 L120,66 L160,72 L200,48 L240,56 L280,32 L320,24'
          }
          fill="none"
          stroke="#14B87A"
          strokeWidth="2"
        />
        <path
          d="M0,74 L48,78 L96,68 L144,76 L192,62 L240,66 L288,52 L320,56"
          fill="none"
          stroke="rgba(142,152,168,0.55)"
          strokeWidth="1.25"
        />
      </svg>
      <div className="flex items-end justify-between border-t border-white/[0.08] pt-3">
        <div>
          <p className="font-mono text-[11px] text-[#8E98A8]">{product.categoryLabel}</p>
          <p className="text-sm font-semibold text-[#F3F5F8] mt-0.5">{product.buildLabel}</p>
        </div>
        <span className="font-mono text-xs text-[#8E98A8]">{product.fileSizeMb} MB</span>
      </div>
    </div>
  );
}

export function SoftwareVisual({ product, className = '' }: SoftwareVisualProps) {
  const [imgError, setImgError] = useState(false);

  if (!product.imageUrl || imgError) {
    return (
      <div className={`aspect-[4/3] w-full overflow-hidden bg-[#121824] ${className}`}>
        <GeometricFallback product={product} />
      </div>
    );
  }

  return (
    <div className={`aspect-[4/3] w-full overflow-hidden bg-[#121824] ${className}`}>
      <img
        src={product.imageUrl}
        alt={`${product.name} desktop trading software preview`}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setImgError(true)}
        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
      />
    </div>
  );
}
