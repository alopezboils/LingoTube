(() => {
  const BUTTON_ID = 'lingotube-open-btn';
  const DEFAULT_LINGOTUBE_URL = 'http://localhost:5173';

  function getWatchVideoId() {
    const url = new URL(window.location.href);
    if (url.pathname === '/watch') {
      const v = url.searchParams.get('v');
      return v && /^[A-Za-z0-9_-]{11}$/.test(v) ? v : null;
    }
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length >= 2 && parts[0] === 'shorts') {
      return /^[A-Za-z0-9_-]{11}$/.test(parts[1]) ? parts[1] : null;
    }
    return null;
  }

  function removeButton() {
    const existing = document.getElementById(BUTTON_ID);
    if (existing) existing.remove();
  }

  function ensureButton() {
    const videoId = getWatchVideoId();
    if (!videoId) {
      removeButton();
      return;
    }
    if (document.getElementById(BUTTON_ID)) return;

    const btn = document.createElement('button');
    btn.id = BUTTON_ID;
    btn.type = 'button';
    btn.textContent = '▶ Estudiar en LingoTube';
    btn.title = 'Abrir este vídeo en LingoTube en el segundo actual';
    Object.assign(btn.style, {
      position: 'fixed',
      right: '18px',
      bottom: '18px',
      zIndex: '2147483640',
      padding: '9px 14px',
      borderRadius: '999px',
      border: '1px solid rgba(129, 140, 248, 0.55)',
      background: 'rgba(24, 24, 27, 0.94)',
      color: '#e0e7ff',
      fontSize: '12px',
      fontWeight: '600',
      fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
      cursor: 'pointer',
      boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
      backdropFilter: 'blur(8px)',
      transition: 'transform 0.12s ease, background 0.12s ease',
    });

    btn.addEventListener('mouseenter', () => {
      btn.style.background = '#4f46e5';
      btn.style.color = '#ffffff';
      btn.style.transform = 'translateY(-1px)';
    });
    btn.addEventListener('mouseleave', () => {
      btn.style.background = 'rgba(24, 24, 27, 0.94)';
      btn.style.color = '#e0e7ff';
      btn.style.transform = 'translateY(0)';
    });

    btn.addEventListener('click', async () => {
      const currentId = getWatchVideoId();
      if (!currentId) return;

      let baseUrl = DEFAULT_LINGOTUBE_URL;
      try {
        const stored = await chrome.storage.local.get({
          lingotubeBaseUrl: DEFAULT_LINGOTUBE_URL,
        });
        baseUrl = (stored.lingotubeBaseUrl || DEFAULT_LINGOTUBE_URL)
          .trim()
          .replace(/\/+$/, '');
      } catch {
        baseUrl = DEFAULT_LINGOTUBE_URL;
      }

      const videoEl = document.querySelector('video');
      const currentSec =
        videoEl && Number.isFinite(videoEl.currentTime)
          ? Math.floor(videoEl.currentTime)
          : 0;
      if (videoEl && !videoEl.paused) {
        videoEl.pause();
      }

      const watchUrl = `https://www.youtube.com/watch?v=${currentId}`;
      const qs = new URLSearchParams({ url: watchUrl });
      if (currentSec > 0) {
        qs.set('t', String(currentSec));
      }
      window.open(`${baseUrl}/?${qs.toString()}`, '_blank', 'noopener');
    });

    document.body.appendChild(btn);
  }

  ensureButton();
  window.addEventListener('yt-navigate-finish', ensureButton);
  window.addEventListener('popstate', ensureButton);
})();
