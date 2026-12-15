<div align="center">

<a id="readme"></a>
<a href="#readme">
  <img src="https://upload.wikimedia.org/wikipedia/commons/0/0f/Apple_Music_Logo_%282026%29.svg" width="220" alt="Apple Music">
</a>

<h1>AM-A2iD</h1>

<p><em>Inspect beyond Apple Music Playback.</em></p>

<p>
  <a href="#version-history">
    <img src="https://img.shields.io/badge/Latest-2.9.16-8B1E3F?style=for-the-badge" alt="Latest version 2.9.16">
  </a>
  <a href="https://music.apple.com/" title="Apple Music">
    <img src="https://img.shields.io/badge/Apple_Music-FA243C?style=for-the-badge&logo=applemusic&logoColor=white" alt="Apple Music">
  </a>
  <a href="https://t.me/theA2iD" title="Telegram">
    <img src="https://img.shields.io/badge/Telegram-26A5E4?style=for-the-badge&logo=telegram&logoColor=white" alt="Telegram">
  </a>
  <a href="https://github.com/afijulL" title="GitHub">
    <img src="https://img.shields.io/badge/GitHub-181717?style=for-the-badge&logo=github&logoColor=white" alt="GitHub">
  </a>
</p>

</div>
AM-A2iD Inspector is a Tampermonkey userscript that helps explore technical information available through Apple Music Web.

- It brings music quality inspection, artwork information, lyrics tools, metadata, credits and regional availability checks into one interface.

- The project is designed with Firefox for Android as its primary browser target, while also supporting Desktop Firefox.

> AM-A2iD is an inspection tool, not a standalone music player or an audio decryption utility.

## Contents

- [🎡 Overview](#overview)
- [✨ Features](#features)
  - [🎑 Quality Inspector](#quality-inspector)
  - [🫧 Artwork Inspector](#artwork-inspector)
  - [☁️ Lyrics Inspector](#lyrics-inspector)
  - [🍡 Metadata and Credits](#metadata-and-credits)
  - [🧧 Region Checker](#region-checker)
  - [🗺️ Supported Regions](#supported-regions)
  - [💽 Now Playing](#now-playing)
  - [✨ Interface & Theme](#theme)
  - [🔬 Diagnostics and Cache](#diagnostics-and-cache)
- [📋 Requirements](#requirements)
- [📦 Installation](#installation)
- [🪀 How to Use](#how-to-use)
- [🐾 Understanding Quality Information](#understanding-quality-information)
- [💎 Subscription and Data Access](#subscription-and-data-access)
- [📱 Compatibility](#compatibility)
- [🎲 Limitations](#limitations)
- [🛠️ Troubleshooting](#troubleshooting)
- [🧶 Reporting Issues](#reporting-issues)
- [🍫 Version History](#version-history)
- [🎍 Repository Structure](#repository-structure)
- [🧬 Maintainer](#maintainer)
- [📝 Disclaimer](#disclaimer)

<a id="overview"></a>
## 🎡 Overview

| Information | Details |
|---|---|
| Project | `AM-A2iD` |
| Current version | `2.9.16` |
| Platform | Apple Music Web |
| Userscript manager | `Tampermonkey` |
| Primary browser | Firefox for Android |
| Additional browser | Desktop Firefox |
| Project type | Browser userscript |
| Interface language | `English` |

<a id="features"></a>
## ✨ Features

<a id="quality-inspector"></a>
### 🎑 Quality Inspector

Explore the audio quality information available for Apple Music tracks and playlists.

- Hi-Res Lossless and Lossless classification.
- Dolby Atmos and Dolby Audio identification.
- AAC Stereo classification.
- Available codecs, audio variants, sample rates, bit depths and channel information when verifiable.
- Track-level and playlist-level quality breakdowns.
- Filtering and pagination for large playlists.
- Copy Specs for formatted quality information.
- Copy List for playlist information.
- HLS/ALAC stream inspection when the required playback data is available.

<a id="artwork-inspector"></a>
### 🫧 Artwork Inspector

Inspect artwork information and available media assets.

- High-resolution static artwork.
- Artwork dimensions and available image formats.
- Square and tall animated artwork when supplied by Apple.
- Animated artwork MP4 support.
- M3U8 URL copying.
- Supported fragmented MP4 processing.

  **Note:**  If you're on Termux/FFmpeg on Android and want even faster native downloads, you can also tap the .M3U8 button and run:
  
```Bash
ffmpeg -i "PASTE_M3U8_URL" -c copy Square_Animated.mp4
```
- Your File Will be Saved as 'Square_Animated.mp4'.

> Animated artwork and media processing depend on the assets and data provided by Apple.

<a id="lyrics-inspector"></a>
### ☁️ Lyrics Inspector

Work with different lyrics formats and their available timing information.

- Plain lyrics.
- LRC lyrics.
- TTML lyrics.
- Line-level and syllable-level timing when available.
- Translation and transliteration annotations.
- Romaji support.
- Lyrics timing offset adjustment.
- Copy and download options.
- ZIP export.
- Instrumental and no-lyrics detection.
- Salt Player-oriented formatting.

> The availability and completeness of lyrics depend on the content supplied by Apple.

<a id="metadata-and-credits"></a>
### 🍡 Metadata and Credits

Inspect catalog information associated with supported Apple Music content.

- Songs and albums.
- Playlists.
- Music videos.
- Stations and radio episodes.
- Catalog identifiers and storefront information.
- Release dates and record labels.
- Track details, ISRC and UPC when supplied.
- Credits and contributors.
- TXT, JSON and ZIP exports.

<a id="region-checker"></a>
### 🧧 Region Checker

Check content availability across **25 configured Apple Music storefronts**.

**The checker can report:**

- Available
- Unavailable
- Unknown
- Error

> Regional quality information is also displayed when returned by Apple.

<a id="supported-regions"></a>
### 🗺️ Supported Storefronts

AM-A2iD Region Checker currently supports **25 Apple Music storefronts**:

| # | Storefront | Code |
|---:|---|:---:|
| 01 | 🇦🇪 UAE | `AE` |
| 02 | 🇦🇺 Australia | `AU` |
| 03 | 🇧🇷 Brazil | `BR` |
| 04 | 🇨🇦 Canada | `CA` |
| 05 | 🇨🇳 China | `CN` |
| 06 | 🇫🇷 France | `FR` |
| 07 | 🇩🇪 Germany | `DE` |
| 08 | 🇭🇰 Hong Kong | `HK` |
| 09 | 🇮🇳 India | `IN` |
| 10 | 🇮🇩 Indonesia | `ID` |
| 11 | 🇮🇹 Italy | `IT` |
| 12 | 🇯🇵 Japan | `JP` |
| 13 | 🇲🇽 Mexico | `MX` |
| 14 | 🇳🇿 New Zealand | `NZ` |
| 15 | 🇵🇭 Philippines | `PH` |
| 16 | 🇷🇺 Russia | `RU` |
| 17 | 🇸🇦 Saudi Arabia | `SA` |
| 18 | 🇸🇬 Singapore | `SG` |
| 19 | 🇰🇷 South Korea | `KR` |
| 20 | 🇪🇸 Spain | `ES` |
| 21 | 🇹🇼 Taiwan | `TW` |
| 22 | 🇹🇭 Thailand | `TH` |
| 23 | 🇹🇷 Turkey | `TR` |
| 24 | 🇬🇧 United Kingdom | `GB` |
| 25 | 🇺🇸 United States | `US` |

> Storefront availability is checked through Apple's catalog API.

<a id="now-playing"></a>
### 💽 Now Playing

A compact Now Playing indicator helps identify the current Apple Music item.

- It includes an Inspect action for the current item when the necessary page information is available.

<a id="theme"></a>
## ✨ Interface & Theme

AM-A2iD features a compact, iOS-inspired interface built around Apple's visual language. Its vibrant styling, clean layouts and focused controls aim to provide a familiar, modern inspection experience without unnecessary visual clutter.

Designed with lightweight performance in mind, the interface prioritizes readability, efficient navigation and usability across Firefox for Android and Desktop.

### 🌓 Appearance Modes

| Mode | Description |
|---|---|
| 🌙 Dark Mode | Dark surfaces with vibrant accents for comfortable viewing in low-light environments. |
| ☀️ Light Mode | Light surfaces with clear contrast for a bright, clean appearance. |

> AM-A2iD supports both appearance modes to suit different viewing preferences.

<a id="diagnostics-and-cache"></a>
### 🔬 Diagnostics and Cache

Built-in tools help with troubleshooting and collecting technical information.

**Available Tampermonkey menu commands:**

- `Clear A2iD Cache`
- `Copy A2iD Diagnostics`

> Always review diagnostic output for private information before sharing it.

<a id="requirements"></a>
## 📋 Requirements

Before installing AM-A2iD, you need:

1. A supported Firefox browser.
2. Tampermonkey installed and enabled.
3. Access to Apple Music Web.
4. An internet connection.

> Some features also depend on Apple's account access, session information and the availability of specific catalog or playback data.

<a id="installation"></a>
## 📦 Installation

### Method 1 — Direct installation

1. Install and enable [Tampermonkey](https://www.tampermonkey.net/) in Firefox.
2. Open the current A2iD userscript:

   **[Install AM-A2iD Inspector v2.9.16](https://raw.githubusercontent.com/afijulL/AM-A2iD/main/AM-A2iD-Script.v2.9.16.js)**

3. Follow the userscript installation prompt.
4. Open or reload [Apple Music](https://music.apple.com/).
5. Confirm that Tampermonkey is enabled for the website.

### Method 2 — Manual installation

1. Open the [v2.9.16 userscript source](AM-A2iD-Script.v2.9.16.js).
2. Copy the complete source.
3. Open the Tampermonkey dashboard.
4. Create a new userscript.
5. Replace the editor contents with the copied source.
6. Save the script.
7. Reload Apple Music.

<a id="how-to-use"></a>
## 🪀 How to Use

After installation:

1. Open Apple Music Web in Firefox.
2. Navigate to a supported song, album, playlist or other supported content page.
3. Allow the page and its available information to load.
4. Open the A2iD interface.
5. Select the inspection section you need.
6. Use the available copy, download, export or inspection actions.

> The information shown depends on the content type and data Apple makes available to the page.

### Available inspection areas

| Section | Main purpose |
|---|---|
| Quality | Audio quality and available stream information |
| Artwork | Static and animated artwork information |
| Lyrics | Lyrics formats, timing and exports |
| Metadata | Catalog information and identifiers |
| Credits | Contributors and credit information |
| Region Checker | Storefront availability |
| Now Playing | Current item inspection |
| Diagnostics | Troubleshooting and cache tools |

<a id="understanding-quality-information"></a>
## 🐾 Understanding Quality Information

AM-A2iD distinguishes between verified playback information and catalog-level quality availability.

### Verified information

When the required playback information is available, A2iD can report exact ALAC bit-depth and sample-rate pairs.

- Verified stream information takes priority over catalog fallback information.

### Catalog fallback

When an exact ALAC bit-depth/sample-rate pair cannot be verified, Copy Specs can use Apple's catalog `audioVariants` or quality badges as an availability fallback.

Introduced in v2.9.15 and retained in v2.9.16:

| Catalog availability | Fallback label |
|---|---|
| Hi-Res Lossless | `[24B-192kHz]` |
| Lossless-only | `[24B-48kHz]` |

- These values describe catalog availability. They must not be interpreted as measurements of the exact delivered stream.

- For playlists containing multiple quality tiers, mixed-tier information is retained and the available maximum tier is shown.

<a id="subscription-and-data-access"></a>
## 💎 Subscription and Data Access

Feature availability depends on Apple's account access, session data, storefront and content responses.

- Public catalog information and available assets may be accessible without an active subscription.
- Lyrics retrieval and subscriber-dependent playback inspection require the relevant access.
- Regional checks, detailed credits and advanced media information depend on Apple's returned data.

> These are general access expectations, not guarantees that every item or field will be available.

<a id="compatibility"></a>
## 📱 Compatibility

| Environment | Priority |
|---|---|
| Firefox for Android | `Primary` |
| Desktop Firefox | `Additional` |
| Tampermonkey | `Required` |

**Behaviour may vary depending on:**

- Browser and userscript manager versions.
- Device resources.
- Apple Music website changes.
- Account and subscription access.
- Storefront and content availability.

<a id="limitations"></a>
## 🎲 Limitations

- AM-A2iD is an inspection userscript, not a standalone music player.
- It does not decrypt protected Apple Music audio.
- It does not guarantee playback compatibility for every codec or media format.
- Catalog quality labels do not necessarily represent the exact delivered stream.
- Exact bit-depth and sample-rate reporting requires verifiable playback information.
- Lyrics, translations, transliterations and timing depend on Apple's supplied data.
- Animated artwork depends on Apple's available motion assets.
- Regional availability and credits may be incomplete or unknown.
- Features may change or stop working if Apple changes its website or data responses.

<a id="troubleshooting"></a>
## 🛠️ Troubleshooting

| Problem | What to check |
|---|---|
| A2iD - Button does not appear | Confirm Tampermonkey is enabled for Apple Music. |
| Information is missing | Check whether Apple supplies the required data. |
| Quality information is incomplete | Check playback availability and whether exact stream information can be verified. |
| Lyrics are unavailable | Check content availability and account access. |
| Artwork is not animated | Confirm Apple supplies motion artwork for that item. |
| A feature stops working | Reload Apple Music and check for website changes. |

When investigating a problem:

1. Confirm that AM-A2iD Script is enabled.
2. Reload Apple Music.
3. Check whether the issue affects one item or multiple items.
4. Use **Copy A2iD Diagnostics** if needed.
5. Review diagnostic output for private information before sharing it.

<a id="reporting-issues"></a>
## 🧶 Reporting Issues

**If you encounter a reproducible bug, please provide:**

- A2iD version.
- Firefox version.
- Tampermonkey version.
- Android or desktop environment.
- Affected Apple Music page or content type.
- Steps to reproduce the issue.
- Relevant diagnostic output after checking it for private information.

**- [Open an issue](https://github.com/afijulL/AM-A2iD/issues)**

> Clear reproduction steps and relevant diagnostic information make problems easier to investigate.

<a id="version-history"></a>
## 🍫 Version History

| Version | Description |
|---|---|
| `2.9.16` | Current release. Fixes playlist merge selection, adds Region Checker request timeouts, restricts intercepted HLS manifest parsing to HTTPS Apple media/CDN hosts, and corrects the diagnostics version. |
| `2.9.15` | Introduced catalog quality availability fallback for Copy Specs. Retained for reference and rollback. |

For detailed release changes, see the **[CHANGELOG](CHANGELOG.md)**.

<a id="repository-structure"></a>
## 🎍 Repository Structure

```text
AM-A2iD/
│
├── AM-A2iD-Script.v2.9.16.js
├── README.md
├── CHANGELOG.md
│
├── archive/
│   └── v2.9.15/
│       └── AM-A2iD-Script.v2.9.15.js
│
├── docs/
│   ├── BRANDING-ASSETS.md
│   └── REPOSITORY-SETUP.md
│
└── .github/
```
- The root directory contains the current userscript. Previous versions are retained in the archive.

<a id="maintainer"></a>
## 🧬 Maintainer

**A2iD**

- Feedback and fresh perspectives are always appreciated.
- Got an idea? Drop it in—we're all ears.

**[Telegram](https://t.me/theA2iD) 💤 | [GitHub](https://github.com/afijulL) 🎑 | [Email](mailto:a2id.code@gmail.com)** 🫧

> For questions, bug reports and project-related discussions, use the contact links above.

<a id="license"></a>
## 📜 License

- No licence has been assigned to this repository. Unless a licence is added, the project remains protected by applicable copyright laws, and reuse, redistribution or modification is not automatically permitted.

<a id="disclaimer"></a>
## 📝 Disclaimer

- AM-A2iD is an independent, unofficial project and is not affiliated with, endorsed by or sponsored by Apple Inc. Apple and Apple Music are trademarks of Apple Inc.
