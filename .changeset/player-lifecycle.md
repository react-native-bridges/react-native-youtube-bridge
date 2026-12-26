---
'react-native-youtube-bridge': major
---

Use `player.isReady()` to check whether the view can accept commands. The controller is attached before `ready` listeners run and detached when the view unmounts. Calls without a ready view return `undefined`.

When a new player takes over a loaded native view, it can send commands immediately. Repeated `ready` events still notify listeners without restarting tracking for the same document.

On native platforms, pending queries now settle immediately with `null` when the view detaches or the bridge reports a command error. Getter types also reflect the existing `null` timeout result. Check for nullish values before using a result.

On web, calling `destroy()` before `ready` immediately removes the initializing iframe.
