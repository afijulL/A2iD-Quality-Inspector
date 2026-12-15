<p align="center">
  <img src="https://upload.wikimedia.org/wikipedia/commons/0/0f/Apple_Music_Logo_%282026%29.svg" alt="Apple Music" width="180">
</p>

<h1 align="center">A2iD Quality Inspector</h1>

<p align="center">Inspect Apple Music beyond playback.</p>

A lightweight Tampermonkey userscript for exploring Apple Music quality, artwork, lyrics, metadata and regional availability.

## Overview

| Detail | Information |
|---|---|
| Current version | 2.9.16 |
| Platform | Apple Music Web |
| Userscript manager | Tampermonkey |
| Primary browser | Firefox for Android |
| Additional browser | Desktop Firefox |

## Installation

1. Install and enable [Tampermonkey](https://www.tampermonkey.net/) in a supported Firefox browser.
2. Open the [A2iD v2.9.16 userscript](https://raw.githubusercontent.com/afijulL/A2iD-Quality-Inspector/main/A2iD-Quality.Inspector.v2.9.16.js).
3. Follow the installation prompt.
4. Open or reload [Apple Music](https://music.apple.com/).

For manual installation, open the [userscript source](A2iD-Quality.Inspector.v2.9.16.js), copy its contents into a new Tampermonkey script and save.

## Features

### Quality Inspector

- Hi-Res Lossless, Lossless, Dolby Atmos, Dolby Audio and AAC Stereo classification.
- Available codecs, variants, sample rates, bit depths and channels when verifiable.
- Track and playlist quality breakdowns.
- Filtering and pagination for large playlists.
- Copy Specs and Copy List.
- HLS/ALAC stream inspection when the required playback data is available.

Catalog quality describes advertised availability, not necessarily the exact stream delivered.

### Artwork Inspector

- High-resolution static artwork.
- Available image dimensions and formats.
- Square and tall animated artwork when supplied by Apple.
- Animated artwork MP4 support.
- M3U8 URL copying.
- Supported fragmented MP4 processing.

### Lyrics Inspector

- Plain, LRC and TTML lyrics.
- Line and syllable-level timing when available.
- Translation and transliteration annotations.
- Romaji support.
- Timing offset adjustment.
- Copy, download and ZIP export.
- Instrumental and no-lyrics detection.
- Salt Player-oriented formatting.

### Metadata and Credits

- Songs, albums, playlists, music videos, stations and radio episodes.
- Catalog identifiers and storefront information.
- Release dates, labels, track details, ISRC and UPC when supplied.
- Credits and contributors.
- TXT, JSON and ZIP exports.

### Region Checker

Checks availability across 25 configured Apple Music storefronts.

Results include Available, Unavailable, Unknown and Error. Regional quality information is shown when returned by Apple.

### Now Playing

A compact Now Playing indicator with an Inspect action for the current item when the required page information is available.

### Diagnostics and Cache

Tampermonkey menu commands:

- Clear A2iD Cache
- Copy A2iD Diagnostics

Review diagnostic output for private information before sharing it.

## Subscription and Data Access

Feature availability depends on Apple's account access, session data, storefront and content responses.

- Public catalog information and available assets may be accessible without an active subscription.
- Lyrics retrieval and subscriber-dependent playback inspection require the relevant access.
- Regional checks, detailed credits and advanced media information depend on Apple's returned data.

These are general access expectations, not guarantees that every item or field will be available.

## Compatibility

A2iD is developed with Firefox for Android as the primary target and Desktop Firefox as an additional target. Tampermonkey is required.

Behaviour may vary with browser versions, device resources, Apple Music website changes, account access and available content.

## Accuracy and Limitations

- A2iD is an inspection userscript, not a standalone music player.
- It does not decrypt protected Apple Music audio.
- It does not guarantee that every codec or media format can be played on every device.
- Catalog quality labels represent advertised availability, not necessarily the delivered stream.
- Exact bit-depth and sample-rate reporting requires verifiable playback information.
- Lyrics, translations, transliterations and timing depend on Apple's supplied data.
- Animated artwork depends on Apple's available motion assets.
- Regional availability and credits may be incomplete or unknown.

### Quality fallback in v2.9.16

When an exact ALAC bit-depth/sample-rate pair cannot be verified, Copy Specs can use Apple's catalog audioVariants or quality badges as an availability fallback.

- Hi-Res Lossless can produce `[24B-192kHz]`.
- Lossless-only can produce `[24B-48kHz]`.
- Verified stream measurements take priority.
- Mixed-tier playlists remain identified as mixed and show the available maximum tier.

Fallback values are catalog availability labels, not measurements of the exact delivered stream.

## Troubleshooting

1. Confirm Tampermonkey is enabled for music.apple.com.
2. Reload Apple Music after installing or updating.
3. Check whether Apple supplies the missing data and whether the required account access is available.
4. Use Copy A2iD Diagnostics when investigating an issue.
5. Review diagnostic output for private information before sharing it.

## Reporting Issues

When reporting a reproducible issue, include:

- A2iD version.
- Firefox and Tampermonkey versions.
- Android or desktop environment.
- Affected Apple Music page type.
- Steps to reproduce.
- Relevant diagnostic output after checking it for private information.

[Open a GitHub issue](https://github.com/afijulL/A2iD-Quality-Inspector/issues).

## Repository Structure

| Path | Purpose |
|---|---|
| `A2iD-Quality.Inspector.v2.9.16.js` | Current userscript |
| [`v2.9.15`](archive/v2.9.15/A2iD-Quality.Inspector.v2.9.15.js) | Previous version |
| `CHANGELOG.md` | Version history |
| `docs/` | Project documentation |
| `.github/` | Repository workflows |

## Maintainer

**A2iD**

- GitHub: [afijulL](https://github.com/afijulL)
- Telegram: [theA2iD](https://t.me/theA2iD)
- Email: [a2id.code@gmail.com](mailto:a2id.code@gmail.com)

## Disclaimer

A2iD Quality Inspector is an independent, unofficial project. It is not affiliated with, endorsed by or sponsored by Apple Inc.

Apple and Apple Music are trademarks of Apple Inc.

---

**Think. Build. Improve. Repeat.**
