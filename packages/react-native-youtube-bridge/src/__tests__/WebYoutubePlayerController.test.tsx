import {
  PlayerState,
  WebYoutubePlayerController,
  type PlayerEvents,
} from '@react-native-youtube-bridge/core';

type Frame = ReturnType<typeof createFrame>;
type Handlers = {
  [K in Exclude<keyof PlayerEvents, 'onMuteChange' | 'onProgress'>]: (event: {
    target: Frame;
    data?: number | string;
  }) => void;
};

function createFrame() {
  return {
    playerInfo: { muted: false, duration: 60 },
    destroy: jest.fn(),
    seekTo: jest.fn(),
    getCurrentTime: jest.fn(async () => 15),
    getDuration: jest.fn(async () => 60),
    getVideoLoadedFraction: jest.fn(async () => 0.5),
    isMuted: jest.fn(async () => false),
  };
}

const originalWindow = global.window;
const originalDocument = global.document;
const frameConstructor = jest.fn((_id: string, _options: { events: Handlers }) => createFrame());
let controller: WebYoutubePlayerController;

function mount() {
  controller.createPlayer('container', { videoId: 'AbZH7XWDW_k' });
  const index = frameConstructor.mock.calls.length - 1;
  const target = frameConstructor.mock.results[index]!.value as Frame;
  const { events } = frameConstructor.mock.calls[index]![1];
  return { target, events };
}

function listen() {
  const callbacks = {
    onReady: jest.fn(),
    onStateChange: jest.fn(),
    onMuteChange: jest.fn(),
    onError: jest.fn(),
    onPlaybackRateChange: jest.fn(),
    onPlaybackQualityChange: jest.fn(),
    onAutoplayBlocked: jest.fn(),
  };
  controller.updateCallbacks(callbacks);
  return callbacks;
}

function fireEvents(target: Frame, events: Handlers) {
  events.onReady({ target });
  events.onStateChange({ target, data: PlayerState.PLAYING });
  events.onError({ target, data: 100 });
  events.onPlaybackRateChange({ target, data: 2 });
  events.onPlaybackQualityChange({ target, data: 'hd720' });
  events.onAutoplayBlocked({ target });
}

beforeEach(() => {
  jest.useFakeTimers();
  frameConstructor.mockClear();
  Object.assign(global, {
    window: { YT: { Player: frameConstructor } },
    document: { getElementById: () => ({}) },
  });
  controller = WebYoutubePlayerController.createInstance();
});

afterEach(() => {
  controller.destroy();
  Object.assign(global, { window: originalWindow, document: originalDocument });
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it.each([
  { action: 'destroy', run: () => controller.destroy() },
  { action: 'replace', run: mount },
])('ignores callbacks after $action, including events during teardown', ({ run }) => {
  const callbacks = listen();
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  const { target, events } = mount();
  target.destroy.mockImplementation(() =>
    events.onStateChange({ target, data: PlayerState.PLAYING }),
  );
  run();

  fireEvents(target, events);
  for (const callback of Object.values(callbacks)) {
    expect(callback).not.toHaveBeenCalled();
  }
  expect(error).not.toHaveBeenCalled();
  expect(jest.getTimerCount()).toBe(0);
});

it('continues delivering events from the replacement iframe', () => {
  const callbacks = listen();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mount();
  const { target, events } = mount();
  fireEvents(target, events);
  for (const callback of Object.values(callbacks)) {
    expect(callback).toHaveBeenCalledTimes(1);
  }
});

it.each([
  ['onReady', 'onReady'],
  ['onMuteChange', 'onStateChange'],
  ['onStateChange', 'onStateChange'],
] as const)('does not restart polling if %s destroys the player', (name, trigger) => {
  controller.updateCallbacks({ [name]: () => controller.destroy() });
  const { target, events } = mount();
  events[trigger]({ target, data: PlayerState.PLAYING });
  expect(target.destroy).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
});

it('does not combine progress readings across players or run a previous seek timeout', async () => {
  const progress = jest.fn();
  controller.updateCallbacks({ onProgress: progress });
  const { target, events } = mount();
  events.onStateChange({ target, data: PlayerState.PAUSED });
  expect(target.getCurrentTime).toHaveBeenCalled();
  const seek = controller.seekTo(12);
  const current = mount();
  await seek;
  await jest.advanceTimersByTimeAsync(250);
  expect(current.target.getDuration).not.toHaveBeenCalled();
  expect(current.target.getCurrentTime).not.toHaveBeenCalled();
  expect(progress).not.toHaveBeenCalled();
});

it('keeps polling when the one-off progress read after seeking fails', async () => {
  const onProgress = jest.fn();
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  const failure = new Error('seek read failed');
  controller.updateCallbacks({ onProgress });
  const { target, events } = mount();
  events.onStateChange({ target, data: PlayerState.PLAYING });
  target.getCurrentTime.mockRejectedValueOnce(failure);

  await controller.seekTo(12);
  await jest.advanceTimersByTimeAsync(200);
  expect(error).toHaveBeenCalledWith('Progress tracking error:', failure);
  expect(onProgress).not.toHaveBeenCalled();

  await jest.advanceTimersByTimeAsync(800);
  expect(target.getCurrentTime).toHaveBeenCalledTimes(2);
  expect(onProgress).toHaveBeenCalledTimes(1);
});

it('stops the active polling timer when its own read fails', async () => {
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  const { target, events } = mount();
  target.getCurrentTime.mockRejectedValueOnce(new Error('poll failed'));
  events.onStateChange({ target, data: PlayerState.PLAYING });

  await jest.advanceTimersByTimeAsync(2000);
  expect(error).toHaveBeenCalledTimes(1);
  expect(target.getCurrentTime).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
});

it('does not stop a restarted timer when an earlier poll on the same iframe fails', async () => {
  const onProgress = jest.fn();
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  controller.updateCallbacks({ onProgress });
  const { target, events } = mount();
  const pending = Promise.withResolvers<number>();
  target.getCurrentTime.mockReturnValueOnce(pending.promise);
  events.onStateChange({ target, data: PlayerState.PLAYING });
  await jest.advanceTimersByTimeAsync(1000);

  controller.updateProgressInterval(500);
  pending.reject(new Error('previous poll failed'));
  await jest.advanceTimersByTimeAsync(500);
  expect(error).toHaveBeenCalledTimes(1);
  expect(onProgress).toHaveBeenCalledTimes(1);
});

it('does not let a late progress rejection stop the new timer', async () => {
  const progress = jest.fn();
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  controller.updateCallbacks({ onProgress: progress });
  const first = mount();
  first.target.getCurrentTime.mockRejectedValueOnce(new Error('disposed'));
  first.events.onReady({ target: first.target });
  jest.advanceTimersByTime(1000);
  const next = mount();
  next.events.onReady({ target: next.target });
  await jest.advanceTimersByTimeAsync(1000);
  expect(progress).toHaveBeenCalledWith({
    currentTime: 15,
    duration: 60,
    percentage: 25,
    loadedFraction: 0.5,
  });
  expect(error).not.toHaveBeenCalled();
});

it('ignores old mute results and keeps the new in-flight poll locked', async () => {
  const onMuteChange = jest.fn();
  controller.updateCallbacks({ onMuteChange });
  const old = mount();
  old.target.isMuted.mockResolvedValueOnce(true);
  controller.setMutedTrackingEnabled(true);
  const current = mount();
  let resolve!: (muted: boolean) => void;
  current.target.isMuted.mockReturnValueOnce(
    new Promise<boolean>((done) => {
      resolve = done;
    }),
  );
  controller.setMutedTrackingEnabled(true);
  await jest.advanceTimersByTimeAsync(250);
  expect(onMuteChange).not.toHaveBeenCalled();
  expect(current.target.isMuted).toHaveBeenCalledTimes(1);
  resolve(false);
  await Promise.resolve();
  expect(onMuteChange).toHaveBeenCalledWith(false);
});

it.each([PlayerState.ENDED, PlayerState.PAUSED, PlayerState.CUED])(
  'stops polling and reports final progress exactly once for state %s',
  async (data) => {
    const onProgress = jest.fn();
    controller.updateCallbacks({ onProgress });
    const { target, events } = mount();
    events.onStateChange({ target, data: PlayerState.PLAYING });
    events.onStateChange({ target, data });
    await jest.advanceTimersByTimeAsync(2000);
    expect(onProgress).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  },
);

it.each(['getDuration', 'getVideoLoadedFraction'] as const)(
  'discards a pending %s result when the iframe changes',
  async (method) => {
    const onProgress = jest.fn();
    controller.updateCallbacks({ onProgress });
    const { target, events } = mount();
    const pending = Promise.withResolvers<number>();
    target[method].mockReturnValueOnce(pending.promise);
    events.onStateChange({ target, data: PlayerState.PAUSED });
    await jest.advanceTimersByTimeAsync(0);
    expect(target[method]).toHaveBeenCalledTimes(1);
    const current = mount();
    pending.resolve(1);
    await jest.advanceTimersByTimeAsync(0);
    expect(onProgress).not.toHaveBeenCalled();
    expect(current.target.getVideoLoadedFraction).not.toHaveBeenCalled();
  },
);

it('does not report a state from the old player if a mute listener replaces it', () => {
  const onStateChange = jest.fn();
  controller.updateCallbacks({ onMuteChange: mount, onStateChange });
  const { target, events } = mount();
  events.onStateChange({ target, data: PlayerState.PLAYING });
  expect(frameConstructor).toHaveBeenCalledTimes(2);
  expect(onStateChange).not.toHaveBeenCalled();
  expect(jest.getTimerCount()).toBe(0);
});
