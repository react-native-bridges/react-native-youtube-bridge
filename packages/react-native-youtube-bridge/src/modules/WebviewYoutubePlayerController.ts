import type { PlayerEvents } from '@react-native-youtube-bridge/core';
import { type WebView } from 'react-native-webview';

let nextCommandId = 0;

class WebviewYoutubePlayerController {
  private webViewRef: React.RefObject<WebView | null>;
  private destroyed = false;
  private cleanupTarget: WebView | null = null;
  private pendingCommands = new Map<
    string,
    { resolve: (result: unknown) => void; timeout: ReturnType<typeof setTimeout> }
  >();

  constructor(webViewRef: React.RefObject<WebView | null>) {
    this.webViewRef = webViewRef;
  }

  static createInstance(
    webViewRef: React.RefObject<WebView | null>,
  ): WebviewYoutubePlayerController {
    return new WebviewYoutubePlayerController(webViewRef);
  }

  resolveCommand(id: string, result: unknown): void {
    const pending = this.pendingCommands.get(id);
    if (!pending) {
      return;
    }

    this.pendingCommands.delete(id);
    clearTimeout(pending.timeout);
    pending.resolve(result);
  }

  async play(): Promise<void> {
    await this.executeCommand('play');
  }

  async pause(): Promise<void> {
    await this.executeCommand('pause');
  }

  async stop(): Promise<void> {
    await this.executeCommand('stop');
  }

  async seekTo(seconds: number, allowSeekAhead = true): Promise<void> {
    await this.executeCommand('seekTo', [seconds, allowSeekAhead]);
  }

  async setVolume(volume: number): Promise<void> {
    await this.executeCommand('setVolume', [volume]);
  }

  async getVolume(): Promise<number | null> {
    return await this.executeCommand<number>('getVolume', [], true);
  }

  async mute(): Promise<void> {
    await this.executeCommand('mute');
  }

  async unMute(): Promise<void> {
    await this.executeCommand('unMute');
  }

  async isMuted(): Promise<boolean | null> {
    return await this.executeCommand<boolean>('isMuted', [], true);
  }

  async getCurrentTime(): Promise<number | null> {
    return await this.executeCommand<number>('getCurrentTime', [], true);
  }

  async getDuration(): Promise<number | null> {
    return await this.executeCommand<number>('getDuration', [], true);
  }

  async getVideoUrl(): Promise<string | null> {
    return await this.executeCommand<string>('getVideoUrl', [], true);
  }

  async getVideoEmbedCode(): Promise<string | null> {
    return await this.executeCommand<string>('getVideoEmbedCode', [], true);
  }

  async getPlaybackRate(): Promise<number | null> {
    return await this.executeCommand<number>('getPlaybackRate', [], true);
  }

  async getAvailablePlaybackRates(): Promise<number[] | null> {
    return await this.executeCommand<number[]>('getAvailablePlaybackRates', [], true);
  }

  async getPlayerState(): Promise<number | null> {
    return await this.executeCommand<number>('getPlayerState', [], true);
  }

  async setPlaybackRate(suggestedRate: number): Promise<void> {
    await this.executeCommand('setPlaybackRate', [suggestedRate]);
  }

  async getVideoLoadedFraction(): Promise<number | null> {
    return await this.executeCommand<number>('getVideoLoadedFraction', [], true);
  }

  async loadVideoById(videoId: string, startSeconds?: number, endSeconds?: number): Promise<void> {
    await this.executeCommand('loadVideoById', [videoId, startSeconds, endSeconds]);
  }

  async cueVideoById(videoId: string, startSeconds?: number, endSeconds?: number): Promise<void> {
    await this.executeCommand('cueVideoById', [videoId, startSeconds, endSeconds]);
  }

  async setSize(width: number, height: number): Promise<void> {
    await this.executeCommand('setSize', [width, height]);
  }

  async cleanup(): Promise<void> {
    await this.executeCommand('cleanup');
  }

  async updateProgressInterval(interval: number): Promise<void> {
    await this.executeCommand('updateProgressInterval', [interval]);
  }

  async setMutedTrackingEnabled(enabled: boolean): Promise<void> {
    await this.executeCommand('setMutedTrackingEnabled', [enabled]);
  }

  private executeCommand<T = unknown>(
    command: string,
    args: (string | number | boolean | undefined)[] = [],
    needsResult = false,
  ): Promise<T | null> {
    return new Promise((resolve, reject) => {
      const target = this.webViewRef.current ?? (command === 'cleanup' ? this.cleanupTarget : null);
      if (this.destroyed || !target) {
        resolve(null);
        return;
      }

      const messageId = needsResult ? (++nextCommandId).toString() : undefined;

      if (needsResult && messageId) {
        const timeout = setTimeout(() => {
          console.warn('Command timeout:', command, messageId);
          this.resolveCommand(messageId, null);
        }, 5000);

        this.pendingCommands.set(messageId, {
          timeout,
          resolve: (result) => resolve(result as T | null),
        });
      }

      const commandData = {
        command,
        args,
        ...(messageId && { id: messageId }),
      };

      const injectScript = /* js */ `
        window.__execCommand && window.__execCommand(${JSON.stringify(commandData)}); true;
      `;

      try {
        target.injectJavaScript(injectScript);
        if (!needsResult) {
          resolve(null);
        }
      } catch (error) {
        if (messageId) {
          const pending = this.pendingCommands.get(messageId);
          if (pending) {
            clearTimeout(pending.timeout);
          }
          this.pendingCommands.delete(messageId);
        }
        reject(error);
      }
    });
  }

  /**
   * Updates player event callbacks. No-op in WebView implementation.
   * This method exists for interface compatibility with web implementation.
   * @param _newCallbacks - Event callbacks (ignored in WebView)
   */
  updateCallbacks(_newCallbacks: Partial<PlayerEvents>): void {
    // no-op only for web
  }

  suspend(): void {
    // React clears the imperative ref after layout cleanup. Retain it only for disposal.
    this.cleanupTarget = this.webViewRef.current;
    this.cancelPendingCommands();
  }

  resume(): void {
    this.cleanupTarget = null;
  }

  cancelPendingCommands(): void {
    for (const id of this.pendingCommands.keys()) {
      this.resolveCommand(id, null);
    }
  }

  async destroy(): Promise<void> {
    if (this.destroyed) {
      return;
    }

    const cleanup = this.cleanup();
    this.cleanupTarget = null;
    this.destroyed = true;
    this.cancelPendingCommands();
    await cleanup;
  }
}

export default WebviewYoutubePlayerController;
