import {
  type MessageData,
  type PlayerInfo,
  MATCH_URL_YOUTUBE,
} from '@react-native-youtube-bridge/core';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Dimensions, Platform, StyleSheet, Linking } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';

import useCreateLocalPlayerHtml from './hooks/useCreateLocalPlayerHtml';
import WebviewYoutubePlayerController from './modules/WebviewYoutubePlayerController';
import {
  INTERNAL_CONTROLLER_READY,
  INTERNAL_SUSPEND_CONTROLLER,
  INTERNAL_FORGET_CONTROLLER,
} from './modules/YoutubePlayer';
import type { YoutubeViewProps } from './types/youtube';
import { DEFAULT_PROGRESS_INTERVAL } from './utils/constants';
import { getYoutubeWebViewUrl } from './utils/youtube';
import YoutubeViewWrapper from './YoutubeViewWrapper';

const { width: screenWidth } = Dimensions.get('window');
const dataDetectorTypes: 'none'[] = ['none'];
// Android also emits onLoadStart for history updates. Only onPageStarted runs this script.
const documentStart = 'youtube-bridge:document-start';
const notifyDocumentStart = `window.ReactNativeWebView.postMessage('${documentStart}');`;

function YoutubeView(props: YoutubeViewProps) {
  // Replacing the player does not necessarily reload the WebView document.
  const key = JSON.stringify([
    props.player.getVideoId(),
    props.useInlineHtml ?? true,
    props.webViewUrl,
  ]);
  return <NativePlayerView key={key} {...props} />;
}

function NativePlayerView({
  player,
  webViewUrl: webViewBaseUrl,
  width = screenWidth,
  height = 200,
  useInlineHtml = true,
  style,
  webViewStyle,
  webViewProps,
}: YoutubeViewProps) {
  const webViewRef = useRef<WebView>(null);

  const visiblePlayer = useRef<YoutubeViewProps['player'] | null>(null);

  const { videoId, playerVars } = useMemo(() => {
    return { videoId: player.getVideoId(), playerVars: player.getOptions() || {} };
  }, [player]);

  const createPlayerHTML = useCreateLocalPlayerHtml({ videoId, useInlineHtml, ...playerVars });
  const webViewUrl = getYoutubeWebViewUrl(videoId, useInlineHtml, playerVars, webViewBaseUrl);

  const webViewSource = useMemo(() => {
    if (useInlineHtml) {
      const webViewBaseUrlWithSlash =
        webViewBaseUrl && (webViewBaseUrl.endsWith('/') ? webViewBaseUrl : `${webViewBaseUrl}/`);

      return {
        html: createPlayerHTML(),
        baseUrl: webViewBaseUrlWithSlash || 'https://localhost/',
      };
    }

    if (webViewUrl) {
      return { ...webViewProps?.source, uri: webViewUrl };
    }

    return undefined;
    // oxlint-disable-next-line eslint-plugin-react-hooks/exhaustive-deps
  }, [useInlineHtml, createPlayerHTML, webViewBaseUrl, webViewUrl]);

  const binding = useRef<{
    owner: YoutubeViewProps['player'];
    controller: WebviewYoutubePlayerController;
  } | null>(null);
  const readySource = useRef<typeof webViewSource>(undefined);
  const pendingReady = useRef<{ source: typeof webViewSource; info: PlayerInfo } | null>(null);

  const resetPage = useCallback(() => {
    const current = binding.current;
    if (current) {
      current.owner[INTERNAL_FORGET_CONTROLLER](current.controller);
      binding.current = null;
    }
    pendingReady.current = null;
    readySource.current = undefined;
  }, []);

  const attach = useCallback(
    (info?: PlayerInfo) => {
      if (!webViewRef.current) {
        return;
      }

      let page = binding.current;
      if (!page || page.owner !== player) {
        page?.owner[INTERNAL_FORGET_CONTROLLER](page.controller);
        page = {
          owner: player,
          controller: WebviewYoutubePlayerController.createInstance(webViewRef),
        };
        binding.current = page;
      }

      // Repeated ready messages still notify listeners without restarting tracking.
      if (info && readySource.current === webViewSource && player.isReady()) {
        player.emit('ready', info);
        return;
      }
      if (info) {
        readySource.current = webViewSource;
      }
      player[INTERNAL_CONTROLLER_READY](
        page.controller,
        info,
        !info && !useInlineHtml ? DEFAULT_PROGRESS_INTERVAL : undefined,
      );
    },
    [player, useInlineHtml, webViewSource],
  );

  // Unlike layout effects, passive effects stay mounted while Suspense hides the page.
  useEffect(() => resetPage, [resetPage]);

  const beforeLoad = webViewProps?.injectedJavaScriptBeforeContentLoaded;
  // Preserve the WebView wrapper's directive prologue and this binding for caller code.
  const androidBeforeLoad = beforeLoad
    ? `${notifyDocumentStart}\n(function() {\n${beforeLoad};\n})();`
    : notifyDocumentStart;

  const handleMessage = useCallback(
    (event: WebViewMessageEvent) => {
      if (visiblePlayer.current && visiblePlayer.current !== player) {
        return;
      }
      if (Platform.OS === 'android' && event.nativeEvent.data === documentStart) {
        resetPage();
        return;
      }
      try {
        const data = JSON.parse(event.nativeEvent.data) as MessageData | undefined | null;

        if (!data) {
          return;
        }

        if (!visiblePlayer.current && data.type !== 'error') {
          if (data.type === 'ready') {
            pendingReady.current = { source: webViewSource, info: data.playerInfo };
          }
          return;
        }

        if (data.type === 'commandResult') {
          binding.current?.controller.resolveCommand(data.id, data.result);
          return;
        }

        if (data.type === 'ready') {
          attach(data.playerInfo);
          return;
        }

        if (data.type === 'stateChange') {
          player.emit(data.type, data.state);
          return;
        }

        if (data.type === 'error') {
          if (typeof data.id === 'string') {
            binding.current?.controller.resolveCommand(data.id, null);
          }
          player.emit(data.type, data.error);
          return;
        }

        if (data.type === 'progress') {
          player.emit(data.type, data.progress);
          return;
        }

        if (data.type === 'playbackRateChange') {
          player.emit(data.type, data.playbackRate);
          return;
        }

        if (data.type === 'playbackQualityChange') {
          player.emit(data.type, data.quality);
          return;
        }

        if (data.type === 'autoplayBlocked') {
          player.emit(data.type, undefined);
          return;
        }

        if (data.type === 'muteChange') {
          player.emit(data.type, data.muted);
          return;
        }
      } catch (error) {
        if (__DEV__) {
          console.error('Error parsing WebView message:', error, event?.nativeEvent?.data);
        }
        player.emit('error', { code: 1000, message: 'FAILED_TO_PARSE_WEBVIEW_MESSAGE' });
      }
    },
    [attach, player, resetPage, webViewSource],
  );

  const handleShouldStartLoadWithRequest = useCallback((request: ShouldStartLoadRequest) => {
    if (MATCH_URL_YOUTUBE.test(request.url) && !request.url.includes('/embed/')) {
      Linking.openURL(request.url);
      return false;
    }

    return true;
  }, []);

  useLayoutEffect(() => {
    visiblePlayer.current = player;
    // Suspense can preserve the page without sending a second ready message.
    if (pendingReady.current && pendingReady.current.source !== webViewSource) {
      resetPage();
    }
    if (binding.current || pendingReady.current) {
      const info = pendingReady.current?.info;
      pendingReady.current = null;
      attach(info);
    }
    return () => {
      visiblePlayer.current = null;
      const current = binding.current;
      if (current) {
        current.owner[INTERNAL_SUSPEND_CONTROLLER](current.controller);
      }
    };
  }, [attach, player, resetPage, webViewSource]);

  return (
    <YoutubeViewWrapper width={width} height={height} style={style}>
      <WebView<unknown>
        domStorageEnabled
        allowsFullscreenVideo
        allowsInlineMediaPlayback
        bounces={false}
        scrollEnabled={false}
        mediaPlaybackRequiresUserAction={false}
        originWhitelist={['*']}
        style={[styles.webView, webViewStyle]}
        allowsLinkPreview={false}
        dataDetectorTypes={dataDetectorTypes}
        mixedContentMode="compatibility"
        webviewDebuggingEnabled={__DEV__}
        onShouldStartLoadWithRequest={handleShouldStartLoadWithRequest}
        {...webViewProps}
        ref={webViewRef}
        javaScriptEnabled
        source={webViewSource}
        onMessage={handleMessage}
        injectedJavaScriptBeforeContentLoaded={
          Platform.OS === 'android' ? androidBeforeLoad : beforeLoad
        }
        onLoadStart={(event) => {
          if (Platform.OS !== 'android') {
            resetPage();
          }
          webViewProps?.onLoadStart?.(event);
        }}
        onError={(error) => {
          resetPage();
          if (__DEV__) {
            console.error('WebView error:', error);
          }
          player.emit('error', { code: 1001, message: 'WEBVIEW_LOADING_ERROR' });
        }}
      />
    </YoutubeViewWrapper>
  );
}

const styles = StyleSheet.create({
  webView: {
    flex: 1,
    backgroundColor: 'transparent',
  },
});

export default YoutubeView;
