import { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { CheckCircle2, Loader2, Star, Trash2 } from 'lucide-react';
import { auth } from '../lib/firebase';
import {
  createProductReview,
  deleteProductReview,
  formatFirestoreDate,
  loadMemberOrders,
  loadReviewsForProduct,
} from '../lib/firestoreStore';
import type { OrderRecord, ProductReviewRecord } from '../types';

interface ProductReviewsSectionProps {
  productId: string;
  productName: string;
  onReviewsChanged?: (productId: string, reviews: ProductReviewRecord[]) => void;
}

export function StarDisplay({ rating, size = 'sm' }: { rating: number; size?: 'sm' | 'xs' }) {
  const cls = size === 'xs' ? 'w-3 h-3' : 'w-3.5 h-3.5';
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${rating.toFixed(1)} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={`${cls} ${
            n <= Math.round(rating)
              ? 'fill-[#D99B26] text-[#D99B26]'
              : 'text-[#3A4354]'
          }`}
        />
      ))}
    </span>
  );
}

export function ProductReviewsSection({
  productId,
  productName,
  onReviewsChanged,
}: ProductReviewsSectionProps) {
  const [user, setUser] = useState<User | null>(auth.currentUser);
  const [reviews, setReviews] = useState<ProductReviewRecord[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const [rating, setRating] = useState<number>(5);
  const [authorName, setAuthorName] = useState<string>('');
  const [title, setTitle] = useState<string>('');
  const [body, setBody] = useState<string>('');
  const [reviewSort, setReviewSort] = useState<'newest' | 'highest' | 'lowest'>('newest');
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [starFilter, setStarFilter] = useState<number | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (current) => {
      setUser(current);
      if (current?.displayName && !authorName) {
        setAuthorName(current.displayName.slice(0, 60));
      }
    });
    return () => unsub();
  }, [authorName]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const list = await loadReviewsForProduct(productId);
      setReviews(list);
      onReviewsChanged?.(productId, list);
      if (user) {
        const memberOrders = await loadMemberOrders(user.uid).catch(() => []);
        setOrders(memberOrders);
      } else {
        setOrders([]);
      }
    } finally {
      setLoading(false);
    }
  }, [productId, user, onReviewsChanged]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const matchingPaidOrder = useMemo(() => {
    return orders.find(
      (ord) =>
        ord.paymentStatus === 'paid' &&
        Array.isArray(ord.productIds) &&
        ord.productIds.includes(productId),
    );
  }, [orders, productId]);

  const stats = useMemo(() => {
    if (reviews.length === 0) {
      return { avg: 0, count: 0, verifiedCount: 0, dist: [0, 0, 0, 0, 0] };
    }
    const dist = [0, 0, 0, 0, 0];
    let sum = 0;
    let verifiedCount = 0;
    for (const r of reviews) {
      const clamped = Math.min(5, Math.max(1, Math.round(r.rating)));
      dist[clamped - 1] += 1;
      sum += clamped;
      if (r.verifiedBuyer) verifiedCount += 1;
    }
    return {
      avg: sum / reviews.length,
      count: reviews.length,
      verifiedCount,
      dist,
    };
  }, [reviews]);

  const visibleReviews = useMemo(() => {
    const filtered = reviews.filter((r) => {
      if (verifiedOnly && !r.verifiedBuyer) return false;
      if (starFilter !== null && Math.round(r.rating) !== starFilter) return false;
      return true;
    });
    const sorted = [...filtered];
    if (reviewSort === 'highest') {
      sorted.sort((a, b) => b.rating - a.rating);
    } else if (reviewSort === 'lowest') {
      sorted.sort((a, b) => a.rating - b.rating);
    }
    return sorted;
  }, [reviews, verifiedOnly, starFilter, reviewSort]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    if (!user) {
      setErrorMsg('Sign in with a verified account to leave a review.');
      return;
    }
    if (!user.emailVerified) {
      setErrorMsg('Please verify your email address before submitting a review.');
      return;
    }
    if (title.trim().length < 3) {
      setErrorMsg('Enter a short review headline (at least 3 characters).');
      return;
    }
    if (body.trim().length < 12) {
      setErrorMsg('Please share at least 12 characters of feedback.');
      return;
    }

    setSubmitting(true);
    try {
      const created = await createProductReview({
        productId,
        ownerId: user.uid,
        authorName: authorName.trim() || user.displayName || user.email?.split('@')[0] || 'Member',
        rating,
        title: title.trim(),
        body: body.trim(),
        verifiedBuyer: Boolean(matchingPaidOrder),
        orderId: matchingPaidOrder?.id,
      });
      const next = [created, ...reviews];
      setReviews(next);
      onReviewsChanged?.(productId, next);
      setTitle('');
      setBody('');
      setRating(5);
      setInfoMsg(
        matchingPaidOrder
          ? 'Verified buyer review published. Thank you for your feedback.'
          : 'Review published. Thank you for sharing your feedback.',
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to submit review right now.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (reviewId: string) => {
    try {
      await deleteProductReview(reviewId);
      const next = reviews.filter((r) => r.id !== reviewId);
      setReviews(next);
      onReviewsChanged?.(productId, next);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to remove review.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Rating Summary */}
      <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-6 p-5 bg-[#0B0E14] border border-white/[0.08] rounded-lg">
        <div className="flex flex-col justify-center">
          <p className="font-mono text-3xl font-semibold text-[#F3F5F8] tabular-nums">
            {stats.count > 0 ? stats.avg.toFixed(1) : '—'}
          </p>
          <div className="mt-1.5">
            <StarDisplay rating={stats.avg} />
          </div>
          <p className="mt-1.5 text-xs text-[#8E98A8]">
            {stats.count === 0
              ? 'No reviews yet'
              : `${stats.count} review${stats.count === 1 ? '' : 's'} · ${stats.verifiedCount} verified`}
          </p>
        </div>

        <div className="space-y-1.5">
          {[5, 4, 3, 2, 1].map((star) => {
            const count = stats.dist[star - 1];
            const pct = stats.count > 0 ? Math.round((count / stats.count) * 100) : 0;
            return (
              <div key={star} className="flex items-center gap-3 text-xs">
                <span className="font-mono text-[#A5AEBD] w-8 tabular-nums">{star}★</span>
                <div className="flex-1 h-2 rounded-full bg-white/[0.06] overflow-hidden">
                  <div
                    className="h-full bg-[#D99B26] rounded-full transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <span className="font-mono text-[#8E98A8] w-8 text-right tabular-nums">{count}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Write a Review */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="p-5 bg-[#0B0E14] border border-white/[0.08] rounded-lg space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#F3F5F8]">Write a Review for {productName}</h3>
          {matchingPaidOrder ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#14B87A]">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Verified Buyer eligible
            </span>
          ) : user ? (
            <span className="text-[11px] text-[#8E98A8]">Posting as community member</span>
          ) : (
            <span className="text-[11px] text-[#8E98A8]">Sign in required to post</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-[#8E98A8] mr-1">Rating:</span>
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setRating(n)}
              aria-label={`Rate ${n} stars`}
              className="p-1 rounded hover:bg-white/[0.06] transition-colors"
            >
              <Star
                className={`w-4 h-4 ${
                  n <= rating ? 'fill-[#D99B26] text-[#D99B26]' : 'text-[#4B5565]'
                }`}
              />
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="rev-author" className="block text-[11px] text-[#8E98A8] mb-1">
              Display Name
            </label>
            <input
              id="rev-author"
              type="text"
              maxLength={60}
              value={authorName}
              onChange={(e) => setAuthorName(e.target.value)}
              placeholder="Trader name"
              className="w-full px-3 py-2 text-xs bg-[#111620] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
            />
          </div>
          <div>
            <label htmlFor="rev-title" className="block text-[11px] text-[#8E98A8] mb-1">
              Headline
            </label>
            <input
              id="rev-title"
              type="text"
              maxLength={100}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Fast execution and clear signals"
              className="w-full px-3 py-2 text-xs bg-[#111620] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
            />
          </div>
        </div>

        <div>
          <label htmlFor="rev-body" className="block text-[11px] text-[#8E98A8] mb-1">
            Review Details
          </label>
          <textarea
            id="rev-body"
            rows={3}
            maxLength={1200}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Share how this tool fits your workflow, setup experience, or reliability..."
            className="w-full px-3 py-2 text-xs bg-[#111620] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475] resize-y"
          />
        </div>

        {errorMsg && (
          <p className="text-xs text-[#F4B6BD] bg-[#E05260]/10 border border-[#E05260]/30 rounded px-3 py-2">
            {errorMsg}
          </p>
        )}
        {infoMsg && (
          <p className="text-xs text-[#14B87A] bg-[#14B87A]/10 border border-[#14B87A]/30 rounded px-3 py-2">
            {infoMsg}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting || !user}
          className="px-4 py-2 text-xs font-semibold text-[#06140E] bg-[#14B87A] hover:bg-[#10A36C] rounded-md disabled:opacity-50 inline-flex items-center gap-1.5"
        >
          {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          Submit Review
        </button>
      </form>

      {/* Sort & Filter Bar */}
      {reviews.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setVerifiedOnly((v) => !v)}
              className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors inline-flex items-center gap-1 ${
                verifiedOnly
                  ? 'border-[#14B87A]/45 bg-[#14B87A]/15 text-[#14B87A]'
                  : 'border-white/[0.1] bg-[#0B0E14] text-[#A5AEBD] hover:text-[#F3F5F8]'
              }`}
            >
              <CheckCircle2 className="w-3 h-3" />
              Verified Only
            </button>
            <button
              type="button"
              onClick={() => setStarFilter(null)}
              className={`px-2 py-1 text-[11px] font-mono rounded border transition-colors ${
                starFilter === null
                  ? 'border-white/[0.25] bg-[#1D2535] text-[#F3F5F8]'
                  : 'border-white/[0.08] bg-[#0B0E14] text-[#8E98A8] hover:text-[#F3F5F8]'
              }`}
            >
              All Stars
            </button>
            {[5, 4, 3, 2, 1].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStarFilter((prev) => (prev === s ? null : s))}
                className={`px-2 py-1 text-[11px] font-mono rounded border transition-colors ${
                  starFilter === s
                    ? 'border-[#D99B26]/50 bg-[#D99B26]/15 text-[#E8C068]'
                    : 'border-white/[0.08] bg-[#0B0E14] text-[#8E98A8] hover:text-[#F3F5F8]'
                }`}
              >
                {s}★
              </button>
            ))}
          </div>
          <label className="inline-flex items-center gap-2 text-[11px] text-[#8E98A8]">
            <span>Sort:</span>
            <select
              value={reviewSort}
              onChange={(e) => setReviewSort(e.target.value as 'newest' | 'highest' | 'lowest')}
              className="px-2.5 py-1 text-[11px] bg-[#0B0E14] border border-white/[0.1] rounded text-[#F3F5F8]"
            >
              <option value="newest">Newest</option>
              <option value="highest">Highest Rated</option>
              <option value="lowest">Lowest Rated</option>
            </select>
          </label>
        </div>
      )}

      {/* Review List */}
      {loading ? (
        <div className="py-6 flex items-center justify-center gap-2 text-xs text-[#8E98A8]">
          <Loader2 className="w-4 h-4 animate-spin text-[#14B87A]" />
          Loading reviews...
        </div>
      ) : reviews.length === 0 ? (
        <div className="p-6 text-center text-xs text-[#8E98A8] bg-[#0B0E14] border border-white/[0.06] rounded-lg">
          No customer reviews yet for {productName}. Be the first verified member to share your experience.
        </div>
      ) : visibleReviews.length === 0 ? (
        <div className="p-6 text-center text-xs text-[#8E98A8] bg-[#0B0E14] border border-white/[0.06] rounded-lg">
          No reviews match the selected filters.
        </div>
      ) : (
        <div className="space-y-3">
          {visibleReviews.map((rev) => (
            <div
              key={rev.id}
              className="p-4 bg-[#0B0E14] border border-white/[0.08] rounded-lg space-y-2"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <StarDisplay rating={rev.rating} size="xs" />
                    <span className="text-xs font-semibold text-[#F3F5F8]">{rev.title}</span>
                  </div>
                  <p className="text-[11px] text-[#8E98A8] flex flex-wrap items-center gap-2">
                    <span className="text-[#D6DCE6]">{rev.authorName}</span>
                    {rev.verifiedBuyer && (
                      <span className="inline-flex items-center gap-1 text-[#14B87A] font-medium">
                        <CheckCircle2 className="w-3 h-3" />
                        Verified Buyer
                      </span>
                    )}
                    <span>·</span>
                    <span>{formatFirestoreDate(rev.createdAt)}</span>
                  </p>
                </div>
                {user?.uid === rev.ownerId && (
                  <button
                    type="button"
                    onClick={() => void handleDelete(rev.id)}
                    className="p-1 text-[#8E98A8] hover:text-[#E05260] transition-colors"
                    title="Delete my review"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <p className="text-xs text-[#B5BECC] leading-relaxed whitespace-pre-line">{rev.body}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
