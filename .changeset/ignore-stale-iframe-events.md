---
'@react-native-youtube-bridge/core': patch
---

Ignore late events and pending progress or mute checks from destroyed or replaced YouTube iframes. A previous iframe can no longer update the current player's state or stop its tracking timers.
