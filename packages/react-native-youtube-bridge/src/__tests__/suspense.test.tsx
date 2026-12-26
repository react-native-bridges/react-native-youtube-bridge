import React, { act, StrictMode, Suspense } from 'react';
import { Platform } from 'react-native';

import useYouTubePlayer from '../hooks/useYouTubePlayer';
import YoutubePlayer, {
  INTERNAL_SET_MUTE_TRACKING,
  INTERNAL_SET_PROGRESS_INTERVAL,
} from '../modules/YoutubePlayer';
import YoutubeView from '../YoutubeView';

// Exercise the same concurrent renderer as the native app without native views.
jest.mock(
  '../YoutubeViewWrapper',
  () =>
    ({ children }: { children: React.ReactNode }) =>
      children,
);
const mockInject = jest.fn();
let mockBeforeLoad: string;
let mockLoadStart: (event: { nativeEvent: { url: string; loading: boolean } }) => void;
let mockMessage: (event: { nativeEvent: { data: string } }) => void;
function sendReady() {
  mockMessage({ nativeEvent: { data: JSON.stringify({ type: 'ready', playerInfo: {} }) } });
}

jest.mock('react-native-webview', () => ({
  WebView: ({
    ref,
    onMessage,
    onLoadStart,
    injectedJavaScriptBeforeContentLoaded,
  }: {
    ref: React.Ref<unknown>;
    onMessage: typeof mockMessage;
    onLoadStart: typeof mockLoadStart;
    injectedJavaScriptBeforeContentLoaded: string;
  }) => {
    mockLoadStart = onLoadStart;
    mockBeforeLoad = injectedJavaScriptBeforeContentLoaded;
    mockMessage = onMessage;
    require('react').useImperativeHandle(ref, () => ({ injectJavaScript: mockInject }));
    return null;
  },
}));

jest.mock(
  'react-native/Libraries/ReactNative/ReactFabricPublicInstance/ReactFabricPublicInstance',
  () => ({
    createPublicRootInstance: () => ({}),
  }),
);

Object.assign((global as any).nativeFabricUIManager, {
  createChildSet: () => [],
  completeRoot: jest.fn(),
});
const renderer = require('react-native/Libraries/Renderer/implementations/ReactFabric-dev');

const suspended = new Promise<never>(() => {});
function SuspensionGate({ hidden }: { hidden: boolean }) {
  if (hidden) {
    throw suspended;
  }
  return null;
}

function HookPlayer({ playerRef }: { playerRef: React.RefObject<YoutubePlayer | null> }) {
  const player = useYouTubePlayer('AbZH7XWDW_k');
  React.useImperativeHandle(playerRef, () => player, [player]);
  return <YoutubeView player={player} />;
}

function drawPlayer(player: YoutubePlayer, { hidden = false, useInlineHtml = true } = {}) {
  return act(() => {
    renderer.render(
      <Suspense fallback={null}>
        <YoutubeView player={player} useInlineHtml={useInlineHtml} />
        <SuspensionGate hidden={hidden} />
      </Suspense>,
      113,
      null,
      true,
    );
  });
}

describe('native Suspense reconnection', () => {
  beforeEach(() => mockInject.mockClear());
  afterEach(async () => {
    jest.restoreAllMocks();
    await act(() => {
      for (let tag = 101; tag <= 113; tag++) {
        renderer.stopSurface(tag);
      }
    });
  });

  it('transfers the loaded page without transferring pending queries or replaying setup', async () => {
    const first = new YoutubePlayer('AbZH7XWDW_k');
    const next = new YoutubePlayer(first.getVideoId());
    const listener = jest.fn();
    next.subscribe('ready', listener);

    await drawPlayer(first);
    await act(sendReady);
    const pending = first.getDuration();
    await drawPlayer(next);
    await expect(pending).resolves.toBeNull();
    expect(first.isReady()).toBe(false);
    expect(next.isReady()).toBe(true);
    expect(listener).not.toHaveBeenCalled();

    mockInject.mockClear();
    first.destroy();
    await act(sendReady);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(mockInject).not.toHaveBeenCalled();
    await next.play();
    expect(mockInject).toHaveBeenCalledWith(expect.stringContaining('"command":"play"'));
  });

  it('restores hosted polling after an owner change and ignores late events from the old owner', async () => {
    const first = new YoutubePlayer('AbZH7XWDW_k');
    const next = new YoutubePlayer(first.getVideoId());
    await drawPlayer(first, { useInlineHtml: false });
    await act(sendReady);
    const oldMessage = mockMessage;
    mockInject.mockClear();
    await drawPlayer(next, { useInlineHtml: false });
    expect(mockInject).toHaveBeenCalledWith(
      expect.stringContaining('"updateProgressInterval","args":[1000]'),
    );
    await act(() =>
      oldMessage({ nativeEvent: { data: JSON.stringify({ type: 'ready', playerInfo: {} }) } }),
    );
    expect(first.isReady()).toBe(false);
    expect(next.isReady()).toBe(true);
  });

  it('requires a fresh ready if navigation starts during player replacement', async () => {
    const first = new YoutubePlayer('AbZH7XWDW_k');
    const next = new YoutubePlayer('dQw4w9WgXcQ');

    await drawPlayer(first);
    await act(sendReady);
    const pending = first.getCurrentTime();
    await drawPlayer(next);
    expect(next.isReady()).toBe(false);
    expect(next.getCurrentTime()).toBeUndefined();
    await act(() =>
      mockLoadStart({ nativeEvent: { url: 'https://example.com/player', loading: true } }),
    );
    await expect(pending).resolves.toBeNull();
    expect(first.isReady()).toBe(false);
    expect(next.isReady()).toBe(false);
    await act(sendReady);
    expect(next.isReady()).toBe(true);
  });

  it('ignores a buffered ready from a different video when revealing a replacement', async () => {
    const first = new YoutubePlayer('AbZH7XWDW_k');
    const next = new YoutubePlayer('dQw4w9WgXcQ');
    await drawPlayer(first);
    await act(sendReady);
    await drawPlayer(first, { hidden: true });
    await act(sendReady);
    await drawPlayer(next);
    expect(next.isReady()).toBe(false);
    await act(sendReady);
    expect(next.isReady()).toBe(true);
  });

  it('reports API load errors even if the first ready message never arrives while hidden', async () => {
    const player = new YoutubePlayer('AbZH7XWDW_k');
    const listener = jest.fn();
    player.subscribe('error', listener);
    await drawPlayer(player);
    await drawPlayer(player, { hidden: true });
    const error = { code: -2, message: 'Failed to load YouTube API' };
    await act(() =>
      mockMessage({ nativeEvent: { data: JSON.stringify({ type: 'error', error }) } }),
    );
    await drawPlayer(player);
    expect(listener).toHaveBeenCalledWith(error);
    expect(player.isReady()).toBe(false);
  });

  it('waits for a fresh ready on a real navigation and forwards the load callback', async () => {
    const player = new YoutubePlayer('AbZH7XWDW_k');
    const onLoadStart = jest.fn();
    await act(() => {
      renderer.render(
        <YoutubeView player={player} webViewProps={{ onLoadStart }} />,
        106,
        null,
        true,
      );
    });
    await act(sendReady);
    const query = player.getDuration();
    await act(() =>
      mockLoadStart({ nativeEvent: { url: 'https://example.com/player', loading: true } }),
    );
    expect(onLoadStart).toHaveBeenCalledTimes(1);
    expect(player.isReady()).toBe(false);
    await expect(query).resolves.toBeNull();
    await act(sendReady);
    expect(player.isReady()).toBe(true);
  });

  it('preserves strict mode and script scope for Android document-start scripts', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const player = new YoutubePlayer('AbZH7XWDW_k');
    const script = '"use strict"; window.onStart(this === undefined); // trailing comment';
    await act(() => {
      renderer.render(
        <YoutubeView
          player={player}
          webViewProps={{ injectedJavaScriptBeforeContentLoaded: script }}
        />,
        111,
        null,
        true,
      );
    });
    const calls: string[] = [];
    const page = {
      ReactNativeWebView: { postMessage: () => calls.push('document') },
      onStart: (strict: boolean) => calls.push(strict ? 'strict' : 'loose'),
    };
    // Match the wrapper used by RNCWebView.callInjectedJavaScriptBeforeContentLoaded.
    new Function('window', `(function() {\n${mockBeforeLoad};\n})();`)(page);
    expect(calls).toEqual(['document', 'strict']);
  });

  it('preserves Android controls across history events and resets on a new document', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const player = new YoutubePlayer('AbZH7XWDW_k');
    const onLoadStart = jest.fn();
    await act(() => {
      renderer.render(
        <YoutubeView
          player={player}
          useInlineHtml={false}
          webViewUrl="https://example.com/player"
          webViewProps={{ onLoadStart, injectedJavaScriptBeforeContentLoaded: 'window.onStart();' }}
        />,
        107,
        null,
        true,
      );
    });
    await act(sendReady);
    mockInject.mockClear();
    const query = player.getDuration();
    const id = JSON.parse(
      mockInject.mock.calls[0][0].match(/window\.__execCommand\((.*)\); true;/)[1],
    ).id;
    for (const nativeEvent of [
      { url: 'https://example.com/player#chapter2', loading: false },
      { url: 'https://example.com/next', loading: false },
      { url: 'https://example.com/replaced', loading: true },
    ]) {
      const event = { nativeEvent };
      mockLoadStart(event);
      expect(onLoadStart).toHaveBeenCalledWith(event);
      expect(player.isReady()).toBe(true);
    }
    await player.pause();
    expect(mockInject).toHaveBeenLastCalledWith(expect.stringContaining('"command":"pause"'));
    mockMessage({
      nativeEvent: { data: JSON.stringify({ type: 'commandResult', id, result: 42 }) },
    });
    await expect(query).resolves.toBe(42);
    const onStart = jest.fn();
    const page = {
      onStart,
      ReactNativeWebView: { postMessage: (data: string) => mockMessage({ nativeEvent: { data } }) },
    };
    const pending = player.getCurrentTime();
    const startDocument = new Function('window', mockBeforeLoad);
    await act(() => {
      startDocument(page);
    });
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(player.isReady()).toBe(false);
    await expect(pending).resolves.toBeNull();
    await act(sendReady);
    expect(player.isReady()).toBe(true);
  });

  it.each(['before', 'during'])(
    'does not reconnect a player destroyed %s suspension',
    async (when) => {
      const player = new YoutubePlayer('AbZH7XWDW_k');
      await drawPlayer(player);
      await act(sendReady);
      expect(player.isReady()).toBe(true);
      if (when === 'before') {
        player.destroy();
      }
      await drawPlayer(player, { hidden: true });
      if (when === 'during') {
        player.destroy();
      }
      const cleanupCalls = () =>
        mockInject.mock.calls.filter(([script]) => String(script).includes('"command":"cleanup"'));
      expect(cleanupCalls()).toHaveLength(1);
      await drawPlayer(player);
      expect(cleanupCalls()).toHaveLength(1);
      expect(player.isReady()).toBe(false);
      await act(sendReady);
      mockInject.mockClear();
      expect(player.isReady()).toBe(false);
      expect(player.pause()).toBeUndefined();
      expect(mockInject).not.toHaveBeenCalled();
    },
  );

  it('restores the hosted player default progress interval after reveal', async () => {
    const player = new YoutubePlayer('AbZH7XWDW_k');
    await drawPlayer(player, { useInlineHtml: false });
    await act(sendReady);
    await drawPlayer(player, { useInlineHtml: false, hidden: true });
    mockInject.mockClear();
    await drawPlayer(player, { useInlineHtml: false });
    expect(mockInject).toHaveBeenCalledWith(
      expect.stringContaining('"updateProgressInterval","args":[1000]'),
    );
  });

  it('keeps the hook usable after Strict Mode replays its effects', async () => {
    const playerRef = React.createRef<YoutubePlayer>();
    await act(() => {
      renderer.render(
        <StrictMode>
          <HookPlayer playerRef={playerRef} />
        </StrictMode>,
        110,
        null,
        true,
      );
    });
    await act(sendReady);
    const player = playerRef.current!;
    expect(player.isReady()).toBe(true);
    await player.play();
    expect(mockInject).toHaveBeenLastCalledWith(expect.stringContaining('"command":"play"'));
  });

  it.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])(
    'reconnects a preserved view (hook-owned %s, first ready while hidden %s)',
    async (hookOwned, readyWhileHidden) => {
      const tag = 101 + Number(hookOwned) + 2 * Number(readyWhileHidden);
      const playerRef = React.createRef<YoutubePlayer>();
      const external = new YoutubePlayer('AbZH7XWDW_k');
      const ready = jest.fn();

      let blocked = false;
      let resume!: () => void;
      const pending = new Promise<void>((resolve) => {
        resume = resolve;
      });
      function Gate() {
        if (blocked) {
          throw pending;
        }
        return null;
      }
      const tree = () => (
        <Suspense fallback={null}>
          {hookOwned ? <HookPlayer playerRef={playerRef} /> : <YoutubeView player={external} />}
          <Gate />
        </Suspense>
      );
      await act(() => {
        renderer.render(tree(), tag, null, true);
      });
      const player = hookOwned ? playerRef.current! : external;
      player.subscribe('ready', ready);
      player[INTERNAL_SET_MUTE_TRACKING](true);
      player[INTERNAL_SET_PROGRESS_INTERVAL](750);
      if (!readyWhileHidden) {
        await act(sendReady);
      }
      expect(player.isReady()).toBe(!readyWhileHidden);
      mockInject.mockClear();
      await act(() => {
        blocked = true;
        renderer.render(tree(), tag, null, true);
      });
      expect(player.isReady()).toBe(false);
      const pausePolling = [
        expect.stringContaining('"updateProgressInterval","args":[0]'),
        expect.stringContaining('"setMutedTrackingEnabled","args":[false]'),
      ];
      expect(mockInject.mock.calls.map(([script]) => script)).toEqual(
        readyWhileHidden ? [] : pausePolling,
      );
      mockInject.mockClear();
      if (readyWhileHidden) {
        await act(sendReady);
      }
      await act(async () => {
        blocked = false;
        resume();
      });
      expect(player.isReady()).toBe(true);
      expect(ready).toHaveBeenCalledTimes(1);
      expect(mockInject).toHaveBeenCalledWith(
        expect.stringContaining('"updateProgressInterval","args":[750]'),
      );
      expect(mockInject).toHaveBeenCalledWith(
        expect.stringContaining('"setMutedTrackingEnabled","args":[true]'),
      );
      await player.play();
      expect(mockInject).toHaveBeenLastCalledWith(expect.stringContaining('"command":"play"'));
      const query = player.getCurrentTime();
      await act(() => {
        renderer.stopSurface(tag);
      });
      await expect(query).resolves.toBeNull();
      expect(player.isReady()).toBe(false);
    },
  );
});
