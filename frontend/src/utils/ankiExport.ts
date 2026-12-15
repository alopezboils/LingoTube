import type { SavedItem } from '../types';
import { CATEGORY_STYLES } from './highlights';
import { formatTimestamp } from './transcriptSync';

function escapeCsvField(value: string): string {
  const normalized = value.replace(/\r?\n/g, '<br>');
  return `"${normalized.replace(/"/g, '""')}"`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Builds a semicolon-separated UTF-8 CSV ready to import into Anki:
 * - Front (Anverso): highlighted expression + context sentence
 * - Back (Reverso): meaning + literal translation + extra example + notes + YouTube &t= link
 * - Tags: category & LingoTube tag
 */
export function buildAnkiCsv(items: SavedItem[]): string {
  // Anki 2.1.54+ file headers for automatic delimiter and HTML field detection
  const rows: string[] = ['#separator:Semicolon', '#html:true'];

  for (const item of items) {
    const frontParts: string[] = [`<b>${escapeHtml(item.text)}</b>`];
    if (item.context_sentence) {
      frontParts.push(`<i>“${escapeHtml(item.context_sentence)}”</i>`);
    }
    const front = frontParts.join('<br><br>');

    const backParts: string[] = [];
    if (item.meaning) {
      backParts.push(`<b>${escapeHtml(item.meaning)}</b>`);
    } else {
      backParts.push(`(${CATEGORY_STYLES[item.category].label})`);
    }

    const metaBits: string[] = [];
    if (item.register) metaBits.push(item.register);
    if (item.is_idiom) metaBits.push('Modismo');
    if (metaBits.length > 0) {
      backParts.push(`[${metaBits.join(' · ')}]`);
    }

    if (item.literal_translation) {
      backParts.push(`Lit.: “${escapeHtml(item.literal_translation)}”`);
    }

    if (item.extra_example) {
      backParts.push(`Ejemplo: ${escapeHtml(item.extra_example)}`);
    }

    if (item.notes) {
      backParts.push(`Nota: ${escapeHtml(item.notes)}`);
    }

    const seconds = Math.max(0, Math.floor(item.timestamp));
    const ytUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(item.video_id)}&t=${seconds}`;
    const ytHref = escapeHtml(ytUrl);
    const label = item.video_title
      ? `${escapeHtml(item.video_title)} (${formatTimestamp(seconds)})`
      : `Ver en YouTube (${formatTimestamp(seconds)})`;
    backParts.push(`<a href="${ytHref}">${label}</a> — ${ytHref}`);

    const back = backParts.join('<br>');
    const tags = `lingotube ${item.category}`;

    rows.push(
      [escapeCsvField(front), escapeCsvField(back), escapeCsvField(tags)].join(';')
    );
  }

  // Include UTF-8 BOM so accents import cleanly on Windows / Anki
  return `\uFEFF${rows.join('\n')}\n`;
}

export function downloadAnkiCsv(items: SavedItem[]): void {
  if (items.length === 0) return;

  const csvContent = buildAnkiCsv(items);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const dateTag = new Date().toISOString().slice(0, 10);
  const link = document.createElement('a');
  link.href = url;
  link.download = `lingotube-anki-${dateTag}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
