# A2iD Quality Inspector — Repository Notes

## Project

- Repository: `A2iD-Quality-Inspector`
- Maintainer: `A2iD`
- Current documented userscript: `v2.9.16`
- Primary browser target: Firefox for Android
- Additional target: Desktop Firefox
- Userscript manager: Tampermonkey

## Repository structure

- `README.md` — project overview, features, installation, compatibility, and limitations.
- `A2iD-Quality.Inspector.v2.9.16.js` — current userscript.
- `A2iD-Quality.Inspector.v2.9.15.js` — previous version retained for reference/rollback.
- `CHANGELOG.md` — version history.
- `docs/BRANDING-ASSETS.md` — branding asset notes.
- `assets/` — A2iD branding assets.
- `.github/workflows/` — automated JavaScript syntax validation.
- `.gitignore` — generated-file exclusions.

## Installation source

Current raw userscript URL:

https://raw.githubusercontent.com/afijulL/A2iD-Quality-Inspector/main/A2iD-Quality.Inspector.v2.9.16.js

The userscript does not currently declare `@updateURL` or `@downloadURL` metadata. Do not advertise automatic update detection unless an update mechanism is separately implemented and tested.

## Maintainer contact

- GitHub: https://github.com/afijulL
- Telegram: https://t.me/theA2iD
- Email: a2id.code@gmail.com

## Publishing checklist

1. Verify the intended version and userscript file.
2. Run `node --check` against the userscript.
3. Run `git diff --check`.
4. Review the staged file list before committing.
5. Confirm the README version, install URL, and changelog agree.
6. Keep the previous stable userscript available for rollback.

No licence file is included. Do not imply that the project grants general reuse or redistribution permissions.
