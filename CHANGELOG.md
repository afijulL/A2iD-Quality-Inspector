# Changelog

## 2.9.16 — 2026-12-15

- Fixed playlist merge selection so the quality breakdown follows the selected track list after pagination/record merges.
- Added a 12-second timeout to each Region Checker request while preserving four-request concurrency and existing result statuses.
- Restricted intercepted HLS manifest parsing to HTTPS Apple media/CDN hostnames.
- Corrected the diagnostics report version to 2.9.16.
- No changes to quality classification, Copy Specs output, lyrics, artwork downloads, or playback inspection.

## 2.9.15 — 2026-12-14

- Copy Specs uses Apple's catalog `audioVariants`/quality badges as an availability fallback when no exact ALAC bit-depth/sample-rate pair is verified.
- Hi-Res Lossless availability can produce `[24B-192kHz]`.
- Lossless-only availability can produce `[24B-48kHz]`.
- Verified exact stream measurements take priority over catalog availability.
- Mixed-tier playlists remain labeled as mixed and show the available maximum tier.
- Catalog fallback tags describe advertised maximum availability, not the exact stream currently delivered.
- No new playback, decryption, or network-probing feature is introduced in this version.
