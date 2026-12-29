import { MT4_STARTER_BUNDLES, type SoftwareProduct } from '../shared/catalog';
import type { ProductReviewRecord } from '../types';

const SCHEMA_ELEMENT_ID = 'maximefx-jsonld';

export function buildStorefrontJsonLd(params: {
  origin: string;
  catalog: SoftwareProduct[];
  reviews: ProductReviewRecord[];
}): Record<string, unknown> {
  const { origin, catalog, reviews } = params;
  const cleanOrigin = origin.replace(/\/+$/, '');

  const reviewsByProduct = new Map<string, ProductReviewRecord[]>();
  for (const r of reviews) {
    const list = reviewsByProduct.get(r.productId) || [];
    list.push(r);
    reviewsByProduct.set(r.productId, list);
  }

  const softwareNodes = catalog.map((product) => {
    const prodReviews = reviewsByProduct.get(product.id) || [];
    const avgRating =
      prodReviews.length > 0
        ? Number((prodReviews.reduce((acc, r) => acc + r.rating, 0) / prodReviews.length).toFixed(2))
        : undefined;

    const node: Record<string, unknown> = {
      '@type': 'Product',
      '@id': `${cleanOrigin}/#product-${product.id}`,
      name: product.name,
      description: product.description || product.shortDesc,
      sku: product.id.toUpperCase(),
      category: `Trading Software > ${product.categoryLabel}`,
      brand: {
        '@type': 'Brand',
        name: 'MaximeFX',
      },
      offers: {
        '@type': 'Offer',
        url: `${cleanOrigin}/#software`,
        priceCurrency: 'USD',
        price: (product.lifetimePriceCents / 100).toFixed(2),
        availability: 'https://schema.org/InStock',
        seller: { '@id': `${cleanOrigin}/#organization` },
      },
    };

    if (prodReviews.length > 0 && avgRating !== undefined) {
      node.aggregateRating = {
        '@type': 'AggregateRating',
        ratingValue: avgRating,
        reviewCount: prodReviews.length,
        bestRating: 5,
        worstRating: 1,
      };
      node.review = prodReviews.slice(0, 3).map((rev) => ({
        '@type': 'Review',
        author: { '@type': 'Person', name: rev.authorName },
        name: rev.title,
        reviewBody: rev.body,
        reviewRating: {
          '@type': 'Rating',
          ratingValue: rev.rating,
          bestRating: 5,
          worstRating: 1,
        },
      }));
    }

    return node;
  });

  const bundleNodes = MT4_STARTER_BUNDLES.map((bundle) => ({
    '@type': 'Product',
    '@id': `${cleanOrigin}/#bundle-${bundle.id}`,
    name: bundle.name,
    description: bundle.description,
    sku: bundle.id.toUpperCase(),
    category: 'MT4 Indicator Bundle',
    brand: { '@type': 'Brand', name: 'MaximeFX' },
    offers: {
      '@type': 'Offer',
      url: `${cleanOrigin}/#indicators`,
      priceCurrency: 'USD',
      price: (bundle.bundlePriceCents / 100).toFixed(2),
      availability: 'https://schema.org/InStock',
      seller: { '@id': `${cleanOrigin}/#organization` },
    },
  }));

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${cleanOrigin}/#organization`,
        name: 'MaximeFX Trading Systems',
        url: cleanOrigin,
        logo: `${cleanOrigin}/pwa-512x512.png`,
        contactPoint: {
          '@type': 'ContactPoint',
          contactType: 'customer support',
          url: `${cleanOrigin}/contact`,
        },
      },
      {
        '@type': 'WebSite',
        '@id': `${cleanOrigin}/#website`,
        name: 'MaximeFX',
        url: cleanOrigin,
        publisher: { '@id': `${cleanOrigin}/#organization` },
      },
      ...softwareNodes,
      ...bundleNodes,
    ],
  };
}

export function injectStorefrontJsonLd(params: {
  catalog: SoftwareProduct[];
  reviews: ProductReviewRecord[];
}): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const schema = buildStorefrontJsonLd({
    origin: window.location.origin,
    catalog: params.catalog,
    reviews: params.reviews,
  });
  let script = document.getElementById(SCHEMA_ELEMENT_ID) as HTMLScriptElement | null;
  if (!script) {
    script = document.createElement('script');
    script.id = SCHEMA_ELEMENT_ID;
    script.type = 'application/ld+json';
    document.head.appendChild(script);
  }
  script.textContent = JSON.stringify(schema);
}
