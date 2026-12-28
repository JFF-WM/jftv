# jftv

The games, apps and windows of a PC with the [jff](https://github.com/JFF-WM/jff) compositor, on an LG TV.
It talks to jfremote on the PC, like jfconnect does on the phone, and draws itself in the colours of jff.

- **Games** from every launcher jfremote knows, with their covers. Each plays on a virtual monitor of its own, so
  the PC stays free. Leave one and it waits on the PC until you continue it.
- **Apps**, on an empty screen that is only on the TV.
- **On the PC**: the windows that are open there, to watch or use one from the sofa.
- The **Magic Remote** is the mouse, up to four **controllers** are the PC's gamepads, and there is a keyboard on
  the screen.

## Setup

It needs a TV with webOS 5 (2020) or newer in [developer mode](https://webostv.developer.lge.com/develop/getting-started),
and jfremote on the PC, in the same network.

1. Install LG's tools and tell them about the TV, once:

   ```
   npm install -g @webos-tools/cli
   ares-setup-device
   ares-novacom --device tv --getkey
   ```

2. Put jftv on it (add the name you gave the TV, when that is not `tv`):

   ```
   node tools/tv.js run
   ```

3. jftv looks for the PC by itself. Run `jfremote pair` there and type the code it shows with the remote.
4. Allow the menu for the TV, or it sees no games and apps. jftv shows the command, with the TV's own name in it:

   ```
   jfremote menu "LG TV" on
   ```

5. For **On the PC**, allow the monitors it may see, for example `jfremote outputs "LG TV" DP-1`.

Developer mode ends after a while and takes the apps with it: extend it in LG's Developer Mode app, and run
`node tools/tv.js install` again if jftv is gone. It may have to be paired again then.

## The remote

| key | in the menus | on a screen of the PC |
| --- | --- | --- |
| pointer | chooses | moves the PC's pointer, a click clicks |
| arrows, OK | move and open | arrow keys and Enter, or the pointer and its click: **Arrows** in the menu |
| wheel | scrolls | scrolls |
| Back | goes back | opens the menu |
| Play, Pause | | Space |

With a controller, hold Select and Start (or the button in the middle) for the menu. A keyboard on the TV types on the PC.

## The picture

There are two ways to show it (Settings, **How it is shown**):

- **Fast** decodes each frame and draws it at once (WebCodecs, webOS 23 and newer). This is the one for games. jftv takes
  it wherever the TV has it, up to 1080p, and makes the picture smaller when the TV cannot keep up.
- **The TV's player** is on every model and shows up to 4K. But it holds pictures back, on some TVs for a second or two:
  good for films, late for games.

**Statistics** begins with how long it takes from a press to the picture of it. When it lags, press Back on the running
game, open **Picture** and go down to 720p or 30 frames: that changes it at once. Fewer frames *shown* than came: the TV
cannot keep up, so lower the picture or the frames. Fewer frames *coming* than you chose: the network or the PC, so lower
the quality.

The last line of the settings says what the TV is and whether it has the fast way. Turn on the TV's Game Mode for games:
without it the TV adds a delay of its own.

## The network test

Settings, **Network test**: the same numbers as jfconnect's connection test. Ten times a second it asks jfremote (`ping`)
and jff behind it (`jff ping`), draws how long that took and marks what got no answer. **Test the speed** takes data from
the PC for a few seconds, and says whether it is enough for the Quality that is set.

## How it works

A web app cannot open jfremote's https, whose certificate the PC made itself. So `service/` runs on the TV beside the app,
listens on the TV alone and carries everything to the PC over TLS. It only trusts the certificate that was seen when the
TV was paired (the page shows how it begins, `jfremote pair` prints the same), and only the app knows the key to it.

| | |
| --- | --- |
| `app/` | what is on the screen: plain HTML, CSS and JavaScript, nothing to build |
| `app/js/picture.js`, `mp4.js`, `codecs.js` | the video |
| `app/js/stream.js` | a screen of the PC: remote, pointer, menu |
| `app/js/focus.js` | moves the focus with the arrows |
| `service/bridge.js` | the way to the PC |
| `service/finder.js` | finds it |
| `tools/dev.js` | runs all of it in a browser on the PC |
| `tools/tv.js` | packages it and puts it on the TV, `log` opens the inspector |

`node tools/dev.js` is the quickest way to change something: open http://localhost:8099, the arrows, Enter and Escape are the remote.
The tests are `node --test tests/*.test.js`, they need Node 20, `openssl` and `ffmpeg`.

The font is Sora (SIL Open Font License), the icons are Tabler Icons (MIT), both in `app/licenses`.
