import type { ActiveSyncState, TranscriptSegment } from '../types';

export function formatTimestamp(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) {
    return '00:00';
  }
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;

  const mm = String(minutes).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

function findWordIndexInSegment(
  segment: TranscriptSegment,
  time: number
): number {
  const { words } = segment;
  if (!words.length) return -1;

  // Outside the segment's active speech range -> no word actively highlighted
  if (time < segment.start - 0.03 || time > segment.end + 0.03) {
    return -1;
  }

  // Binary search for the rightmost word with word.start <= time
  let low = 0;
  let high = words.length - 1;
  let candidate = 0;

  while (low <= high) {
    const mid = (low + high) >>> 1;
    if (words[mid].start <= time) {
      candidate = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return candidate;
}

/**
 * Finds the active segment index and active word index for a playback timestamp.
 * Uses an O(1) fast path around `hintSegIndex` and O(log N) binary search otherwise.
 */
export function findActiveSyncState(
  segments: TranscriptSegment[],
  time: number,
  hintSegIndex: number
): ActiveSyncState {
  const count = segments.length;
  if (count === 0) {
    return { segmentIndex: -1, wordIndex: -1 };
  }

  // Before the very first segment starts
  if (time < segments[0].start - 0.03) {
    return { segmentIndex: 0, wordIndex: -1 };
  }

  // Fast path: check hinted segment and its immediate successor
  if (hintSegIndex >= 0 && hintSegIndex < count) {
    const cur = segments[hintSegIndex];
    if (time >= cur.start && time < cur.end) {
      return {
        segmentIndex: hintSegIndex,
        wordIndex: findWordIndexInSegment(cur, time),
      };
    }
    const nextIdx = hintSegIndex + 1;
    if (nextIdx < count) {
      const next = segments[nextIdx];
      if (time >= next.start && time < next.end) {
        return {
          segmentIndex: nextIdx,
          wordIndex: findWordIndexInSegment(next, time),
        };
      }
      // Silent gap between cur and next -> keep cur displayed calmly, no active word
      if (time >= cur.end && time < next.start) {
        return { segmentIndex: hintSegIndex, wordIndex: -1 };
      }
    }
  }

  // General O(log N) binary search: find last segment with start <= time
  let low = 0;
  let high = count - 1;
  let segIdx = 0;

  while (low <= high) {
    const mid = (low + high) >>> 1;
    if (segments[mid].start <= time) {
      segIdx = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  const seg = segments[segIdx];
  const wordIdx = time <= seg.end ? findWordIndexInSegment(seg, time) : -1;
  return { segmentIndex: segIdx, wordIndex: wordIdx };
}
