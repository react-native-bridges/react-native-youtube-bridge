import React, { act } from 'react';

import YoutubePlayer from '../modules/YoutubePlayer';
import YoutubeView from '../YoutubeView.web';

// Give the web component a container while running React's effects in Fabric.
jest.mock(
  '../YoutubeViewWrapper',
  () =>
    ({ children }: { children: React.ReactElement<{ ref: React.RefObject<object | null> }> }) => {
      children.props.ref.current = {};
      return null;
    },
);
jest.mock(
  'react-native/Libraries/ReactNative/ReactFabricPublicInstance/ReactFabricPublicInstance',
  () => ({ createPublicRootInstance: () => ({}) }),
);
Object.assign((global as any).nativeFabricUIManager, {
  createChildSet: () => [],
  completeRoot: jest.fn(),
});
const renderer = require('react-native/Libraries/Renderer/implementations/ReactFabric-dev');

const root = 122;
const originalWindow = global.window;
const originalDocument = global.document;
const iframe = () => ({ destroy: jest.fn(), playVideo: jest.fn(), playerInfo: { duration: 30 } });
type Iframe = ReturnType<typeof iframe>;
type Events = {
  onReady: (event: { target: Iframe }) => void;
  onStateChange: (event: { target: Iframe; data: number }) => void;
};
const createIframe = jest.fn((_id: string, _options: { events: Events }) => iframe());

beforeEach(() => {
  createIframe.mockClear();
  Object.assign(global, {
    window: { YT: { Player: createIframe } },
    document: { getElementById: () => ({}) },
  });
});

afterEach(async () => {
  await act(() => {
    renderer.stopSurface(root);
  });
  Object.assign(global, { window: originalWindow, document: originalDocument });
  jest.restoreAllMocks();
});

async function mount(player: YoutubePlayer) {
  const index = createIframe.mock.calls.length;
  await act(async () => {
    renderer.render(<YoutubeView player={player} />, root, null, true);
  });
  expect(createIframe).toHaveBeenCalledTimes(index + 1);
  const target = createIframe.mock.results[index]!.value as Iframe;
  const { events } = createIframe.mock.calls[index]![1];
  return {
    target,
    ready: () => events.onReady({ target }),
    playing: () => events.onStateChange({ target, data: 1 }),
  };
}

it('destroys an initializing iframe immediately and ignores late ready events', async () => {
  const player = new YoutubePlayer('AbZH7XWDW_k');
  const { target, ready } = await mount(player);
  expect(player.isReady()).toBe(false);
  player.play();
  expect(target.playVideo).not.toHaveBeenCalled();

  player.destroy();
  expect(target.destroy).toHaveBeenCalledTimes(1);
  const interval = jest.spyOn(global, 'setInterval');
  ready();
  expect(interval).not.toHaveBeenCalled();
  expect(player.isReady()).toBe(false);
  player.destroy();
  expect(target.destroy).toHaveBeenCalledTimes(1);
});

it('does not create an iframe if destroyed before initialization', async () => {
  const player = new YoutubePlayer('AbZH7XWDW_k');
  player.destroy();
  await act(async () => {
    renderer.render(<YoutubeView player={player} />, root, null, true);
  });
  expect(createIframe).not.toHaveBeenCalled();
});

it('cannot promote a replaced iframe and enables commands inside the current ready listener', async () => {
  const first = new YoutubePlayer('AbZH7XWDW_k');
  const second = new YoutubePlayer('dQw4w9WgXcQ');
  const old = await mount(first);
  const current = await mount(second);
  expect(old.target.destroy).toHaveBeenCalledTimes(1);
  const interval = jest.spyOn(global, 'setInterval');
  old.ready();
  old.playing();
  expect(interval).not.toHaveBeenCalled();
  expect(first.isReady()).toBe(false);
  expect(second.isReady()).toBe(false);
  second.subscribe('ready', () => second.play());
  current.ready();
  expect(current.target.playVideo).toHaveBeenCalledTimes(1);
  expect(second.isReady()).toBe(true);
  await act(() => {
    renderer.stopSurface(root);
  });
  expect(current.target.destroy).toHaveBeenCalledTimes(1);
  expect(second.isReady()).toBe(false);
});

it('does not restart tracking when a ready listener destroys the player', async () => {
  const player = new YoutubePlayer('AbZH7XWDW_k');
  const { target, ready } = await mount(player);
  player.subscribe('ready', () => player.destroy());
  const interval = jest.spyOn(global, 'setInterval');
  ready();
  expect(target.destroy).toHaveBeenCalledTimes(1);
  expect(interval).not.toHaveBeenCalled();
  expect(player.isReady()).toBe(false);
});
