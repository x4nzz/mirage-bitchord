# Mirage Lyrics

Synced lyrics for Spotify, built to feel like Apple Music / BitChord.

- Blurred, multi-colour cover mesh that crossfades over 900ms on every track.
- Spring-centred active line with progressive word fill.
- Opacity and blur falloff on distant lines.
- Click any line to seek. `[` and `]` nudge the sync offset by 100ms.
- Providers in order: LRCLIB → NetEase → Kugou → Spotify. Pick one manually in the header if you want.

## Install

The repository's `install.ps1` / `install.sh` copies this folder into your Spicetify
`CustomApps` directory and registers it. Manual install:

1. Copy `mirage-lyrics/` into `%APPDATA%\spicetify\CustomApps\` (Windows) or
   `~/.config/spicetify/CustomApps/` (macOS / Linux).
2. Run `spicetify config custom_apps mirage-lyrics` and `spicetify apply`.
3. Open it from the left rail.

## Notes

Lyrics are fetched through Spicetify's own request layer, so no CORS proxy is needed.
Offset and provider choice are stored in LocalStorage.
