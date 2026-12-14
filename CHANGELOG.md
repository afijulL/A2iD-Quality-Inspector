# Changelog

## 2.9.15 — 2026-12-14

- Copy Specs uses Apple's catalog `audioVariants`/quality badges as an availability fallback when no exact ALAC bit-depth/sample-rate pair is verified.
- Hi-Res Lossless availability can produce `[24B-192kHz]`.
- Lossless-only availability can produce `[24B-48kHz]`.
- Verified exact stream measurements take priority over catalog availability.
- Mixed-tier playlists remain labeled as mixed and show the available maximum tier.
- Catalog fallback tags describe advertised maximum availability, not the exact stream currently delivered.
- No new playback, decryption, or network-probing feature is introduced in this version.
