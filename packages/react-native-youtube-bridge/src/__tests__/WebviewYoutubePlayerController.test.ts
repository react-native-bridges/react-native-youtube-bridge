import type { WebView } from 'react-native-webview';

import WebviewYoutubePlayerController from '../modules/WebviewYoutubePlayerController';

function createController() {
  const injectJavaScript = jest.fn();
  const ref: React.RefObject<WebView | null> = {
    current: { injectJavaScript } as unknown as WebView,
  };
  const controller = WebviewYoutubePlayerController.createInstance(ref);
  const commandAt = (index: number) => {
    const script = injectJavaScript.mock.calls[index]?.[0] as string;
    const payload = script.match(/window\.__execCommand\((.*)\); true;/)?.[1];
    if (!payload) {
      throw new Error('Missing bridge command');
    }
    return JSON.parse(payload) as { command: string; id?: string };
  };
  return { controller, ref, injectJavaScript, commandAt };
}

describe('WebView command lifecycle', () => {
  beforeEach(() => jest.useFakeTimers());

  afterEach(() => {
    jest.clearAllTimers();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('resolves a command reply and cancels its timeout', async () => {
    const { controller, commandAt } = createController();
    const result = controller.getCurrentTime();
    const id = commandAt(0).id!;

    controller.resolveCommand(id, 42);

    await expect(result).resolves.toBe(42);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('times out once and ignores a delayed reply', async () => {
    const warning = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { controller, commandAt } = createController();
    const result = controller.getCurrentTime();
    const id = commandAt(0).id!;
    jest.advanceTimersByTime(5000);

    await expect(result).resolves.toBeNull();
    controller.resolveCommand(id, 42);
    expect(warning).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('settles all outstanding queries immediately on destroy', async () => {
    const { controller, commandAt } = createController();
    const currentTime = controller.getCurrentTime();
    const volume = controller.getVolume();
    const id = commandAt(0).id!;

    await controller.destroy();

    await expect(currentTime).resolves.toBeNull();
    await expect(volume).resolves.toBeNull();
    controller.resolveCommand(id, 42);
    expect(jest.getTimerCount()).toBe(0);
    expect(commandAt(2).command).toBe('cleanup');
  });

  it('destroys once and ignores later commands', async () => {
    const { controller, injectJavaScript } = createController();
    await controller.destroy();
    await controller.destroy();
    await controller.play();
    await expect(controller.getCurrentTime()).resolves.toBeNull();

    expect(injectJavaScript).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('does not let a reply from an old controller settle a new query', async () => {
    const first = createController();
    const second = createController();
    const oldResult = first.controller.getCurrentTime();
    const result = second.controller.getCurrentTime();
    const oldId = first.commandAt(0).id!;
    const id = second.commandAt(0).id!;

    expect(id).not.toBe(oldId);
    second.controller.resolveCommand(oldId, 99);
    expect(jest.getTimerCount()).toBe(2);
    second.controller.resolveCommand(id, 42);
    await expect(result).resolves.toBe(42);
    await first.controller.destroy();
    await expect(oldResult).resolves.toBeNull();
  });

  it('clears a pending timeout when injection throws', async () => {
    const { controller, injectJavaScript } = createController();
    const error = new Error('WebView is unavailable');
    injectJavaScript.mockImplementationOnce(() => {
      throw error;
    });

    await expect(controller.getCurrentTime()).rejects.toBe(error);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('settles pending queries even when cleanup injection fails', async () => {
    const { controller, injectJavaScript } = createController();
    const result = controller.getCurrentTime();
    const error = new Error('WebView is unavailable');
    injectJavaScript.mockImplementationOnce(() => {
      throw error;
    });

    await expect(controller.destroy()).rejects.toBe(error);
    await expect(result).resolves.toBeNull();
    await controller.play();
    expect(injectJavaScript).toHaveBeenCalledTimes(2);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('returns null without starting a timer when the WebView is detached', async () => {
    const { controller, ref, injectJavaScript } = createController();
    ref.current = null;

    await expect(controller.getCurrentTime()).resolves.toBeNull();
    expect(injectJavaScript).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });
});
