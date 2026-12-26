import { WebYoutubePlayerController } from '@react-native-youtube-bridge/core';
import { useEffect, useRef, useState } from 'react';
import { useWindowDimensions } from 'react-native';

import {
  INTERNAL_CONTROLLER_READY,
  INTERNAL_DETACH_CONTROLLER,
  INTERNAL_REGISTER_WEB_CONTROLLER,
} from './modules/YoutubePlayer';
import type { YoutubeViewProps } from './types/youtube';
import YoutubeViewWrapper from './YoutubeViewWrapper';

function YoutubeView({ player, height, width, style, iframeStyle }: YoutubeViewProps) {
  const { width: screenWidth } = useWindowDimensions();

  const containerRef = useRef<HTMLDivElement>(null);

  const [isInitialized, setIsInitialized] = useState(false);

  useEffect(() => {
    WebYoutubePlayerController.initialize().then(() => {
      setIsInitialized(true);
    });
  }, []);

  useEffect(() => {
    if (!isInitialized || !containerRef.current || !player) {
      return;
    }

    const videoId = player.getVideoId();

    if (!videoId) {
      return;
    }

    const containerId = `youtube-player-${videoId}`;
    containerRef.current.id = containerId;
    const options = player.getOptions();
    const controller = WebYoutubePlayerController.createInstance();
    if (!player[INTERNAL_REGISTER_WEB_CONTROLLER](controller)) {
      return;
    }

    controller.updateCallbacks({
      onReady: (playerInfo) => {
        player[INTERNAL_CONTROLLER_READY](controller, playerInfo);
      },
      onStateChange: (state) => {
        player.emit('stateChange', state);
      },
      onError: (error) => {
        player.emit('error', error);
      },
      onPlaybackRateChange: (playbackRate) => {
        player.emit('playbackRateChange', playbackRate);
      },
      onPlaybackQualityChange: (playbackQuality) => {
        player.emit('playbackQualityChange', playbackQuality);
      },
      onAutoplayBlocked: () => {
        player.emit('autoplayBlocked', undefined);
      },
      onMuteChange: (muted) => {
        player.emit('muteChange', muted);
      },
      onProgress: (progress) => {
        player.emit('progress', progress);
      },
    });

    controller.createPlayer(containerId, {
      videoId,
      ...options,
    });

    return () => {
      player[INTERNAL_DETACH_CONTROLLER](controller);
    };
  }, [isInitialized, player]);

  return (
    <YoutubeViewWrapper width={width ?? screenWidth} height={height ?? 200} style={style}>
      <div
        ref={containerRef}
        style={{
          width: '100%',
          height: '100%',
          ...iframeStyle,
        }}
      />
    </YoutubeViewWrapper>
  );
}

export default YoutubeView;
