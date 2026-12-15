import type {
  PendingSelection,
  SavedItem,
  SavedItemCategory,
  TranscriptSegment,
} from '../types';

export interface CategoryStyleMeta {
  id: SavedItemCategory;
  label: string;
  color: 'yellow' | 'purple' | 'blue';
  dotClass: string;
  badgeClass: string;
  cardBorderClass: string;
  wordHighlightClass: string;
  wordActiveHighlightRing: string;
  buttonClass: string;
}

export const CATEGORY_STYLES: Record<SavedItemCategory, CategoryStyleMeta> = {
  vocabulario: {
    id: 'vocabulario',
    label: 'Vocabulario',
    color: 'yellow',
    dotClass: 'bg-amber-400',
    badgeClass:
      'bg-amber-400/15 text-amber-300 ring-1 ring-amber-400/35',
    cardBorderClass: 'border-l-amber-400/80',
    wordHighlightClass:
      'bg-amber-400/20 text-amber-200 underline decoration-amber-400/80 decoration-2 underline-offset-2',
    wordActiveHighlightRing: 'ring-2 ring-amber-200/80',
    buttonClass:
      'border-amber-400/35 bg-amber-400/12 text-amber-200 hover:bg-amber-400/25 hover:border-amber-400/70',
  },
  frase_hecha: {
    id: 'frase_hecha',
    label: 'Frase hecha',
    color: 'purple',
    dotClass: 'bg-purple-400',
    badgeClass:
      'bg-purple-500/15 text-purple-300 ring-1 ring-purple-500/35',
    cardBorderClass: 'border-l-purple-400/80',
    wordHighlightClass:
      'bg-purple-500/25 text-purple-200 underline decoration-purple-400/85 decoration-2 underline-offset-2',
    wordActiveHighlightRing: 'ring-2 ring-purple-300/90',
    buttonClass:
      'border-purple-400/35 bg-purple-500/15 text-purple-200 hover:bg-purple-500/28 hover:border-purple-400/70',
  },
  gramatica: {
    id: 'gramatica',
    label: 'Gramática',
    color: 'blue',
    dotClass: 'bg-sky-400',
    badgeClass:
      'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/35',
    cardBorderClass: 'border-l-sky-400/80',
    wordHighlightClass:
      'bg-sky-500/25 text-sky-200 underline decoration-sky-400/85 decoration-2 underline-offset-2',
    wordActiveHighlightRing: 'ring-2 ring-sky-300/90',
    buttonClass:
      'border-sky-400/35 bg-sky-500/15 text-sky-200 hover:bg-sky-500/28 hover:border-sky-400/70',
  },
};

export const CATEGORY_LIST: CategoryStyleMeta[] = [
  CATEGORY_STYLES.vocabulario,
  CATEGORY_STYLES.frase_hecha,
  CATEGORY_STYLES.gramatica,
];

const EDGE_PUNCT_RE = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;

function normalizeToken(raw: string): string {
  return raw.toLowerCase().replace(EDGE_PUNCT_RE, '').trim();
}

/**
 * Builds a Map<segmentId, Record<wordIndex, SavedItemCategory>> so each memoized
 * TranscriptRow can paint permanent highlights without breaking React.memo during playback.
 */
export function buildSegmentHighlightsMap(
  segments: TranscriptSegment[],
  items: SavedItem[]
): Map<number, Record<number, SavedItemCategory>> {
  const map = new Map<number, Record<number, SavedItemCategory>>();
  if (segments.length === 0 || items.length === 0) {
    return map;
  }

  for (const segment of segments) {
    if (!segment.words.length) continue;

    // Filter items that belong to this segment (by exact context sentence or timestamp overlap)
    const matchingItems = items.filter((item) => {
      if (item.context_sentence && item.context_sentence === segment.text) {
        return true;
      }
      if (
        item.context_sentence &&
        item.context_sentence.includes(segment.text)
      ) {
        return true;
      }
      return (
        item.timestamp >= segment.start - 0.35 &&
        item.timestamp <= segment.end + 0.35
      );
    });

    if (matchingItems.length === 0) continue;

    const segNormWords = segment.words.map((w) => normalizeToken(w.word));
    const wordMap: Record<number, SavedItemCategory> = {};

    // Rule R-10: apply oldest -> newest so the most recently saved highlight wins overlaps
    const chronologicalItems = [...matchingItems].reverse();

    for (const item of chronologicalItems) {
      const targetTokens = item.text
        .trim()
        .split(/\s+/)
        .map(normalizeToken)
        .filter(Boolean);

      if (targetTokens.length === 0) continue;

      // Collect all exact contiguous token-sequence matches in this segment
      const exactMatches: number[] = [];
      for (let i = 0; i <= segNormWords.length - targetTokens.length; i++) {
        let ok = true;
        for (let j = 0; j < targetTokens.length; j++) {
          if (segNormWords[i + j] !== targetTokens[j]) {
            ok = false;
            break;
          }
        }
        if (ok) {
          exactMatches.push(i);
        }
      }

      if (exactMatches.length > 0) {
        // Rule R-10: disambiguate repeated occurrences using proximity to saved timestamp
        let bestIdx = exactMatches[0];
        let bestDist = Math.abs(
          (segment.words[bestIdx]?.start ?? segment.start) - item.timestamp
        );
        for (let m = 1; m < exactMatches.length; m++) {
          const cand = exactMatches[m];
          const dist = Math.abs(
            (segment.words[cand]?.start ?? segment.start) - item.timestamp
          );
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = cand;
          }
        }
        for (let j = 0; j < targetTokens.length; j++) {
          wordMap[bestIdx + j] = item.category;
        }
        continue;
      }

      // Safe boundary-aware fallback for hyphenated/apostrophe sub-tokens (e.g. "tech" in "no-tech")
      if (targetTokens.length === 1 && targetTokens[0].length >= 2) {
        const needle = targetTokens[0];
        const boundaryMatches: number[] = [];
        for (let i = 0; i < segNormWords.length; i++) {
          const parts = segNormWords[i].split(/[-'’/]+/).filter(Boolean);
          if (parts.includes(needle)) {
            boundaryMatches.push(i);
          }
        }
        if (boundaryMatches.length > 0) {
          let bestIdx = boundaryMatches[0];
          let bestDist = Math.abs(
            (segment.words[bestIdx]?.start ?? segment.start) - item.timestamp
          );
          for (let m = 1; m < boundaryMatches.length; m++) {
            const cand = boundaryMatches[m];
            const dist = Math.abs(
              (segment.words[cand]?.start ?? segment.start) - item.timestamp
            );
            if (dist < bestDist) {
              bestDist = dist;
              bestIdx = cand;
            }
          }
          wordMap[bestIdx] = item.category;
        }
      }
    }

    if (Object.keys(wordMap).length > 0) {
      map.set(segment.id, wordMap);
    }
  }

  return map;
}

function closestHighlightableSegment(node: Node | null): HTMLElement | null {
  if (!node) return null;
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  return el ? el.closest<HTMLElement>('[data-highlightable-segment]') : null;
}

function isNonEmptyIntersection(range: Range, el: HTMLElement): boolean {
  if (!range.intersectsNode(el)) return false;
  // Guard boundary edge where selection starts at the very end of `el` or ends at offset 0 of `el`
  try {
    const elRange = document.createRange();
    elRange.selectNodeContents(el);
    // START_TO_END compares range.end against elRange.start (<= 0 => range ends at/before el starts)
    const endsAtOrBeforeStart =
      range.compareBoundaryPoints(Range.START_TO_END, elRange) <= 0;
    // END_TO_START compares range.start against elRange.end (>= 0 => range starts at/after el ends)
    const startsAtOrAfterEnd =
      range.compareBoundaryPoints(Range.END_TO_START, elRange) >= 0;
    return !endsAtOrBeforeStart && !startsAtOrAfterEnd;
  } catch {
    return true;
  }
}

/**
 * Extracts clean text (with normal spaces even across multiple karaoke <span>s),
 * the full context sentence, exact starting word timestamp, and viewport rect.
 */
export function extractSelectionFromDOM(
  segments: TranscriptSegment[]
): PendingSelection | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return null;
  }

  const range = selection.getRangeAt(0);
  const startSegEl = closestHighlightableSegment(range.startContainer);
  const endSegEl = closestHighlightableSegment(range.endContainer);

  // Selection must start or end inside a highlightable transcript/subtitle block
  const primarySegEl = startSegEl ?? endSegEl;
  if (!primarySegEl) {
    return null;
  }

  const startIdxAttr = primarySegEl.dataset.highlightableSegment;
  const startSegIdx = startIdxAttr != null ? Number(startIdxAttr) : -1;
  const primarySegment =
    startSegIdx >= 0 && startSegIdx < segments.length
      ? segments[startSegIdx]
      : null;
  if (!primarySegment) {
    return null;
  }

  let cleanText = '';
  let contextSentence = primarySegment.text;
  let timestamp = primarySegment.start;

  if (startSegEl && endSegEl && startSegEl === endSegEl) {
    // Selection stays within one segment (crossing 1 or many karaoke word <span>s)
    cleanText = range.toString().replace(/\s+/g, ' ').trim();

    const wordNodes = startSegEl.querySelectorAll<HTMLElement>('[data-word-start]');
    for (const wordEl of wordNodes) {
      if (isNonEmptyIntersection(range, wordEl)) {
        const parsed = Number(wordEl.dataset.wordStart);
        if (Number.isFinite(parsed)) {
          timestamp = parsed;
        }
        break;
      }
    }
  } else {
    // Selection crossed multiple transcript rows: gather intersecting word spans cleanly
    // so timestamps between rows are never polluted into the selected text.
    const root = range.commonAncestorContainer;
    const rootEl =
      root.nodeType === Node.ELEMENT_NODE
        ? (root as Element)
        : root.parentElement;
    const allWordNodes = rootEl
      ? rootEl.querySelectorAll<HTMLElement>('[data-word-start]')
      : [];

    const pickedWords: string[] = [];
    const segIndices = new Set<number>();
    let foundFirstTimestamp = false;

    for (const wordEl of allWordNodes) {
      if (!isNonEmptyIntersection(range, wordEl)) continue;
      const wordText = (wordEl.textContent ?? '').trim();
      if (!wordText) continue;
      pickedWords.push(wordText);

      if (!foundFirstTimestamp) {
        const parsed = Number(wordEl.dataset.wordStart);
        if (Number.isFinite(parsed)) {
          timestamp = parsed;
          foundFirstTimestamp = true;
        }
      }

      const segEl = wordEl.closest<HTMLElement>('[data-highlightable-segment]');
      const idx = segEl?.dataset.highlightableSegment;
      if (idx != null) {
        segIndices.add(Number(idx));
      }
    }

    cleanText = pickedWords.join(' ').replace(/\s+/g, ' ').trim();
    if (segIndices.size > 0) {
      contextSentence = Array.from(segIndices)
        .sort((a, b) => a - b)
        .map((i) => segments[i]?.text)
        .filter(Boolean)
        .join(' ');
    }
  }

  if (!cleanText) {
    return null;
  }

  let rect = range.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) {
    const rects = range.getClientRects();
    if (rects.length > 0) {
      rect = rects[0];
    }
  }

  return {
    text: cleanText,
    contextSentence,
    timestamp,
    anchorRect: {
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      right: rect.right,
      width: rect.width,
      height: rect.height,
    },
  };
}
