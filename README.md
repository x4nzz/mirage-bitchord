# Mirage-BitChord

A BitChord / Apple Music restyle for Spotify Desktop, plus an AI DJ console and a
synced-lyrics app. One theme, one extension, one custom app.

```
Themes/Mirage-BitChord/     matte charcoal theme + cover-sampled tint runtime
Extensions/mirage-dj.js     AI DJ console (topbar button, Ctrl+J)
CustomApps/mirage-lyrics/   Apple Music style synced lyrics
screenshots/                live captures of every view
install.ps1 / install.sh    installers
```

## Screenshots

| Home | Search |
| --- | --- |
| ![Home](screenshots/home.jpg) | ![Search](screenshots/search.jpg) |

| Library | Album |
| --- | --- |
| ![Library](screenshots/library.jpg) | ![Album](screenshots/album.jpg) |

| Search results |
| --- |
| ![Search results](screenshots/search-results.jpg) |

| Liked songs | Songs |
| --- | --- |
| ![Liked songs](screenshots/liked.jpg) | ![Songs](screenshots/songs.jpg) |

| Artist | Lyrics |
| --- | --- |
| ![Artist](screenshots/artist.jpg) | ![Lyrics](screenshots/lyrics.jpg) |

| Now playing | Settings | Queue |
| --- | --- | --- |
| ![Now playing](screenshots/now-playing.jpg) | ![Settings](screenshots/settings.jpg) | ![Queue](screenshots/queue.jpg) |


## What it does

**Theme**

- Matte charcoal base: `#141414` main view, `#1B1B1E` rails, `1px` white hairlines.
- Clamped cover-sampled tint. Hue comes from the artwork; saturation and lightness
  are pulled into a narrow band so it never goes neon or muddy.
- Floating centred glass player pill: `720×52`, 14px radius,
  `blur(28px) saturate(160%)`, 1px `rgba(255,255,255,0.11)` hairline, 36×36 cover
  chip, tabular-nums progress, spring hover/press on play and skip.
- BitChord home: greeting head, `[E]` badge, shelf rows with `rgba(255,255,255,0.06)`
  hover, 44×44 cover scrims, 3-bar eq on the playing row, horizontal `Listen again`
  shelves with edge chevrons and a 5th-card peek.
- Search rows drop the "Song" / "Playlist" pills; explicit markers stay.
- Search results are rebuilt from Spotify's own search documents into BitChord's
  layout: top-result cards three across, a fixed-width artist shelf, then album,
  song and playlist sections, each with a 17/22 section head.
- Artist pages are rebuilt the same way: a full-bleed photo that dissolves into the
  canvas, the name and one white disc near its base, then a four-column Top Songs
  grid. Album and playlist tables run monochrome with a Song / Artist / Album / Time
  header and no web-player filter or sort controls.
- Native scrollbars removed, soft bottom fades on the main view and right rail.
- Right-side Now Playing panel truncates long titles instead of clipping into the
  action icons.
- Podcast / audiobook entry points, merch, live events and upsell banners hidden.

**Mirage DJ**

- Topbar button + `Ctrl+J` (`Cmd+J` on macOS) opens a frosted console.
- Reads the live player, recent history, upcoming queue and current page.
- Bring your own OpenAI-compatible endpoint: base URL, key, model, temperature,
  persona.
- Tools: search the Spotify catalogue, queue tracks, play a track, skip, set volume,
  read history.
- Optional voice through ElevenLabs or the system voice. Spotify volume ducks to 22%
  while the DJ speaks, then ramps back.
- Keys and settings live in `Spicetify.LocalStorage` on this machine.

**Mirage Lyrics**

- Providers in order: LRCLIB → NetEase → Kugou → Spotify, with a manual override in
  the header.
- Blurred, multi-colour cover mesh that crossfades over 900ms.
- Spring-centred active line, progressive word fill, opacity and blur falloff on
  distant lines.
- Click a line to seek. `[` and `]` nudge the sync offset by 100ms. Offset and
  provider are remembered.

## Install

### Windows

```powershell
# from this folder
.\install.ps1

# or point at a custom Spicetify data directory
.\install.ps1 -SpicetifyData "$env:APPDATA\spicetify"

# copy + configure only
.\install.ps1 -NoApply
```

If PowerShell blocks the script:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

### macOS / Linux

```bash
chmod +x install.sh
./install.sh

# or
./install.sh --data "$HOME/.config/spicetify" --no-apply
```

Both scripts copy the components into the Spicetify data directory, set
`current_theme`, register `mirage-dj.js` under `extensions` and `mirage-lyrics`
under `custom_apps`, then run `spicetify apply` (with a backup fallback).

## Configure the DJ

1. Open Spotify, press `Ctrl+J`, click the gear.
2. Set the base URL and key. Any OpenAI-compatible endpoint works:
   - OpenAI — `https://api.openai.com/v1`
   - Groq — `https://api.groq.com/openai/v1`
   - OpenRouter — `https://openrouter.ai/api/v1`
   - local — `http://127.0.0.1:11434/v1`
3. Pick a model, save, then ask for a set.

Voice is optional. ElevenLabs needs a key and a voice ID; the system voice needs
nothing.

## Notes

- The theme scopes its layout rules to `.Root__top-container` and its children, so
  modals, context menus and dialogs keep Spotify's own styling.
- The lyrics app fetches through `Spicetify.CosmosAsync`, so no CORS proxy is needed.
- If a provider is blocked on your network, pick another from the header. LRCLIB is
  the default and usually the fastest.
- Spotify updates occasionally rename classes. The theme uses `:has()` and a few
  `aria-label` selectors for clutter hiding; if something reappears after an update,
  that is the place to look.

## Uninstall

```powershell
spicetify config current_theme "Spotify"
spicetify config extensions mirage-dj.js-
spicetify config custom_apps mirage-lyrics-
spicetify apply
```

Remove the folders from `Themes/Mirage-BitChord` and `CustomApps/mirage-lyrics` if
you want them gone entirely.

## Credits

Built by [olltaterfx](https://github.com/x4nzz). Theme, extension and app are
original; the visual direction is BitChord / Apple Music.
