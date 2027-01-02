import { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  Bell,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  GitCompare,
  Heart,
  Layers,
  LayoutGrid,
  List,
  Loader2,
  Lock,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { BacktestSubject } from './BacktestModal';
import { useCurrency } from '../lib/currency';
import { downloadGuestDemoPack } from '../lib/demoPack';
import { buildIndicatorAlertTemplate, downloadMt4PresetFile } from '../lib/mt4Presets';
import { copyTextSafe } from '../lib/safeUtils';
import { MT4_STARTER_BUNDLES } from '../shared/catalog';
import {
  INDICATOR_CATEGORIES,
  INDICATOR_LIBRARY,
  type IndicatorCategory,
  type IndicatorItem,
} from '../shared/indicators';
import { downloadIndicatorPackage } from '../lib/api';
import type { CartItem, LicenseRecord } from '../types';

interface IndicatorsLibrarySectionProps {
  compact?: boolean;
  user: User | null;
  licenses: LicenseRecord[];
  onRequireSignIn: () => Promise<User | null>;
  onAddToCart: (item: CartItem) => void;
  onBuyNow: (item: CartItem) => void;
  onNotify?: (message: string) => void;
  onDownloadRecorded?: (entry: {
    productId: string;
    productName: string;
    fileName: string;
    planType: LicenseRecord['planType'];
    licenseKey: string;
  }) => void;
  onBacktest?: (subject: BacktestSubject) => void;
  favoriteIds?: string[];
  onToggleFavorite?: (indicatorId: string) => void;
}

type SortMode = 'newest' | 'az' | 'za';
type ViewMode = 'grid' | 'list';

const PAGE_SIZE = 24;

function IndicatorThumb({
  item,
  className = '',
}: {
  item: IndicatorItem;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (!item.imageUrl || failed) {
    return (
      <div
        className={`w-full h-full bg-[#121824] flex flex-col items-center justify-center p-4 text-center ${className}`}
      >
        <p className="font-mono text-[11px] text-[#8E98A8]">{item.category}</p>
        <p className="text-xs font-medium text-[#D6DCE6] mt-1 line-clamp-2">{item.shortTitle}</p>
      </div>
    );
  }

  return (
    <img
      src={item.imageUrl}
      alt={`${item.shortTitle} MetaTrader 4 chart preview`}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`w-full h-full object-cover object-center bg-[#0B0E14] transition-transform duration-300 group-hover:scale-[1.02] ${className}`}
    />
  );
}

export function IndicatorsLibrarySection({
  compact = false,
  user,
  licenses,
  onRequireSignIn,
  onAddToCart,
  onBuyNow,
  onNotify,
  onDownloadRecorded,
  onBacktest,
  favoriteIds = [],
  onToggleFavorite,
}: IndicatorsLibrarySectionProps) {
  const { formatCents } = useCurrency();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'all' | 'saved' | IndicatorCategory>('all');
  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);
  const [sort, setSort] = useState<SortMode>('newest');
  const [viewMode, setViewMode] = useState<ViewMode>(compact ? 'list' : 'grid');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<IndicatorItem | null>(null);
  const [galleryZoomed, setGalleryZoomed] = useState(false);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareDiffOnly, setCompareDiffOnly] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [downloadedIds, setDownloadedIds] = useState<Record<string, boolean>>({});
  const [errorById, setErrorById] = useState<Record<string, string>>({});

  const toggleCompare = (id: string) => {
    setCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 4) {
        onNotify?.('Compare up to 4 indicators side-by-side.');
        return prev;
      }
      return [...prev, id];
    });
  };

  const comparedItems = useMemo(
    () =>
      compareIds
        .map((id) => INDICATOR_LIBRARY.find((it) => it.id === id))
        .filter((it): it is IndicatorItem => Boolean(it)),
    [compareIds],
  );

  useEffect(() => {
    if (!selected && !compareOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (compareOpen) setCompareOpen(false);
        else setSelected(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selected, compareOpen]);

  const licensedByProductId = useMemo(() => {
    const map = new Map<string, LicenseRecord>();
    if (!user) return map;
    for (const lic of licenses) {
      if (lic.status === 'active') {
        map.set(lic.productId, lic);
      }
    }
    return map;
  }, [user, licenses]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = INDICATOR_LIBRARY.filter((item) => {
      if (category === 'saved') {
        if (!favoriteSet.has(item.id)) return false;
      } else if (category !== 'all' && item.category !== category) {
        return false;
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.shortDesc.toLowerCase().includes(q) ||
        item.fileName.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });

    const sorted = [...list];
    if (sort === 'az') {
      sorted.sort((a, b) => a.shortTitle.localeCompare(b.shortTitle));
    } else if (sort === 'za') {
      sorted.sort((a, b) => b.shortTitle.localeCompare(a.shortTitle));
    } else {
      sorted.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    }
    return sorted;
  }, [query, category, sort, favoriteSet]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * PAGE_SIZE;
  const pageItems = filtered.slice(startIdx, startIdx + PAGE_SIZE);

  const handleFilterChange = (nextCategory: 'all' | 'saved' | IndicatorCategory) => {
    setCategory(nextCategory);
    setPage(1);
  };

  const handleDownload = async (item: IndicatorItem, license: LicenseRecord) => {
    setBusyId(item.id);
    setErrorById((prev) => {
      if (!prev[item.id]) return prev;
      const copy = { ...prev };
      delete copy[item.id];
      return copy;
    });
    try {
      await downloadIndicatorPackage({
        id: item.id,
        fileName: item.fileName,
        licenseKey: license.licenseKey,
        keySignature: license.keySignature,
        planType: license.planType,
      });
      setDownloadedIds((prev) => ({ ...prev, [item.id]: true }));
      onDownloadRecorded?.({
        productId: item.id,
        productName: item.shortTitle,
        fileName: item.fileName,
        planType: license.planType,
        licenseKey: license.licenseKey,
      });
      onNotify?.(`Downloaded ${item.fileName}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Download requires login and payment.';
      setErrorById((prev) => ({ ...prev, [item.id]: msg }));
      onNotify?.(msg);
    } finally {
      setBusyId(null);
    }
  };

  const handlePurchaseAction = async (item: IndicatorItem, buyImmediately: boolean) => {
    const cartEntry: CartItem = {
      productId: item.id,
      planType: 'lifetime',
      platform: 'windows',
    };
    if (buyImmediately && !user) {
      const signedIn = await onRequireSignIn();
      if (!signedIn) return;
    }
    setSelected(null);
    if (buyImmediately) {
      onBuyNow(cartEntry);
    } else {
      onAddToCart(cartEntry);
    }
  };

  const renderActionButton = (item: IndicatorItem, fullWidth = false) => {
    const license = licensedByProductId.get(item.id);
    if (license) {
      const isBusy = busyId === item.id;
      const isDone = Boolean(downloadedIds[item.id]);
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleDownload(item, license);
          }}
          disabled={isBusy}
          className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
            fullWidth ? 'w-full py-2.5 text-sm' : ''
          } ${
            isDone
              ? 'bg-[#1D2535] text-[#14B87A] border border-[#14B87A]/35 hover:bg-[#242F43]'
              : 'bg-[#14B87A] text-[#06140E] hover:bg-[#10A36C]'
          }`}
        >
          {isBusy ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Downloading...
            </>
          ) : isDone ? (
            <>
              <Check className="w-3.5 h-3.5" />
              Downloaded
            </>
          ) : (
            <>
              <Download className="w-3.5 h-3.5" />
              Download
            </>
          )}
        </button>
      );
    }

    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          handlePurchaseAction(item, true);
        }}
        className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 bg-[#14B87A] text-[#06140E] hover:bg-[#10A36C] ${
          fullWidth ? 'w-full py-2.5 text-sm' : ''
        }`}
      >
        <Lock className="w-3 h-3" />
        {user
          ? `Buy ${formatCents(item.priceCents)}`
          : `Sign In · ${formatCents(item.priceCents)}`}
      </button>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-5">
        <div>
          <h2 className={`${compact ? 'text-2xl' : 'text-2xl md:text-3xl'} font-semibold tracking-tight text-[#F3F5F8]`}>
            MT4 Indicator Store
          </h2>
          <p className="text-sm text-[#8E98A8] mt-2 max-w-2xl">
            <span className="font-mono tabular-nums text-[#F3F5F8]">
              {INDICATOR_LIBRARY.length}
            </span>{' '}
            MetaTrader 4 indicators at{' '}
            <span className="font-mono tabular-nums text-[#14B87A]">{formatCents(4900)}</span> each
            <span aria-hidden="true"> · </span>
            <span className="text-[#A5AEBD]">
              Sign in and complete checkout to unlock instant .zip downloads &amp; license keys
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#8E98A8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search indicators..."
              aria-label="Search MT4 indicators"
              className="pl-9 pr-8 py-2 text-xs bg-[#111620] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#6B7687] w-56 sm:w-64 focus:outline-none focus:border-[#14B87A]/60"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setPage(1);
                }}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8E98A8] hover:text-[#F3F5F8]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            aria-label="Sort indicators"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as SortMode);
              setPage(1);
            }}
            className="px-3 py-2 text-xs bg-[#111620] border border-white/[0.1] rounded-md text-[#F3F5F8] focus:outline-none focus:border-[#14B87A]/60"
          >
            <option value="newest">Newest first</option>
            <option value="az">Name A–Z</option>
            <option value="za">Name Z–A</option>
          </select>

          <button
            type="button"
            onClick={() => {
              downloadGuestDemoPack('MT4 Indicator Library');
              onNotify?.('Downloaded free guest MT4 Demo Pack (.zip).');
            }}
            className="px-3 py-2 text-xs font-medium text-[#D6DCE6] bg-[#111620] border border-white/[0.1] rounded-md hover:border-[#14B87A]/60 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-[#14B87A]" />
            Demo Pack
          </button>

          {compareIds.length > 0 && (
            <button
              type="button"
              onClick={() => setCompareOpen(true)}
              className="px-3 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <GitCompare className="w-3.5 h-3.5" />
              Compare ({compareIds.length})
            </button>
          )}

          <div className="flex items-center p-1 bg-[#111620] border border-white/[0.08] rounded-md">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label="Grid view"
              className={`p-1.5 rounded-sm transition-colors ${
                viewMode === 'grid' ? 'bg-[#1D2535] text-[#F3F5F8]' : 'text-[#8E98A8] hover:text-[#F3F5F8]'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-label="List view"
              className={`p-1.5 rounded-sm transition-colors ${
                viewMode === 'list' ? 'bg-[#1D2535] text-[#F3F5F8]' : 'text-[#8E98A8] hover:text-[#F3F5F8]'
              }`}
            >
              <List className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Curated MT4 Starter Bundles (Highlighted Storefront Packs) */}
      {!compact && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#D99B26]" />
              <h3 className="text-sm font-semibold text-[#F3F5F8] uppercase tracking-wider">
                Curated MT4 Starter Bundles
              </h3>
            </div>
            <span className="font-mono text-[11px] text-[#14B87A]">
              Save up to 39% vs. individual packs · Lifetime &amp; Monthly
            </span>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {MT4_STARTER_BUNDLES.map((bundle) => {
              const isFeatured = Boolean(bundle.featured);
              return (
                <article
                  key={bundle.id}
                  className={`relative rounded-lg p-5 flex flex-col justify-between transition-colors ${
                    isFeatured
                      ? 'bg-[#121923] border border-[#14B87A]/55 shadow-[0_0_0_1px_rgba(20,184,122,0.18),0_12px_32px_rgba(20,184,122,0.08)]'
                      : 'bg-[#111620] border border-[#D99B26]/35 hover:border-[#D99B26]/60'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider px-2 py-0.5 rounded border ${
                          isFeatured
                            ? 'text-[#14B87A] border-[#14B87A]/45 bg-[#14B87A]/12'
                            : 'text-[#E8C068] border-[#D99B26]/40 bg-[#D99B26]/10'
                        }`}
                      >
                        {isFeatured && <Sparkles className="w-3 h-3" />}
                        {bundle.badge}
                      </span>
                      <span className="font-mono text-[11px] text-[#8E98A8] tabular-nums">
                        {bundle.includedIds.length} Packs
                      </span>
                    </div>

                    <h4 className="text-base font-semibold text-[#F3F5F8] mt-3">{bundle.name}</h4>
                    <p className="text-xs text-[#9AA4B5] mt-1 leading-relaxed">{bundle.description}</p>

                    <ul className="mt-3.5 space-y-1.5 border-t border-white/[0.08] pt-3">
                      {bundle.includedNames.map((itemName) => (
                        <li
                          key={itemName}
                          className="flex items-start gap-2 text-[11px] text-[#D6DCE6]"
                        >
                          <Check
                            className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                              isFeatured ? 'text-[#14B87A]' : 'text-[#D99B26]'
                            }`}
                          />
                          <span>{itemName}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-4 pt-3.5 border-t border-white/[0.08] space-y-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <div>
                        <span className="font-mono text-xl font-semibold text-[#F3F5F8] tabular-nums">
                          {formatCents(bundle.bundlePriceCents)}
                        </span>
                        <span className="ml-2 font-mono text-xs text-[#6B7687] line-through tabular-nums">
                          {formatCents(bundle.regularPriceCents)}
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-[#8E98A8] tabular-nums">
                        or {formatCents(bundle.monthlyPriceCents)}/mo
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          onAddToCart({
                            productId: bundle.id,
                            planType: 'lifetime',
                            platform: 'windows',
                          })
                        }
                        className="px-3 py-2 text-xs font-medium text-[#F3F5F8] bg-[#1B2230] border border-white/[0.1] rounded-md hover:bg-[#232C3D] inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                      >
                        <ShoppingBag className="w-3.5 h-3.5" />
                        Add Pack
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onBuyNow({
                            productId: bundle.id,
                            planType: 'lifetime',
                            platform: 'windows',
                          });
                        }}
                        className={`flex-1 px-3 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                          isFeatured
                            ? 'bg-[#14B87A] text-[#06140E] hover:bg-[#10A36C]'
                            : 'bg-[#D99B26] text-[#110D03] hover:bg-[#C68B1D]'
                        }`}
                      >
                        Buy Bundle
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* Category Filter Strip */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {onToggleFavorite && (
          <button
            type="button"
            onClick={() => handleFilterChange('saved')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
              category === 'saved'
                ? 'bg-[#1D2535] border-[#E05260]/50 text-[#F3F5F8]'
                : 'bg-[#111620] border-white/[0.07] text-[#8E98A8] hover:text-[#F3F5F8]'
            }`}
          >
            <Heart
              className={`w-3.5 h-3.5 ${
                favoriteIds.length > 0 ? 'fill-[#E05260] text-[#E05260]' : 'text-[#8E98A8]'
              }`}
            />
            Saved
            <span className="font-mono tabular-nums text-[11px] text-[#6B7687]">
              {favoriteIds.length}
            </span>
          </button>
        )}
        {INDICATOR_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => handleFilterChange(cat.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
              category === cat.id
                ? 'bg-[#1D2535] border-[#14B87A]/40 text-[#F3F5F8]'
                : 'bg-[#111620] border-white/[0.07] text-[#8E98A8] hover:text-[#F3F5F8]'
            }`}
          >
            {cat.label}
            <span className="ml-1.5 font-mono tabular-nums text-[11px] text-[#6B7687]">
              {cat.count}
            </span>
          </button>
        ))}
      </div>

      {/* Status Row */}
      <div className="flex items-center justify-between gap-4 text-xs text-[#8E98A8] border-b border-white/[0.08] pb-3">
        <p className="font-mono tabular-nums">
          {filtered.length === 0
            ? 'No matching indicators'
            : `Showing ${startIdx + 1}–${Math.min(startIdx + PAGE_SIZE, filtered.length)} of ${filtered.length}`}
        </p>
        {totalPages > 1 && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-2.5 py-1 rounded border border-white/[0.08] bg-[#111620] text-[#F3F5F8] disabled:opacity-40 hover:bg-[#1A2232] inline-flex items-center gap-1"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Prev
            </button>
            <span className="font-mono tabular-nums px-1">
              {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-2.5 py-1 rounded border border-white/[0.08] bg-[#111620] text-[#F3F5F8] disabled:opacity-40 hover:bg-[#1A2232] inline-flex items-center gap-1"
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {pageItems.length === 0 ? (
        <div className="p-10 bg-[#111620] border border-white/[0.08] rounded-lg text-center">
          <p className="text-sm font-medium text-[#F3F5F8]">No indicators match your filter</p>
          <p className="text-xs text-[#8E98A8] mt-1">
            Try clearing your search or switching to All Indicators.
          </p>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setCategory('all');
              setPage(1);
            }}
            className="mt-4 px-4 py-2 text-xs font-medium text-[#F3F5F8] bg-[#1D2535] rounded-md hover:bg-[#273146]"
          >
            Reset Filters
          </button>
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {pageItems.map((item) => {
            const owned = licensedByProductId.has(item.id);
            return (
              <article
                key={item.id}
                onClick={() => setSelected(item)}
                className="group bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden flex flex-col cursor-pointer hover:border-white/[0.16] transition-colors"
              >
                <div className="relative aspect-[16/9] w-full overflow-hidden border-b border-white/[0.06] bg-[#0B0E14]">
                  <IndicatorThumb item={item} />
                  {onToggleFavorite && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavorite(item.id);
                      }}
                      aria-label={favoriteSet.has(item.id) ? 'Remove from shortlist' : 'Save to shortlist'}
                      className="absolute top-2 right-2 p-1.5 rounded-md bg-[#0B0E14]/85 border border-white/[0.12] hover:border-[#E05260]/60 transition-colors"
                    >
                      <Heart
                        className={`w-3.5 h-3.5 ${
                          favoriteSet.has(item.id) ? 'fill-[#E05260] text-[#E05260]' : 'text-[#A5AEBD]'
                        }`}
                      />
                    </button>
                  )}
                </div>

                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <p className="text-[11px] text-[#8E98A8] truncate">
                      {item.category}
                      <span aria-hidden="true"> · </span>
                      MT4
                      <span aria-hidden="true"> · </span>
                      {owned ? (
                        <span className="text-[#14B87A] font-medium">Licensed</span>
                      ) : (
                        <span>Lifetime · 3 seats</span>
                      )}
                    </p>
                    <h3 className="text-sm font-semibold text-[#F3F5F8] group-hover:text-[#14B87A] transition-colors mt-1 line-clamp-1">
                      {item.shortTitle}
                    </h3>
                    <p className="text-xs text-[#9AA4B5] leading-relaxed mt-1.5 line-clamp-2">
                      {item.shortDesc}
                    </p>
                    {errorById[item.id] && (
                      <p className="text-[11px] text-[#E05260] mt-1.5">{errorById[item.id]}</p>
                    )}
                  </div>

                  <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono tabular-nums text-sm font-semibold text-[#F3F5F8]">
                        {owned ? 'Unlocked' : formatCents(item.priceCents)}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          downloadMt4PresetFile(item);
                          onNotify?.(`Downloaded MT4 preset (.set) for ${item.shortTitle}.`);
                        }}
                        title="Download MT4 .set preset"
                        className="p-1 rounded border border-white/[0.08] bg-[#0B0E14] text-[#8E98A8] hover:border-[#14B87A]/50 hover:text-[#14B87A] transition-colors"
                      >
                        <SlidersHorizontal className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={async (e) => {
                          e.stopPropagation();
                          const ok = await copyTextSafe(buildIndicatorAlertTemplate(item));
                          onNotify?.(
                            ok
                              ? `Copied alert template for ${item.shortTitle}.`
                              : 'Clipboard blocked while copying alert template.',
                          );
                        }}
                        title="Copy indicator alert template"
                        className="p-1 rounded border border-white/[0.08] bg-[#0B0E14] text-[#8E98A8] hover:border-[#D99B26]/50 hover:text-[#D99B26] transition-colors"
                      >
                        <Bell className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleCompare(item.id);
                        }}
                        aria-pressed={compareIds.includes(item.id)}
                        title="Compare side-by-side"
                        className={`p-1 rounded border transition-colors ${
                          compareIds.includes(item.id)
                            ? 'border-[#14B87A]/60 bg-[#14B87A]/15 text-[#14B87A]'
                            : 'border-white/[0.08] bg-[#0B0E14] text-[#8E98A8] hover:text-[#F3F5F8]'
                        }`}
                      >
                        <GitCompare className="w-3 h-3" />
                      </button>
                    </div>
                    {renderActionButton(item)}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="bg-[#111620] border border-white/[0.08] rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.08] text-xs font-medium text-[#8E98A8]">
                  <th className="py-3 px-4">Indicator</th>
                  <th className="py-3 px-4 hidden md:table-cell">Category</th>
                  <th className="py-3 px-4 hidden lg:table-cell">Archive</th>
                  <th className="py-3 px-4 hidden sm:table-cell">Price</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-sm">
                {pageItems.map((item) => {
                  const owned = licensedByProductId.has(item.id);
                  return (
                    <tr
                      key={item.id}
                      onClick={() => setSelected(item)}
                      className="hover:bg-white/[0.025] cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-16 h-10 rounded overflow-hidden border border-white/[0.08] bg-[#0B0E14] shrink-0 hidden sm:block">
                            <IndicatorThumb item={item} />
                          </div>
                          <div className="min-w-0">
                            <p className="font-medium text-[#F3F5F8] truncate max-w-[280px]">
                              {item.shortTitle}
                            </p>
                            <p className="text-xs text-[#8E98A8] truncate max-w-[340px]">
                              {item.shortDesc}
                            </p>
                            {errorById[item.id] && (
                              <p className="text-[11px] text-[#E05260] mt-0.5">{errorById[item.id]}</p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-[#A5AEBD] whitespace-nowrap hidden md:table-cell">
                        {item.category}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-[#8E98A8] whitespace-nowrap hidden lg:table-cell max-w-[200px] truncate">
                        {item.fileName}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-xs whitespace-nowrap hidden sm:table-cell">
                        {owned ? (
                          <span className="text-[#14B87A] font-medium">Licensed</span>
                        ) : (
                          <span className="text-[#F3F5F8] font-semibold">
                            {formatCents(item.priceCents)}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleCompare(item.id);
                            }}
                            aria-label="Compare indicator"
                            aria-pressed={compareIds.includes(item.id)}
                            className={`p-1.5 rounded-md border transition-colors ${
                              compareIds.includes(item.id)
                                ? 'border-[#14B87A]/60 bg-[#14B87A]/15 text-[#14B87A]'
                                : 'border-white/[0.08] bg-[#0B0E14] text-[#8E98A8] hover:text-[#F3F5F8]'
                            }`}
                          >
                            <GitCompare className="w-3.5 h-3.5" />
                          </button>
                          {onToggleFavorite && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleFavorite(item.id);
                              }}
                              aria-label={favoriteSet.has(item.id) ? 'Remove from shortlist' : 'Save to shortlist'}
                              className="p-1.5 rounded-md border border-white/[0.08] bg-[#0B0E14] hover:border-[#E05260]/60 transition-colors"
                            >
                              <Heart
                                className={`w-3.5 h-3.5 ${
                                  favoriteSet.has(item.id) ? 'fill-[#E05260] text-[#E05260]' : 'text-[#8E98A8]'
                                }`}
                              />
                            </button>
                          )}
                          {renderActionButton(item)}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Bottom Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between gap-4 pt-2 text-xs text-[#8E98A8]">
          <p className="font-mono tabular-nums">
            Page {safePage} of {totalPages}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1.5 rounded-md border border-white/[0.08] bg-[#111620] text-[#F3F5F8] disabled:opacity-40 hover:bg-[#1A2232] inline-flex items-center gap-1"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Previous
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1.5 rounded-md border border-white/[0.08] bg-[#111620] text-[#F3F5F8] disabled:opacity-40 hover:bg-[#1A2232] inline-flex items-center gap-1"
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Preview & Checkout/Download Modal */}
      {selected && (() => {
        const ownedLicense = licensedByProductId.get(selected.id);
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
            role="dialog"
            aria-modal="true"
            aria-label={selected.title}
            onClick={() => setSelected(null)}
          >
            <div
              className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-[#111620] border border-white/[0.1] rounded-lg"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Close indicator preview"
                className="absolute top-4 right-4 z-10 p-2 rounded-md text-[#8E98A8] hover:text-[#F3F5F8] bg-[#0B0E14]/85 border border-white/[0.08] transition-colors"
              >
                <X className="w-4 h-4" />
              </button>

              <div className="relative aspect-[16/9] w-full overflow-hidden border-b border-white/[0.08] bg-[#0B0E14]">
                <div
                  className={`w-full h-full transition-transform duration-300 ${
                    galleryZoomed ? 'scale-150 cursor-zoom-out' : 'scale-100 cursor-zoom-in'
                  }`}
                  onClick={() => setGalleryZoomed((z) => !z)}
                >
                  <IndicatorThumb item={selected} />
                </div>
                {(() => {
                  const idx = filtered.findIndex((it) => it.id === selected.id);
                  if (idx < 0 || filtered.length <= 1) return null;
                  const prevItem = filtered[(idx - 1 + filtered.length) % filtered.length];
                  const nextItem = filtered[(idx + 1) % filtered.length];
                  return (
                    <>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setGalleryZoomed(false);
                          setSelected(prevItem);
                        }}
                        aria-label="Previous indicator preview"
                        className="absolute left-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-[#0B0E14]/85 border border-white/[0.15] text-[#F3F5F8] hover:border-[#14B87A]"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setGalleryZoomed(false);
                          setSelected(nextItem);
                        }}
                        aria-label="Next indicator preview"
                        className="absolute right-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-[#0B0E14]/85 border border-white/[0.15] text-[#F3F5F8] hover:border-[#14B87A]"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                      <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between pointer-events-none">
                        <span className="font-mono text-[10px] px-2 py-1 rounded bg-[#0B0E14]/85 border border-white/[0.12] text-[#D6DCE6] tabular-nums">
                          {idx + 1} / {filtered.length}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setGalleryZoomed((z) => !z);
                          }}
                          className="pointer-events-auto font-mono text-[10px] px-2 py-1 rounded bg-[#0B0E14]/85 border border-white/[0.12] text-[#D6DCE6] hover:border-[#14B87A] inline-flex items-center gap-1"
                        >
                          {galleryZoomed ? (
                            <>
                              <ZoomOut className="w-3 h-3" /> Reset
                            </>
                          ) : (
                            <>
                              <ZoomIn className="w-3 h-3" /> Zoom
                            </>
                          )}
                        </button>
                      </div>
                    </>
                  );
                })()}
              </div>

              <div className="p-6 space-y-5">
                <div>
                  <p className="text-xs text-[#8E98A8]">
                    {selected.category}
                    <span aria-hidden="true"> · </span>
                    MetaTrader 4
                    <span aria-hidden="true"> · </span>
                    <span className="font-mono tabular-nums">{selected.date || 'Archived'}</span>
                    <span aria-hidden="true"> · </span>
                    {ownedLicense ? (
                      <span className="text-[#14B87A]">Licensed</span>
                    ) : (
                      <span className="font-mono tabular-nums text-[#F3F5F8]">
                        {formatCents(selected.priceCents)} Lifetime
                      </span>
                    )}
                  </p>
                  <h3 className="text-xl font-semibold text-[#F3F5F8] mt-1.5">{selected.title}</h3>
                  <p className="text-sm text-[#B5BECC] leading-relaxed mt-2.5">
                    {selected.shortDesc}
                  </p>
                </div>

                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs border-y border-white/[0.08] py-4">
                  <div>
                    <dt className="text-[#8E98A8]">Archive File</dt>
                    <dd className="font-mono text-[#F3F5F8] mt-0.5 break-all">{selected.fileName}</dd>
                  </div>
                  <div>
                    <dt className="text-[#8E98A8]">License Access</dt>
                    <dd className="text-[#F3F5F8] mt-0.5">
                      {ownedLicense
                        ? 'Active — ready to download'
                        : 'Login & payment required before download'}
                    </dd>
                  </div>
                </dl>

                <div className="text-xs text-[#9AA4B5] space-y-1.5">
                  <p className="font-medium text-[#F3F5F8]">How to Install in MetaTrader 4</p>
                  <ol className="list-decimal list-inside space-y-1">
                    <li>Sign in and complete checkout to receive your signed license key and unlock the archive.</li>
                    <li>Extract <code className="font-mono text-[#D6DCE6]">{selected.fileName}</code> and open <span className="text-[#D6DCE6]">MT4 → File → Open Data Folder → MQL4 → Indicators</span>.</li>
                    <li>Copy the extracted indicator file in, restart MT4, and drag it onto any chart.</li>
                  </ol>
                </div>

                {errorById[selected.id] && (
                  <p className="text-xs text-[#E05260]">{errorById[selected.id]}</p>
                )}

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
                  {onBacktest && (
                    <button
                      type="button"
                      onClick={() => {
                        const subj: BacktestSubject = {
                          id: selected.id,
                          name: selected.shortTitle,
                          categoryLabel: `MT4 · ${selected.category}`,
                          itemType: 'indicator',
                          categoryHint: `${selected.category} ${selected.shortTitle}`,
                        };
                        setSelected(null);
                        onBacktest(subj);
                      }}
                      className="px-4 py-2.5 text-sm font-medium text-[#F3F5F8] bg-[#161C28] border border-white/[0.1] rounded-md hover:bg-[#1F2738] inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                    >
                      <Activity className="w-4 h-4 text-[#14B87A]" />
                      Backtest
                    </button>
                  )}
                  {ownedLicense ? (
                    <div className="flex-1">{renderActionButton(selected, true)}</div>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => handlePurchaseAction(selected, false)}
                        className="px-4 py-2.5 text-sm font-medium text-[#F3F5F8] bg-[#1B2230] border border-white/[0.1] rounded-md hover:bg-[#232C3D] inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                      >
                        <ShoppingBag className="w-4 h-4" />
                        Add to Cart
                      </button>
                      <div className="flex-1">{renderActionButton(selected, true)}</div>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Sticky Comparison Tray */}
      {comparedItems.length > 0 && !compareOpen && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 px-4 py-2.5 bg-[#111620]/95 border border-[#14B87A]/45 rounded-lg shadow-2xl flex items-center gap-3 flex-wrap max-w-[92vw]">
          <span className="text-xs font-medium text-[#F3F5F8] inline-flex items-center gap-1.5 whitespace-nowrap">
            <GitCompare className="w-3.5 h-3.5 text-[#14B87A]" />
            {comparedItems.length} selected for comparison
          </span>
          <button
            type="button"
            onClick={() => setCompareOpen(true)}
            className="px-3 py-1.5 text-xs font-semibold text-[#06140E] bg-[#14B87A] rounded hover:bg-[#10A36C] whitespace-nowrap"
          >
            Open Table
          </button>
          <button
            type="button"
            onClick={() => setCompareIds([])}
            className="text-xs text-[#8E98A8] hover:text-[#F3F5F8]"
          >
            Clear
          </button>
        </div>
      )}

      {/* Side-by-Side Comparison Modal */}
      {compareOpen && comparedItems.length > 0 && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Compare MT4 Indicators"
          onClick={() => setCompareOpen(false)}
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-5xl max-h-[88vh] overflow-y-auto bg-[#111620] border border-white/[0.12] rounded-xl shadow-2xl"
          >
            <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-white/[0.08] flex-wrap">
              <h3 className="text-base font-semibold text-[#F3F5F8] inline-flex items-center gap-2">
                <GitCompare className="w-4 h-4 text-[#14B87A]" />
                MT4 Indicator Comparison ({comparedItems.length})
              </h3>
              <div className="flex items-center gap-3 flex-wrap">
                {comparedItems.length > 1 && (
                  <label className="inline-flex items-center gap-1.5 text-xs text-[#A5AEBD] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={compareDiffOnly}
                      onChange={(e) => setCompareDiffOnly(e.target.checked)}
                      className="accent-[#14B87A]"
                    />
                    Differences only
                  </label>
                )}
                {(() => {
                  const unowned = comparedItems.filter((it) => !licensedByProductId.has(it.id));
                  if (unowned.length < 2) return null;
                  const totalUnownedCents = unowned.reduce((sum, it) => sum + it.priceCents, 0);
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        for (const it of unowned) {
                          onAddToCart({
                            productId: it.id,
                            planType: 'lifetime',
                            platform: 'windows',
                          });
                        }
                        setCompareOpen(false);
                        onNotify?.(
                          `Added ${unowned.length} indicators to cart (${formatCents(totalUnownedCents)}).`,
                        );
                      }}
                      className="px-3 py-1.5 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <ShoppingBag className="w-3.5 h-3.5" />
                      Add All {unowned.length} · {formatCents(totalUnownedCents)}
                    </button>
                  );
                })()}
                <button
                  type="button"
                  onClick={() => {
                    setCompareIds([]);
                    setCompareOpen(false);
                    setCompareDiffOnly(false);
                  }}
                  className="text-xs text-[#8E98A8] hover:text-[#F3F5F8]"
                >
                  Clear All
                </button>
                <button
                  type="button"
                  onClick={() => setCompareOpen(false)}
                  aria-label="Close comparison table"
                  className="p-1.5 text-[#8E98A8] hover:text-[#F3F5F8] rounded hover:bg-white/[0.06]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="overflow-x-auto p-5">
              <table className="w-full text-left text-xs border-collapse min-w-[640px]">
                <thead>
                  <tr className="border-b border-white/[0.08]">
                    <th className="py-3 pr-4 text-[#8E98A8] font-medium w-36">Attribute</th>
                    {comparedItems.map((it) => (
                      <th key={it.id} className="py-3 px-3 align-top">
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-sm font-semibold text-[#F3F5F8]">{it.shortTitle}</span>
                          <button
                            type="button"
                            onClick={() => toggleCompare(it.id)}
                            aria-label={`Remove ${it.shortTitle}`}
                            className="text-[#8E98A8] hover:text-[#E05260] shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  <tr>
                    <td className="py-3 pr-4 text-[#8E98A8]">Preview</td>
                    {comparedItems.map((it) => (
                      <td key={it.id} className="py-3 px-3">
                        <div className="h-24 w-full rounded overflow-hidden border border-white/[0.08] bg-[#0B0E14]">
                          <IndicatorThumb item={it} />
                        </div>
                      </td>
                    ))}
                  </tr>
                  {(!compareDiffOnly ||
                    new Set(comparedItems.map((it) => it.category)).size > 1 ||
                    comparedItems.length < 2) && (
                    <tr>
                      <td className="py-3 pr-4 text-[#8E98A8]">Category</td>
                      {comparedItems.map((it) => (
                        <td key={it.id} className="py-3 px-3 font-medium text-[#D6DCE6]">
                          {it.category}
                        </td>
                      ))}
                    </tr>
                  )}
                  {(!compareDiffOnly ||
                    new Set(
                      comparedItems.map((it) =>
                        licensedByProductId.has(it.id) ? 'licensed' : String(it.priceCents),
                      ),
                    ).size > 1 ||
                    comparedItems.length < 2) && (
                    <tr>
                      <td className="py-3 pr-4 text-[#8E98A8]">Price</td>
                      {comparedItems.map((it) => (
                        <td key={it.id} className="py-3 px-3 font-mono tabular-nums font-semibold text-[#14B87A]">
                          {licensedByProductId.has(it.id) ? 'Licensed' : formatCents(it.priceCents)}
                        </td>
                      ))}
                    </tr>
                  )}
                  {!compareDiffOnly && (
                    <tr>
                      <td className="py-3 pr-4 text-[#8E98A8]">Archive File</td>
                      {comparedItems.map((it) => (
                        <td key={it.id} className="py-3 px-3 font-mono text-[11px] text-[#A5AEBD]">
                          {it.fileName}
                        </td>
                      ))}
                    </tr>
                  )}
                  {(!compareDiffOnly ||
                    new Set(comparedItems.map((it) => it.date || '—')).size > 1 ||
                    comparedItems.length < 2) && (
                    <tr>
                      <td className="py-3 pr-4 text-[#8E98A8]">Release Date</td>
                      {comparedItems.map((it) => (
                        <td key={it.id} className="py-3 px-3 font-mono text-[#A5AEBD]">
                          {it.date || '—'}
                        </td>
                      ))}
                    </tr>
                  )}
                  <tr>
                    <td className="py-3 pr-4 text-[#8E98A8]">Overview</td>
                    {comparedItems.map((it) => (
                      <td key={it.id} className="py-3 px-3 text-[#B5BECC] leading-relaxed align-top">
                        {it.shortDesc}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-3 pr-4 text-[#8E98A8]">Action</td>
                    {comparedItems.map((it) => (
                      <td key={it.id} className="py-3 px-3">
                        <div className="flex flex-col gap-2">
                          {renderActionButton(it, true)}
                          {onBacktest && (
                            <button
                              type="button"
                              onClick={() => {
                                setCompareOpen(false);
                                onBacktest({
                                  id: it.id,
                                  name: it.shortTitle,
                                  categoryLabel: `MT4 · ${it.category}`,
                                  itemType: 'indicator',
                                  categoryHint: `${it.category} ${it.shortTitle}`,
                                });
                              }}
                              className="w-full px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded hover:bg-[#1F2738]"
                            >
                              Backtest
                            </button>
                          )}
                        </div>
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
