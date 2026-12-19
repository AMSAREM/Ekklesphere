import { useEffect } from 'react';
import {
  buildStructuredDataGraph,
  PageSeoMetadata,
  SITE_BRAND_NAME,
} from '../shared/seoConfig';

function upsertMetaTag(
  attr: 'name' | 'property',
  key: string,
  content: string
) {
  if (typeof document === 'undefined' || !document.head) return;
  const selector = `meta[${attr}="${key}"]`;
  let el = document.head.querySelector<HTMLMetaElement>(selector);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  if (el.getAttribute('content') !== content) {
    el.setAttribute('content', content);
  }
}

function upsertCanonicalLink(href: string) {
  if (typeof document === 'undefined' || !document.head) return;
  let el = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', 'canonical');
    document.head.appendChild(el);
  }
  if (el.getAttribute('href') !== href) {
    el.setAttribute('href', href);
  }
}

function upsertJsonLdScript(data: object) {
  if (typeof document === 'undefined' || !document.head) return;
  const id = 'ekklesphere-seo-jsonld';
  let script = document.getElementById(id) as HTMLScriptElement | null;
  if (!script) {
    script = document.createElement('script');
    script.id = id;
    script.type = 'application/ld+json';
    document.head.appendChild(script);
  }
  const serialized = JSON.stringify(data);
  if (script.textContent !== serialized) {
    script.textContent = serialized;
  }
}

export function applyPageSeo(seo: PageSeoMetadata) {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  const title = seo.title.trim();
  const description = seo.description.trim();
  const origin = window.location.origin;
  const canonicalUrl = `${origin}${seo.canonicalPath ?? window.location.pathname}`;
  const ogUrl = `${origin}${window.location.pathname}${window.location.search}`;

  if (document.title !== title) {
    document.title = title;
  }

  upsertMetaTag('name', 'description', description);
  upsertMetaTag('name', 'robots', seo.robots || 'index, follow');

  upsertMetaTag('property', 'og:type', seo.ogType || 'website');
  upsertMetaTag('property', 'og:site_name', SITE_BRAND_NAME);
  upsertMetaTag('property', 'og:title', title);
  upsertMetaTag('property', 'og:description', description);
  upsertMetaTag('property', 'og:url', ogUrl);

  upsertMetaTag('name', 'twitter:card', 'summary_large_image');
  upsertMetaTag('name', 'twitter:title', title);
  upsertMetaTag('name', 'twitter:description', description);

  upsertCanonicalLink(canonicalUrl);
  upsertJsonLdScript(buildStructuredDataGraph(origin, { ...seo, url: ogUrl }));
}

export function usePageSeo(seo: PageSeoMetadata, enabled: boolean = true) {
  const { title, description, robots, canonicalPath, ogType, pageName } = seo;
  useEffect(() => {
    if (!enabled) return;
    applyPageSeo({
      title,
      description,
      robots,
      canonicalPath,
      ogType,
      pageName,
    });
  }, [enabled, title, description, robots, canonicalPath, ogType, pageName]);
}
