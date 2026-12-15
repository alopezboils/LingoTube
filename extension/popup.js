const DEFAULT_LINGOTUBE_URL = 'http://localhost:5173';

function extractYouTubeVideoId(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^(www\.|m\.)/, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = parsed.pathname.replace(/^\/+/, '').split('/')[0];
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host === 'music.youtube.com') {
      if (parsed.pathname === '/watch') {
        const v = parsed.searchParams.get('v');
        return v && /^[A-Za-z0-9_-]{11}$/.test(v) ? v : null;
      }
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && ['shorts', 'live', 'embed'].includes(parts[0])) {
        return /^[A-Za-z0-9_-]{11}$/.test(parts[1]) ? parts[1] : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function normalizeBaseUrl(raw) {
  const cleaned = (raw || '').trim().replace(/\/+$/, '');
  return cleaned || DEFAULT_LINGOTUBE_URL;
}

function formatSeconds(sec) {
  const total = Math.max(0, Math.floor(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

async function init() {
  const statusEl = document.getElementById('status');
  const openBtn = document.getElementById('openBtn');
  const baseUrlInput = document.getElementById('baseUrl');
  const savedHintEl = document.getElementById('savedHint');

  const stored = await chrome.storage.local.get({
    lingotubeBaseUrl: DEFAULT_LINGOTUBE_URL,
  });
  baseUrlInput.value = normalizeBaseUrl(stored.lingotubeBaseUrl);

  let saveTimer = null;
  baseUrlInput.addEventListener('input', () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const next = normalizeBaseUrl(baseUrlInput.value);
      await chrome.storage.local.set({ lingotubeBaseUrl: next });
      savedHintEl.textContent = 'URL guardada';
      setTimeout(() => {
        savedHintEl.textContent = '';
      }, 1400);
    }, 350);
  });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const tabUrl = tab?.url || '';
  const videoId = extractYouTubeVideoId(tabUrl);

  if (!videoId) {
    statusEl.textContent =
      'Abre un vídeo de YouTube para enviarlo a LingoTube en 1 clic.';
    openBtn.textContent = 'Abrir LingoTube';
    openBtn.disabled = false;
    openBtn.addEventListener('click', () => {
      const target = normalizeBaseUrl(baseUrlInput.value);
      chrome.tabs.create({ url: target });
      window.close();
    });
    return;
  }

  let currentTime = 0;
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const video = document.querySelector('video');
        return video && Number.isFinite(video.currentTime)
          ? Math.floor(video.currentTime)
          : 0;
      },
    });
    if (result && typeof result.result === 'number' && result.result > 0) {
      currentTime = result.result;
    }
  } catch {
    // Fallback to URL t= parameter if scripting is unavailable
    try {
      const tParam = Number(new URL(tabUrl).searchParams.get('t') || '0');
      if (Number.isFinite(tParam) && tParam > 0) {
        currentTime = Math.floor(tParam);
      }
    } catch {
      currentTime = 0;
    }
  }

  const cleanTitle = (tab.title || 'Vídeo de YouTube').replace(
    /\s*-\s*YouTube$/,
    ''
  );
  statusEl.textContent =
    currentTime > 0
      ? `${cleanTitle} (minuto ${formatSeconds(currentTime)})`
      : cleanTitle;

  openBtn.disabled = false;
  openBtn.addEventListener('click', () => {
    const base = normalizeBaseUrl(baseUrlInput.value);
    const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const qs = new URLSearchParams({ url: watchUrl });
    if (currentTime > 0) {
      qs.set('t', String(currentTime));
    }
    chrome.tabs.create({ url: `${base}/?${qs.toString()}` });
    window.close();
  });
}

void init();
