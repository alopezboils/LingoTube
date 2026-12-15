export {};

declare global {
  interface Window {
    YT?: typeof YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }

  namespace YTNamespace {
    const PlayerState: {
      UNSTARTED: -1;
      ENDED: 0;
      PLAYING: 1;
      PAUSED: 2;
      BUFFERING: 3;
      CUED: 5;
    };

    interface PlayerEvent {
      target: Player;
    }

    interface OnStateChangeEvent {
      target: Player;
      data: number;
    }

    interface OnPlaybackRateChangeEvent {
      target: Player;
      data: number;
    }

    interface OnErrorEvent {
      target: Player;
      data: number;
    }

    interface PlayerVars {
      autoplay?: 0 | 1;
      cc_load_policy?: 0 | 1;
      controls?: 0 | 1;
      enablejsapi?: 0 | 1;
      fs?: 0 | 1;
      iv_load_policy?: 1 | 3;
      modestbranding?: 0 | 1;
      origin?: string;
      playsinline?: 0 | 1;
      rel?: 0 | 1;
    }

    interface PlayerOptions {
      width?: string | number;
      height?: string | number;
      videoId?: string;
      playerVars?: PlayerVars;
      events?: {
        onReady?: (event: PlayerEvent) => void;
        onStateChange?: (event: OnStateChangeEvent) => void;
        onPlaybackRateChange?: (event: OnPlaybackRateChangeEvent) => void;
        onError?: (event: OnErrorEvent) => void;
      };
    }

    class Player {
      constructor(element: HTMLElement | string, options: PlayerOptions);
      playVideo(): void;
      pauseVideo(): void;
      stopVideo(): void;
      seekTo(seconds: number, allowSeekAhead?: boolean): void;
      loadVideoById(videoId: string, startSeconds?: number): void;
      cueVideoById(videoId: string, startSeconds?: number): void;
      getCurrentTime(): number;
      getDuration(): number;
      getPlayerState(): number;
      getPlaybackRate(): number;
      setPlaybackRate(suggestedRate: number): void;
      destroy(): void;
    }
  }
}
