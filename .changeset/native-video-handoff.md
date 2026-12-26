---
'react-native-youtube-bridge': patch
---

On iOS and Android, switching to a different video ID now waits for the new video’s `ready` event before accepting commands. This prevents early seeks and queries from reaching the previous video. Replacing the player with the same video and options still reuses the loaded page.
