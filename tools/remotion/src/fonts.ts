// Loads the font of a subtitle style and blocks rendering until it is ready.
// google: looked up by family name in @remotion/google-fonts (dynamic import, only that font is fetched).
// local:  file exposed by build-props in the public dir (props.fontSrc), loaded with @remotion/fonts.
import { useEffect, useRef, useState } from 'react';
import { staticFile, useDelayRender } from 'remotion';
import { getAvailableFonts } from '@remotion/google-fonts';
import { loadFont as loadLocalFont } from '@remotion/fonts';
import type { SubtitleStyle } from './schema';

// latin-ext holds the Azerbaijani letters (U+0259 schwa, g/s with breve/cedilla, dotless i).
const WANTED_SUBSETS = ['latin', 'latin-ext'];

const nearestWeight = (available: string[], wanted: number): string => {
  const nums = available.map(Number).filter((n) => !Number.isNaN(n));
  if (!nums.length) throw new Error('Font has no numeric weights');
  nums.sort((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted) || b - a);
  return String(nums[0]);
};

const loadGoogleFont = async (family: string, weight: number): Promise<string> => {
  const entry = getAvailableFonts().find((f) => f.fontFamily.toLowerCase() === family.toLowerCase());
  if (!entry) {
    throw new Error(
      `Google font "${family}" not found in @remotion/google-fonts. Fix fontFamily in the subtitle style or use fontSource "local".`,
    );
  }
  const mod = await entry.load();
  const info = mod.getInfo();
  const normal = info.fonts.normal ?? info.fonts[Object.keys(info.fonts)[0]];
  const style = info.fonts.normal ? 'normal' : Object.keys(info.fonts)[0];
  const w = nearestWeight(Object.keys(normal), weight);
  const subsets = WANTED_SUBSETS.filter((s) => normal[w]?.[s]);
  if (!subsets.includes('latin-ext')) {
    console.warn(`[DubbAI] ${family} has no latin-ext subset; Azerbaijani letters may fall back to another font.`);
  }
  const loaded = mod.loadFont(style, {
    weights: [w],
    subsets: subsets.length ? subsets : undefined,
    ignoreTooManyRequestsWarning: true,
  });
  await loaded.waitUntilDone();
  return loaded.fontFamily;
};

const loadCssFont = async (url: string, family: string, weight: number): Promise<string> => {
  await new Promise<void>((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = url;
    link.onload = () => resolve();
    link.onerror = () => reject(new Error(`Could not load font stylesheet ${url}`));
    document.head.appendChild(link);
  });
  // Waits for the actual font files (latin-ext sample text pulls that subset) and checks the face exists.
  const faces = await document.fonts.load(`${weight} 32px "${family}"`, 'əğıöşüçİ');
  if (!faces.length) throw new Error(`fontCssUrl loaded but family "${family}" weight ${weight} is not in it`);
  return family;
};

export const loadStyleFont = async (style: SubtitleStyle, fontSrc: string | null): Promise<string> => {
  if (style.fontSource === 'local') {
    const src = fontSrc ?? (style.fontFile ? `fonts/${style.fontFile}` : null);
    if (!src) throw new Error(`Style "${style.id ?? style.name}" has fontSource local but no fontFile`);
    await loadLocalFont({
      family: style.fontFamily,
      url: staticFile(src),
      weight: String(style.fontWeight),
    });
    // Make sure the face is actually usable (throws early instead of silently falling back).
    await document.fonts.load(`${style.fontWeight} 32px "${style.fontFamily}"`, 'əğıöşüç');
    return style.fontFamily;
  }
  if (style.fontCssUrl) return loadCssFont(style.fontCssUrl, style.fontFamily, style.fontWeight);
  return loadGoogleFont(style.fontFamily, style.fontWeight);
};

/** Returns a CSS font-family string. Rendering waits (delayRender) until the font is loaded. */
export const useStyleFont = (style: SubtitleStyle, fontSrc: string | null): string => {
  const { delayRender, continueRender, cancelRender } = useDelayRender();
  const label = `Loading subtitle font ${style.fontFamily} ${style.fontWeight} (${style.fontSource})`;
  // First handle is created synchronously so the very first frame already waits for the font.
  const [initialHandle] = useState(() => delayRender(label));
  const usedInitial = useRef(false);
  // null until the font is loaded: the returned CSS string changes at that moment, so anything that measured
  // text with the fallback font (on-screen text fit) re-measures.
  const [family, setFamily] = useState<string | null>(null);

  useEffect(() => {
    const handle = usedInitial.current ? delayRender(label) : initialHandle;
    usedInitial.current = true;
    let active = true;
    loadStyleFont(style, fontSrc)
      .then((f) => {
        if (active) setFamily(f);
        continueRender(handle);
      })
      .catch((err) => cancelRender(err));
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [style.fontFamily, style.fontSource, style.fontFile, style.fontWeight, style.fontCssUrl, fontSrc]);

  const fallback = '"Noto Sans", "Helvetica Neue", Arial, sans-serif';
  return family ? `"${family}", ${fallback}` : fallback;
};
