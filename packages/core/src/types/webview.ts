import type { PlaybackQuality, PlayerInfo, PlayerState, ProgressData, YoutubeError } from '.';

interface ReadyMessageData {
  type: 'ready';
  playerInfo: PlayerInfo;
}

interface StateChangeMessageData {
  type: 'stateChange';
  state: PlayerState;
}

interface ErrorMessageData {
  type: 'error';
  id?: string;
  error: YoutubeError;
}

interface ProgressMessageData {
  type: 'progress';
  progress: ProgressData;
}

interface PlaybackRateChangeMessageData {
  type: 'playbackRateChange';
  playbackRate: number;
}

interface PlaybackQualityChangeMessageData {
  type: 'playbackQualityChange';
  quality: PlaybackQuality;
}

interface AutoplayBlockedMessageData {
  type: 'autoplayBlocked';
}

interface MuteChangeMessageData {
  type: 'muteChange';
  muted: boolean;
}

interface CommandResultMessageData {
  type: 'commandResult';
  id: string;
  result: unknown;
}

export type MessageData =
  | ReadyMessageData
  | StateChangeMessageData
  | ErrorMessageData
  | ProgressMessageData
  | PlaybackRateChangeMessageData
  | PlaybackQualityChangeMessageData
  | AutoplayBlockedMessageData
  | MuteChangeMessageData
  | CommandResultMessageData;
