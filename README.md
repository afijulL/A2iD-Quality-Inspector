# A2iD Quality Inspector v2.9.15 🌺

A Tampermonkey userscript for Apple Music on the web. It adds tools for inspecting catalog quality information, artwork, lyrics, metadata, credits, regional availability, and playlist tracks.

> **Version:** 2.9.15  
> **Target site:** <https://music.apple.com/>  
> **Userscript manager:** Tampermonkey  
> **Source file:** [`A2iD_Quality_Inspector.user.js`](./A2iD_Quality_Inspector.user.js)

## Features

| Area | What it provides |
|---|---|
| Quality Inspector | Apple catalog quality labels, track quality summaries, codec/spec information where available, playlist inspection, filtering and pagination, Copy Specs and Copy List |
| Exact stream inspection | Attempts to verify HLS/ALAC stream details when the required Apple playback tokens and stream data are available |
| Artwork | High-resolution static artwork options and animated artwork MP4 support when Apple supplies motion assets |
| Lyrics | Lyrics retrieval and export options, including timed formats and transliteration/translation data when Apple provides them; Salt Player-oriented formatting |
| Metadata & credits | Track/release metadata, contributor information where available, TXT/JSON export and an all-in-one ZIP bundle |
| Region Checker | Availability checks across 25 configured storefronts, subject to Apple's responses |
| Now Playing | A compact Now Playing indicator with an Inspect action |
| Diagnostics | Tampermonkey menu commands for clearing A2iD cache and copying diagnostics |

## Subscription indicators used in A2iD documentation

- <span style="color:#30D158">•••</span> **No active Apple Music subscription required** — feature uses publicly available/catalog information or assets.
- <span style="color:#FF2D55">•••</span> **Active Apple Music subscription required** — feature needs subscriber playback access/tokens.
- <span style="color:#BF5AF2">•••</span> **Conditional / Apple-data dependent** — availability varies with Apple's API responses, storefront data, or the content supplied for a track.

These labels describe the expected access path, not a guarantee that Apple will return data for every item.

## Installation

### Option A — Install from the GitHub Raw file

Open the raw userscript file:

`https://raw.githubusercontent.com/afijulL/A2iD-Quality-Inspector/main/A2iD_Quality_Inspector.user.js`

If Tampermonkey does not show its installation screen automatically, use Option B.

### Option B — Add it manually

1. Install and enable Tampermonkey in a supported Firefox browser.
2. Open the userscript file from this repository: `A2iD_Quality_Inspector.user.js`.
3. Copy the complete file contents.
4. Open the Tampermonkey dashboard and create a new script.
5. Replace the editor contents with the copied script and save.
6. Open or reload <https://music.apple.com/>.

## Compatibility and requirements

- **Firefox Android:** intended target; test on your device and current Firefox/Tampermonkey versions.
- **Desktop Firefox:** intended target; test with the current browser and Tampermonkey versions.
- **Userscript manager:** Tampermonkey is the documented manager for this package.
- **Apple Music account:** basic catalog information may be available without an active subscription. Subscriber-only playback inspection and lyrics retrieval require the relevant Apple subscriber access.

The script's target browsers are declared in its metadata, but this repository does not claim that every feature has been live-tested on every device, browser version, account, or storefront.

## Important accuracy notes and limitations

- A catalog quality badge or fallback tier describes Apple's advertised availability. It is **not proof of the exact audio stream currently being delivered**.
- Exact stream bit-depth/sample-rate reporting is shown only when the script can verify the required stream information. It may be unavailable even when catalog quality information exists.
- Lyrics, transliteration, translations, and syllable-level timing depend on what Apple supplies for the selected content.
- Animated artwork is available only for releases/tracks for which Apple supplies motion artwork assets.
- Regional availability and credits depend on Apple's API responses and may be incomplete or unknown.
- A2iD is an inspection and metadata userscript. It is **not** a standalone music player, universal codec playback engine, or audio decryption tool.
- It does not decrypt protected audio or infer exact stream properties from encrypted sample entries.

## v2.9.15 notes

- Copy Specs can use Apple's catalog `audioVariants`/quality badges as an availability fallback when no exact ALAC bit-depth/sample-rate pair is verified.
- Hi-Res Lossless catalog availability can be represented as `[24B-192kHz]`.
- Lossless-only catalog availability can be represented as `[24B-48kHz]`.
- Verified exact stream measurements take priority over the catalog fallback.
- Mixed-tier playlists remain identified as mixed and show the available maximum tier.
- Catalog fallback labels represent advertised maximum availability, not a measurement of the exact stream being delivered.

## Troubleshooting

1. Confirm Tampermonkey is enabled for `music.apple.com`.
2. Reload the Apple Music page after installing or updating the script.
3. If a feature has no data, check whether Apple provides that data for the selected item and whether your account has the required access.
4. Use Tampermonkey's **Copy A2iD Diagnostics** menu command when reporting a problem. Review the copied report before sharing it; do not post private account information.

## Reporting issues

When reporting a bug, include the A2iD version, Firefox version, Android/desktop environment, the affected Apple Music page type, and the relevant diagnostic output after checking it for private information.

## Project status

This repository packages the v2.9.15 source. Browser/device integration testing with real Apple Music accounts and content is still necessary. Please report reproducible issues rather than assuming every Apple endpoint behaves identically.

## Author

• A2iD 🌺 — 🤍 [Telegram](https://t.me/theA2iD) | 🤍 [Gmail](mailto:extraforusetemp@gmail.com)

---

**License:** No open-source licence is included yet. Unless the author adds a licence, normal copyright applies; viewing the source does not grant permission to redistribute or modify it.
