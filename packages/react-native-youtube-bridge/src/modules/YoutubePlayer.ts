import type {
  PlayerInfo,
  YoutubePlayerEvents,
  YoutubePlayerVars,
  EventCallback,
  WebYoutubePlayerController,
} from '@react-native-youtube-bridge/core';

import type WebviewYoutubePlayerController from './WebviewYoutubePlayerController';

export const INTERNAL_RELEASE_PLAYER = Symbol('releasePlayer');
export const INTERNAL_REGISTER_WEB_CONTROLLER = Symbol('registerWebController');
export const INTERNAL_CONTROLLER_READY = Symbol('controllerReady');
export const INTERNAL_SUSPEND_CONTROLLER = Symbol('suspendController');
export const INTERNAL_FORGET_CONTROLLER = Symbol('forgetController');
export const INTERNAL_DETACH_CONTROLLER = Symbol('detachController');
export const INTERNAL_SET_PROGRESS_INTERVAL = Symbol('setProgressInterval');
export const INTERNAL_SET_MUTE_TRACKING = Symbol('setMuteTracking');

type Controller = WebviewYoutubePlayerController | WebYoutubePlayerController;
type YoutubeEventType = keyof YoutubePlayerEvents;

function destroyController(controller: Controller) {
  controller
    .destroy()
    ?.catch((error) => console.warn('Failed to clean up the YouTube player:', error));
}

function trackUpdate(result: void | Promise<void>) {
  result?.catch((error) => console.warn('Failed to update YouTube player tracking:', error));
}

class YoutubePlayer {
  private listeners = new Map<YoutubeEventType, Set<EventCallback>>();
  // private eventStates = new Map<YoutubeEventType, YoutubePlayerEvents[YoutubeEventType]>();
  private controller: Controller | null = null;
  // The iframe needs disposal even before it can receive commands.
  private pendingWebController: WebYoutubePlayerController | null = null;
  // Suspended views cannot accept commands, but explicit destruction still owns cleanup.
  private suspendedController: WebviewYoutubePlayerController | null = null;
  private destroyed = false;

  private progressInterval: number | null = null;
  private muteChangeSubscriptionCount = 0;

  private videoId: string | null | undefined;
  private options: YoutubePlayerVars;

  constructor(videoId: string | null | undefined, options?: YoutubePlayerVars) {
    this.videoId = videoId;
    this.options = options ?? {};
  }

  getVideoId(): string | null | undefined {
    return this.videoId;
  }

  getOptions(): YoutubePlayerVars | undefined {
    return this.options;
  }

  emit<T extends YoutubeEventType>(event: T, data: YoutubePlayerEvents[T]) {
    const eventListeners = this.listeners.get(event);

    if (eventListeners && eventListeners.size > 0) {
      for (const listener of eventListeners) {
        listener(data);
      }
    }
  }

  /** True after the view signals ready and until its controller is detached. */
  isReady(): boolean {
    return this.controller !== null;
  }

  [INTERNAL_REGISTER_WEB_CONTROLLER](controller: WebYoutubePlayerController): boolean {
    if (this.destroyed) {
      return false;
    }
    if (this.pendingWebController) {
      this[INTERNAL_DETACH_CONTROLLER](this.pendingWebController);
    }
    this.pendingWebController = controller;
    return true;
  }

  [INTERNAL_CONTROLLER_READY](
    controller: Controller,
    info?: PlayerInfo,
    defaultInterval?: number,
  ): void {
    if (this.destroyed) {
      destroyController(controller);
      return;
    }
    if (this.pendingWebController === controller) {
      this.pendingWebController = null;
    }
    if (this.controller && this.controller !== controller) {
      this[INTERNAL_DETACH_CONTROLLER](this.controller);
    }
    if (this.suspendedController === controller) {
      this.suspendedController.resume();
      this.suspendedController = null;
    }
    this.controller = controller;
    trackUpdate(controller.setMutedTrackingEnabled(this.muteChangeSubscriptionCount > 0));
    const interval = this.progressInterval ?? defaultInterval;
    if (interval !== undefined) {
      trackUpdate(controller.updateProgressInterval(interval));
    }
    if (info) {
      this.emit('ready', info);
    }
  }

  [INTERNAL_SUSPEND_CONTROLLER](controller: WebviewYoutubePlayerController): void {
    if (this.controller !== controller) {
      return;
    }
    this.controller = null;
    this.suspendedController = controller;
    // The WebView's native ref may be gone by the time destroy() runs while hidden.
    // Stop polling now. Readiness restores the requested settings on reveal.
    trackUpdate(controller.updateProgressInterval(0));
    trackUpdate(controller.setMutedTrackingEnabled(false));
    controller.suspend();
  }

  [INTERNAL_FORGET_CONTROLLER](controller: WebviewYoutubePlayerController): void {
    if (this.suspendedController === controller) {
      this.suspendedController = null;
    }
    if (this.controller === controller) {
      this.controller = null;
    }
    controller.cancelPendingCommands();
  }

  [INTERNAL_DETACH_CONTROLLER](controller: Controller): void {
    if (this.pendingWebController === controller) {
      this.pendingWebController = null;
      destroyController(controller);
      return;
    }
    if (this.controller === controller) {
      this.controller = null;
      destroyController(controller);
    }
  }

  [INTERNAL_SET_PROGRESS_INTERVAL](interval: number): void {
    if (this.progressInterval !== interval) {
      this.progressInterval = interval;
      trackUpdate(this.controller?.updateProgressInterval(interval));
    }
  }

  [INTERNAL_SET_MUTE_TRACKING](enabled: boolean): void {
    if (enabled) {
      this.muteChangeSubscriptionCount += 1;
    }

    if (!enabled) {
      this.muteChangeSubscriptionCount = Math.max(0, this.muteChangeSubscriptionCount - 1);
    }

    trackUpdate(this.controller?.setMutedTrackingEnabled(this.muteChangeSubscriptionCount > 0));
  }

  subscribe<T extends YoutubeEventType>(
    event: T,
    callback: EventCallback<YoutubePlayerEvents[T]>,
  ): () => void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }

    this.listeners.get(event)?.add(callback);

    return () => {
      const eventListeners = this.listeners.get(event);
      if (eventListeners) {
        eventListeners.delete(callback);

        if (eventListeners.size === 0) {
          this.listeners.delete(event);
        }
      }
    };
  }

  // getSnapshot<T extends YoutubeEventType>(event: T) {
  //   return this.eventStates.get(event);
  // }

  /**
   * Play the video.
   * @example
   * ```ts
   * player.play();
   * ```
   */
  play() {
    return this.controller?.play();
  }

  /**
   * Pause the video.
   * @example
   * ```ts
   * player.pause();
   * ```
   */
  pause() {
    return this.controller?.pause();
  }

  /**
   * Stop the video.
   * @example
   * ```ts
   * player.stop();
   * ```
   */
  stop() {
    return this.controller?.stop();
  }

  /**
   * Seek to a specific time in the video.
   * @param seconds - The time in seconds to seek to.
   * @param allowSeekAhead - Whether to allow seeking ahead.
   * @example
   * ```ts
   * player.seekTo(10, true);
   * ```
   */
  seekTo(seconds: number, allowSeekAhead?: boolean) {
    return this.controller?.seekTo(seconds, allowSeekAhead);
  }

  /**
   * Set the volume of the video.
   * @param volume - The volume to set.
   * @example
   * ```ts
   * player.setVolume(50);
   * ```
   */
  setVolume(volume: number) {
    return this.controller?.setVolume(volume);
  }

  /**
   * Get the volume of the video.
   * @example
   * ```ts
   * player.getVolume();
   * ```
   */
  getVolume() {
    return this.controller?.getVolume();
  }

  /**
   * Mute the video.
   * @example
   * ```ts
   * player.mute();
   * ```
   */
  mute() {
    return this.controller?.mute();
  }

  /**
   * Unmute the video.
   * @example
   * ```ts
   * player.unMute();
   * ```
   */
  unMute() {
    return this.controller?.unMute();
  }

  /**
   * Check if the video is muted.
   * @example
   * ```ts
   * player.isMuted();
   * ```
   */
  isMuted() {
    return this.controller?.isMuted();
  }

  /**
   * Get the current time of the video.
   * @example
   * ```ts
   * player.getCurrentTime();
   * ```
   */
  getCurrentTime() {
    return this.controller?.getCurrentTime();
  }

  /**
   * Get the duration of the video.
   * @example
   * ```ts
   * player.getDuration();
   * ```
   */
  getDuration() {
    return this.controller?.getDuration();
  }

  /**
   * Get the URL of the video.
   * @example
   * ```ts
   * player.getVideoUrl();
   * ```
   */
  getVideoUrl() {
    return this.controller?.getVideoUrl();
  }

  /**
   * Get the embed code of the video.
   * @example
   * ```ts
   * player.getVideoEmbedCode();
   * ```
   */
  getVideoEmbedCode() {
    return this.controller?.getVideoEmbedCode();
  }

  /**
   * Get the playback rate of the video.
   * @example
   * ```ts
   * player.getPlaybackRate();
   * ```
   */
  getPlaybackRate() {
    return this.controller?.getPlaybackRate();
  }

  /**
   * Set the playback rate of the video.
   * @param suggestedRate - The playback rate to set.
   * @example
   * ```ts
   * player.setPlaybackRate(1.5);
   * ```
   */
  setPlaybackRate(suggestedRate: number) {
    return this.controller?.setPlaybackRate(suggestedRate);
  }

  /**
   * Get the available playback rates of the video.
   * @example
   * ```ts
   * player.getAvailablePlaybackRates();
   * ```
   */
  getAvailablePlaybackRates() {
    return this.controller?.getAvailablePlaybackRates();
  }

  /**
   * Get the state of the player.
   * @example
   * ```ts
   * player.getPlayerState();
   * ```
   */
  getPlayerState() {
    return this.controller?.getPlayerState();
  }

  /**
   * Get the loaded fraction of the video.
   * @example
   * ```ts
   * player.getVideoLoadedFraction();
   * ```
   */
  getVideoLoadedFraction() {
    return this.controller?.getVideoLoadedFraction();
  }

  /**
   * Load a video by ID.
   * @param videoId - The ID of the video to load.
   * @param startSeconds - The time in seconds to start the video.
   * @param endSeconds - The time in seconds to end the video.
   * @example
   * ```ts
   * player.loadVideoById('AbZH7XWDW_k');
   * ```
   */
  loadVideoById(videoId: string, startSeconds?: number, endSeconds?: number) {
    return this.controller?.loadVideoById(videoId, startSeconds, endSeconds);
  }

  /**
   * Cue a video by ID.
   * @param videoId - The ID of the video to cue.
   * @param startSeconds - The time in seconds to start the video.
   * @param endSeconds - The time in seconds to end the video.
   * @example
   * ```ts
   * player.cueVideoById('AbZH7XWDW_k');
   * ```
   */
  cueVideoById(videoId: string, startSeconds?: number, endSeconds?: number) {
    return this.controller?.cueVideoById(videoId, startSeconds, endSeconds);
  }

  /**
   * Set the size of the player.
   * @param width - The width of the player.
   * @param height - The height of the player.
   * @example
   * ```ts
   * player.setSize(100, 100);
   * ```
   */
  setSize(width: number, height: number) {
    return this.controller?.setSize(width, height);
  }

  /** Permanently stop this player, including any suspended view. */
  destroy() {
    this.destroyed = true;
    if (this.suspendedController) {
      destroyController(this.suspendedController);
      this.suspendedController = null;
    }
    this[INTERNAL_RELEASE_PLAYER]();
  }

  [INTERNAL_RELEASE_PLAYER]() {
    this.listeners.clear();
    if (this.pendingWebController) {
      this[INTERNAL_DETACH_CONTROLLER](this.pendingWebController);
    }
    if (this.controller) {
      this[INTERNAL_DETACH_CONTROLLER](this.controller);
    }
    this.progressInterval = null;
    this.muteChangeSubscriptionCount = 0;
  }
}

export default YoutubePlayer;
