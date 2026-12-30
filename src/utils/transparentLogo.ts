import { useEffect, useState } from 'react';
import { getImageProxyUrl } from './imageUrl';

const MAX_LOGO_CACHE_ENTRIES = 200;
const transparentLogoCache = new Map<string, string>();
const inFlightLogoJobs = new Map<string, Promise<string | null>>();

function setCachedTransparentLogo(key: string, value: string): void {
  if (transparentLogoCache.has(key)) {
    transparentLogoCache.delete(key);
  } else if (transparentLogoCache.size >= MAX_LOGO_CACHE_ENTRIES) {
    const oldest = transparentLogoCache.keys().next().value;
    if (oldest) transparentLogoCache.delete(oldest);
  }
  transparentLogoCache.set(key, value);
}

/**
 * Pure pixel-level edge flood-fill that strips uniform solid exterior backgrounds
 * (white, off-white, cream, light gray, dark/black, or flat solid color boxes)
 * from church logos while keeping enclosed interior artwork (like crosses or text
 * inside a crest) completely intact and smoothly anti-aliasing edges.
 * Returns true if any background pixels were made transparent.
 */
export function removeSolidLightLogoBackground(imageData: ImageData): boolean {
  const { width, height, data } = imageData;
  if (width < 2 || height < 2 || data.length < width * height * 4) {
    return false;
  }

  const corners: Array<[number, number]> = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ];
  const edgeMidpoints: Array<[number, number]> = [
    [Math.floor(width / 2), 0],
    [Math.floor(width / 2), height - 1],
    [0, Math.floor(height / 2)],
    [width - 1, Math.floor(height / 2)],
  ];

  let transparentCornerCount = 0;
  const opaqueCorners: Array<[number, number, number]> = [];

  for (const [cx, cy] of corners) {
    const idx = (cy * width + cx) * 4;
    const a = data[idx + 3];
    if (a < 245) {
      transparentCornerCount++;
    } else {
      opaqueCorners.push([data[idx], data[idx + 1], data[idx + 2]]);
    }
  }

  // If the logo already has transparent corners, keep its original alpha untouched.
  if (transparentCornerCount >= 3 || opaqueCorners.length < 3) {
    return false;
  }

  const distRGB = (
    r1: number,
    g1: number,
    b1: number,
    r2: number,
    g2: number,
    b2: number
  ) => Math.hypot(r1 - r2, g1 - g2, b1 - b2);

  const isLightNeutral = (r: number, g: number, b: number) =>
    r >= 170 && g >= 170 && b >= 170 && Math.max(r, g, b) - Math.min(r, g, b) <= 64;

  // Find the dominant corner color cluster
  let bestCluster: Array<[number, number, number]> = [];
  let bestTolerance = 42;
  let bestIsLight = false;

  for (const seed of opaqueCorners) {
    const seedLight = isLightNeutral(seed[0], seed[1], seed[2]);
    const tol = seedLight ? 42 : 28;
    const cluster = opaqueCorners.filter(
      (c) => distRGB(c[0], c[1], c[2], seed[0], seed[1], seed[2]) <= tol
    );
    if (
      cluster.length > bestCluster.length ||
      (cluster.length === bestCluster.length && seedLight && !bestIsLight)
    ) {
      bestCluster = cluster;
      bestTolerance = tol;
      bestIsLight = seedLight;
    }
  }

  if (bestCluster.length < 3) {
    return false;
  }

  const seedR = bestCluster.reduce((s, c) => s + c[0], 0) / bestCluster.length;
  const seedG = bestCluster.reduce((s, c) => s + c[1], 0) / bestCluster.length;
  const seedB = bestCluster.reduce((s, c) => s + c[2], 0) / bestCluster.length;

  const samples: Array<[number, number, number]> = [...bestCluster];
  let matchingMidpoints = 0;
  for (const [mx, my] of edgeMidpoints) {
    const idx = (my * width + mx) * 4;
    if (
      data[idx + 3] >= 245 &&
      distRGB(data[idx], data[idx + 1], data[idx + 2], seedR, seedG, seedB) <= bestTolerance
    ) {
      samples.push([data[idx], data[idx + 1], data[idx + 2]]);
      matchingMidpoints++;
    }
  }

  // For non-light solid backgrounds (black, navy, colored boxes), require stronger
  // border consensus so full-bleed photos or rounded cards are never erased by mistake.
  if (!bestIsLight && bestCluster.length < 4 && matchingMidpoints < 1) {
    return false;
  }

  const bgR = samples.reduce((sum, s) => sum + s[0], 0) / samples.length;
  const bgG = samples.reduce((sum, s) => sum + s[1], 0) / samples.length;
  const bgB = samples.reduce((sum, s) => sum + s[2], 0) / samples.length;

  const colorDist = (r: number, g: number, b: number) =>
    Math.hypot(r - bgR, g - bgG, b - bgB);

  const totalPixels = width * height;
  const visited = new Uint8Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  let head = 0;
  let tail = 0;

  const FLOOD_CORE_TOLERANCE = bestIsLight ? 36 : 30;
  const HARD_TRANSPARENT_DIST = bestIsLight ? 26 : 22;
  const SOFT_FRINGE_DIST = bestIsLight ? 60 : 48;

  const tryEnqueue = (pixelIndex: number) => {
    if (visited[pixelIndex]) return;
    const p4 = pixelIndex * 4;
    const a = data[p4 + 3];
    if (a < 20 || colorDist(data[p4], data[p4 + 1], data[p4 + 2]) <= FLOOD_CORE_TOLERANCE) {
      visited[pixelIndex] = 1;
      queue[tail++] = pixelIndex;
    }
  };

  for (let x = 0; x < width; x++) {
    tryEnqueue(x);
    tryEnqueue((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    tryEnqueue(y * width);
    tryEnqueue(y * width + (width - 1));
  }

  if (tail === 0) {
    return false;
  }

  // Work on a lightweight alpha/visited pass first so we can bail out safely
  // if the image is a completely uniform solid rectangle with no foreground mark.
  let fullyClearedCount = 0;

  while (head < tail) {
    const curr = queue[head++];
    const c4 = curr * 4;
    if (data[c4 + 3] > 0) {
      const dist = colorDist(data[c4], data[c4 + 1], data[c4 + 2]);
      if (dist <= SOFT_FRINGE_DIST) {
        fullyClearedCount++;
      }
    }

    const x = curr % width;
    const y = (curr - x) / width;

    if (x > 0) tryEnqueue(curr - 1);
    if (x < width - 1) tryEnqueue(curr + 1);
    if (y > 0) tryEnqueue(curr - width);
    if (y < height - 1) tryEnqueue(curr + width);
  }

  const minCleared = Math.max(8, Math.floor(totalPixels * 0.01));
  const maxCleared = Math.floor(totalPixels * 0.94);
  if (fullyClearedCount < minCleared || fullyClearedCount > maxCleared) {
    return false;
  }

  let clearedCount = 0;
  for (let i = 0; i < totalPixels; i++) {
    if (!visited[i]) continue;
    const c4 = i * 4;
    if (data[c4 + 3] === 0) continue;
    const dist = colorDist(data[c4], data[c4 + 1], data[c4 + 2]);
    if (dist <= HARD_TRANSPARENT_DIST) {
      data[c4 + 3] = 0;
      clearedCount++;
    } else {
      const factor = Math.min(
        1,
        Math.max(0, (dist - HARD_TRANSPARENT_DIST) / (SOFT_FRINGE_DIST - HARD_TRANSPARENT_DIST))
      );
      data[c4 + 3] = Math.round(data[c4 + 3] * factor);
      clearedCount++;
    }
  }

  // Smoothly feather the 1px fringe bordering the flooded region without leaking inward
  for (let i = 0; i < totalPixels; i++) {
    if (!visited[i]) continue;
    const x = i % width;
    const y = (i - x) / width;
    const neighbors = [
      x > 0 ? i - 1 : -1,
      x < width - 1 ? i + 1 : -1,
      y > 0 ? i - width : -1,
      y < height - 1 ? i + width : -1,
    ];
    for (const nb of neighbors) {
      if (nb < 0 || visited[nb]) continue;
      const n4 = nb * 4;
      const origA = data[n4 + 3];
      if (origA === 0) continue;
      const d = colorDist(data[n4], data[n4 + 1], data[n4 + 2]);
      if (d <= SOFT_FRINGE_DIST) {
        const factor = Math.min(
          1,
          Math.max(0.08, (d - HARD_TRANSPARENT_DIST) / (SOFT_FRINGE_DIST - HARD_TRANSPARENT_DIST))
        );
        data[n4] = Math.max(0, Math.min(255, Math.round((data[n4] - bgR * (1 - factor)) / factor)));
        data[n4 + 1] = Math.max(0, Math.min(255, Math.round((data[n4 + 1] - bgG * (1 - factor)) / factor)));
        data[n4 + 2] = Math.max(0, Math.min(255, Math.round((data[n4 + 2] - bgB * (1 - factor)) / factor)));
        data[n4 + 3] = Math.round(origA * factor);
      }
    }
  }

  return clearedCount >= minCleared;
}

/**
 * Removes solid light/white padding around a logo on an existing canvas in place.
 */
export function stripLogoBackgroundOnCanvas(canvas: HTMLCanvasElement): boolean {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;
  try {
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const modified = removeSolidLightLogoBackground(imageData);
    if (modified) {
      ctx.putImageData(imageData, 0, 0);
    }
    return modified;
  } catch {
    return false;
  }
}

async function loadCanvasFromUrl(url: string, useCors: boolean): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (useCors) {
      img.crossOrigin = 'anonymous';
    }
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (!w || !h) {
        reject(new Error('Logo image has zero dimensions.'));
        return;
      }
      const scale = Math.min(1, 256 / Math.max(w, h));
      const targetW = Math.max(1, Math.round(w * scale));
      const targetH = Math.max(1, Math.round(h * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        reject(new Error('Canvas context unavailable.'));
        return;
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, targetW, targetH);
      // Probe getImageData immediately to catch CORS taint
      ctx.getImageData(0, 0, 1, 1);
      resolve(canvas);
    };
    img.onerror = () => reject(new Error('Failed to load logo image.'));
    img.src = url;
  });
}

async function processLogoUrlToTransparent(src: string): Promise<string | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return null;
  }
  const lower = src.toLowerCase();
  if (lower.startsWith('data:image/svg+xml') || /\.svg(?:[?#]|$)/i.test(lower)) {
    return src;
  }

  let canvas: HTMLCanvasElement | null = null;
  const isRemoteHttp = /^https?:\/\//i.test(src);

  try {
    canvas = await loadCanvasFromUrl(src, isRemoteHttp);
  } catch {
    if (isRemoteHttp) {
      const proxyUrl = getImageProxyUrl(src, 'thumb');
      if (proxyUrl) {
        try {
          canvas = await loadCanvasFromUrl(proxyUrl, false);
        } catch {
          canvas = null;
        }
      }
    }
  }

  if (!canvas) {
    return null;
  }

  const changed = stripLogoBackgroundOnCanvas(canvas);
  if (!changed) {
    setCachedTransparentLogo(src, src);
    return src;
  }

  const transparentUrl = canvas.toDataURL('image/png');
  setCachedTransparentLogo(src, transparentUrl);
  return transparentUrl;
}

/**
 * React hook that upgrades any opaque-background church logo URL to a transparent-background
 * data URI while preserving zero-flicker rendering.
 */
export function useTransparentLogoUrl(candidateUrl?: string | null): {
  src: string | null;
  isTransparentReady: boolean;
} {
  const [resolved, setResolved] = useState<{
    source: string;
    output: string;
  } | null>(() => {
    if (!candidateUrl) return null;
    const cached = transparentLogoCache.get(candidateUrl);
    return cached ? { source: candidateUrl, output: cached } : null;
  });

  useEffect(() => {
    if (!candidateUrl) return;
    const cached = transparentLogoCache.get(candidateUrl);
    if (cached) {
      setResolved({ source: candidateUrl, output: cached });
      return;
    }

    let cancelled = false;
    let job = inFlightLogoJobs.get(candidateUrl);
    if (!job) {
      job = processLogoUrlToTransparent(candidateUrl).finally(() => {
        inFlightLogoJobs.delete(candidateUrl);
      });
      inFlightLogoJobs.set(candidateUrl, job);
    }

    job.then((result) => {
      if (!cancelled && result) {
        setResolved({ source: candidateUrl, output: result });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [candidateUrl]);

  if (!candidateUrl) {
    return { src: null, isTransparentReady: false };
  }

  if (resolved && resolved.source === candidateUrl) {
    return { src: resolved.output, isTransparentReady: true };
  }

  return { src: candidateUrl, isTransparentReady: false };
}
