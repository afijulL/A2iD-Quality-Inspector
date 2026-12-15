<p align="center">
  <img src="assets/a2id-readme-banner.png" alt="A2iD — Quality Inspector" width="100%">
</p>

<p align="center">
  <strong>Inspect Apple Music beyond playback.</strong><br>
  'Quality • Artwork • Lyrics • Metadata'
</p>

<p align="center">
  <a href="https://raw.githubusercontent.com/afijulL/A2iD-Quality-Inspector/main/A2iD-Quality.Inspector.v2.9.16.js">
    <img src="https://img.shields.io/badge/INSTALL-v2.9.16-19C7D8?style=for-the-badge&logo=tampermonkey&logoColor=white" alt="Install v2.9.16">
  </a>
  <img src="https://img.shields.io/badge/PLATFORM-Apple%20Music-6477E8?style=for-the-badge&logo=applemusic&logoColor=white" alt="Apple Music">
  <img src="https://img.shields.io/badge/BROWSER-Firefox-8B75E8?style=for-the-badge&logo=firefoxbrowser&logoColor=white" alt="Firefox">
  <img src="https://img.shields.io/badge/MANAGER-Tampermonkey-20232A?style=for-the-badge" alt="Tampermonkey">
</p>

<p align="center">
  <a href="https://github.com/afijulL/A2iD-Quality-Inspector">Repository</a>
  &nbsp;·&nbsp;
  <a href="https://t.me/theA2id">Telegram</a>
  &nbsp;·&nbsp;
  <a href="mailto:extraforuse@gmail.com">Contact</a>
</p>

---

## Overview

**A2iD Quality Inspector** is a Tampermonkey userscript for Apple Music on the web. It brings useful inspection and export tools into one compact interface, helping you explore catalog quality, artwork, lyrics, metadata, credits and regional availability.

Built with an Android Firefox-first focus, while also targeting Desktop Firefox.

| Project | Details |
|---|---|
| Version | `2.9.16` |
| Target | [music.apple.com](https://music.apple.com/) |
| Userscript manager | Tampermonkey |
| Main browsers | Firefox Android · Desktop Firefox |
| Maintainer | `A2iD` |

## Contents

- [Get Started](#get-started)
- [Features](#features)
  - [Quality Inspector](#1-quality-inspector)
  - [Artwork Inspector](#2-artwork-inspector)
  - [Lyrics Inspector](#3-lyrics-inspector)
  - [Metadata and Credits](#4-metadata--credits)
  - [Region Checker](#5-region-checker)
  - [Now Playing](#6-now-playing)
  - [Diagnostics and Cache](#7-diagnostics-and-cache)
- [Subscription Guide](#subscription-guide)
- [Compatibility](#compatibility)
- [Accuracy and Limitations](#accuracy-and-limitations)
- [Troubleshooting](#troubleshooting)
- [Reporting an Issue](#reporting-an-issue)
- [Project Files](#project-files)
- [Changelog](CHANGELOG.md)

---

## Get Started

<p align="center">
  <a href="https://raw.githubusercontent.com/afijulL/A2iD-Quality-Inspector/main/A2iD-Quality.Inspector.v2.9.16.js">
    <img src="https://img.shields.io/badge/GET_A2iD-v2.9.16-16BFD0?style=for-the-badge&logo=applemusic&logoColor=white" alt="Install A2iD">
  </a>
</p>

### Install with Tampermonkey

1. Install and enable **Tampermonkey** in a supported Firefox browser.
2. Open the [A2iD v2.9.16 userscript](https://raw.githubusercontent.com/afijulL/A2iD-Quality-Inspector/main/A2iD-Quality.Inspector.v2.9.16.js).
3. Follow Tampermonkey's installation prompt.
4. Open or reload [Apple Music](https://music.apple.com/).

If the installation prompt does not appear, use the manual method below.

### Manual installation

1. Open the [userscript source](A2iD-Quality.Inspector.v2.9.16.js).
2. Copy the complete source.
3. Open the Tampermonkey dashboard and create a new script.
4. Replace the editor contents with the copied source.
5. Save the script and reload Apple Music.

---

## Features

A2iD organizes its main tools into four tabs, with additional inspection and troubleshooting utilities.

### 1. Quality Inspector

Explore Apple Music's available quality information for albums, tracks and playlists.

**Quality categories**
- Hi-Res Lossless
- Lossless
- Dolby Atmos
- Dolby Audio
- AAC Stereo

**Technical information**
- Available audio codecs and variants.
- Sample rate, bit depth and channel information when verifiable.
- Bitrate or other stream information only when the relevant data is available.
- Video resolution where applicable.
- Catalog quality availability and maximum advertised tier.

**Track and playlist tools**
- Track-by-track quality breakdown.
- Playlist quality summaries.
- Filtering and pagination for large playlists.
- `Copy Specs` and `Copy List`.
- Now Playing indicator with an `Inspect` action.

**Exact stream inspection**

When the required Apple playback tokens and stream data are available, A2iD attempts to inspect playback-related HLS/ALAC information. Verified measurements take priority over catalog fallback information.

> **Accuracy note:** A catalog label describes Apple's advertised quality availability. It does not prove the exact audio stream currently being delivered.

### 2. Artwork Inspector

Inspect available artwork and retrieve supported image or motion assets.

- High-resolution static artwork options.
- Available artwork dimensions and formats.
- JPG and PNG assets where supplied.
- Square and tall animated artwork when Apple provides motion assets.
- Animated artwork MP4 support.
- Copy animated artwork `M3U8` URL.
- Processing for supported fragmented MP4 files to improve seeking and duration handling.

Artwork availability, resolution and motion assets depend on Apple's content responses.

### 3. Lyrics Inspector

View and export lyrics in the formats and structures Apple makes available.

- Plain lyrics.
- LRC and line-synchronized lyrics.
- TTML-based timed lyrics.
- Syllable-level timing when present in Apple's data.
- Translation and transliteration annotations when available.
- Lyrics preview and timing offset adjustment.
- Copy and download options.
- Batch export as ZIP.
- Romaji toggle when supported by the available data.
- Instrumental and no-lyrics detection.
- `Load Lyrics Anyway` option.
- Salt Player-oriented formatting.

Lyrics retrieval requires the relevant Apple subscriber access. Advanced timing, translations and transliterations depend on the data returned for each item.

### 4. Metadata & Credits

Inspect information associated with supported Apple Music content.

**Supported content**
- Songs and albums.
- Playlists.
- Music videos.
- Stations and radio episodes.

**Available information may include**
- Catalog identifiers and storefront.
- Track, album and artist information.
- Release date and record label.
- Track counts and duration.
- ISRC and UPC information where supplied.
- Credits and contributors where available.

**Export tools**
- `Copy Meta`
- TXT export
- JSON export
- All-in-one ZIP bundle

The fields available vary by content type and Apple's API response.

### 5. Region Checker

Check availability across **25 configured Apple Music storefronts**.

Possible results:
- `Available`
- `Unavailable`
- `Unknown`
- `Error`

The checker can examine a release or selected track and show regional quality information when Apple returns it. A summary can be copied for later reference.

Regional results depend on Apple's storefront responses. `Unknown` or `Error` does not automatically mean that content is unavailable.

### 6. Now Playing

A compact Now Playing indicator provides an Inspect action for the currently playing item when the required page information is available.

### 7. Diagnostics and Cache

Tampermonkey menu commands:

- `Clear A2iD Cache`
- `Copy A2iD Diagnostics`

The diagnostic report can include token availability states, Lyrics/Credits/Motion status and recent internal events. Review the report before sharing it; it may contain page or session-related information.

---

## Subscription Guide

The following indicators describe the expected access path. They are not a guarantee that Apple will return every item or field.

| Indicator | General requirement | Examples |
|---|---|---|
| 🟢 **No active subscription required** | Public/catalog information or available assets | Catalog quality labels, basic metadata, static artwork |
| 🔴 **Active Apple Music subscription required** | Subscriber playback access | Lyrics retrieval and subscriber-dependent playback inspection |
| 🟣 **Conditional / Apple-data dependent** | Depends on tokens, storefronts, endpoints or content | Regional checks, detailed credits, advanced lyrics data, motion artwork |

Some features may also require developer authentication or specific Apple session data.

---

## Compatibility

A2iD is designed with **Firefox on Android as the primary focus**, while also targeting **Desktop Firefox**.

| Component | Target |
|---|---|
| Website | `Apple Music Web` |
| Browser priority | `Firefox Android` |
| Additional target | `Desktop Firefox` |
| Userscript manager | `Tampermonkey` |

Actual behaviour can vary with browser and userscript-manager versions, device resources, Apple Music website changes, account access, storefront and available content.

The project does not claim that every feature has been live-tested on every device or account.

---

## Accuracy and Limitations

Please keep these points in mind when interpreting the results:

- A2iD is an inspection and information userscript, not a standalone music player.
- It does not decrypt protected Apple Music audio.
- It does not guarantee that every codec or media format can be played on every device.
- Catalog quality labels describe advertised availability, not necessarily the exact delivered stream.
- Exact bit-depth and sample-rate reporting requires verifiable playback stream information.
- Lyrics, translations, transliterations and detailed timing depend on Apple's supplied data and access.
- Animated artwork is available only when Apple supplies motion assets.
- Regional availability and credits depend on Apple's API responses and may be incomplete or unknown.

### v2.9.16 quality fallback

When an exact ALAC bit-depth/sample-rate pair cannot be verified, `Copy Specs` can use Apple's catalog `audioVariants` or quality badges as an availability fallback.

- Hi-Res Lossless availability can produce `[24B-192kHz]`.
- Lossless-only availability can produce `[24B-48kHz]`.
- Verified exact stream measurements take priority over catalog fallback information.
- Mixed-tier playlists remain identified as mixed and show the available maximum tier.

These fallback values represent catalog availability; they are not measurements of the exact stream being delivered.

---

## Troubleshooting

1. Confirm that Tampermonkey is enabled for `music.apple.com`.
2. Reload Apple Music after installing or updating the userscript.
3. If a feature shows no data, check whether Apple provides that data for the selected content and whether the required account access is available.
4. Use Tampermonkey's `Copy A2iD Diagnostics` command when investigating an issue.
5. Review diagnostic output for private information before sharing it.

## Reporting an Issue

When reporting a reproducible problem, include:

- A2iD version.
- Firefox and Tampermonkey versions.
- Android or desktop environment.
- The affected Apple Music page type.
- Steps to reproduce the issue.
- Relevant diagnostic output after checking it for private information.

Use the project channels below to get in touch.

---

## Project Files

| File | Purpose |
|---|---|
| `A2iD-Quality.Inspector.v2.9.16.js` | Main userscript |
| `CHANGELOG.md` | Version history |
| `docs/BRANDING-ASSETS.md` | Branding asset notes |
| `docs/REPOSITORY-SETUP.md` | Repository setup notes for maintainers |
| `.github/workflows/validate-userscript.yml` | Basic JavaScript syntax check on GitHub |
| `assets/a2id-readme-banner.png` | README banner |
| `assets/a2id-avatar.png` | Square A2iD avatar |

## Maintainer

**A2iD**

- [GitHub Repository](https://github.com/afijulL/A2iD-Quality-Inspector) ✨
- [Telegram](https://t.me/theA2id)
- [Email](mailto:a2id.code@gmail.com)

---

<p align="center">
  <strong>A2iD Quality Inspector</strong><br>
  <sub>Quality • Artwork • Lyrics • Metadata</sub>
</p>

<p align="center">
  <sub>Apple Music and Apple are trademarks of Apple Inc. A2iD is an independent project and is not affiliated with, endorsed by, or sponsored by Apple Inc.</sub>
</p>

---

**License:** No open-source license is currently included. Unless a license is added by the maintainer, normal copyright applies. Viewing the source does not grant permission to redistribute or modify it.
