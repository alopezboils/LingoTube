import type { SavedItem, UpdateSavedItemPayload } from '../types';

const SAVED_ITEMS_CACHE_KEY = 'lingotube_offline_items_v1';
const PENDING_UPDATES_KEY = 'lingotube_pending_item_updates_v1';

export interface PendingItemUpdate {
  id: number;
  payload: UpdateSavedItemPayload;
}

export function saveOfflineItemsCache(items: SavedItem[]): void {
  try {
    window.localStorage.setItem(SAVED_ITEMS_CACHE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function loadOfflineItemsCache(): SavedItem[] {
  try {
    const raw = window.localStorage.getItem(SAVED_ITEMS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedItem[]) : [];
  } catch {
    return [];
  }
}

export function loadPendingItemUpdates(): PendingItemUpdate[] {
  try {
    const raw = window.localStorage.getItem(PENDING_UPDATES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PendingItemUpdate[]) : [];
  } catch {
    return [];
  }
}

export function queuePendingItemUpdate(
  id: number,
  payload: UpdateSavedItemPayload
): void {
  try {
    const existing = loadPendingItemUpdates();
    const idx = existing.findIndex((entry) => entry.id === id);
    if (idx >= 0) {
      existing[idx] = { id, payload: { ...existing[idx].payload, ...payload } };
    } else {
      existing.push({ id, payload });
    }
    window.localStorage.setItem(PENDING_UPDATES_KEY, JSON.stringify(existing));
  } catch {
    // Ignore storage errors
  }
}

export function clearPendingItemUpdates(processedIds: Set<number>): void {
  try {
    const remaining = loadPendingItemUpdates().filter(
      (entry) => !processedIds.has(entry.id)
    );
    window.localStorage.setItem(PENDING_UPDATES_KEY, JSON.stringify(remaining));
  } catch {
    // Ignore storage errors
  }
}
