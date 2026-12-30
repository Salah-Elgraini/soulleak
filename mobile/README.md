# Soulleak for Android

The Soulleak music client, rebuilt as a standalone Android app. It needs no PC, and an account is optional: search, streaming, lyrics, ranks and your library all run on the phone.

## What's in it

- **Four search engines**: YouTube Music, YouTube, SoundCloud and Spotify, each with songs, albums or playlists.
- **Soulleak Cloud**: sign in with the same username and password as the desktop app (1.1.22 or newer). Playlists, liked songs, history, rank and Soul Playback sync both ways, and a recovery code resets a forgotten password. The phone only sends what changed on it (`www/js/cloud-merge.js`).
- **Connections**: Last.fm scrobbling, your SoundCloud profile's likes and playlists, and imports from Spotify, YouTube, YouTube Music, SoundCloud, Apple Music, Deezer and Yandex Music.
- **Inside a playlist**: search it, sort it by date added, song name or artist, select several songs at once, and swipe a song right to queue it.
- **Soul Search**: type a mood or tap one ("late night drive", "ranked grind", "phonk"…) to get community playlists from YouTube, SoundCloud and Spotify, plus songs for it.
- **Background playback** with lock-screen, notification, headset and Bluetooth controls. Music keeps playing with the screen off or the app swiped away.
- **Gapless queue**: the next song is resolved while the current one plays. Up next, play next, add to queue, shuffle, repeat one or all, and **autoplay** that keeps going with similar songs.
- **Audio presets** from the desktop app: Slowed + reverb, Nightcore, Sped up, Daycore and Bass boosted, plus speed, pitch, reverb and bass sliders, and **Bass Enhance**, which stays on with any preset.
- **Synced lyrics** from LRCLIB (the same source as desktop). Tap a line to jump to it; right-to-left scripts are supported.
- **The 8-tier rank ladder and badges**, using the same thresholds and emblems as desktop, counted from real playback time, plus the True Larper and Hellwake ceremonies.
- **Library**: liked songs, your playlists, saved albums, recently played.
- **Accounts**: several accounts on one phone, each with its own library, history, stats and rank. **Import a desktop account** from its `.rfacc` export (playlists, liked songs, history, listening time and rank come over; local files don't).
- **Spotify**: search Spotify and see Spotify playlists in Soul Search after connecting with your own free Spotify developer Client ID (same as desktop). **Import a Spotify playlist or album by link** works without connecting (first 100 songs). Spotify songs play from their YouTube Music match.
- **8D audio** preset and slider (the song circles your head; best on headphones).
- **In-app updates**: when a newer `android-v*` release is on GitHub, the app offers to download and install it.
- **Sleep timer**, 9 accent themes taken from the logo variants, and a copy/paste **backup** to move your library and stats to another phone.

## How it works

| Desktop (Electron) | Android |
|---|---|
| yt-dlp + ffmpeg + local Node server | [NewPipeExtractor](https://github.com/TeamNewPipe/NewPipeExtractor), a pure-Java YouTube/SoundCloud extractor (`soul/Extractor.java`) |
| `<audio>` + Web Audio effects | ExoPlayer (Media3) in a foreground media service (`soul/PlaybackService.java`), with speed/pitch and Android's reverb and bass-boost effects |
| Renderer (vanilla JS) | A new phone-first UI in `www/` (vanilla JS, no build step), run by Capacitor |
| IndexedDB stats | `localStorage` on the phone |

`soul/SoulPlugin.java` is the bridge between the two. The UI calls `search`, `playlist`, `setQueue`, `next`, `setEffects` and so on, and receives `track`, `state`, `progress`, `autoplay` and `error` events.

YouTube audio is fetched the way NewPipe does it (`soul/StreamDataSource.java`). When YouTube changes something and playback breaks, the fix is almost always to bump `newpipeExtractorVersion` in `android/variables.gradle` to the latest [release](https://github.com/TeamNewPipe/NewPipeExtractor/releases) and rebuild.

## Get the APK

### From GitHub Actions (no Android tooling needed)

1. Put this folder in the Soulleak repo as `mobile/`, and the workflow file at `.github/workflows/android.yml`.
2. Push. The **Android APK** workflow builds `soulleak-android.apk` (release) and `soulleak-android-debug.apk`, which you download from the run's **Artifacts**.
3. Push a tag like `mobile-v1.0.0` to attach the APK to a GitHub release. (Set up signing first: see below.)

On the phone, open the APK and allow "install unknown apps" for your browser or file manager when asked.

**Signing (recommended before you share it).** Without secrets, each CI run signs with a fresh debug key, so a new APK can't install over the old one: you would have to uninstall first, and that loses your data. To fix this, create a keystore once:

```bash
keytool -genkeypair -v -keystore soulleak.jks -alias soulleak -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 soulleak.jks   # copy the output
```

Then add these repository secrets: `SOULLEAK_KEYSTORE_BASE64` (that output), `SOULLEAK_KEYSTORE_PASSWORD`, `SOULLEAK_KEY_ALIAS` (`soulleak`), and `SOULLEAK_KEY_PASSWORD`. Keep the `.jks` file safe and out of git.

### Publishing a new version

1. Raise `versionCode` (the number after `?:`) and `versionName` in `android/app/build.gradle`.
2. Build the release APK **with the same signing key as before**, and create a GitHub release tagged `android-v` + that `versionName`, with the `.apk` attached.
3. List the changes under **What's new** in the notes: the app shows them in its update prompt.

The repo it checks is set in `www/js/update.js` and `soul/Updater.java`.

### Locally

Requires Node.js 24+, JDK 21 and Android Studio (or the Android SDK).

```bash
cd mobile
npm install
npx cap sync android
npx cap open android        # build and run from Android Studio
# or
cd android && ./gradlew assembleDebug   # → app/build/outputs/apk/debug/app-debug.apk
```

The first build downloads NewPipeExtractor from JitPack, which can take a few minutes.

## Working on the UI

Open `www/index.html` in a desktop browser with the device toolbar set to a phone size. Outside the app, `www/js/mock.js` stands in for the native plugin with fake results and simulated playback, so every screen can be tried without a phone. After you change `www/`, run `npx cap sync android` before building.

## Everything else from desktop

- **Effects**: 10-band and 3-band equalizer, echo and distortion (same filters as desktop), your own presets, and effects for a single song.
- **Crossfade** up to 12 s (off by default) and **trims** that skip an intro or cut an ending.
- **Downloads** for offline listening, and **music files already on the phone**.
- **Imports** of Spotify Liked Songs and `.json` playlist files. **Export** playlists as JSON, **merge** and split playlists.
- **Soul Playback**, the monthly (and yearly) recap.
- **Listen Together** with friends on phone or PC. It uses the desktop module, so rooms are shared. Networks that can't connect directly (mostly mobile data) go through PeerJS's public relays. You can add your own relay login in `www/js/lt-relay.js`. Don't use the desktop app's login (it is private), and keep yours out of git.
- **Accounts** can be exported back to `.rfacc` for the desktop app, and can have a picture.
- **Fullscreen** with a beat wave and lyric fonts and colors, **wallpaper**, own accent color, glow, custom CSS, **plugins**, Russian and Ukrainian, a **floating mini player** (picture-in-picture), and a Quit that winds the song down.

**Not possible on Android:** Discord status. Desktop talks to the Discord app running on the same PC, and Discord's phone app has no such connection.

## License

Soulleak's own code is MIT, like the desktop app. The APK also bundles NewPipeExtractor, which is **GPLv3**, so the app as distributed is covered by GPLv3: anyone you give the APK to is entitled to its source. Keeping this folder public in the repo meets that requirement.
