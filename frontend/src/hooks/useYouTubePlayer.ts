import { useCallback, useEffect, useRef, useState } from 'react';

let youtubeApiPromise: Promise<void> | null = null;

function loadYouTubeIframeAPI(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.resolve();
  }
  if (window.YT && typeof window.YT.Player === 'function') {
    return Promise.resolve();
  }
  if (youtubeApiPromise) {
    return youtubeApiPromise;
  }

  youtubeApiPromise = new Promise<void>((resolve) => {
    const previousCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof previousCallback === 'function') {
        previousCallback();
      }
      resolve();
    };

    const existingScript = document.querySelector(
      'script[src="https://www.youtube.com/iframe_api"]'
    );
    if (!existingScript) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      document.head.appendChild(script);
    }
  });

  return youtubeApiPromise;
}

interface UseYouTubePlayerOptions {
  videoId: string | null;
  startSeconds?: number;
  autoPlayOnLoad?: boolean;
  loadNonce?: number;
  onTimeSample: (currentTime: number) => void;
  pollIntervalMs?: number;
}

export function useYouTubePlayer({
  videoId,
  startSeconds = 0,
  autoPlayOnLoad = false,
  loadNonce = 0,
  onTimeSample,
  pollIntervalMs = 60,
}: UseYouTubePlayerOptions) {
  const containerRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YTNamespace.Player | null>(null);
  const isMountedRef = useRef(true);
  const isReadyRef = useRef(false);
  const loadedVideoIdRef = useRef<string | null>(null);
  const lastAppliedNonceRef = useRef<number>(-1);
  const pendingVideoIdRef = useRef<string | null>(null);
  const pendingStartSecondsRef = useRef<number>(0);
  const pendingAutoPlayRef = useRef<boolean>(false);
  const isPlayingStateRef = useRef<boolean>(false);
  const desiredSpeedRef = useRef(1);
  const onTimeSampleRef = useRef(onTimeSample);
  onTimeSampleRef.current = onTimeSample;

  pendingStartSecondsRef.current = startSeconds;
  pendingAutoPlayRef.current = autoPlayOnLoad;

  const [isReady, setIsReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);

  // Track mount status across StrictMode double-mount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {
          // ignore
        }
        playerRef.current = null;
      }
      if (containerRef.current) {
        containerRef.current.innerHTML = '';
      }
      isReadyRef.current = false;
      loadedVideoIdRef.current = null;
      pendingVideoIdRef.current = null;
    };
  }, []);

  // Initialize player once when a videoId is first provided, and update via loadVideoById afterward
  useEffect(() => {
    pendingVideoIdRef.current = videoId;

    if (!videoId) {
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {
          // ignore destroy errors
        }
        playerRef.current = null;
      }
      if (containerRef.current) {
        containerRef.current.innerHTML = '';
      }
      isReadyRef.current = false;
      loadedVideoIdRef.current = null;
      lastAppliedNonceRef.current = -1;
      isPlayingStateRef.current = false;
      setIsReady(false);
      setIsPlaying(false);
      return;
    }

    // If player already exists and is ready, switch or re-seek video consistently (Rule R-08)
    if (playerRef.current && isReadyRef.current) {
      const startAt = Math.max(0, pendingStartSecondsRef.current || 0);
      const videoChanged = loadedVideoIdRef.current !== videoId;
      const nonceChanged = lastAppliedNonceRef.current !== loadNonce;

      if (videoChanged) {
        loadedVideoIdRef.current = videoId;
        lastAppliedNonceRef.current = loadNonce;
        try {
          if (pendingAutoPlayRef.current) {
            playerRef.current.loadVideoById(videoId, startAt);
          } else {
            playerRef.current.cueVideoById(videoId, startAt);
          }
          playerRef.current.setPlaybackRate(desiredSpeedRef.current);
          onTimeSampleRef.current(startAt);
        } catch {
          // ignore transient iframe error
        }
      } else if (nonceChanged) {
        lastAppliedNonceRef.current = loadNonce;
        try {
          playerRef.current.seekTo(startAt, true);
          if (pendingAutoPlayRef.current) {
            playerRef.current.playVideo();
          }
          playerRef.current.setPlaybackRate(desiredSpeedRef.current);
          onTimeSampleRef.current(startAt);
        } catch {
          // ignore transient iframe error
        }
      }
      return;
    }

    // If player is currently initializing (not ready yet), onReady will pick up pendingVideoIdRef
    if (playerRef.current && !isReadyRef.current) {
      return;
    }

    let effectCancelled = false;

    loadYouTubeIframeAPI().then(() => {
      if (
        effectCancelled ||
        !isMountedRef.current ||
        !containerRef.current ||
        !window.YT?.Player ||
        playerRef.current
      ) {
        return;
      }

      const targetVideoId = pendingVideoIdRef.current;
      if (!targetVideoId) return;

      // Mount inside a dedicated child node so YouTube replacing it with <iframe>
      // never conflicts with React's DOM reconciliation.
      const mountNode = document.createElement('div');
      mountNode.style.width = '100%';
      mountNode.style.height = '100%';
      containerRef.current.innerHTML = '';
      containerRef.current.appendChild(mountNode);

      loadedVideoIdRef.current = targetVideoId;
      lastAppliedNonceRef.current = loadNonce;

      const player = new window.YT.Player(mountNode, {
        width: '100%',
        height: '100%',
        videoId: targetVideoId,
        playerVars: {
          autoplay: 0,
          cc_load_policy: 0,
          controls: 1,
          enablejsapi: 1,
          iv_load_policy: 3,
          modestbranding: 1,
          origin: window.location.origin,
          playsinline: 1,
          rel: 0,
        },
        events: {
          onReady: (event) => {
            if (!isMountedRef.current) return;
            isReadyRef.current = true;
            setIsReady(true);
            try {
              const latestVideoId = pendingVideoIdRef.current;
              const startAt = Math.max(0, pendingStartSecondsRef.current || 0);
              if (latestVideoId && latestVideoId !== loadedVideoIdRef.current) {
                loadedVideoIdRef.current = latestVideoId;
                if (pendingAutoPlayRef.current) {
                  event.target.loadVideoById(latestVideoId, startAt);
                } else {
                  event.target.cueVideoById(latestVideoId, startAt);
                }
              } else if (startAt > 0) {
                event.target.seekTo(startAt, true);
                if (pendingAutoPlayRef.current) {
                  event.target.playVideo();
                }
              } else if (pendingAutoPlayRef.current) {
                event.target.playVideo();
              }
              event.target.setPlaybackRate(desiredSpeedRef.current);
              onTimeSampleRef.current(startAt > 0 ? startAt : event.target.getCurrentTime() || 0);
            } catch {
              // ignore
            }
          },
          onStateChange: (event) => {
            if (!isMountedRef.current || !window.YT) return;
            const state = event.data;
            // Rule R-06: distinguish BUFFERING from real PAUSED so micro-buffering
            // never triggers spurious progress saves or breaks auto-resume after highlighting.
            if (state === window.YT.PlayerState.PLAYING) {
              isPlayingStateRef.current = true;
              setIsPlaying(true);
            } else if (state !== window.YT.PlayerState.BUFFERING) {
              isPlayingStateRef.current = false;
              setIsPlaying(false);
            }
            try {
              if (state === window.YT.PlayerState.PLAYING) {
                event.target.setPlaybackRate(desiredSpeedRef.current);
              }
              const t = event.target.getCurrentTime();
              if (Number.isFinite(t)) {
                onTimeSampleRef.current(t);
              }
            } catch {
              // ignore
            }
          },
          onPlaybackRateChange: (event) => {
            if (!isMountedRef.current) return;
            if (Number.isFinite(event.data)) {
              desiredSpeedRef.current = event.data;
              setPlaybackRate(event.data);
            }
          },
        },
      });

      playerRef.current = player;
    });

    return () => {
      effectCancelled = true;
    };
  }, [videoId, loadNonce]);

  // High-frequency requestAnimationFrame polling (~60ms) strictly while playing
  useEffect(() => {
    if (!isPlaying || !isReady) return;

    let rafId = 0;
    let lastSampleAt = 0;

    const tick = (now: number) => {
      if (now - lastSampleAt >= pollIntervalMs) {
        lastSampleAt = now;
        const player = playerRef.current;
        if (player && isReadyRef.current) {
          try {
            const current = player.getCurrentTime();
            if (Number.isFinite(current)) {
              onTimeSampleRef.current(current);
            }
          } catch {
            // ignore transient iframe error
          }
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [isPlaying, isReady, pollIntervalMs]);

  const play = useCallback(() => {
    if (playerRef.current && isReadyRef.current) {
      playerRef.current.playVideo();
    }
  }, []);

  const pause = useCallback(() => {
    if (playerRef.current && isReadyRef.current) {
      playerRef.current.pauseVideo();
    }
  }, []);

  const togglePlayPause = useCallback(() => {
    if (!playerRef.current || !isReadyRef.current) return;
    if (isPlayingStateRef.current) {
      playerRef.current.pauseVideo();
    } else {
      playerRef.current.playVideo();
    }
  }, []);

  const seekTo = useCallback((seconds: number, autoPlay = true) => {
    if (!playerRef.current || !isReadyRef.current) return;
    const safeTime = Math.max(0, seconds);
    playerRef.current.seekTo(safeTime, true);
    if (autoPlay) {
      playerRef.current.playVideo();
    }
    onTimeSampleRef.current(safeTime);
  }, []);

  const setSpeed = useCallback((rate: number) => {
    desiredSpeedRef.current = rate;
    setPlaybackRate(rate);
    if (playerRef.current && isReadyRef.current) {
      try {
        playerRef.current.setPlaybackRate(rate);
      } catch {
        // ignore
      }
    }
  }, []);

  const getCurrentTime = useCallback(() => {
    if (!playerRef.current || !isReadyRef.current) return 0;
    try {
      const t = playerRef.current.getCurrentTime();
      return Number.isFinite(t) ? t : 0;
    } catch {
      return 0;
    }
  }, []);

  return {
    containerRef,
    isReady,
    isPlaying,
    playbackRate,
    play,
    pause,
    togglePlayPause,
    seekTo,
    setSpeed,
    getCurrentTime,
  };
}
