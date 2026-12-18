import React, { useEffect, useMemo, useState } from 'react';
import { getImageFallbackUrls, rememberWorkingImageUrl } from '../../utils/imageUrl';
import { useTransparentLogoUrl } from '../../utils/transparentLogo';

interface ChurchLogoImageProps {
  src?: string | null;
  alt: string;
  title?: string;
  className?: string;
  /**
   * When rendered on a light background (e.g. #f7f3ec or white), enables
   * mix-blend-multiply as a progressive fallback if a cross-origin image cannot
   * be pixel-extracted, until true alpha transparency is ready.
   */
  lightSurface?: boolean;
  fallback?: React.ReactNode;
}

export const ChurchLogoImage: React.FC<ChurchLogoImageProps> = ({
  src: rawUrl,
  alt,
  title,
  className = '',
  lightSurface = false,
  fallback = null,
}) => {
  const candidates = useMemo(() => getImageFallbackUrls(rawUrl, 'thumb'), [rawUrl]);
  const [attemptIndex, setAttemptIndex] = useState(0);

  useEffect(() => {
    setAttemptIndex(0);
  }, [rawUrl]);

  const activeCandidate = candidates[attemptIndex] || null;
  const { src: transparentSrc, isTransparentReady } = useTransparentLogoUrl(activeCandidate);

  if (!transparentSrc) {
    return <>{fallback}</>;
  }

  const blendClass = lightSurface && !isTransparentReady ? 'mix-blend-multiply' : '';

  return (
    <img
      src={transparentSrc}
      alt={alt}
      title={title}
      referrerPolicy="no-referrer"
      decoding="async"
      onLoad={() => {
        if (activeCandidate) {
          rememberWorkingImageUrl(rawUrl, 'thumb', activeCandidate);
        }
      }}
      onError={() => {
        setAttemptIndex((prev) => prev + 1);
      }}
      className={`bg-transparent ${blendClass} ${className}`.trim()}
    />
  );
};
