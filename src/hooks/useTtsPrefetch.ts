import { useEffect, useMemo } from 'react';
import { prefetchEnglishTtsItems } from '../utils/speech';

/**
 * Automatically prefetches Gemini TTS audio clips in the background for the first 20
 * playable items on a screen (at most 2 concurrent requests), ONLY when Gemini TTS
 * is enabled and a personal Gemini API key is saved.
 * Immediately cancels prefetching when the screen unmounts or the item list changes.
 */
export function useTtsPrefetch(texts: string[], enabled = true): void {
  // Stabilize dependency key for the first 20 non-empty items so unrelated re-renders don't restart prefetch
  const cappedItems = useMemo(() => {
    if (!enabled || texts.length === 0) return [] as string[];
    const list: string[] = [];
    const seen = new Set<string>();
    for (const raw of texts) {
      const cleaned = raw.replace(/\s+/g, ' ').trim();
      if (!cleaned) continue;
      const lower = cleaned.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      list.push(cleaned);
      if (list.length >= 20) break;
    }
    return list;
  }, [texts, enabled]);

  const stableKey = useMemo(() => cappedItems.join('\n'), [cappedItems]);

  useEffect(() => {
    if (!enabled || !stableKey) return;
    const items = stableKey.split('\n').filter(Boolean);
    if (items.length === 0) return;

    const cancel = prefetchEnglishTtsItems(items, {
      maxItems: 20,
      concurrency: 2,
    });

    return () => {
      cancel();
    };
  }, [stableKey, enabled]);
}
