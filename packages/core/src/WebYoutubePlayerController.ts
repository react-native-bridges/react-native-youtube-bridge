import { ERROR_CODES } from './constants';
import { type PlayerEvents, PlayerState, type YoutubePlayerConfig } from './types';
import type { PlayerEvent, YouTubePlayer } from './types/iframe';
import { validateVideoId } from './utils';

type PlayerConfig = Omit<YoutubePlayerConfig, 'source'> & {
  videoId: string;
};

const MUTED_TRACKING_INTERVAL_MS = 250;

class WebYoutubePlayerController {
  private player: YouTubePlayer | null = null;
  private progressInterval: ReturnType<typeof setInterval> | null = null;
  private callbacks: PlayerEvents = {};
  private progressIntervalMs = 1000;
  private seekTimeout: ReturnType<typeof setTimeout> | null = null;
  private mutedTrackingInterval: ReturnType<typeof setInterval> | null = null;
  private isMutedSyncing = false;
  private lastKnownMuted: boolean | null = null;
  private mutedTrackingEnabled = false;
  private desiredMuted = false;

  static createInstance(): WebYoutubePlayerController {
    return new WebYoutubePlayerController();
  }

  static async initialize(): Promise<void> {
    if (typeof window === 'undefined' || window.YT?.Player) {
      return Promise.resolve();
    }

    if (window._ytApiPromise) {
      return window._ytApiPromise;
    }

    window._ytApiPromise = new Promise<void>((resolve) => {
      if (document.querySelector('script[src*="youtube.com/iframe_api"]')) {
        let attempts = 0;
        const maxAttempts = 100;

        const checkAPI = () => {
          if (window.YT?.Player) {
            resolve();
            return;
          }
          if (attempts >= maxAttempts) {
            console.error('YouTube API failed to load after timeout');
            resolve();
            return;
          }
          attempts++;
          setTimeout(checkAPI, 100);
        };
        checkAPI();
        return;
      }

      window.onYouTubeIframeAPIReady = () => {
        resolve();
      };

      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      document.head.appendChild(script);
    });

    return window._ytApiPromise;
  }

  createPlayer(containerId: string, config: PlayerConfig): void {
    if (typeof window === 'undefined' || !window.YT?.Player) {
      return;
    }

    const container = document.getElementById(containerId);

    if (!container) {
      return;
    }

    if (!validateVideoId(config.videoId)) {
      this.callbacks.onError?.({
        code: 1002,
        message: ERROR_CODES[1002],
      });
      return;
    }

    if (this.player) {
      this.destroy();
    }
    this.desiredMuted = Boolean(config.playerVars?.muted);

    this.player = new window.YT.Player(containerId, {
      width: '100%',
      height: '100%',
      videoId: config.videoId,
      playerVars: {
        autoplay: config.playerVars?.autoplay ? 1 : 0,
        controls: config.playerVars?.controls ? 1 : 0,
        loop: config.playerVars?.loop ? 1 : 0,
        mute: config.playerVars?.muted ? 1 : 0,
        start: config.playerVars?.startTime,
        end: config.playerVars?.endTime,
        playsinline: config.playerVars?.playsinline ? 1 : 0,
        rel: config.playerVars?.rel ? 1 : 0,
        origin: config.playerVars?.origin,
        enablejsapi: 1,
      },
      events: {
        onReady: this.forCurrentPlayer((event) => {
          const { playerInfo } = event.target;
          const readyMuted =
            typeof playerInfo.muted === 'boolean' ? playerInfo.muted : this.desiredMuted;

          this.callbacks.onReady?.({
            availablePlaybackRates: playerInfo.availablePlaybackRates,
            availableQualityLevels: playerInfo.availableQualityLevels,
            currentTime: playerInfo.currentTime,
            duration: playerInfo.duration,
            muted: readyMuted,
            playbackQuality: playerInfo.playbackQuality,
            playbackRate: playerInfo.playbackRate,
            playerState: playerInfo.playerState,
            size: playerInfo.size,
            volume: playerInfo.volume,
          });

          // A listener can synchronously destroy or replace the iframe.
          if (!this.isCurrentPlayer(event.target)) {
            return;
          }
          this.updateMutedState(readyMuted, true);
          if (!this.isCurrentPlayer(event.target)) {
            return;
          }
          this.applyDesiredMutedState();
          this.startProgressTracking();
          this.startMutedTracking();
        }),
        onStateChange: this.forCurrentPlayer((event) => {
          const { target, data: state } = event;
          const muted = target.playerInfo?.muted;
          if (typeof muted === 'boolean') {
            this.updateMutedState(muted, true);
            if (!this.isCurrentPlayer(target)) {
              return;
            }
          }

          this.callbacks.onStateChange?.(state);
          if (this.isCurrentPlayer(target)) {
            this.handleStateChange(state);
          }
        }),
        onError: this.forCurrentPlayer((event) => {
          console.error('YouTube player error:', event.data);
          const errorCode = event.data;

          if (ERROR_CODES[errorCode]) {
            this.callbacks.onError?.({
              code: errorCode,
              message: ERROR_CODES[errorCode],
            });
            return;
          }

          this.callbacks.onError?.({
            code: 1004,
            message: 'UNKNOWN_ERROR',
          });
        }),
        onPlaybackQualityChange: this.forCurrentPlayer((event) => {
          this.callbacks.onPlaybackQualityChange?.(event.data);
        }),
        onPlaybackRateChange: this.forCurrentPlayer((event) => {
          this.callbacks.onPlaybackRateChange?.(event.data);
        }),
        onAutoplayBlocked: this.forCurrentPlayer(() => {
          this.callbacks.onAutoplayBlocked?.();
        }),
      },
    });
  }

  private isCurrentPlayer(player: YouTubePlayer): boolean {
    return player === this.player;
  }

  private forCurrentPlayer<T>(handle: (event: PlayerEvent<T>) => void) {
    return (event: PlayerEvent<T>) => {
      if (this.isCurrentPlayer(event.target)) {
        handle(event);
      }
    };
  }

  private handleStateChange(state: PlayerState): void {
    if (state === PlayerState.PLAYING) {
      this.applyDesiredMutedState();
    }

    if (state === PlayerState.PLAYING || state === PlayerState.BUFFERING) {
      this.startProgressTracking();
      return;
    }

    this.stopProgressTracking();
    if (state === PlayerState.ENDED || state === PlayerState.PAUSED || state === PlayerState.CUED) {
      this.sendProgress();
    }
  }

  startProgressTracking(): void {
    if (!this.progressIntervalMs || this.progressInterval) {
      return;
    }

    const interval = setInterval(async () => {
      if (!this.player || !this.player.getCurrentTime) {
        this.stopProgressTracking();
        return;
      }

      await this.sendProgress(interval);
    }, this.progressIntervalMs);
    this.progressInterval = interval;
  }

  stopProgressTracking(): void {
    if (this.progressInterval) {
      clearInterval(this.progressInterval);
      this.progressInterval = null;
    }
  }

  private async sendProgress(interval?: ReturnType<typeof setInterval>): Promise<void> {
    const player = this.player;
    if (!player?.getCurrentTime) {
      return;
    }

    try {
      const currentTime = await player.getCurrentTime();
      if (!this.isCurrentPlayer(player)) {
        return;
      }
      const duration = await player.getDuration();
      if (!this.isCurrentPlayer(player)) {
        return;
      }
      const loadedFraction = await player.getVideoLoadedFraction();
      if (!this.isCurrentPlayer(player)) {
        return;
      }

      this.callbacks.onProgress?.({
        currentTime,
        duration,
        percentage: duration > 0 ? (currentTime / duration) * 100 : 0,
        loadedFraction,
      });
    } catch (error) {
      if (!this.isCurrentPlayer(player)) {
        return;
      }
      console.error('Progress tracking error:', error);
      // Only a failed polling tick can stop the timer that started it.
      if (interval !== undefined && interval === this.progressInterval) {
        this.stopProgressTracking();
      }
    }
  }

  getPlayer(): YouTubePlayer | null {
    return this.player;
  }

  play(): void {
    this.player?.playVideo();
  }
  pause(): void {
    this.player?.pauseVideo();
  }

  stop(): void {
    this.player?.stopVideo();
  }

  async seekTo(seconds: number, allowSeekAhead = true): Promise<void> {
    this.player?.seekTo(seconds, allowSeekAhead);

    if (this.seekTimeout) {
      clearTimeout(this.seekTimeout);
    }

    this.seekTimeout = setTimeout(() => {
      this.sendProgress();
    }, 200);
  }

  setVolume(volume: number): void {
    this.player?.setVolume(volume);
  }

  async getVolume(): Promise<number> {
    const volume = await this.player?.getVolume();
    return volume ?? 0;
  }

  mute(): void {
    this.desiredMuted = true;
    if (!this.player) {
      return;
    }

    this.player.mute();
    this.updateMutedState(true, true);
  }

  unMute(): void {
    this.desiredMuted = false;
    if (!this.player) {
      return;
    }

    this.player.unMute();
    this.updateMutedState(false, true);
  }

  async isMuted(): Promise<boolean> {
    const isMuted = await this.player?.isMuted();
    return isMuted ?? false;
  }

  async getCurrentTime(): Promise<number> {
    const currentTime = await this.player?.getCurrentTime();
    return currentTime ?? 0;
  }

  async getDuration(): Promise<number> {
    const duration = await this.player?.getDuration();
    return duration ?? 0;
  }

  async getVideoUrl(): Promise<string> {
    const videoUrl = await this.player?.getVideoUrl();
    return videoUrl ?? '';
  }

  async getVideoEmbedCode(): Promise<string> {
    const videoEmbedCode = await this.player?.getVideoEmbedCode();
    return videoEmbedCode ?? '';
  }

  async getPlaybackRate(): Promise<number> {
    const playbackRate = await this.player?.getPlaybackRate();
    return playbackRate ?? 1;
  }

  async getAvailablePlaybackRates(): Promise<number[]> {
    const availablePlaybackRates = await this.player?.getAvailablePlaybackRates();
    return availablePlaybackRates ?? [1];
  }

  async getPlayerState(): Promise<number> {
    const playerState = await this.player?.getPlayerState();
    return playerState ?? PlayerState.UNSTARTED;
  }

  async setPlaybackRate(suggestedRate: number): Promise<void> {
    await this.player?.setPlaybackRate(suggestedRate);
  }

  async getVideoLoadedFraction(): Promise<number> {
    const videoLoadedFraction = await this.player?.getVideoLoadedFraction();
    return videoLoadedFraction ?? 0;
  }

  loadVideoById(videoId: string, startSeconds?: number, endSeconds?: number): void {
    this.player?.loadVideoById(videoId, startSeconds, endSeconds);
  }

  cueVideoById(videoId: string, startSeconds?: number, endSeconds?: number): void {
    this.player?.cueVideoById(videoId, startSeconds, endSeconds);
  }

  setSize(width: number, height: number): void {
    this.player?.setSize(width, height);
  }

  updateProgressInterval(intervalMs: number): void {
    this.progressIntervalMs = intervalMs;
    if (this.progressInterval) {
      this.stopProgressTracking();
    }

    if (intervalMs) {
      this.startProgressTracking();
      return;
    }

    this.stopProgressTracking();
  }

  updateCallbacks(newCallbacks: Partial<PlayerEvents>): void {
    this.callbacks = { ...this.callbacks, ...newCallbacks };
  }

  setMutedTrackingEnabled(enabled: boolean): void {
    this.mutedTrackingEnabled = enabled;

    if (enabled) {
      this.lastKnownMuted = null;
      this.startMutedTracking();
      this.syncMutedStateFromPlayer();
      return;
    }

    this.stopMutedTracking();
  }

  private startMutedTracking(): void {
    if (!this.mutedTrackingEnabled || !this.player) {
      return;
    }

    this.stopMutedTracking();
    this.mutedTrackingInterval = setInterval(() => {
      this.syncMutedStateFromPlayer();
    }, MUTED_TRACKING_INTERVAL_MS);
  }

  private stopMutedTracking(): void {
    if (this.mutedTrackingInterval) {
      clearInterval(this.mutedTrackingInterval);
      this.mutedTrackingInterval = null;
    }
    this.isMutedSyncing = false;
  }

  private async syncMutedStateFromPlayer(): Promise<void> {
    if (this.isMutedSyncing || !this.player || !this.player.isMuted) {
      return;
    }

    const player = this.player;
    const interval = this.mutedTrackingInterval;
    this.isMutedSyncing = true;

    try {
      const muted = await player.isMuted();
      if (!this.isCurrentPlayer(player) || interval !== this.mutedTrackingInterval) {
        return;
      }
      this.updateMutedState(Boolean(muted), true);
    } catch {
      // ignore polling errors while player is transitioning
    } finally {
      if (interval === this.mutedTrackingInterval) {
        this.isMutedSyncing = false;
      }
    }
  }

  private updateMutedState(muted: boolean, emitEvent = true): void {
    this.desiredMuted = muted;

    if (this.lastKnownMuted === muted) {
      return;
    }

    this.lastKnownMuted = muted;

    if (emitEvent) {
      this.callbacks.onMuteChange?.(muted);
    }
  }

  private applyDesiredMutedState(): void {
    if (!this.desiredMuted) {
      return;
    }

    try {
      this.player?.mute();
      this.updateMutedState(true, true);
    } catch (error) {
      console.warn('Failed to apply muted state:', error);
    }
  }

  destroy(): void {
    this.stopProgressTracking();
    this.stopMutedTracking();

    if (this.seekTimeout) {
      clearTimeout(this.seekTimeout);
      this.seekTimeout = null;
    }

    const player = this.player;
    this.player = null;
    if (player) {
      try {
        player.destroy();
      } catch (error) {
        console.warn('Error destroying YouTube player:', error);
      }
    }

    this.lastKnownMuted = null;
  }
}

export default WebYoutubePlayerController;
