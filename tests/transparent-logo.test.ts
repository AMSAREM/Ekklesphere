import { describe, expect, it } from 'vitest';
import { removeSolidLightLogoBackground } from '../src/utils/transparentLogo';

function createSolidBoxLogoImageData(width: number, height: number): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const inShield = x >= 6 && x <= width - 7 && y >= 6 && y <= height - 7;
      const inInnerWhiteCross =
        x >= 10 && x <= width - 11 && y >= 10 && y <= height - 11;

      if (inInnerWhiteCross) {
        // Pure white emblem enclosed inside colored shield
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
        data[idx + 3] = 255;
      } else if (inShield) {
        // Deep navy crest border
        data[idx] = 11;
        data[idx + 1] = 31;
        data[idx + 2] = 51;
        data[idx + 3] = 255;
      } else {
        // Opaque white padding around logo
        data[idx] = 252;
        data[idx + 1] = 252;
        data[idx + 2] = 250;
        data[idx + 3] = 255;
      }
    }
  }
  return { width, height, data, colorSpace: 'srgb' } as ImageData;
}

describe('Church Logo Transparent Background Extraction', () => {
  it('clears opaque white exterior padding to transparent while preserving enclosed white artwork', () => {
    const img = createSolidBoxLogoImageData(28, 28);
    const modified = removeSolidLightLogoBackground(img);

    expect(modified).toBe(true);

    // Top-left outer corner must now be transparent
    expect(img.data[3]).toBe(0);

    // Outer white pixel near shield border must be transparent
    const outerIdx = (2 * 28 + 2) * 4;
    expect(img.data[outerIdx + 3]).toBe(0);

    // Navy shield pixel stays opaque
    const shieldIdx = (7 * 28 + 7) * 4;
    expect(img.data[shieldIdx]).toBe(11);
    expect(img.data[shieldIdx + 3]).toBe(255);

    // Interior white cross stays pure white and fully opaque
    const innerIdx = (14 * 28 + 14) * 4;
    expect(img.data[innerIdx]).toBe(255);
    expect(img.data[innerIdx + 3]).toBe(255);
  });

  it('leaves logos that already have transparent corners untouched', () => {
    const img = createSolidBoxLogoImageData(20, 20);
    // Mark all 4 corners transparent
    for (const [x, y] of [
      [0, 0],
      [19, 0],
      [0, 19],
      [19, 19],
    ]) {
      const idx = (y * 20 + x) * 4;
      img.data[idx + 3] = 0;
    }
    const modified = removeSolidLightLogoBackground(img);
    expect(modified).toBe(false);
  });
});
