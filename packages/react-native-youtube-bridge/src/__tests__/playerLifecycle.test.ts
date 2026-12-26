import { WebYoutubePlayerController } from '@react-native-youtube-bridge/core';

import YoutubePlayer, {
  INTERNAL_CONTROLLER_READY,
  INTERNAL_DETACH_CONTROLLER,
  INTERNAL_SET_MUTE_TRACKING,
  INTERNAL_SET_PROGRESS_INTERVAL,
} from '../modules/YoutubePlayer';
import YoutubeView from '../YoutubeView';

jest.mock('react-native-webview', () => ({ WebView: 'WebView' }));

describe('player lifecycle', () => {
  it('keeps the native view when only layout or player identity changes', () => {
    const player = new YoutubePlayer('AbZH7XWDW_k');
    const replacement = new YoutubePlayer(player.getVideoId());
    const { key } = YoutubeView({ player });
    expect(YoutubeView({ player, width: 480, useInlineHtml: true }).key).toBe(key);
    expect(YoutubeView({ player: replacement }).key).toBe(key);
    expect(YoutubeView({ player, useInlineHtml: false }).key).not.toBe(key);
    expect(YoutubeView({ player, webViewUrl: 'https://example.org' }).key).not.toBe(key);
  });

  it('attaches the controller before ready listeners run and detaches without losing listeners', () => {
    const player = new YoutubePlayer('AbZH7XWDW_k');
    const first = WebYoutubePlayerController.createInstance();
    const second = WebYoutubePlayerController.createInstance();
    const firstPlay = jest.spyOn(first, 'play');
    const secondPlay = jest.spyOn(second, 'play');
    const listener = jest.fn(() => {
      expect(player.isReady()).toBe(true);
      player.play();
    });
    player.subscribe('ready', listener);
    expect(player.isReady()).toBe(false);
    expect(player.getVolume()).toBeUndefined();

    player[INTERNAL_CONTROLLER_READY](first, { duration: 15 });
    expect(firstPlay).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith({ duration: 15 });
    player[INTERNAL_DETACH_CONTROLLER](first);
    expect(player.isReady()).toBe(false);
    expect(player.play()).toBeUndefined();

    player[INTERNAL_CONTROLLER_READY](second, {});
    expect(secondPlay).toHaveBeenCalledTimes(1);
    player[INTERNAL_DETACH_CONTROLLER](first);
    expect(player.isReady()).toBe(true);
    player.destroy();
    expect(player.isReady()).toBe(false);
  });

  it('restores tracking when a new view becomes ready and releases the previous controller once', () => {
    const player = new YoutubePlayer('AbZH7XWDW_k');
    const first = WebYoutubePlayerController.createInstance();
    const second = WebYoutubePlayerController.createInstance();
    const destroy = jest.spyOn(first, 'destroy');
    const mute = jest.spyOn(second, 'setMutedTrackingEnabled');
    const progress = jest.spyOn(second, 'updateProgressInterval');
    player[INTERNAL_SET_MUTE_TRACKING](true);
    player[INTERNAL_SET_PROGRESS_INTERVAL](750);
    player[INTERNAL_CONTROLLER_READY](first, {});
    player[INTERNAL_CONTROLLER_READY](second, {});
    player[INTERNAL_DETACH_CONTROLLER](first);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(mute).toHaveBeenCalledWith(true);
    expect(progress).toHaveBeenCalledWith(750);
    player.destroy();
  });
});

it('handles rejected tracking commands during attachment and later updates', async () => {
  const player = new YoutubePlayer('AbZH7XWDW_k');
  const controller = WebYoutubePlayerController.createInstance();
  const error = new Error('WebView unavailable');
  const fail = () => Promise.reject(error);
  jest.spyOn(controller, 'setMutedTrackingEnabled').mockImplementation(fail);
  jest.spyOn(controller, 'updateProgressInterval').mockImplementation(fail);
  const warning = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    player[INTERNAL_SET_PROGRESS_INTERVAL](500);
    player[INTERNAL_CONTROLLER_READY](controller, {});
    player[INTERNAL_SET_MUTE_TRACKING](true);
    player[INTERNAL_SET_PROGRESS_INTERVAL](750);
    await Promise.resolve();
    expect(warning).toHaveBeenCalledTimes(4);
    expect(warning).toHaveBeenCalledWith(expect.any(String), error);
  } finally {
    warning.mockRestore();
    player.destroy();
  }
});
