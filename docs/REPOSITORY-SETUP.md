# Repository Setup

Repository: `A2iD-Quality-Inspector`

## Root structure

- `README.md` — project overview, installation, features and limitations.
- `A2iD-Quality.Inspector.v2.9.16.js` — current userscript.
- `CHANGELOG.md` — version history.
- `archive/v2.9.15/` — previous userscript version.
- `docs/` — project documentation.
- `.github/workflows/` — automated JavaScript syntax validation.
- `.gitignore` — generated-file exclusions.

## Current installation URL

https://raw.githubusercontent.com/afijulL/A2iD-Quality-Inspector/main/A2iD-Quality.Inspector.v2.9.16.js

## Version archive

Previous versions are retained under `archive/` for reference and rollback. The root directory should contain the current release only.

## Update mechanism

The userscript does not currently declare `@updateURL` or `@downloadURL`. Do not advertise automatic update detection unless an update mechanism is separately implemented and tested.

No licence file is included in this repository.
