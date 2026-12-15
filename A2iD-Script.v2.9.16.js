// ==UserScript==
// @name         Apple Music A2iD Quality Inspector
// @namespace    https://music.apple.com/
// @version      2.9.16
// @description  Low-RAM iOS-vibrancy Apple Music Web A2iD inspector for Firefox Android & Desktop. Features trait-accurate Quality & verified HLS bit-depth/sample-rate reporting, 100+ track playlist pagination, clean Salt Player lyrics with <transliterations> & three-tier star indicators, 25-region API availability & regional quality comparison, multi-track credits, max-resolution Artwork, seekable Animated Artwork .MP4, live Now Playing chip, and All-in-One Bundle .ZIP.
// @author       A2iD (With - Gemini & GPT)
// @match        https://music.apple.com/*
// @connect      amp-api.music.apple.com
// @connect      play.music.apple.com
// @connect      *.mzstatic.com
// @connect      mzstatic.com
// @connect      apple.com
// @connect      aaplimg.com
// @noframes
// @run-at       document-start
// @grant        unsafeWindow
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// ==/UserScript==

(function () {
  'use strict';

  const pageWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

  // True only after the UI module below has been created (avoids "used before defined" crashes).
  let uiReady = false;

  // Safe URL extractor that works across Firefox XrayWrapper realms (avoids cross-realm instanceof URL).
  function extractUrlString(input) {
    if (!input) return '';
    if (typeof input === 'string') return input;
    try {
      if (typeof input.href === 'string') return input.href;
      if (typeof input.url === 'string') return input.url;
    } catch (_) {}
    return '';
  }

  // fetch() that falls back to the userscript manager's own downloader if the browser blocks the request.
  function crossFetch(url, opts = {}) {
    return fetch(url, opts).catch((err) => {
      if (err && err.name === 'AbortError') throw err;
      if (typeof GM_xmlhttpRequest !== 'function') throw err;
      return new Promise((resolve, reject) => {
        let req = null;
        let settled = false;
        const cleanupAbortListener = () => {
          if (opts.signal) {
            try { opts.signal.removeEventListener('abort', onAbort); } catch (_) {}
          }
        };
        const finishResolve = (val) => {
          if (!settled) { settled = true; cleanupAbortListener(); resolve(val); }
        };
        const finishReject = (e) => {
          if (!settled) { settled = true; cleanupAbortListener(); reject(e); }
        };
        const onAbort = () => {
          try { if (req && typeof req.abort === 'function') req.abort(); } catch (_) {}
          finishReject(new DOMException('Aborted', 'AbortError'));
        };
        if (opts.signal) {
          if (opts.signal.aborted) { onAbort(); return; }
          opts.signal.addEventListener('abort', onAbort, { once: true });
        }
        try {
          req = GM_xmlhttpRequest({
            method: 'GET',
            url,
            responseType: 'arraybuffer',
            anonymous: true,
            timeout: 60000,
            onload: (r) => {
              const status = (r.status >= 200 && r.status <= 599) ? r.status : 502;
              const hdrs = {};
              const m = /content-length:\s*(\d+)/i.exec(r.responseHeaders || '');
              if (m) hdrs['content-length'] = m[1];
              finishResolve(new Response(status === 204 || status === 304 ? null : r.response, { status, headers: hdrs }));
            },
            onerror: () => finishReject(new TypeError('Network error')),
            ontimeout: () => finishReject(new TypeError('Timeout')),
            onabort: () => finishReject(new DOMException('Aborted', 'AbortError'))
          });
        } catch (_) {
          finishReject(err);
        }
      });
    });
  }

  /**
   * 0. DIAGNOSTICS & HEALTH TRACKER
   */
  const Diagnostics = (() => {
    const MAX_LOGS = 20;
    const logs = [];
    const status = {
      ssrFound: false,
      tokenFound: false,
      userTokenFound: false,
      lyricsOk: null,
      creditsOk: null,
      motionOk: null
    };

    function log(source, msg) {
      const time = new Date().toISOString().slice(11, 19);
      logs.push(`[${time}] ${source}: ${msg}`);
      if (logs.length > MAX_LOGS) logs.shift();
    }

    function getReport(record, storefront) {
      return [
        `A2iD Inspector v2.9.16 Diagnostics`,
        `URL: ${location.href}`,
        `Page Storefront: ${storefront || 'unknown'}`,
        `Active Entity: ${record ? `${record.title} (${record.type}:${record.id})` : 'None'}`,
        `Health -> SSR:${status.ssrFound ? 'OK' : 'NO'} | DevToken:${status.tokenFound ? 'OK' : 'NO'} | SubToken:${status.userTokenFound ? 'OK' : 'NO'} | Lyrics:${status.lyricsOk ?? 'N/A'} | Credits:${status.creditsOk ?? 'N/A'} | Motion:${status.motionOk ?? 'N/A'}`,
        `--- Recent Events ---`,
        ...(logs.length ? logs : ['No errors recorded.'])
      ].join('\n');
    }

    return { status, log, getReport };
  })();

  /**
   * 1. BOUNDED CACHE STORE (NON-DESTRUCTIVE MERGE + SEPARATE UI STATE)
   */
  const BoundedStore = (() => {
    const MAX_ITEMS = 40;
    const cache = new Map();
    const lyricsCache = new Map();
    const missingLyricsCache = new Set();
    const creditsCache = new Map();
    const uiDerivedMap = new Map();
    let activeId = null;

    function getUiState(id) {
      if (!id) return null;
      const key = String(id);
      if (!uiDerivedMap.has(key)) {
        uiDerivedMap.set(key, {
          regionResults: null,
          regionTargetLabel: 'Whole Release',
          resolvedMotionStreams: { square: null, tall: null },
          hlsMeasured: null
        });
        if (uiDerivedMap.size > MAX_ITEMS) {
          const oldest = uiDerivedMap.keys().next().value;
          uiDerivedMap.delete(oldest);
        }
      }
      return uiDerivedMap.get(key);
    }

    function mergeRecords(existing, incoming) {
      if (!existing) return incoming;
      const mergedBadges = new Map();
      existing.quality.badges.forEach((b) => mergedBadges.set(b.label, b));
      incoming.quality.badges.forEach((b) => mergedBadges.set(b.label, b));

      const mergedCodecs = Array.from(new Set([
        ...existing.quality.codecs,
        ...incoming.quality.codecs
      ]));

      const prevTrackById = new Map();
      existing.quality.tracks.forEach((pt) => {
        if (pt.id) prevTrackById.set(String(pt.id), pt);
        if (pt.catalogId) prevTrackById.set(String(pt.catalogId), pt);
      });

      const useIncomingTracks = incoming.quality.tracks.length >= existing.quality.tracks.length;
      const rawSelectedTracks = useIncomingTracks
        ? incoming.quality.tracks
        : existing.quality.tracks;

      const incomingTracks = rawSelectedTracks.map((t) => {
        const prev = prevTrackById.get(String(t.id)) || prevTrackById.get(String(t.catalogId));
        if (!prev) return t;
        const mergedHasLyrics = (t.hasLyrics === true || t.hasLyrics === false)
          ? t.hasLyrics
          : (prev.hasLyrics === true || prev.hasLyrics === false ? prev.hasLyrics : null);
        return {
          ...t,
          hasLyrics: mergedHasLyrics,
          hasTimeSyncedLyrics: Boolean(t.hasTimeSyncedLyrics || prev.hasTimeSyncedLyrics)
        };
      });

      const preserveMeasuredSpec = existing.quality.maxSpec && (existing.quality.maxSpec.includes('(Manifest max') || existing.quality.maxSpec.includes('(Measured'));
      const incomingHasTracksNext = incoming.metadata?.tracksNextUrl !== undefined;
      const incomingHasPaginationState = incoming.metadata?.tracksPaginationState !== undefined;

      const keepMeta = (k, bad) => {
        const v = incoming.metadata?.[k];
        return (v === undefined || v === null || v === '' || v === bad) ? existing.metadata?.[k] : v;
      };

      const mergedNextUrl = incomingHasTracksNext
        ? incoming.metadata.tracksNextUrl
        : (existing.metadata?.tracksNextUrl || '');
      const mergedPaginationState = incomingHasPaginationState
        ? incoming.metadata.tracksPaginationState
        : (existing.metadata?.tracksPaginationState || (mergedNextUrl ? 'loading' : 'complete'));
      const mergedPaginationNote = incoming.metadata?.tracksPaginationNote !== undefined
        ? incoming.metadata.tracksPaginationNote
        : (existing.metadata?.tracksPaginationNote || '');

      const mergedVerifiedFormats = [];
      const seenFormatKeys = new Set();
      const rawFormatList = [
        ...(Array.isArray(existing.quality.verifiedFormats) ? existing.quality.verifiedFormats : []),
        ...(Array.isArray(incoming.quality.verifiedFormats) ? incoming.quality.verifiedFormats : [])
      ];
      for (const fmt of rawFormatList) {
        if (!fmt || typeof fmt !== 'object') continue;
        const codecsNorm = Array.isArray(fmt.codecs)
          ? Array.from(new Set(fmt.codecs.filter((c) => typeof c === 'string' && c.trim()).map((c) => c.trim())))
          : (typeof fmt.codec === 'string' && fmt.codec.trim() ? [fmt.codec.trim()] : []);
        const bdNorm = Number.isInteger(fmt.bitDepth) && fmt.bitDepth > 0 ? fmt.bitDepth : null;
        const srNorm = Number.isFinite(fmt.sampleRateHz) && fmt.sampleRateHz > 0 ? Math.round(fmt.sampleRateHz) : null;
        const vrNorm = typeof fmt.videoRes === 'string' && fmt.videoRes.trim() ? fmt.videoRes.trim() : null;
        const fmtKey = `${codecsNorm.join(',')}|${bdNorm ?? ''}|${srNorm ?? ''}|${vrNorm ?? ''}`;
        if (seenFormatKeys.has(fmtKey)) continue;
        seenFormatKeys.add(fmtKey);
        const cleanEntry = {
          codecs: codecsNorm,
          bitDepth: bdNorm,
          sampleRateHz: srNorm
        };
        if (vrNorm) cleanEntry.videoRes = vrNorm;
        mergedVerifiedFormats.push(cleanEntry);
      }

      return {
        ...existing,
        ...incoming,
        title: incoming.title || existing.title,
        artist: incoming.artist || existing.artist,
        artists: (Array.isArray(incoming.artists) && incoming.artists.length > 0)
          ? incoming.artists
          : (Array.isArray(existing.artists) ? existing.artists : []),
        releaseYear: incoming.releaseYear || existing.releaseYear,
        quality: {
          ...existing.quality,
          ...incoming.quality,
          badges: Array.from(mergedBadges.values()),
          codecs: mergedCodecs,
          verifiedFormats: mergedVerifiedFormats,
          maxSpec: preserveMeasuredSpec ? existing.quality.maxSpec : incoming.quality.maxSpec,
          tracks: incomingTracks,
          breakdown: useIncomingTracks ? incoming.quality.breakdown : existing.quality.breakdown,
          hasMaster: Boolean(incoming.quality.hasMaster || existing.quality.hasMaster),
          videoRes: incoming.quality.videoRes || existing.quality.videoRes,
          channels: (existing.quality.channels && existing.quality.channels !== 'Stereo (2.0)' && incoming.quality.channels === 'Stereo (2.0)')
            ? existing.quality.channels
            : incoming.quality.channels
        },
        metadata: {
          ...existing.metadata,
          ...incoming.metadata,
          releaseDate: keepMeta('releaseDate', 'N/A'),
          recordLabel: keepMeta('recordLabel', 'N/A'),
          copyright: keepMeta('copyright', 'N/A'),
          totalDurationStr: keepMeta('totalDurationStr', 'N/A'),
          contentRating: keepMeta('contentRating', 'Not Explicit'),
          flagsText: keepMeta('flagsText', 'Standard Release'),
          genreNames: (incoming.metadata?.genreNames && incoming.metadata.genreNames.length)
            ? incoming.metadata.genreNames
            : (existing.metadata?.genreNames || []),
          upc: incoming.metadata.upc || existing.metadata.upc,
          isrc: incoming.metadata.isrc || existing.metadata.isrc,
          editorialNotes: incoming.metadata.editorialNotes || existing.metadata.editorialNotes,
          tracksNextUrl: mergedNextUrl,
          tracksPaginationState: mergedPaginationState,
          tracksPaginationNote: mergedPaginationNote
        },
        assets: {
          ...existing.assets,
          ...incoming.assets,
          artworkUrl: incoming.assets.artworkUrl || existing.assets.artworkUrl,
          motionSquareUrl: incoming.assets.motionSquareUrl || existing.assets.motionSquareUrl,
          motionTallUrl: incoming.assets.motionTallUrl || existing.assets.motionTallUrl
        }
      };
    }

    return {
      set(id, record) {
        if (!id || !record || !record.title) return;
        const key = String(id);
        const existing = cache.get(key);
        const merged = mergeRecords(existing, record);

        if (cache.has(key)) cache.delete(key);
        cache.set(key, merged);
        activeId = key;

        if (cache.size > MAX_ITEMS) {
          const oldestKey = cache.keys().next().value;
          cache.delete(oldestKey);
        }
        if (uiReady) {
          ShadowUI.render(merged);
        }
      },
      clearActive() {
        activeId = null;
        if (uiReady) {
          ShadowUI.resetToIdle();
        }
      },
      getActive() {
        return activeId ? cache.get(activeId) || null : null;
      },
      restore(id) {
        const k = String(id || '');
        if (!k || !cache.has(k)) return false;
        activeId = k;
        if (uiReady) {
          ShadowUI.render(cache.get(k));
        }
        return true;
      },
      getUiState,
      setLyrics(songId, lyricEntry) {
        if (!songId || !lyricEntry) return;
        const key = String(songId);
        missingLyricsCache.delete(key);
        const existing = lyricsCache.get(key);
        if (existing && existing.hasSyllable && !lyricEntry.hasSyllable) {
          return;
        }
        if (lyricsCache.has(key)) lyricsCache.delete(key);
        lyricsCache.set(key, lyricEntry);
        if (lyricsCache.size > 100) {
          const oldest = lyricsCache.keys().next().value;
          lyricsCache.delete(oldest);
        }
        if (uiReady) {
          ShadowUI.refreshIfLyricsTab();
        }
      },

      getLyrics(songId) {
        return songId ? lyricsCache.get(String(songId)) || null : null;
      },
      setMissingLyrics(songId) {
        if (!songId) return;
        const key = String(songId);
        if (lyricsCache.has(key)) return;
        if (missingLyricsCache.has(key)) missingLyricsCache.delete(key);
        missingLyricsCache.add(key);
        if (missingLyricsCache.size > 200) {
          const oldest = missingLyricsCache.keys().next().value;
          missingLyricsCache.delete(oldest);
        }
      },
      hasMissingLyrics(songId) {
        return songId ? missingLyricsCache.has(String(songId)) : false;
      },

      setCredits(entityId, creditsList) {
        if (!entityId || !Array.isArray(creditsList) || creditsList.length === 0) return;
        const key = String(entityId);
        if (creditsCache.has(key)) creditsCache.delete(key);
        creditsCache.set(key, creditsList);
        if (creditsCache.size > 25) {
          const oldest = creditsCache.keys().next().value;
          creditsCache.delete(oldest);
        }
      },
      getCredits(entityId) {
        return entityId ? creditsCache.get(String(entityId)) || null : null;
      },
      clearAll() {
        cache.clear();
        lyricsCache.clear();
        missingLyricsCache.clear();
        creditsCache.clear();
        uiDerivedMap.clear();
        activeId = null;
      }
    };
  })();

  /**
   * 1B. ZERO-DEPENDENCY STORE-ONLY ZIP BUILDER (DOS TIMESTAMPS + DUPLICATE NAME GUARD)
   */
  const MiniZip = (() => {
    const crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      crcTable[i] = c >>> 0;
    }

    function crc32(bytes) {
      let crc = 0xFFFFFFFF;
      for (let i = 0; i < bytes.length; i++) {
        crc = crcTable[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
      }
      return (crc ^ 0xFFFFFFFF) >>> 0;
    }

    function getDosDateTime() {
      const now = new Date();
      const year = Math.max(1980, now.getFullYear());
      const dosDate = ((year - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
      const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
      return { dosDate, dosTime };
    }

    function dedupeFilename(rawName, usedNames) {
      if (!usedNames.has(rawName)) {
        usedNames.add(rawName);
        return rawName;
      }
      const dotIdx = rawName.lastIndexOf('.');
      const base = dotIdx > 0 ? rawName.slice(0, dotIdx) : rawName;
      const ext = dotIdx > 0 ? rawName.slice(dotIdx) : '';
      let counter = 2;
      let candidate = `${base} (${counter})${ext}`;
      while (usedNames.has(candidate)) {
        counter++;
        candidate = `${base} (${counter})${ext}`;
      }
      usedNames.add(candidate);
      return candidate;
    }

    function buildZipBlob(files) {
      const MAX_ZIP32_ENTRIES = 0xFFFE;
      const MAX_ZIP32_NAME_LEN = 0xFFFF;
      const MAX_ZIP32_SIZE = 0xFFFFFFFE;
      const throwZip32Error = (msg) => {
        const err = new RangeError(msg);
        err.code = 'ZIP32_LIMIT';
        throw err;
      };

      if (!Array.isArray(files) || files.length > MAX_ZIP32_ENTRIES) {
        throwZip32Error(`ZIP32 entry count limit exceeded (${Array.isArray(files) ? files.length : 0} > ${MAX_ZIP32_ENTRIES})`);
      }

      const encoder = new TextEncoder();
      const localParts = [];
      const centralParts = [];
      const usedNames = new Set();
      const { dosDate, dosTime } = getDosDateTime();
      let offset = 0;

      for (const file of files) {
        const uniqueName = dedupeFilename(file.name, usedNames);
        const nameBytes = encoder.encode(uniqueName);
        if (nameBytes.length > MAX_ZIP32_NAME_LEN) {
          throwZip32Error(`ZIP32 filename length limit exceeded (${nameBytes.length} > ${MAX_ZIP32_NAME_LEN})`);
        }
        const dataBytes = typeof file.content === 'string'
          ? encoder.encode(file.content)
          : new Uint8Array(file.content);
        const size = dataBytes.length;
        if (size > MAX_ZIP32_SIZE || offset > MAX_ZIP32_SIZE) {
          throwZip32Error(`ZIP32 file or offset sentinel limit exceeded`);
        }
        const nextOffset = offset + 30 + nameBytes.length + size;
        if (nextOffset > MAX_ZIP32_SIZE) {
          throwZip32Error(`ZIP32 archive offset sentinel limit exceeded`);
        }
        const crc = crc32(dataBytes);

        const localHeader = new Uint8Array(30 + nameBytes.length);
        const lv = new DataView(localHeader.buffer);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true);
        lv.setUint16(6, 0x0800, true);
        lv.setUint16(8, 0, true);
        lv.setUint16(10, dosTime, true);
        lv.setUint16(12, dosDate, true);
        lv.setUint32(14, crc, true);
        lv.setUint32(18, size, true);
        lv.setUint32(22, size, true);
        lv.setUint16(26, nameBytes.length, true);
        lv.setUint16(28, 0, true);
        localHeader.set(nameBytes, 30);

        localParts.push(localHeader, dataBytes);

        const centralHeader = new Uint8Array(46 + nameBytes.length);
        const cv = new DataView(centralHeader.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, 20, true);
        cv.setUint16(6, 20, true);
        cv.setUint16(8, 0x0800, true);
        cv.setUint16(10, 0, true);
        cv.setUint16(12, dosTime, true);
        cv.setUint16(14, dosDate, true);
        cv.setUint32(16, crc, true);
        cv.setUint32(20, size, true);
        cv.setUint32(24, size, true);
        cv.setUint16(28, nameBytes.length, true);
        cv.setUint16(30, 0, true);
        cv.setUint16(32, 0, true);
        cv.setUint16(34, 0, true);
        cv.setUint16(36, 0, true);
        cv.setUint32(38, 0, true);
        cv.setUint32(42, offset, true);
        centralHeader.set(nameBytes, 46);

        centralParts.push(centralHeader);
        offset = nextOffset;
      }

      let centralSize = 0;
      for (const c of centralParts) {
        centralSize += c.length;
        if (centralSize > MAX_ZIP32_SIZE) throwZip32Error('ZIP32 central directory size limit exceeded');
      }
      if (offset > MAX_ZIP32_SIZE) {
        throwZip32Error('ZIP32 central directory offset limit exceeded');
      }

      const eocd = new Uint8Array(22);
      const ev = new DataView(eocd.buffer);
      ev.setUint32(0, 0x06054b50, true);
      ev.setUint16(4, 0, true);
      ev.setUint16(6, 0, true);
      ev.setUint16(8, files.length, true);
      ev.setUint16(10, files.length, true);
      ev.setUint32(12, centralSize, true);
      ev.setUint32(16, offset, true);
      ev.setUint16(20, 0, true);

      return new Blob([...localParts, ...centralParts, eocd], { type: 'application/zip' });
    }

    return { buildZipBlob };
  })();

  /**
   * 1C. ISO-BMFF / fMP4 SEEK & DURATION PATCHER
   */
  const Mp4SeekFixer = (() => {
    function readType(view, offset) {
      return String.fromCharCode(
        view.getUint8(offset),
        view.getUint8(offset + 1),
        view.getUint8(offset + 2),
        view.getUint8(offset + 3)
      );
    }

    function writeType(view, offset, type) {
      for (let i = 0; i < 4; i++) {
        view.setUint8(offset + i, type.charCodeAt(i));
      }
    }

    function parseTopBoxes(bytes) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const boxes = [];
      let pos = 0;
      while (pos + 8 <= bytes.length) {
        let size = view.getUint32(pos, false);
        const type = readType(view, pos + 4);
        let headerLen = 8;
        if (size === 1) {
          if (pos + 16 > bytes.length) return null;
          const hi = view.getUint32(pos + 8, false);
          const lo = view.getUint32(pos + 12, false);
          size = hi * 4294967296 + lo;
          headerLen = 16;
          if (!Number.isSafeInteger(size) || size < 16) return null;
        } else if (size === 0) {
          size = bytes.length - pos;
        }
        if (size < headerLen || pos + size > bytes.length) return null;
        boxes.push({ type, start: pos, size, headerLen });
        pos += size;
      }
      if (pos !== bytes.length) return null;
      return boxes;
    }

    function findChildBoxes(bytes, start, end) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const list = [];
      let pos = start;
      while (pos + 8 <= end) {
        let size = view.getUint32(pos, false);
        const type = readType(view, pos + 4);
        let headerLen = 8;
        if (size === 1) {
          if (pos + 16 > end) return null;
          const hi = view.getUint32(pos + 8, false);
          const lo = view.getUint32(pos + 12, false);
          size = hi * 4294967296 + lo;
          headerLen = 16;
          if (!Number.isSafeInteger(size) || size < 16) return null;
        } else if (size === 0) {
          size = end - pos;
        }
        if (size < headerLen || pos + size > end) return null;
        list.push({ type, start: pos, size, headerLen });
        pos += size;
      }
      if (pos !== end) return null;
      return list;
    }

    function validateSingleTrackMoovStructure(moovBytes) {
      if (!moovBytes || moovBytes.length < 8) return null;
      const view = new DataView(moovBytes.buffer, moovBytes.byteOffset, moovBytes.byteLength);
      const topBoxes = parseTopBoxes(moovBytes);
      if (!topBoxes || topBoxes.length !== 1 || topBoxes[0].type !== 'moov') return null;

      const moovHeaderLen = topBoxes[0].headerLen;
      const topChildren = findChildBoxes(moovBytes, moovHeaderLen, moovBytes.length);
      if (!topChildren) return null;

      // ISO/IEC 14496-12 MovieHeaderBox ('mvhd'):
      // header(8) + version/flags(4) + fields(96 for v0 -> total 108; 108 for v1 -> total 120)
      const mvhds = topChildren.filter((b) => b.type === 'mvhd');
      if (mvhds.length !== 1) return null;
      const mvhd = mvhds[0];
      if (mvhd.headerLen !== 8) return null;
      const mvhdPayload = mvhd.start + mvhd.headerLen;
      if (mvhdPayload + 4 > mvhd.start + mvhd.size) return null;
      const mvhdVer = view.getUint8(mvhdPayload);
      if (mvhdVer === 1) {
        if (mvhd.size !== mvhd.headerLen + 112) return null;
        if (!view.getUint32(mvhdPayload + 20, false)) return null;
      } else if (mvhdVer === 0) {
        if (mvhd.size !== mvhd.headerLen + 100) return null;
        if (!view.getUint32(mvhdPayload + 12, false)) return null;
      } else {
        return null;
      }

      const traks = topChildren.filter((b) => b.type === 'trak');
      if (traks.length !== 1) return null;

      const trak = traks[0];
      const trakChildren = findChildBoxes(moovBytes, trak.start + trak.headerLen, trak.start + trak.size);
      if (!trakChildren) return null;

      // ISO/IEC 14496-12 TrackHeaderBox ('tkhd'):
      // header(8) + version/flags(4) + fields(80 for v0 -> total 92; 92 for v1 -> total 104)
      const tkhds = trakChildren.filter((b) => b.type === 'tkhd');
      if (tkhds.length !== 1) return null;
      const tkhd = tkhds[0];
      if (tkhd.headerLen !== 8) return null;
      const tkhdPayload = tkhd.start + tkhd.headerLen;
      if (tkhdPayload + 4 > tkhd.start + tkhd.size) return null;
      const tkhdVer = view.getUint8(tkhdPayload);
      let trackId = 0;
      if (tkhdVer === 1) {
        if (tkhd.size !== tkhd.headerLen + 96) return null;
        trackId = view.getUint32(tkhdPayload + 20, false) >>> 0;
      } else if (tkhdVer === 0) {
        if (tkhd.size !== tkhd.headerLen + 84) return null;
        trackId = view.getUint32(tkhdPayload + 12, false) >>> 0;
      } else {
        return null;
      }
      if (!trackId) return null;

      const mdias = trakChildren.filter((b) => b.type === 'mdia');
      if (mdias.length !== 1) return null;
      const mdia = mdias[0];
      const mdiaChildren = findChildBoxes(moovBytes, mdia.start + mdia.headerLen, mdia.start + mdia.size);
      if (!mdiaChildren) return null;

      // ISO/IEC 14496-12 MediaHeaderBox ('mdhd'):
      // header(8) + version/flags(4) + fields(20 for v0 -> total 32; 32 for v1 -> total 44)
      const mdhds = mdiaChildren.filter((b) => b.type === 'mdhd');
      if (mdhds.length !== 1) return null;
      const mdhd = mdhds[0];
      if (mdhd.headerLen !== 8) return null;
      const mdhdPayload = mdhd.start + mdhd.headerLen;
      if (mdhdPayload + 4 > mdhd.start + mdhd.size) return null;
      const mdhdVer = view.getUint8(mdhdPayload);
      let timescale = 0;
      if (mdhdVer === 1) {
        if (mdhd.size !== mdhd.headerLen + 36) return null;
        timescale = view.getUint32(mdhdPayload + 20, false) >>> 0;
      } else if (mdhdVer === 0) {
        if (mdhd.size !== mdhd.headerLen + 24) return null;
        timescale = view.getUint32(mdhdPayload + 12, false) >>> 0;
      } else {
        return null;
      }
      if (!timescale) return null;

      const trexMap = new Map();
      const mvexs = topChildren.filter((b) => b.type === 'mvex');
      if (mvexs.length > 1) return null;
      if (mvexs.length === 1) {
        const mvex = mvexs[0];
        const mvexChildren = findChildBoxes(moovBytes, mvex.start + mvex.headerLen, mvex.start + mvex.size);
        if (!mvexChildren) return null;

        // ISO/IEC 14496-12 MovieExtendsHeaderBox ('mehd'):
        // header(8) + version/flags(4) + fragment_duration(4 for v0 -> total 16; 8 for v1 -> total 20)
        const mehds = mvexChildren.filter((b) => b.type === 'mehd');
        if (mehds.length > 1) return null;
        if (mehds.length === 1) {
          const mehd = mehds[0];
          if (mehd.headerLen !== 8) return null;
          const mehdPayload = mehd.start + mehd.headerLen;
          if (mehdPayload + 4 > mehd.start + mehd.size) return null;
          const mehdVer = view.getUint8(mehdPayload);
          if (mehdVer === 1) {
            if (mehd.size !== mehd.headerLen + 12) return null;
          } else if (mehdVer === 0) {
            if (mehd.size !== mehd.headerLen + 8) return null;
          } else {
            return null;
          }
        }

        // ISO/IEC 14496-12 TrackExtendsBox ('trex'):
        // header(8) + version/flags(4, v0) + 5 * uint32(20) -> total 32
        const trexs = mvexChildren.filter((b) => b.type === 'trex');
        if (trexs.length > 1) return null;
        if (trexs.length === 1) {
          const trex = trexs[0];
          if (trex.headerLen !== 8) return null;
          const trexPayload = trex.start + trex.headerLen;
          if (trex.size !== trex.headerLen + 24) return null;
          const trexVer = view.getUint8(trexPayload);
          if (trexVer !== 0) return null;
          const trexTrackId = view.getUint32(trexPayload + 4, false) >>> 0;
          if (!trexTrackId || trexTrackId !== trackId) return null;

          const defaultSampleDescriptionIndex = view.getUint32(trexPayload + 8, false) >>> 0;
          const defaultSampleDuration = view.getUint32(trexPayload + 12, false) >>> 0;
          const defaultSampleSize = view.getUint32(trexPayload + 16, false) >>> 0;
          const defaultSampleFlags = view.getUint32(trexPayload + 20, false) >>> 0;
          trexMap.set(trackId, {
            trackId,
            defaultSampleDescriptionIndex,
            defaultSampleDuration,
            defaultSampleSize,
            defaultSampleFlags
          });
        }
      }

      const trexEntry = trexMap.get(trackId) || null;
      return {
        trackId,
        timescale,
        trexMap,
        trexEntry,
        defaultSampleDuration: trexEntry ? (trexEntry.defaultSampleDuration || 0) : 0
      };
    }

    function getMdhdTimescale(moovBytes) {
      const info = validateSingleTrackMoovStructure(moovBytes);
      return info ? info.timescale : null;
    }

    function parseTrexDefaultsByTrackId(moovBytes) {
      const info = validateSingleTrackMoovStructure(moovBytes);
      return info ? info.trexMap : null;
    }

    function getTrexDefaultSampleDuration(moovBytes) {
      const info = validateSingleTrackMoovStructure(moovBytes);
      return info ? info.defaultSampleDuration : 0;
    }

    function parseTfhdBox(bytes, tfhdBox, view) {
      if (!tfhdBox || tfhdBox.headerLen !== 8) return null;
      const payloadStart = tfhdBox.start + tfhdBox.headerLen;
      const tfhdEnd = tfhdBox.start + tfhdBox.size;
      if (tfhdBox.size < tfhdBox.headerLen + 8) return null;

      const version = view.getUint8(payloadStart);
      if (version !== 0) return null;
      const flags = ((view.getUint8(payloadStart + 1) << 16) |
        (view.getUint8(payloadStart + 2) << 8) |
        view.getUint8(payloadStart + 3)) >>> 0;

      const hasBaseDataOffset = (flags & 0x000001) !== 0;
      const hasSampleDescIndex = (flags & 0x000002) !== 0;
      const hasDefaultSampleDuration = (flags & 0x000008) !== 0;
      const hasDefaultSampleSize = (flags & 0x000010) !== 0;
      const hasDefaultSampleFlags = (flags & 0x000020) !== 0;
      const durationIsEmpty = (flags & 0x010000) !== 0;
      const defaultBaseIsMoof = (flags & 0x020000) !== 0;

      const expectedSize = tfhdBox.headerLen + 8 +
        (hasBaseDataOffset ? 8 : 0) +
        (hasSampleDescIndex ? 4 : 0) +
        (hasDefaultSampleDuration ? 4 : 0) +
        (hasDefaultSampleSize ? 4 : 0) +
        (hasDefaultSampleFlags ? 4 : 0);
      if (tfhdBox.size !== expectedSize) return null;

      const trackId = view.getUint32(payloadStart + 4, false) >>> 0;
      if (!trackId) return null;

      let cursor = payloadStart + 8;
      let baseDataOffset = null;
      if (hasBaseDataOffset) {
        if (cursor + 8 > tfhdEnd) return null;
        const hi = view.getUint32(cursor, false);
        const lo = view.getUint32(cursor + 4, false);
        baseDataOffset = hi * 4294967296 + lo;
        if (!Number.isSafeInteger(baseDataOffset) || baseDataOffset < 0) return null;
        cursor += 8;
      }

      let sampleDescriptionIndex = null;
      if (hasSampleDescIndex) {
        if (cursor + 4 > tfhdEnd) return null;
        sampleDescriptionIndex = view.getUint32(cursor, false) >>> 0;
        cursor += 4;
      }

      let defaultSampleDuration = null;
      if (hasDefaultSampleDuration) {
        if (cursor + 4 > tfhdEnd) return null;
        defaultSampleDuration = view.getUint32(cursor, false) >>> 0;
        cursor += 4;
      }

      let defaultSampleSize = null;
      if (hasDefaultSampleSize) {
        if (cursor + 4 > tfhdEnd) return null;
        defaultSampleSize = view.getUint32(cursor, false) >>> 0;
        cursor += 4;
      }

      let defaultSampleFlags = null;
      if (hasDefaultSampleFlags) {
        if (cursor + 4 > tfhdEnd) return null;
        defaultSampleFlags = view.getUint32(cursor, false) >>> 0;
        cursor += 4;
      }

      if (cursor !== tfhdEnd) return null;

      return {
        box: tfhdBox,
        trackId,
        flags,
        hasBaseDataOffset,
        baseDataOffset,
        hasSampleDescIndex,
        sampleDescriptionIndex,
        hasDefaultSampleDuration,
        defaultSampleDuration,
        hasDefaultSampleSize,
        defaultSampleSize,
        hasDefaultSampleFlags,
        defaultSampleFlags,
        durationIsEmpty,
        defaultBaseIsMoof
      };
    }

    const MAX_TRUN_SAMPLES_PER_RUN = 1000000;

    function parseTrunBox(trunBox, view, effectiveDefaultDur, effectiveDefaultSize) {
      if (!trunBox || trunBox.headerLen !== 8) return null;
      const payloadStart = trunBox.start + trunBox.headerLen;
      const trunEnd = trunBox.start + trunBox.size;
      if (trunBox.size < trunBox.headerLen + 8) return null;

      const version = view.getUint8(payloadStart);
      if (version !== 0 && version !== 1) return null;
      const flags = ((view.getUint8(payloadStart + 1) << 16) |
        (view.getUint8(payloadStart + 2) << 8) |
        view.getUint8(payloadStart + 3)) >>> 0;

      const sampleCount = view.getUint32(payloadStart + 4, false) >>> 0;
      if (sampleCount > MAX_TRUN_SAMPLES_PER_RUN) return null;

      const hasDataOffset = (flags & 0x000001) !== 0;
      const hasFirstSampleFlags = (flags & 0x000004) !== 0;
      const hasSampleDur = (flags & 0x000100) !== 0;
      const hasSampleSize = (flags & 0x000200) !== 0;
      const hasSampleFlags = (flags & 0x000400) !== 0;
      const hasSampleCto = (flags & 0x000800) !== 0;

      const perSampleBytes =
        (hasSampleDur ? 4 : 0) +
        (hasSampleSize ? 4 : 0) +
        (hasSampleFlags ? 4 : 0) +
        (hasSampleCto ? 4 : 0);

      const headerExtraBytes = (hasDataOffset ? 4 : 0) + (hasFirstSampleFlags ? 4 : 0);
      const expectedSize = trunBox.headerLen + 8 + headerExtraBytes + sampleCount * perSampleBytes;
      if (!Number.isSafeInteger(expectedSize) || trunBox.size !== expectedSize) return null;

      let cursor = payloadStart + 8;
      let dataOffset = null;
      if (hasDataOffset) {
        if (cursor + 4 > trunEnd) return null;
        dataOffset = view.getInt32(cursor, false);
        cursor += 4;
      }

      let firstSampleFlags = null;
      if (hasFirstSampleFlags) {
        if (cursor + 4 > trunEnd) return null;
        firstSampleFlags = view.getUint32(cursor, false) >>> 0;
        cursor += 4;
      }

      if (sampleCount > 0 && !hasSampleSize) {
        if (!Number.isSafeInteger(effectiveDefaultSize) || effectiveDefaultSize <= 0) return null;
      }
      if (sampleCount > 0 && !hasSampleDur) {
        if (!Number.isSafeInteger(effectiveDefaultDur) || effectiveDefaultDur < 0) return null;
      }

      let totalRunBytes = 0;
      let totalDurationUnits = 0;

      if (!hasSampleDur && !hasSampleSize) {
        totalRunBytes = sampleCount * effectiveDefaultSize;
        totalDurationUnits = sampleCount * effectiveDefaultDur;
        if (!Number.isSafeInteger(totalRunBytes) || !Number.isSafeInteger(totalDurationUnits)) return null;
        cursor += sampleCount * perSampleBytes;
      } else {
        const sizeOffsetInRecord = hasSampleDur ? 4 : 0;
        for (let i = 0; i < sampleCount; i++) {
          if (cursor + perSampleBytes > trunEnd) return null;

          if (hasSampleDur) {
            const dur = view.getUint32(cursor, false) >>> 0;
            totalDurationUnits += dur;
          } else {
            totalDurationUnits += effectiveDefaultDur;
          }
          if (!Number.isSafeInteger(totalDurationUnits)) return null;

          if (hasSampleSize) {
            const sz = view.getUint32(cursor + sizeOffsetInRecord, false) >>> 0;
            if (!Number.isSafeInteger(sz) || sz <= 0) return null;
            totalRunBytes += sz;
          } else {
            totalRunBytes += effectiveDefaultSize;
          }
          if (!Number.isSafeInteger(totalRunBytes)) return null;

          cursor += perSampleBytes;
        }
      }

      if (cursor !== trunEnd) return null;

      return {
        box: trunBox,
        version,
        flags,
        sampleCount,
        hasDataOffset,
        dataOffset,
        hasFirstSampleFlags,
        firstSampleFlags,
        hasSampleDur,
        hasSampleSize,
        hasSampleFlags,
        hasSampleCto,
        totalRunBytes,
        totalDurationUnits
      };
    }

    function computeMoofExactDurationUnits(moofBytes, trexDefaultDur, trexMap = null, expectedTrackId = null) {
      const view = new DataView(moofBytes.buffer, moofBytes.byteOffset, moofBytes.byteLength);
      const moofChildren = findChildBoxes(moofBytes, 8, moofBytes.length);
      if (!moofChildren) return null;

      const trafs = moofChildren.filter((b) => b.type === 'traf');
      if (trafs.length === 0) return null;

      let totalUnits = 0;
      for (const traf of trafs) {
        const trafChildren = findChildBoxes(moofBytes, traf.start + traf.headerLen, traf.start + traf.size);
        if (!trafChildren) return null;
        const tfhdBoxes = trafChildren.filter((b) => b.type === 'tfhd');
        if (tfhdBoxes.length !== 1) return null;
        const tfhdInfo = parseTfhdBox(moofBytes, tfhdBoxes[0], view);
        if (!tfhdInfo) return null;
        if (expectedTrackId !== null && tfhdInfo.trackId !== expectedTrackId) return null;
        if (tfhdInfo.durationIsEmpty) continue;

        const trexEntry = trexMap ? trexMap.get(tfhdInfo.trackId) : null;
        const effectiveDefaultDur = tfhdInfo.hasDefaultSampleDuration
          ? tfhdInfo.defaultSampleDuration
          : (trexEntry ? trexEntry.defaultSampleDuration : (trexDefaultDur || 0));

        for (const trunBox of trafChildren.filter((b) => b.type === 'trun')) {
          if (trunBox.headerLen !== 8 || trunBox.size < trunBox.headerLen + 8) return null;
          const payloadStart = trunBox.start + trunBox.headerLen;
          const trunFlags = ((view.getUint8(payloadStart + 1) << 16) |
            (view.getUint8(payloadStart + 2) << 8) |
            view.getUint8(payloadStart + 3)) >>> 0;
          const sampleCount = view.getUint32(payloadStart + 4, false) >>> 0;
          if (sampleCount > MAX_TRUN_SAMPLES_PER_RUN) return null;
          const hasSampleDur = (trunFlags & 0x000100) !== 0;
          const hasSampleSize = (trunFlags & 0x000200) !== 0;
          const hasSampleFlags = (trunFlags & 0x000400) !== 0;
          const hasSampleCto = (trunFlags & 0x000800) !== 0;
          const perSampleBytes = (hasSampleDur ? 4 : 0) + (hasSampleSize ? 4 : 0) + (hasSampleFlags ? 4 : 0) + (hasSampleCto ? 4 : 0);
          let cursor = payloadStart + 8 + ((trunFlags & 0x000001) ? 4 : 0) + ((trunFlags & 0x000004) ? 4 : 0);
          if (cursor + sampleCount * perSampleBytes !== trunBox.start + trunBox.size) return null;

          if (!hasSampleDur) {
            totalUnits += sampleCount * effectiveDefaultDur;
          } else {
            for (let i = 0; i < sampleCount; i++) {
              totalUnits += view.getUint32(cursor, false) >>> 0;
              cursor += perSampleBytes;
            }
          }
          if (!Number.isSafeInteger(totalUnits)) return null;
        }
      }

      return totalUnits;
    }

    function patchMoovDurations(moovBytes, totalMediaUnits, mediaTimescale) {
      if (!Number.isSafeInteger(totalMediaUnits) || totalMediaUnits < 0) return null;
      if (!Number.isSafeInteger(mediaTimescale) || mediaTimescale <= 0) return null;

      const out = new Uint8Array(moovBytes);
      const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
      const topChildren = findChildBoxes(out, 8, out.length);
      if (!topChildren) return null;

      let movieTimescale = 1000;
      const mvhd = topChildren.find((b) => b.type === 'mvhd');
      if (mvhd) {
        if (mvhd.headerLen !== 8) return null;
        const mvhdPayload = mvhd.start + mvhd.headerLen;
        if (mvhdPayload + 4 > mvhd.start + mvhd.size) return null;
        const ver = view.getUint8(mvhdPayload);
        if (ver === 1) {
          if (mvhd.size !== mvhd.headerLen + 112) return null;
          movieTimescale = view.getUint32(mvhdPayload + 20, false);
          if (!movieTimescale) return null;
          const durUnits = Math.round((totalMediaUnits / mediaTimescale) * movieTimescale);
          if (!Number.isSafeInteger(durUnits) || durUnits < 0) return null;
          view.setUint32(mvhdPayload + 24, Math.floor(durUnits / 4294967296), false);
          view.setUint32(mvhdPayload + 28, durUnits >>> 0, false);
        } else if (ver === 0) {
          if (mvhd.size !== mvhd.headerLen + 100) return null;
          movieTimescale = view.getUint32(mvhdPayload + 12, false);
          if (!movieTimescale) return null;
          const durUnits = Math.round((totalMediaUnits / mediaTimescale) * movieTimescale);
          if (!Number.isSafeInteger(durUnits) || durUnits < 0 || durUnits > 0xFFFFFFFF) return null;
          view.setUint32(mvhdPayload + 16, durUnits >>> 0, false);
        } else {
          return null;
        }
      }

      const movieDurUnits = Math.round((totalMediaUnits / mediaTimescale) * movieTimescale);
      if (!Number.isSafeInteger(movieDurUnits) || movieDurUnits < 0) return null;

      for (const trak of topChildren.filter((b) => b.type === 'trak')) {
        const trakChildren = findChildBoxes(out, trak.start + trak.headerLen, trak.start + trak.size);
        if (!trakChildren) return null;
        const tkhd = trakChildren.find((b) => b.type === 'tkhd');
        if (tkhd) {
          if (tkhd.headerLen !== 8) return null;
          const tkhdPayload = tkhd.start + tkhd.headerLen;
          if (tkhdPayload + 4 > tkhd.start + tkhd.size) return null;
          const ver = view.getUint8(tkhdPayload);
          if (ver === 1) {
            if (tkhd.size !== tkhd.headerLen + 96) return null;
            view.setUint32(tkhdPayload + 28, Math.floor(movieDurUnits / 4294967296), false);
            view.setUint32(tkhdPayload + 32, movieDurUnits >>> 0, false);
          } else if (ver === 0) {
            if (tkhd.size !== tkhd.headerLen + 84) return null;
            if (movieDurUnits > 0xFFFFFFFF) return null;
            view.setUint32(tkhdPayload + 20, movieDurUnits >>> 0, false);
          } else {
            return null;
          }
        }

        const mdia = trakChildren.find((b) => b.type === 'mdia');
        if (mdia) {
          const mdiaChildren = findChildBoxes(out, mdia.start + mdia.headerLen, mdia.start + mdia.size);
          if (!mdiaChildren) return null;
          const mdhd = mdiaChildren.find((b) => b.type === 'mdhd');
          if (mdhd) {
            if (mdhd.headerLen !== 8) return null;
            const mdhdPayload = mdhd.start + mdhd.headerLen;
            if (mdhdPayload + 4 > mdhd.start + mdhd.size) return null;
            const ver = view.getUint8(mdhdPayload);
            if (ver === 1) {
              if (mdhd.size !== mdhd.headerLen + 36) return null;
              view.setUint32(mdhdPayload + 24, Math.floor(totalMediaUnits / 4294967296), false);
              view.setUint32(mdhdPayload + 28, totalMediaUnits >>> 0, false);
            } else if (ver === 0) {
              if (mdhd.size !== mdhd.headerLen + 24) return null;
              if (totalMediaUnits > 0xFFFFFFFF) return null;
              view.setUint32(mdhdPayload + 16, totalMediaUnits >>> 0, false);
            } else {
              return null;
            }
          }
        }
      }

      const mvex = topChildren.find((b) => b.type === 'mvex');
      if (mvex) {
        const mvexChildren = findChildBoxes(out, mvex.start + mvex.headerLen, mvex.start + mvex.size);
        if (!mvexChildren) return null;
        const mehd = mvexChildren.find((b) => b.type === 'mehd');
        if (mehd) {
          if (mehd.headerLen !== 8) return null;
          const mehdPayload = mehd.start + mehd.headerLen;
          if (mehdPayload + 4 > mehd.start + mehd.size) return null;
          const ver = view.getUint8(mehdPayload);
          if (ver === 1) {
            if (mehd.size !== mehd.headerLen + 12) return null;
            view.setUint32(mehdPayload + 4, Math.floor(movieDurUnits / 4294967296), false);
            view.setUint32(mehdPayload + 8, movieDurUnits >>> 0, false);
          } else if (ver === 0) {
            if (mehd.size !== mehd.headerLen + 8) return null;
            if (movieDurUnits > 0xFFFFFFFF) return null;
            view.setUint32(mehdPayload + 4, movieDurUnits >>> 0, false);
          } else {
            return null;
          }
        }
      }

      return out;
    }

    function normalizeMoofBox(moofBytes, decodeTimeUnits, mdatHeaderLen = 8, options = {}) {
      if (!moofBytes || moofBytes.length < 8) return null;
      const view = new DataView(moofBytes.buffer, moofBytes.byteOffset, moofBytes.byteLength);
      const moofChildren = findChildBoxes(moofBytes, 8, moofBytes.length);
      if (!moofChildren) return null;

      const trafBoxes = moofChildren.filter((b) => b.type === 'traf');
      if (trafBoxes.length === 0) return null;

      const trexMap = options.trexMap || null;
      const expectedTrackId = Number.isSafeInteger(options.expectedTrackId) && options.expectedTrackId > 0
        ? options.expectedTrackId
        : null;
      const origMoofFileOffset = Number.isSafeInteger(options.origMoofFileOffset) ? options.origMoofFileOffset : null;
      const origMdatFileOffset = Number.isSafeInteger(options.origMdatFileOffset) ? options.origMdatFileOffset : null;
      const mdatTotalSize = Number.isSafeInteger(options.mdatTotalSize) ? options.mdatTotalSize : null;
      const hasMdatBounds = origMdatFileOffset !== null && mdatTotalSize !== null && mdatTotalSize >= mdatHeaderLen;
      const origMdatPayloadStart = hasMdatBounds ? (origMdatFileOffset + mdatHeaderLen) : null;
      const origMdatPayloadEnd = hasMdatBounds ? (origMdatFileOffset + mdatTotalSize) : null;

      let netByteDelta = 0;
      const parsedTrafs = [];
      let prevTrafOrigEnd = null;
      const usedSampleRanges = [];
      const seenTrafTrackIds = new Set();

      for (let t = 0; t < trafBoxes.length; t++) {
        const traf = trafBoxes[t];
        if (traf.headerLen !== 8) return null;
        const trafChildren = findChildBoxes(moofBytes, traf.start + traf.headerLen, traf.start + traf.size);
        if (!trafChildren) return null;

        const tfhdBoxes = trafChildren.filter((b) => b.type === 'tfhd');
        if (tfhdBoxes.length !== 1) return null;
        const tfhdInfo = parseTfhdBox(moofBytes, tfhdBoxes[0], view);
        if (!tfhdInfo) return null;
        if (expectedTrackId !== null && tfhdInfo.trackId !== expectedTrackId) return null;
        seenTrafTrackIds.add(tfhdInfo.trackId);

        const trexEntry = trexMap ? trexMap.get(tfhdInfo.trackId) : null;
        if (trexMap && trexMap.size > 0 && !trexEntry) return null;

        const effectiveDefaultDur = tfhdInfo.hasDefaultSampleDuration
          ? tfhdInfo.defaultSampleDuration
          : (trexEntry ? trexEntry.defaultSampleDuration : 0);
        const effectiveDefaultSize = tfhdInfo.hasDefaultSampleSize
          ? tfhdInfo.defaultSampleSize
          : (trexEntry ? trexEntry.defaultSampleSize : 0);

        const tfdtBoxes = trafChildren.filter((b) => b.type === 'tfdt');
        if (tfdtBoxes.length > 1) return null;
        const tfdtBox = tfdtBoxes[0] || null;
        if (tfdtBox) {
          if (tfdtBox.headerLen !== 8) return null;
          const ver = view.getUint8(tfdtBox.start + tfdtBox.headerLen);
          if (ver === 1 && tfdtBox.size !== tfdtBox.headerLen + 12) return null;
          if (ver === 0 && tfdtBox.size !== tfdtBox.headerLen + 8) return null;
          if (ver !== 0 && ver !== 1) return null;
        }

        const trunBoxes = trafChildren.filter((b) => b.type === 'trun');
        if (trunBoxes.length === 0 && !tfhdInfo.durationIsEmpty) return null;

        let trafOrigCursor = null;
        if (tfhdInfo.hasBaseDataOffset) {
          trafOrigCursor = tfhdInfo.baseDataOffset;
        } else if (tfhdInfo.defaultBaseIsMoof) {
          if (origMoofFileOffset === null) return null;
          trafOrigCursor = origMoofFileOffset;
        } else if (t === 0) {
          if (origMoofFileOffset === null) return null;
          trafOrigCursor = origMoofFileOffset;
        } else {
          if (prevTrafOrigEnd === null) return null;
          trafOrigCursor = prevTrafOrigEnd;
        }

        const parsedTruns = [];
        let trafTotalBytes = 0;
        let firstNonEmptyRunSeen = false;

        for (let r = 0; r < trunBoxes.length; r++) {
          const trunInfo = parseTrunBox(trunBoxes[r], view, effectiveDefaultDur, effectiveDefaultSize);
          if (!trunInfo) return null;

          let runOrigStart;
          if (trunInfo.hasDataOffset) {
            if (tfhdInfo.hasBaseDataOffset) {
              runOrigStart = tfhdInfo.baseDataOffset + trunInfo.dataOffset;
            } else if (tfhdInfo.defaultBaseIsMoof || t === 0) {
              if (origMoofFileOffset === null) return null;
              runOrigStart = origMoofFileOffset + trunInfo.dataOffset;
            } else {
              if (prevTrafOrigEnd === null) return null;
              runOrigStart = prevTrafOrigEnd + trunInfo.dataOffset;
            }
          } else {
            runOrigStart = trafOrigCursor;
          }

          if (!Number.isSafeInteger(runOrigStart) || runOrigStart < 0) return null;
          const runOrigEnd = runOrigStart + trunInfo.totalRunBytes;
          if (!Number.isSafeInteger(runOrigEnd) || runOrigEnd < runOrigStart) return null;

          if (hasMdatBounds && trunInfo.totalRunBytes > 0) {
            if (runOrigStart < origMdatPayloadStart || runOrigEnd > origMdatPayloadEnd) {
              return null;
            }
          }

          if (trunInfo.totalRunBytes > 0) {
            for (const existing of usedSampleRanges) {
              if (runOrigStart < existing.end && runOrigEnd > existing.start) {
                return null;
              }
            }
            usedSampleRanges.push({ start: runOrigStart, end: runOrigEnd });
          }

          const isFirstNonEmptyRun = !firstNonEmptyRunSeen && trunInfo.totalRunBytes > 0;
          if (isFirstNonEmptyRun) {
            firstNonEmptyRunSeen = true;
          }
          const needsDataOffset = trunInfo.hasDataOffset || isFirstNonEmptyRun;
          const trunDelta = (!trunInfo.hasDataOffset && needsDataOffset) ? 4 : 0;
          netByteDelta += trunDelta;

          trafOrigCursor = runOrigEnd;
          trafTotalBytes += trunInfo.totalRunBytes;
          if (!Number.isSafeInteger(trafTotalBytes)) return null;
          parsedTruns.push({
            ...trunInfo,
            needsDataOffset,
            trunDelta,
            origStart: runOrigStart,
            origEnd: runOrigEnd
          });
        }

        prevTrafOrigEnd = trafOrigCursor;
        if (tfhdInfo.hasBaseDataOffset) netByteDelta -= 8;

        parsedTrafs.push({
          traf,
          tfhdInfo,
          tfdtBox,
          parsedTruns,
          trafTotalBytes
        });
      }

      if (seenTrafTrackIds.size > 1) return null;

      if (hasMdatBounds && usedSampleRanges.length > 0) {
        usedSampleRanges.sort((a, b) => a.start - b.start);
        for (let i = 1; i < usedSampleRanges.length; i++) {
          if (usedSampleRanges[i].start !== usedSampleRanges[i - 1].end) {
            return null;
          }
        }
        if (usedSampleRanges[0].start !== origMdatPayloadStart ||
            usedSampleRanges[usedSampleRanges.length - 1].end !== origMdatPayloadEnd) {
          return null;
        }
      }

      const newMoofLength = moofBytes.length + netByteDelta;
      if (!Number.isSafeInteger(newMoofLength) || newMoofLength < 8 || newMoofLength > 0xFFFFFFFF) return null;

      const outMoof = new Uint8Array(newMoofLength);
      const outView = new DataView(outMoof.buffer);

      let srcCursor = 0;
      let dstCursor = 0;

      for (const pTraf of parsedTrafs) {
        const { traf, tfhdInfo, tfdtBox, parsedTruns } = pTraf;
        if (traf.start > srcCursor) {
          outMoof.set(moofBytes.subarray(srcCursor, traf.start), dstCursor);
          dstCursor += traf.start - srcCursor;
          srcCursor = traf.start;
        }

        const trafDstStart = dstCursor;
        const trafOrigEnd = traf.start + traf.size;
        const tfhdDelta = tfhdInfo.hasBaseDataOffset ? -8 : 0;

        const edits = [];
        edits.push({ type: 'tfhd', origStart: tfhdInfo.box.start, origEnd: tfhdInfo.box.start + tfhdInfo.box.size });
        if (tfdtBox) {
          edits.push({ type: 'tfdt', origStart: tfdtBox.start, origEnd: tfdtBox.start + tfdtBox.size });
        }
        for (const pTrun of parsedTruns) {
          edits.push({ type: 'trun', origStart: pTrun.box.start, origEnd: pTrun.box.start + pTrun.box.size, trun: pTrun });
        }
        edits.sort((a, b) => a.origStart - b.origStart);

        for (const ed of edits) {
          if (ed.origStart > srcCursor) {
            outMoof.set(moofBytes.subarray(srcCursor, ed.origStart), dstCursor);
            dstCursor += ed.origStart - srcCursor;
            srcCursor = ed.origStart;
          }

          if (ed.type === 'tfhd') {
            const origBox = tfhdInfo.box;
            const origPayload = origBox.start + origBox.headerLen;
            const newSize = origBox.size + tfhdDelta;
            outView.setUint32(dstCursor, newSize, false);
            writeType(outView, dstCursor + 4, 'tfhd');
            outView.setUint8(dstCursor + 8, view.getUint8(origPayload));
            const cleanFlags = ((tfhdInfo.flags & ~0x000001) | 0x020000) >>> 0;
            outView.setUint8(dstCursor + 9, (cleanFlags >>> 16) & 0xFF);
            outView.setUint8(dstCursor + 10, (cleanFlags >>> 8) & 0xFF);
            outView.setUint8(dstCursor + 11, cleanFlags & 0xFF);
            outView.setUint32(dstCursor + 12, tfhdInfo.trackId, false);
            const tailSrcStart = origPayload + 8 + (tfhdInfo.hasBaseDataOffset ? 8 : 0);
            const tailLen = (origBox.start + origBox.size) - tailSrcStart;
            if (tailLen > 0) {
              outMoof.set(moofBytes.subarray(tailSrcStart, origBox.start + origBox.size), dstCursor + 16);
            }
            dstCursor += newSize;
            srcCursor = ed.origEnd;
          } else if (ed.type === 'tfdt') {
            outMoof.set(moofBytes.subarray(ed.origStart, ed.origEnd), dstCursor);
            const tfdtPayload = dstCursor + tfdtBox.headerLen;
            const ver = outView.getUint8(tfdtPayload);
            if (ver === 1) {
              outView.setUint32(tfdtPayload + 4, Math.floor(decodeTimeUnits / 4294967296), false);
              outView.setUint32(tfdtPayload + 8, decodeTimeUnits >>> 0, false);
            } else {
              outView.setUint32(tfdtPayload + 4, decodeTimeUnits >>> 0, false);
            }
            dstCursor += ed.origEnd - ed.origStart;
            srcCursor = ed.origEnd;
          } else if (ed.type === 'trun') {
            const trun = ed.trun;
            const origBox = trun.box;
            const origPayload = origBox.start + origBox.headerLen;
            const newTrunSize = origBox.size + trun.trunDelta;

            if (trun.hasDataOffset) {
              outMoof.set(moofBytes.subarray(ed.origStart, ed.origEnd), dstCursor);
            } else if (trun.needsDataOffset) {
              outView.setUint32(dstCursor, newTrunSize, false);
              writeType(outView, dstCursor + 4, 'trun');
              outView.setUint8(dstCursor + 8, view.getUint8(origPayload));
              const updatedTrunFlags = (trun.flags | 0x000001) >>> 0;
              outView.setUint8(dstCursor + 9, (updatedTrunFlags >>> 16) & 0xFF);
              outView.setUint8(dstCursor + 10, (updatedTrunFlags >>> 8) & 0xFF);
              outView.setUint8(dstCursor + 11, updatedTrunFlags & 0xFF);
              outView.setUint32(dstCursor + 12, trun.sampleCount, false);
              const samplesSrcStart = origPayload + 8;
              const samplesLen = (origBox.start + origBox.size) - samplesSrcStart;
              if (samplesLen > 0) {
                outMoof.set(moofBytes.subarray(samplesSrcStart, origBox.start + origBox.size), dstCursor + 20);
              }
            } else {
              outMoof.set(moofBytes.subarray(ed.origStart, ed.origEnd), dstCursor);
            }

            if (trun.needsDataOffset) {
              if (!hasMdatBounds && origMoofFileOffset === null) return null;
              const relInMdat = hasMdatBounds
                ? (trun.origStart - origMdatPayloadStart)
                : (trun.origStart - (origMoofFileOffset + moofBytes.length + mdatHeaderLen));
              const newDataOffset = newMoofLength + mdatHeaderLen + relInMdat;
              if (!Number.isSafeInteger(newDataOffset) || newDataOffset < -2147483648 || newDataOffset > 2147483647) {
                return null;
              }
              outView.setInt32(dstCursor + 16, newDataOffset, false);
            }
            dstCursor += newTrunSize;
            srcCursor = ed.origEnd;
          }
        }

        if (trafOrigEnd > srcCursor) {
          outMoof.set(moofBytes.subarray(srcCursor, trafOrigEnd), dstCursor);
          dstCursor += trafOrigEnd - srcCursor;
          srcCursor = trafOrigEnd;
        }

        outView.setUint32(trafDstStart, dstCursor - trafDstStart, false);
      }

      if (moofBytes.length > srcCursor) {
        outMoof.set(moofBytes.subarray(srcCursor, moofBytes.length), dstCursor);
        dstCursor += moofBytes.length - srcCursor;
      }

      if (dstCursor !== newMoofLength) return null;
      outView.setUint32(0, newMoofLength, false);
      return outMoof;
    }

    function buildSidxBox(timescale, entries, referenceId = 1) {
      const refCount = entries.length;
      const totalSize = 32 + refCount * 12;
      const buf = new Uint8Array(totalSize);
      const view = new DataView(buf.buffer);

      view.setUint32(0, totalSize, false);
      writeType(view, 4, 'sidx');
      view.setUint32(8, 0, false);
      view.setUint32(12, referenceId >>> 0, false);
      view.setUint32(16, timescale >>> 0, false);
      view.setUint32(20, 0, false);
      view.setUint32(24, 0, false);
      view.setUint16(28, 0, false);
      view.setUint16(30, refCount, false);

      let offset = 32;
      for (const entry of entries) {
        view.setUint32(offset, entry.referencedSize & 0x7FFFFFFF, false);
        view.setUint32(offset + 4, entry.subsegmentDuration >>> 0, false);
        view.setUint32(offset + 8, 0x90000000, false);
        offset += 12;
      }

      return buf;
    }

    function finalizeNormalizedFragments(ftypBytes, moovBytes, rawFragments, fallbackDurationsSec) {
      if (!moovBytes || rawFragments.length === 0) return null;

      const moovInfo = validateSingleTrackMoovStructure(moovBytes);
      if (!moovInfo) return null;

      const { trackId: expectedTrackId, timescale, trexMap, defaultSampleDuration: trexDefaultDur } = moovInfo;

      const exactUnitList = [];
      for (let i = 0; i < rawFragments.length; i++) {
        const frag = rawFragments[i];
        const sampleUnits = computeMoofExactDurationUnits(frag.moof, trexDefaultDur, trexMap, expectedTrackId);
        if (sampleUnits === null) return null;
        if (sampleUnits > 0) {
          exactUnitList.push(sampleUnits);
        } else {
          const fallbackSec = Number(fallbackDurationsSec?.[i]);
          exactUnitList.push(Math.max(1, Math.round((fallbackSec > 0 ? fallbackSec : 2.0) * timescale)));
        }
      }

      const totalMediaUnits = exactUnitList.reduce((acc, u) => acc + u, 0);
      if (!Number.isSafeInteger(totalMediaUnits)) return null;
      const patchedMoov = patchMoovDurations(moovBytes, totalMediaUnits, timescale);
      if (!patchedMoov) return null;

      const normalizedFrags = [];
      const sidxEntries = [];
      let cursorUnits = 0;

      for (let i = 0; i < rawFragments.length; i++) {
        const frag = rawFragments[i];
        const durUnits = exactUnitList[i];
        const mdatHeaderLen = frag.mdatHeaderLen || 8;
        const cleanMoof = normalizeMoofBox(frag.moof, cursorUnits, mdatHeaderLen, {
          trexMap,
          expectedTrackId,
          origMoofFileOffset: frag.origMoofFileOffset,
          origMdatFileOffset: frag.origMdatFileOffset,
          mdatTotalSize: frag.mdat.length
        });
        if (!cleanMoof) return null;
        const fragSize = cleanMoof.length + frag.mdat.length;
        if (!Number.isSafeInteger(fragSize) || fragSize > 0x7FFFFFFF) return null;

        normalizedFrags.push(cleanMoof, frag.mdat);
        sidxEntries.push({
          referencedSize: fragSize,
          subsegmentDuration: durUnits
        });
        cursorUnits += durUnits;
      }

      const sidxBox = buildSidxBox(timescale, sidxEntries, expectedTrackId);
      const parts = [];
      if (ftypBytes) parts.push(ftypBytes);
      parts.push(patchedMoov, sidxBox, ...normalizedFrags);

      return new Blob(parts, { type: 'video/mp4' });
    }

    function patchSingleFileFmp4(arrayBuffer, segmentDurations = []) {
      const bytes = new Uint8Array(arrayBuffer);
      const topBoxes = parseTopBoxes(bytes);
      if (!topBoxes) throw new Error('Invalid MP4 top-level box structure');
      const ftypBox = topBoxes.find((b) => b.type === 'ftyp');
      const moovBox = topBoxes.find((b) => b.type === 'moov');
      if (!moovBox) return new Blob([bytes], { type: 'video/mp4' });

      const ftypBytes = ftypBox ? bytes.subarray(ftypBox.start, ftypBox.start + ftypBox.size) : null;
      const moovBytes = bytes.subarray(moovBox.start, moovBox.start + moovBox.size);

      const fragments = [];
      for (let i = 0; i < topBoxes.length; i++) {
        if (topBoxes[i].type === 'moof' && topBoxes[i + 1]?.type === 'mdat') {
          const moofSlice = bytes.subarray(topBoxes[i].start, topBoxes[i].start + topBoxes[i].size);
          const mdatSlice = bytes.subarray(topBoxes[i + 1].start, topBoxes[i + 1].start + topBoxes[i + 1].size);
          fragments.push({
            moof: moofSlice,
            mdat: mdatSlice,
            mdatHeaderLen: topBoxes[i + 1].headerLen || 8,
            origMoofFileOffset: topBoxes[i].start,
            origMdatFileOffset: topBoxes[i + 1].start
          });
          i++;
        } else if (topBoxes[i].type === 'moof') {
          throw new Error('Orphan moof box without mdat');
        }
      }

      if (fragments.length === 0) return new Blob([bytes], { type: 'video/mp4' });
      const normalized = finalizeNormalizedFragments(ftypBytes, moovBytes, fragments, segmentDurations);
      if (!normalized) throw new Error('Failed to normalize single-file fMP4 fragments');
      return normalized;
    }

    function assembleSeekableMp4(initBuffer, segmentBuffers, segmentDurations = []) {
      if (!initBuffer) {
        return new Blob(segmentBuffers.filter(Boolean), { type: 'video/mp4' });
      }
      const initBytes = new Uint8Array(initBuffer);
      const initBoxes = parseTopBoxes(initBytes);
      if (!initBoxes) throw new Error('Invalid MP4 init segment box structure');
      const ftypBox = initBoxes.find((b) => b.type === 'ftyp');
      const moovBox = initBoxes.find((b) => b.type === 'moov');
      if (!moovBox) {
        return new Blob([initBytes, ...segmentBuffers.filter(Boolean)], { type: 'video/mp4' });
      }

      const ftypBytes = ftypBox ? initBytes.subarray(ftypBox.start, ftypBox.start + ftypBox.size) : null;
      const moovBytes = initBytes.subarray(moovBox.start, moovBox.start + moovBox.size);

      const fragments = [];
      const expandedDurations = [];

      for (let s = 0; s < segmentBuffers.length; s++) {
        const segBuf = segmentBuffers[s];
        if (!segBuf) continue;
        const segBytes = new Uint8Array(segBuf);
        const segBoxes = parseTopBoxes(segBytes);
        if (!segBoxes) throw new Error(`Invalid MP4 media segment ${s} box structure`);
        const segDur = Number(segmentDurations?.[s]) || 2.0;

        const segPairs = [];
        for (let i = 0; i < segBoxes.length; i++) {
          if (segBoxes[i].type === 'moof' && segBoxes[i + 1]?.type === 'mdat') {
            segPairs.push({
              moof: segBytes.subarray(segBoxes[i].start, segBoxes[i].start + segBoxes[i].size),
              mdat: segBytes.subarray(segBoxes[i + 1].start, segBoxes[i + 1].start + segBoxes[i + 1].size),
              mdatHeaderLen: segBoxes[i + 1].headerLen || 8,
              origMoofFileOffset: segBoxes[i].start,
              origMdatFileOffset: segBoxes[i + 1].start
            });
            i++;
          } else if (segBoxes[i].type === 'moof') {
            throw new Error(`Orphan moof box in segment ${s}`);
          }
        }

        if (segPairs.length > 0) {
          const perPairDur = segDur / segPairs.length;
          for (const pair of segPairs) {
            fragments.push(pair);
            expandedDurations.push(perPairDur);
          }
        }
      }

      if (fragments.length === 0) return new Blob([initBytes, ...segmentBuffers.filter(Boolean)], { type: 'video/mp4' });
      const normalized = finalizeNormalizedFragments(ftypBytes, moovBytes, fragments, expandedDurations);
      if (!normalized) throw new Error('Failed to normalize assembled fMP4 segments');
      return normalized;
    }

    return {
      patchSingleFileFmp4,
      assembleSeekableMp4,
      _testHelpers: {
        parseTopBoxes,
        findChildBoxes,
        validateSingleTrackMoovStructure,
        getMdhdTimescale,
        patchMoovDurations,
        parseTrexDefaultsByTrackId,
        parseTfhdBox,
        parseTrunBox,
        computeMoofExactDurationUnits,
        normalizeMoofBox
      }
    };
  })();

  /**
   * 2. DEEP METADATA & QUALITY PARSER (STRICT ENTITY TRAITS + MEASURED HLS SPECS)
   */
  const MetadataParser = (() => {
    const VALID_TYPES = new Set([
      'albums',
      'songs',
      'playlists',
      'music-videos',
      'stations',
      'radio-episodes'
    ]);

    const TYPE_LABELS = {
      'albums': 'ALBUM',
      'playlists': 'PLAYLIST',
      'stations': 'Station',
      'music-videos': 'Music-Video',
      'songs': 'Song',
      'radio-episodes': 'Radio-Episode'
    };

    const TRAIT_DEFS = {
      'hi-res-lossless': { badge: 'Hi-Res Lossless', tone: 'hires', codec: 'ALAC' },
      'lossless':        { badge: 'Lossless',        tone: 'lossless', codec: 'ALAC' },
      'dolby-atmos':     { badge: 'Dolby Atmos',     tone: 'atmos', codec: 'EAC3-JOC' },
      'dolby-audio':     { badge: 'Dolby Audio',     tone: 'atmos', codec: 'AC3 / EAC3' },
      'spatial':         { badge: 'Dolby Atmos',     tone: 'atmos', codec: 'EAC3-JOC' },
      'lossy-stereo':    { badge: 'AAC Stereo',      tone: 'neutral', codec: 'AAC' }
    };

    function getPageStorefront() {
      const match = location.pathname.match(/^\/([a-z]{2})(?:\/|$)/i);
      if (match) return match[1].toLowerCase();
      try {
        const rawMk = pageWindow.MusicKit?.getInstance?.();
        const mk = rawMk?.wrappedJSObject || rawMk;
        if (mk?.storefrontId) return String(mk.storefrontId).toLowerCase();
      } catch (_) {}
      return 'us';
    }

    function extractDetailTargetFromUrl(pathname = location.pathname) {
      const match = pathname.match(/^(?:\/[a-z]{2})?\/(album|song|playlist|music-video|station|radio-episode)(?:\/[^/]+)?\/([0-9]{6,}|pl\.[a-zA-Z0-9-]+|ra\.[a-zA-Z0-9-]+)(?:[/?#]|$)/i);
      if (!match) return null;
      return {
        rawType: match[1].toLowerCase(),
        id: match[2]
      };
    }

    function formatDurationMs(ms) {
      const totalSec = Math.max(0, Math.round((Number(ms) || 0) / 1000));
      if (!totalSec) return '0:00';
      const hrs = Math.floor(totalSec / 3600);
      const mins = Math.floor((totalSec % 3600) / 60);
      const secs = totalSec % 60;
      if (hrs > 0) {
        return `${hrs} hr ${mins} min ${secs} sec`;
      }
      return `${mins}:${String(secs).padStart(2, '0')}`;
    }

    function extractAllTraits(entity) {
      const found = new Set();
      if (!entity || typeof entity !== 'object') return found;

      const attr = entity.attributes || {};
      const sources = [
        attr.audioTraits,
        attr.audioVariants,
        entity.meta?.audioTraits,
        entity.meta?.contentVersion?.audioTraits,
        attr.playParams?.audioTraits
      ];

      for (const src of sources) {
        if (Array.isArray(src)) {
          src.forEach((t) => {
            if (typeof t === 'string') found.add(t.toLowerCase());
          });
        }
      }

      if (attr.isDolbyAtmos || attr.hasDolbyAtmos || attr.supportsDolbyAtmos) {
        found.add('dolby-atmos');
      }

      return found;
    }

    function buildResourceMap(root) {
      const map = new Map();
      if (!root || typeof root !== 'object') return map;

      const visited = new WeakSet();
      function indexWalk(node) {
        if (!node || typeof node !== 'object' || visited.has(node)) return;
        visited.add(node);

        if (node.id && node.type && VALID_TYPES.has(node.type)) {
          const key = `${node.type}:${node.id}`;
          const existing = map.get(key);

          if (!existing) {
            map.set(key, {
              ...node,
              attributes: { ...(node.attributes || {}) },
              _mergedTraits: extractAllTraits(node)
            });
          } else {
            const incomingTraits = extractAllTraits(node);
            incomingTraits.forEach((t) => existing._mergedTraits.add(t));
            existing.attributes = {
              ...existing.attributes,
              ...(node.attributes || {})
            };
            if (!existing.relationships && node.relationships) {
              existing.relationships = node.relationships;
            }
          }
        }

        if (Array.isArray(node)) {
          for (let i = 0; i < node.length; i++) indexWalk(node[i]);
        } else {
          for (const k of Object.keys(node)) {
            if (k === 'style' || k === 'theme' || k === 'metrics') continue;
            indexWalk(node[k]);
          }
        }
      }

      indexWalk(root);
      return map;
    }

    function resolveCanonicalSongId(track, rawTrack) {
      const attr = track?.attributes || rawTrack?.attributes || {};
      if (attr.playParams?.catalogId) return String(attr.playParams.catalogId);
      if (attr.playParams?.id && /^\d+$/.test(String(attr.playParams.id))) return String(attr.playParams.id);
      const relCatalog = track?.relationships?.catalog?.data?.[0]?.id || rawTrack?.relationships?.catalog?.data?.[0]?.id;
      if (relCatalog) return String(relCatalog);
      return String(track?.id || rawTrack?.id || '');
    }

    function resolveTrackEntity(trackRef, resourceMap) {
      if (!trackRef) return null;
      const key = `${trackRef.type || 'songs'}:${trackRef.id}`;
      const resolved =
        resourceMap.get(key) ||
        resourceMap.get(`songs:${trackRef.id}`) ||
        resourceMap.get(`music-videos:${trackRef.id}`);

      const traits = extractAllTraits(trackRef);
      if (resolved && resolved._mergedTraits) {
        resolved._mergedTraits.forEach((t) => traits.add(t));
      }

      return {
        ...(resolved || trackRef),
        attributes: {
          ...(resolved?.attributes || {}),
          ...(trackRef.attributes || {})
        },
        _mergedTraits: traits
      };
    }

    function analyzeTrackItem(rawTrack, index, resourceMap, isPlaylist = false) {
      const track = resolveTrackEntity(rawTrack, resourceMap);
      const attr = track?.attributes || {};
      const traits = track?._mergedTraits || extractAllTraits(track);
      const codecs = new Set();

      let tier = 'AAC';
      let spec = 'AAC (catalog)';
      let channels = '2.0';
      let hasAtmos = false;
      let hasDolbyAudio = false;

      if (traits.has('hi-res-lossless')) {
        tier = 'Hi-Res';
        spec = 'Hi-Res Lossless (catalog)';
        codecs.add('ALAC');
      } else if (traits.has('lossless')) {
        tier = 'Lossless';
        spec = 'Lossless (catalog)';
        codecs.add('ALAC');
      }

      if (traits.has('dolby-atmos') || traits.has('spatial')) {
        hasAtmos = true;
        codecs.add('EAC3-JOC');
        channels = 'Atmos';
      } else if (traits.has('dolby-audio')) {
        hasDolbyAudio = true;
        codecs.add('AC3/EAC3');
        channels = '5.1/7.1';
      }

      if (codecs.size === 0 || traits.has('lossy-stereo')) {
        codecs.add('AAC');
      }

      const isVideo = track?.type === 'music-videos' || Boolean(attr.has4K || attr.hasHDR);
      let videoInfo = null;
      if (isVideo) {
        codecs.add('AVC/HEVC');
        videoInfo = attr.has4K ? '2160p (4K)' : '1080p (HD)';
        if (attr.hasHDR) videoInfo += ' • HDR';
      }

      const durationMs = Number(attr.durationInMillis) || 0;
      const catalogId = resolveCanonicalSongId(track, rawTrack);
      const hasLyricsFlag = (attr.hasLyrics === true || attr.hasTimeSyncedLyrics === true)
        ? true
        : (attr.hasLyrics === false ? false : null);

      const trackNum = isPlaylist ? (index + 1) : (Number(attr.trackNumber) || index + 1);
      const discNum = isPlaylist ? 1 : (Number(attr.discNumber) || 1);

      return {
        id: String(track?.id || rawTrack?.id || catalogId || ''),
        catalogId,
        type: track?.type || rawTrack?.type || 'songs',
        disc: discNum,
        num: trackNum,
        name: attr.name || `Track ${index + 1}`,
        artist: attr.artistName || '',
        albumName: attr.albumName || '',
        composer: attr.composerName || '',
        isrc: attr.isrc || '',
        url: attr.url || '',
        durationMs,
        durationStr: formatDurationMs(durationMs),
        hasLyrics: hasLyricsFlag,
        hasTimeSyncedLyrics: Boolean(attr.hasTimeSyncedLyrics),
        tier,
        hasAtmos,
        hasDolbyAudio,
        codecs: Array.from(codecs),
        spec: isVideo ? videoInfo : spec,
        channels: isVideo ? (hasAtmos ? 'Atmos' : 'Stereo') : channels,
        isMaster: Boolean(attr.isAppleDigitalMaster),
        isVideo
      };
    }

    function findPrimaryEntity(targetId, resourceMap) {
      if (!targetId) return null;
      for (const type of VALID_TYPES) {
        const hit = resourceMap.get(`${type}:${targetId}`);
        if (hit && hit.attributes && hit.attributes.name) return hit;
      }
      return null;
    }

    function resolveDotTone({ type, hasHiRes, hasDolbyAtmos }) {
      if (type === 'music-videos') return 'dot-red';
      if (type === 'radio-episodes' || type === 'stations') return 'dot-crimson';
      if (hasHiRes && hasDolbyAtmos) return 'dot-red';
      if (hasHiRes && !hasDolbyAtmos) return 'dot-indigo';
      return 'dot-crimson';
    }

    function stripHtmlTags(raw) {
      if (!raw) return '';
      return String(raw)
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .trim();
    }

    function extractEntityArtists(entity, attr, resourceMap) {
      const names = [];
      const seen = new Set();
      const addArtistName = (raw) => {
        if (typeof raw !== 'string') return;
        const clean = raw.trim();
        if (!clean) return;
        const key = clean.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        names.push(clean);
      };

      const artistRefs = Array.isArray(entity?.relationships?.artists?.data)
        ? entity.relationships.artists.data
        : [];
      for (const ref of artistRefs) {
        if (!ref) continue;
        const directName = ref.attributes?.name;
        if (directName) {
          addArtistName(directName);
          continue;
        }
        if (ref.id && resourceMap) {
          const resolved = resourceMap.get(`${ref.type || 'artists'}:${ref.id}`);
          if (resolved?.attributes?.name) addArtistName(resolved.attributes.name);
        }
      }

      if (names.length === 0) {
        if (Array.isArray(attr?.artistNames)) {
          attr.artistNames.forEach(addArtistName);
        }
        const primaryStr = attr?.artistName || attr?.curatorName || attr?.hostName || '';
        if (primaryStr) {
          addArtistName(primaryStr);
        }
      }

      return names;
    }

    function extractValidReleaseYear(rawDate) {
      if (!rawDate) return '';
      const m = String(rawDate).trim().match(/^(\d{4})(?:-\d{2}(?:-\d{2})?)?/);
      if (!m) return '';
      const yr = Number(m[1]);
      return (Number.isInteger(yr) && yr >= 1900 && yr <= 2100) ? String(yr) : '';
    }

    function buildRecord(entity, resourceMap) {
      if (!entity || !entity.attributes) return null;

      const attr = entity.attributes;
      const type = entity.type || 'unknown';
      const isPlaylist = type === 'playlists';
      const badges = [];
      const seenBadges = new Set();
      const codecs = new Set();

      const addBadge = (label, tone) => {
        if (!seenBadges.has(label)) {
          seenBadges.add(label);
          badges.push({ label, tone });
        }
      };

      let rawTracks = Array.isArray(entity.relationships?.tracks?.data)
        ? entity.relationships.tracks.data
        : [];

      if (rawTracks.length === 0 && (type === 'albums' || type === 'playlists')) {
        const albumNameLower = String(attr.name || '').toLowerCase();
        const collected = [];
        for (const [key, val] of resourceMap.entries()) {
          if (key.startsWith('songs:') || key.startsWith('music-videos:')) {
            const tAttr = val.attributes || {};
            const belongsToAlbum = type === 'albums'
              ? (tAttr.albumName && tAttr.albumName.toLowerCase() === albumNameLower)
              : false;
            if (belongsToAlbum) collected.push(val);
          }
        }
        collected.sort((a, b) => (a.attributes?.trackNumber || 0) - (b.attributes?.trackNumber || 0));
        rawTracks = collected;
      }

      if (rawTracks.length === 0 && (type === 'songs' || type === 'music-videos')) {
        rawTracks = [entity];
      }

      const parsedTracks = rawTracks.map((t, idx) => analyzeTrackItem(t, idx, resourceMap, isPlaylist));

      const breakdown = {
        total: parsedTracks.length,
        hiRes: 0,
        lossless: 0,
        atmos: 0,
        aacOnly: 0,
        videos: 0
      };

      let totalDurationMs = Number(attr.durationInMillis) || 0;
      if (!totalDurationMs && parsedTracks.length > 0) {
        totalDurationMs = parsedTracks.reduce((acc, t) => acc + (t.durationMs || 0), 0);
      }

      parsedTracks.forEach((t) => {
        if (t.tier === 'Hi-Res') breakdown.hiRes++;
        else if (t.tier === 'Lossless') breakdown.lossless++;
        else breakdown.aacOnly++;

        if (t.hasAtmos || t.hasDolbyAudio) breakdown.atmos++;
        if (t.isVideo) breakdown.videos++;
        t.codecs.forEach((c) => codecs.add(c));
      });

      const containerTraits = entity._mergedTraits || extractAllTraits(entity);
      containerTraits.forEach((trait) => {
        const def = TRAIT_DEFS[trait];
        if (def) {
          addBadge(def.badge, def.tone);
          codecs.add(def.codec);
        }
      });

      if (breakdown.hiRes > 0) addBadge('Hi-Res Lossless', 'hires');
      else if (breakdown.lossless > 0) addBadge('Lossless', 'lossless');

      if (breakdown.atmos > 0 || containerTraits.has('dolby-atmos')) {
        addBadge('Dolby Atmos', 'atmos');
        codecs.add('EAC3-JOC');
      } else if (containerTraits.has('dolby-audio')) {
        addBadge('Dolby Audio', 'atmos');
        codecs.add('AC3 / EAC3');
      }

      const hasMaster = Boolean(attr.isAppleDigitalMaster || parsedTracks.some((t) => t.isMaster));
      if (hasMaster) {
        addBadge('Apple Digital Master', 'master');
      }

      const hasHiRes = seenBadges.has('Hi-Res Lossless') || breakdown.hiRes > 0;
      const hasLossless = hasHiRes || seenBadges.has('Lossless') || breakdown.lossless > 0;
      const hasDolbyAtmos = seenBadges.has('Dolby Atmos') || containerTraits.has('dolby-atmos');

      let maxSpec = 'AAC (catalog)';
      if (hasHiRes) maxSpec = 'Hi-Res Lossless (catalog)';
      else if (hasLossless) maxSpec = 'Lossless (catalog)';

      let channels = seenBadges.has('Dolby Atmos')
        ? 'Dolby Atmos (Spatial)'
        : (seenBadges.has('Dolby Audio') ? 'Dolby Audio (5.1/7.1)' : 'Stereo (2.0)');

      let videoRes = null;
      if (type === 'music-videos') {
        codecs.add('AVC / HEVC');
        videoRes = attr.has4K ? '2160p (4K)' : '1080p (HD)';
        if (attr.hasHDR) addBadge('HDR / Dolby Vision', 'master');
        maxSpec = videoRes;
      } else if (type === 'stations' || type === 'radio-episodes') {
        codecs.add('AAC-LC / HE-AAC');
        maxSpec = 'Adaptive Radio (AAC)';
      }

      if (codecs.size === 0) codecs.add('AAC');

      const dotTone = resolveDotTone({ type, hasHiRes, hasDolbyAtmos });
      const displayType = TYPE_LABELS[type] || type;
      const releaseYear = extractValidReleaseYear(attr.releaseDate);
      const isrc = attr.isrc || parsedTracks.find((t) => t.isrc)?.isrc || '';

      const edVideo = attr.editorialVideo || {};
      const motionSquare =
        edVideo.motionDetailSquare?.video ||
        edVideo.motionSquareVideo1x1?.video ||
        '';
      const motionTall =
        edVideo.motionDetailTall?.video ||
        edVideo.motionTallVideo3x4?.video ||
        '';

      const contentRating = attr.contentRating === 'explicit'
        ? 'Explicit'
        : (attr.contentRating === 'clean' ? 'Clean' : 'Not Explicit');

      const flags = [];
      if (attr.isSingle) flags.push('Single');
      if (attr.isCompilation) flags.push('Compilation');
      if (attr.isLive) flags.push('Live');
      if (attr.isComplete) flags.push('Complete Master');
      if (hasMaster) flags.push('Apple Digital Master');

      const editorialNotes = stripHtmlTags(
        attr.editorialNotes?.standard || attr.editorialNotes?.short || attr.description?.standard || ''
      );
      const tracksNextUrl = entity.relationships?.tracks?.next || '';
      const tracksPaginationState = entity.relationships?.tracks?._paginationState || (tracksNextUrl ? 'loading' : 'complete');
      const tracksPaginationNote = entity.relationships?.tracks?._paginationNote || (tracksNextUrl ? 'Loading additional tracks...' : '');
      const entityArtists = extractEntityArtists(entity, attr, resourceMap);
      const primaryArtistDisplay = entityArtists.length > 0
        ? entityArtists.join(', ')
        : (attr.artistName || attr.curatorName || '');

      return {
        id: String(entity.id),
        type,
        displayType,
        title: attr.name || '',
        artist: primaryArtistDisplay,
        artists: entityArtists,
        releaseYear,
        dotTone,
        quality: {
          badges,
          codecs: Array.from(codecs),
          verifiedFormats: [],
          maxSpec,
          channels,
          videoRes,
          hasMaster,
          breakdown,
          tracks: parsedTracks
        },
        metadata: {
          releaseDate: attr.releaseDate || 'N/A',
          recordLabel: attr.recordLabel || 'N/A',
          copyright: attr.copyright || 'N/A',
          upc: attr.upc || '',
          isrc: isrc || '',
          totalDurationStr: totalDurationMs > 0 ? formatDurationMs(totalDurationMs) : 'N/A',
          contentRating,
          flagsText: flags.length ? flags.join(' • ') : 'Standard Release',
          editorialNotes,
          genreNames: Array.isArray(attr.genreNames) ? attr.genreNames.filter((g) => g !== 'Music') : [],
          url: attr.url || location.href,
          tracksNextUrl,
          tracksPaginationState,
          tracksPaginationNote
        },
        assets: {
          artworkUrl: attr.artwork?.url || '',
          artworkWidth: attr.artwork?.width || 3000,
          artworkHeight: attr.artwork?.height || 3000,
          motionSquareUrl: motionSquare,
          motionTallUrl: motionTall
        }
      };
    }

    function parsePayload(jsonBlob) {
      if (!jsonBlob || typeof jsonBlob !== 'object') return null;
      const target = extractDetailTargetFromUrl(location.pathname);
      if (!target) return null;

      const resourceMap = buildResourceMap(jsonBlob);
      if (resourceMap.size === 0) return null;

      const primary = findPrimaryEntity(target.id, resourceMap);
      if (!primary || !primary.attributes?.name) return null;

      return buildRecord(primary, resourceMap);
    }

    function parseHlsManifest(manifestText, url = '') {
      if (/motionDetail|editorialVideo|mv-.*square|mv-.*tall|VIDEO_|video-cover/i.test(url)) return;

      const current = BoundedStore.getActive();
      if (!current) return;

      try {
        const rawMk = pageWindow.MusicKit?.getInstance?.();
        const mk = rawMk?.wrappedJSObject || rawMk;
        const npItem = mk?.nowPlayingItem;
        if (npItem) {
          const npId = String(npItem.id || npItem.songId || '');
          const belongs = current.id === npId || current.quality.tracks.some((t) => t.id === npId || t.catalogId === npId);
          if (!belongs) return;
        }
      } catch (_) {}

      const parsed = extractSpecFromManifestText(manifestText, current.type === 'music-videos');
      if ((!parsed.codecs || parsed.codecs.length === 0) && !parsed.maxSpec && (!parsed.formats || parsed.formats.length === 0)) return;

      const mergedCodecs = Array.from(new Set([...current.quality.codecs, ...parsed.codecs]));
      const updatedVideo = current.type === 'music-videos' && parsed.maxResolutionLabel
        ? parsed.maxResolutionLabel
        : current.quality.videoRes;

      const updatedMaxSpec = current.type !== 'music-videos' && parsed.maxSpec
        ? parsed.maxSpec
        : current.quality.maxSpec;

      BoundedStore.set(current.id, {
        ...current,
        quality: {
          ...current.quality,
          codecs: mergedCodecs,
          verifiedFormats: Array.isArray(parsed.formats) ? parsed.formats : [],
          maxSpec: updatedMaxSpec,
          videoRes: updatedVideo
        }
      });
    }

    function extractSpecFromManifestText(manifestText, isMusicVideo = false) {
      const lines = String(manifestText || '').split(/\r?\n/);
      const codecs = new Set();
      const formats = [];
      let maxResolution = null;

      const validBitDepth = (n) => n === 16 || n === 24;
      const validSampleRate = (n) => [44100, 48000, 88200, 96000, 176400, 192000].includes(n);

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('#')) continue;
        const isStream = line.startsWith('#EXT-X-STREAM-INF');
        const isMedia = line.startsWith('#EXT-X-MEDIA');
        // Quality metadata can be carried in rendition attributes, not only CODECS.
        if (!isStream && !isMedia && !/^#EXT-X-(?:I-FRAME-STREAM-INF|SESSION-DATA)/i.test(line)) continue;

        const lineCodecs = new Set();
        const codecMatch = line.match(/(?:^|,)\s*CODECS="([^"]+)"/i);
        if (codecMatch) {
          codecMatch[1].split(',').forEach((c) => {
            const clean = c.trim().toLowerCase();
            if (clean.startsWith('alac')) { codecs.add('ALAC'); lineCodecs.add('ALAC'); }
            else if (clean.startsWith('ec-3')) { codecs.add('EAC3'); lineCodecs.add('EAC3'); }
            else if (clean.startsWith('ac-4')) { codecs.add('AC4'); lineCodecs.add('AC4'); }
            else if (clean.startsWith('mp4a')) { codecs.add('AAC'); lineCodecs.add('AAC'); }
            else if (isMusicVideo && (clean.startsWith('hvc1') || clean.startsWith('hev1'))) { codecs.add('HEVC'); lineCodecs.add('HEVC'); }
            else if (isMusicVideo && clean.startsWith('avc1')) { codecs.add('AVC'); lineCodecs.add('AVC'); }
          });
        }

        let lineSampleRateHz = 0;
        let lineBitDepth = 0;
        // Apple rendition IDs may encode either ...-96000-24 or ...-24-96000.
        const idText = [line, ...Array.from(line.matchAll(/(?:GROUP-ID|NAME|URI)="([^"]+)"/gi), m => m[1])].join(' ');
        const alacId = idText.match(/alac[-_][a-z0-9-]*?(?:(44100|48000|88200|96000|176400|192000)[-_](16|24)|(16|24)[-_](44100|48000|88200|96000|176400|192000))(?!\d)/i);
        if (alacId) {
          if (alacId[1] && alacId[2]) {
            lineSampleRateHz = Number(alacId[1]);
            lineBitDepth = Number(alacId[2]);
          } else {
            lineBitDepth = Number(alacId[3]);
            lineSampleRateHz = Number(alacId[4]);
          }
          codecs.add('ALAC');
          lineCodecs.add('ALAC');
        }

        // Explicit attributes are accepted only when both values are on this same rendition line.
        const sampleAttr = line.match(/(?:^|,)\s*SAMPLE-RATE=(?:"([0-9.]+)"|([0-9.]+))/i);
        const bitAttr = line.match(/(?:^|,)\s*BIT-DEPTH=(?:"(\d+)"|(\d+))/i);
        if (sampleAttr) {
          const n = Number(sampleAttr[1] || sampleAttr[2]);
          const hz = n > 0 && n < 1000 ? Math.round(n * 1000) : Math.round(n);
          if (validSampleRate(hz)) lineSampleRateHz = hz;
        }
        if (bitAttr) {
          const n = Number(bitAttr[1] || bitAttr[2]);
          if (validBitDepth(n)) lineBitDepth = n;
        }

        const khzMatch = line.match(/(?:^|[^0-9.])(\d{2,3}(?:\.\d)?)\s*kHz(?![0-9.])/i);
        if (!lineSampleRateHz && khzMatch) {
          const hz = Math.round(Number(khzMatch[1]) * 1000);
          if (validSampleRate(hz)) lineSampleRateHz = hz;
        }
        const bitMatch = line.match(/(?:^|[^0-9.])(16|24)[-\s]?bit(?=$|[^a-z0-9])/i);
        if (!lineBitDepth && bitMatch) lineBitDepth = Number(bitMatch[1]);

        if (isMusicVideo) {
          const resMatch = line.match(/RESOLUTION=(\d+x\d+)/i);
          if (resMatch) {
            const [w, h] = resMatch[1].split('x').map(Number);
            if (!maxResolution || h > maxResolution.h) {
              maxResolution = { h, label: h >= 2160 ? `${w}×${h} (4K)` : `${w}×${h}` };
            }
          }
        }

        if (lineCodecs.size > 0 || lineSampleRateHz > 0 || lineBitDepth > 0) {
          const isAlacRendition = lineCodecs.has('ALAC');
          formats.push({
            codecs: Array.from(lineCodecs),
            bitDepth: isAlacRendition && lineBitDepth > 0 ? lineBitDepth : null,
            sampleRateHz: isAlacRendition && lineSampleRateHz > 0 ? lineSampleRateHz : null
          });
        }
      }

      let maxSpec = null;
      const exactPairs = formats.filter(f => f.codecs.includes('ALAC') && f.bitDepth > 0 && f.sampleRateHz > 0);
      if (exactPairs.length > 0) {
        const best = exactPairs.reduce((a, b) => b.sampleRateHz > a.sampleRateHz ? b : a);
        const khzLabel = best.sampleRateHz % 1000 === 0
          ? `${best.sampleRateHz / 1000} kHz`
          : `${(best.sampleRateHz / 1000).toFixed(1)} kHz`;
        maxSpec = `${best.bitDepth}-bit / ${khzLabel} (Manifest max • 1 track)`;
      }

      return {
        codecs: Array.from(codecs),
        formats,
        maxSpec,
        maxResolutionLabel: maxResolution ? maxResolution.label : null
      };
    }

    return {
      getPageStorefront,
      extractDetailTargetFromUrl,
      buildResourceMap,
      buildRecord,
      parsePayload,
      parseHlsManifest,
      extractSpecFromManifestText
    };
  })();

  /**
   * 2B. TTML LYRICS PARSER (CLEAN LYRICS + CENTISECOND ROUNDING + <transliterations> + SINGLE-PARENS BG VOCALS)
   */
  const LyricsParser = (() => {
    function parseTtmlSeconds(ts) {
      if (!ts) return null;
      const parts = String(ts).trim().split(':');
      let seconds = 0;
      if (parts.length === 3) {
        seconds = Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
      } else if (parts.length === 2) {
        seconds = Number(parts[0]) * 60 + Number(parts[1]);
      } else if (parts.length === 1) {
        seconds = Number(parts[0].replace(/s$/i, ''));
      }
      return Number.isNaN(seconds) ? null : seconds;
    }

    function formatLrcTimestamp(totalSeconds) {
      const totalCentis = Math.max(0, Math.round((Number(totalSeconds) || 0) * 100));
      const mins = Math.floor(totalCentis / 6000);
      const remCentis = totalCentis % 6000;
      const secs = Math.floor(remCentis / 100);
      const cs = remCentis % 100;
      return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
    }

    function applyOffsetToLrc(lrcText, offsetSec = 0) {
      if (!lrcText || !offsetSec) return lrcText;
      return lrcText.replace(/(\[|<)(\d{2,}):(\d{2}\.\d{2})(\]|>)/g, (_, open, mm, ss, close) => {
        const origSec = Number(mm) * 60 + Number(ss);
        const shifted = formatLrcTimestamp(origSec + offsetSec);
        return `${open}${shifted}${close}`;
      });
    }

    function normalizeLocaleTag(rawLang) {
      return String(rawLang || '').trim().replace(/_/g, '-').toLowerCase();
    }

    function getLocalePriorityScore(rawLang) {
      const tag = normalizeLocaleTag(rawLang);
      if (!tag) return 1;
      const navRaw = (typeof navigator !== 'undefined' && navigator && typeof navigator.language === 'string')
        ? navigator.language
        : '';
      const navTag = normalizeLocaleTag(navRaw);
      const navPrimary = navTag ? navTag.split('-')[0] : '';
      const tagPrimary = tag.split('-')[0];
      if (navTag && tag === navTag) return 4;
      if (navPrimary && tagPrimary === navPrimary) return 3;
      if (tagPrimary === 'en') return 2;
      return 1;
    }

    function extractHeadAnnotations(doc) {
      const translitMap = new Map();
      const translationMap = new Map();
      const translitScores = new Map();
      const translationScores = new Map();

      const allTextNodes = Array.from(doc.getElementsByTagNameNS('*', 'text'));
      for (const node of allTextNodes) {
        const key = node.getAttribute('itunes:key') || node.getAttribute('key') || node.getAttribute('for') || '';
        if (!key) continue;
        const val = (node.textContent || '').replace(/\s+/g, ' ').trim();
        if (!val) continue;

        let parent = node.parentNode;
        let isTranslit = false;
        let isTranslation = false;
        let ancestorLang = node.getAttribute('xml:lang') || node.getAttribute('lang') || '';
        while (parent && parent.nodeType === 1) {
          const pName = (parent.localName || parent.nodeName || '').toLowerCase();
          if (!ancestorLang) {
            ancestorLang = parent.getAttribute('xml:lang') || parent.getAttribute('lang') || '';
          }
          if (pName.includes('transliteration')) { isTranslit = true; break; }
          if (pName.includes('translation')) { isTranslation = true; break; }
          parent = parent.parentNode;
        }
        const score = getLocalePriorityScore(ancestorLang);
        if (isTranslit) {
          if (!translitMap.has(key) || score > translitScores.get(key)) {
            translitMap.set(key, val);
            translitScores.set(key, score);
          }
        } else if (isTranslation) {
          if (!translationMap.has(key) || score > translationScores.get(key)) {
            translationMap.set(key, val);
            translationScores.set(key, score);
          }
        }
      }

      return { translitMap, translationMap };
    }

    function parseTtmlXml(ttmlXml, meta = {}) {
      if (!ttmlXml || typeof ttmlXml !== 'string') return null;
      try {
        const doc = new DOMParser().parseFromString(ttmlXml, 'application/xml');
        if (doc.getElementsByTagName('parsererror').length > 0 || doc.getElementsByTagNameNS('*', 'parsererror').length > 0) {
          Diagnostics.log('LyricsParser', 'Malformed TTML XML (parsererror)');
          return null;
        }
        const ttRoot = doc.documentElement;
        const timingAttr = (ttRoot?.getAttribute('itunes:timing') || ttRoot?.getAttribute('timing') || '').toLowerCase();
        const isUnsynced = timingAttr === 'none';

        const paragraphs = Array.from(doc.getElementsByTagNameNS('*', 'p'));
        if (!paragraphs.length) return null;

        const { translitMap, translationMap } = extractHeadAnnotations(doc);

        const headerLines = [];
        if (meta.title) headerLines.push(`[ti:${meta.title}]`);
        if (meta.artist) headerLines.push(`[ar:${meta.artist}]`);
        if (meta.album) headerLines.push(`[al:${meta.album}]`);

        const syllableLines = [...headerLines];
        const syllableRomajiLines = [...headerLines];
        const lineSyncedLines = [...headerLines];
        const lineSyncedRomajiLines = [...headerLines];
        const plainLines = [];
        const plainRomajiLines = [];
        let hasSyllable = false;
        let hasRomanization = translitMap.size > 0 || translationMap.size > 0;

        for (const p of paragraphs) {
          const lineBeginSec = isUnsynced ? null : parseTtmlSeconds(p.getAttribute('begin'));
          const lineBegin = lineBeginSec !== null ? formatLrcTimestamp(lineBeginSec) : null;
          const lineKey = p.getAttribute('itunes:key') || p.getAttribute('key') || '';

          const allSpans = Array.from(p.getElementsByTagNameNS('*', 'span'));
          const timedSpans = isUnsynced ? [] : allSpans.filter((s) => s.getAttribute('begin'));

          let secondaryText = (lineKey && (translitMap.get(lineKey) || translationMap.get(lineKey))) || '';
          if (!secondaryText) {
            const romajiSpans = allSpans.filter((s) => {
              const role = (s.getAttribute('ttm:role') || s.getAttribute('role') || '').toLowerCase();
              const lang = (s.getAttribute('xml:lang') || s.getAttribute('lang') || '').toLowerCase();
              return role.includes('roman') || role.includes('translit') || lang.endsWith('-latn');
            });
            secondaryText = romajiSpans.map((s) => (s.textContent || '').trim()).filter(Boolean).join(' ').trim();
          }
          if (secondaryText) hasRomanization = true;

          if (timedSpans.length > 1) {
            hasSyllable = true;
            let syllableBody = '';
            let plainSentence = '';

            const walkChildren = (node, inBgVocal = false) => {
              for (const child of Array.from(node.childNodes)) {
                if (child.nodeType === 3) {
                  const rawText = child.nodeValue || '';
                  if (/^\s+$/.test(rawText)) {
                    if (plainSentence.length > 0 && !plainSentence.endsWith(' ')) {
                      syllableBody += ' ';
                      plainSentence += ' ';
                    }
                  } else if (rawText) {
                    let normalized = rawText.replace(/\s+/g, ' ');
                    if (normalized.startsWith(' ') && plainSentence.endsWith(' ')) {
                      normalized = normalized.slice(1);
                    }
                    syllableBody += normalized;
                    plainSentence += normalized;
                  }
                } else if (child.nodeType === 1) {
                  const localName = (child.localName || child.nodeName || '').toLowerCase();
                  const role = (child.getAttribute('ttm:role') || child.getAttribute('role') || '').toLowerCase();
                  const lang = (child.getAttribute('xml:lang') || child.getAttribute('lang') || '').toLowerCase();
                  if (role.includes('roman') || role.includes('translit') || lang.endsWith('-latn')) {
                    continue;
                  }
                  const isBgSpan = !inBgVocal && (role === 'x-bg' || role.includes('background'));
                  if (isBgSpan) {
                    const rawBgText = (child.textContent || '').trim();
                    const alreadyWrapped = /^[\(（].*[\)）]$/.test(rawBgText);
                    if (plainSentence.length > 0 && !plainSentence.endsWith(' ')) {
                      syllableBody += ' ';
                      plainSentence += ' ';
                    }
                    if (!alreadyWrapped) {
                      syllableBody += '(';
                      plainSentence += '(';
                    }
                    walkChildren(child, true);
                    if (!alreadyWrapped) {
                      syllableBody += ')';
                      plainSentence += ')';
                    }
                    continue;
                  }

                  if (localName === 'br') {
                    if (plainSentence.length > 0 && !plainSentence.endsWith(' ')) {
                      syllableBody += ' ';
                      plainSentence += ' ';
                    }
                  } else if (localName === 'span' && child.getAttribute('begin')) {
                    const spSec = parseTtmlSeconds(child.getAttribute('begin'));
                    const spTime = spSec !== null ? formatLrcTimestamp(spSec) : null;
                    let spText = (child.textContent || '').replace(/\s+/g, ' ');
                    if (spText.startsWith(' ') && plainSentence.endsWith(' ')) {
                      spText = spText.slice(1);
                    }
                    if (spText) {
                      syllableBody += spTime ? `<${spTime}>${spText}` : spText;
                      plainSentence += spText;
                    }
                  } else {
                    walkChildren(child, inBgVocal);
                  }
                }
              }
            };

            walkChildren(p, false);

            const cleanPlain = plainSentence.replace(/\s+/g, ' ').trim();
            let cleanSyllable = syllableBody.trim();

            // Resolve the syllable line's actual end without borrowing the next line's start.
            // Priority: paragraph end -> paragraph begin + dur -> final timed span end -> span begin + dur.
            let lineEndSec = isUnsynced ? null : parseTtmlSeconds(p.getAttribute('end'));
            if (lineEndSec === null && !isUnsynced && lineBeginSec !== null) {
              const paragraphDur = parseTtmlSeconds(p.getAttribute('dur'));
              if (paragraphDur !== null && paragraphDur >= 0) {
                lineEndSec = lineBeginSec + paragraphDur;
              }
            }
            if (lineEndSec === null && !isUnsynced && timedSpans.length) {
              const lastTimedSpan = timedSpans[timedSpans.length - 1];
              lineEndSec = parseTtmlSeconds(lastTimedSpan.getAttribute('end'));
              if (lineEndSec === null) {
                const spanBegin = parseTtmlSeconds(lastTimedSpan.getAttribute('begin'));
                const spanDur = parseTtmlSeconds(lastTimedSpan.getAttribute('dur'));
                if (spanBegin !== null && spanDur !== null && spanDur >= 0) {
                  lineEndSec = spanBegin + spanDur;
                }
              }
            }
            if (lineEndSec !== null && Number.isFinite(lineEndSec)) {
              const endMarker = `<${formatLrcTimestamp(lineEndSec)}>`;
              if (!cleanSyllable.endsWith(endMarker)) cleanSyllable += endMarker;
            }

            if (cleanPlain) {
              const sylRow = lineBegin ? `[${lineBegin}]${cleanSyllable}` : cleanSyllable;
              const syncRow = lineBegin ? `[${lineBegin}] ${cleanPlain}` : cleanPlain;

              syllableLines.push(sylRow);
              syllableRomajiLines.push(sylRow);
              lineSyncedLines.push(syncRow);
              lineSyncedRomajiLines.push(syncRow);
              plainLines.push(cleanPlain);
              plainRomajiLines.push(cleanPlain);

              if (secondaryText && secondaryText !== cleanPlain) {
                const romRow = lineBegin ? `[${lineBegin}] ${secondaryText}` : secondaryText;
                syllableRomajiLines.push(romRow);
                lineSyncedRomajiLines.push(romRow);
                plainRomajiLines.push(secondaryText);
              }
            }
          } else {
            let text = '';
            const collectSimple = (node, inBgVocal = false) => {
              for (const child of Array.from(node.childNodes)) {
                if (child.nodeType === 3) {
                  text += child.nodeValue || '';
                } else if (child.nodeType === 1) {
                  const localName = (child.localName || child.nodeName || '').toLowerCase();
                  const role = (child.getAttribute('ttm:role') || child.getAttribute('role') || '').toLowerCase();
                  const lang = (child.getAttribute('xml:lang') || child.getAttribute('lang') || '').toLowerCase();
                  if (role.includes('roman') || role.includes('translit') || lang.endsWith('-latn')) continue;
                  if (localName === 'br') {
                    text += ' ';
                    continue;
                  }
                  const isBgSpan = !inBgVocal && (role === 'x-bg' || role.includes('background'));
                  if (isBgSpan) {
                    const rawBgText = (child.textContent || '').trim();
                    const alreadyWrapped = /^[\(（].*[\)）]$/.test(rawBgText);
                    text += alreadyWrapped ? ' ' : ' (';
                    collectSimple(child, true);
                    if (!alreadyWrapped) text += ')';
                    continue;
                  }
                  collectSimple(child, inBgVocal);
                }
              }
            };
            collectSimple(p, false);
            text = text.replace(/\s+/g, ' ').trim();
            if (!text) continue;

            const stdLine = lineBegin ? `[${lineBegin}] ${text}` : text;
            syllableLines.push(stdLine);
            syllableRomajiLines.push(stdLine);
            lineSyncedLines.push(stdLine);
            lineSyncedRomajiLines.push(stdLine);
            plainLines.push(text);
            plainRomajiLines.push(text);

            if (secondaryText && secondaryText !== text) {
              const romLine = lineBegin ? `[${lineBegin}] ${secondaryText}` : secondaryText;
              syllableRomajiLines.push(romLine);
              lineSyncedRomajiLines.push(romLine);
              plainRomajiLines.push(secondaryText);
            }
          }
        }

        if (!plainLines.length) return null;

        return {
          hasSyllable,
          hasRomanization,
          syllableLrc: syllableLines.join('\n'),
          syllableRomajiLrc: syllableRomajiLines.join('\n'),
          syncedLrc: lineSyncedLines.join('\n'),
          syncedRomajiLrc: lineSyncedRomajiLines.join('\n'),
          normalLrc: [...headerLines, ...plainLines].join('\n'),
          normalRomajiLrc: [...headerLines, ...plainRomajiLines].join('\n'),
          lineCount: plainLines.length
        };
      } catch (err) {
        Diagnostics.log('LyricsParser', err?.message || 'XML parse error');
        return null;
      }
    }

    function formatLyricOutput(lyricData, mode, { offsetSec = 0, includeRomaji = false } = {}) {
      if (!lyricData) return '';
      let raw = '';
      if (mode === 'normal') {
        raw = (includeRomaji && lyricData.hasRomanization) ? lyricData.normalRomajiLrc : lyricData.normalLrc;
        return raw;
      }
      if (mode === 'syllable' && lyricData.hasSyllable) {
        raw = (includeRomaji && lyricData.hasRomanization) ? lyricData.syllableRomajiLrc : lyricData.syllableLrc;
      } else {
        raw = (includeRomaji && lyricData.hasRomanization) ? lyricData.syncedRomajiLrc : lyricData.syncedLrc;
      }
      return applyOffsetToLrc(raw, offsetSec);
    }

    return { parseTtmlXml, formatLyricOutput };
  })();

  /**
   * 3. NETWORK, SSR & SUBSCRIBER TOKEN INTERCEPTOR
   */
  const NetworkInterceptor = (() => {
    let initialSsrParsed = false;
    let capturedAuthToken = null;
    let capturedMediaUserToken = null;

    function isAppleMusicHost(urlStr) {
      if (!urlStr) return false;
      try {
        const u = new URL(urlStr, location.origin);
        return u.hostname === 'music.apple.com' || u.hostname.endsWith('.music.apple.com');
      } catch (_) {
        return false;
      }
    }

    function isAppleMediaHost(urlStr) {
      if (!urlStr) return false;
      try {
        const u = new URL(urlStr, location.origin);
        if (u.protocol !== 'https:') return false;
        const host = u.hostname.toLowerCase();
        return host === 'apple.com' ||
          host.endsWith('.apple.com') ||
          host === 'mzstatic.com' ||
          host.endsWith('.mzstatic.com') ||
          host.endsWith('.aaplimg.com');
      } catch (_) {
        return false;
      }
    }

    function captureHeaders(headersObj, requestUrl = '') {
      if (!headersObj || (requestUrl && !isAppleMusicHost(requestUrl))) return;
      try {
        if (typeof headersObj.forEach === 'function') {
          headersObj.forEach((val, key) => {
            const k = key.toLowerCase();
            if (k === 'authorization' && val) {
              capturedAuthToken = val.startsWith('Bearer ') ? val : `Bearer ${val}`;
              Diagnostics.status.tokenFound = true;
            }
            if (k === 'media-user-token' && val) {
              capturedMediaUserToken = val;
              Diagnostics.status.userTokenFound = true;
            }
          });
        } else if (typeof headersObj === 'object') {
          for (const [key, val] of Object.entries(headersObj)) {
            const k = key.toLowerCase();
            if (k === 'authorization' && val) {
              const s = String(val);
              capturedAuthToken = s.startsWith('Bearer ') ? s : `Bearer ${s}`;
              Diagnostics.status.tokenFound = true;
            }
            if (k === 'media-user-token' && val) {
              capturedMediaUserToken = String(val);
              Diagnostics.status.userTokenFound = true;
            }
          }
        }
      } catch (_) {}
    }

    function resolveSubscriberTokens() {
      let authHeader = capturedAuthToken;
      let userToken = capturedMediaUserToken;
      let storefront = '';

      try {
        const rawMk = pageWindow.MusicKit?.getInstance?.();
        const mk = rawMk?.wrappedJSObject || rawMk;
        if (mk) {
          const dev = mk.developerToken || mk._bag?.developerToken;
          if (!authHeader && dev) authHeader = `Bearer ${String(dev)}`;
          if (!userToken && mk.musicUserToken) userToken = String(mk.musicUserToken);
          if (mk.storefrontId) storefront = String(mk.storefrontId);
        }
      } catch (_) {}

      if (!authHeader || !userToken) {
        try {
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i) || '';
            const val = localStorage.getItem(key) || '';
            if (!val) continue;
            const lowerKey = key.toLowerCase();
            if (!userToken && lowerKey.includes('media-user-token') && val.length > 20) {
              userToken = val.replace(/^"|"$/g, '');
            }
            if (!authHeader && (lowerKey.includes('developer-token') || lowerKey.includes('dev-token')) && val.startsWith('eyJ')) {
              authHeader = `Bearer ${val.replace(/^"|"$/g, '')}`;
            }
            if (authHeader && userToken) break;
          }
        } catch (_) {}
      }

      if (!userToken) {
        try {
          const cookieMatch = document.cookie.match(/(?:^|;\s*)media-user-token=([^;]+)/i);
          if (cookieMatch && cookieMatch[1]) {
            userToken = decodeURIComponent(cookieMatch[1]);
          }
        } catch (_) {}
      }

      if (!authHeader) {
        try {
          const metaEnv = document.querySelector('meta[name="desktop-music-app/config/environment"]');
          if (metaEnv && metaEnv.content) {
            const decoded = decodeURIComponent(metaEnv.content);
            const envJson = JSON.parse(decoded);
            const candidate = envJson?.MEDIA_API?.token || envJson?.app?.token || envJson?.developerToken;
            if (candidate) {
              authHeader = `Bearer ${candidate}`;
            } else {
              const jwtMatch = decoded.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
              if (jwtMatch) authHeader = `Bearer ${jwtMatch[0]}`;
            }
          }
        } catch (_) {}
      }

      if (authHeader) {
        capturedAuthToken = authHeader;
        Diagnostics.status.tokenFound = true;
      }
      if (userToken) {
        capturedMediaUserToken = userToken;
        Diagnostics.status.userTokenFound = true;
      }

      return { authHeader, userToken, storefront };
    }

    function invalidateAuthToken() {
      capturedAuthToken = null;
      Diagnostics.status.tokenFound = false;
      Diagnostics.log('Auth', 'Cleared expired token; refreshing');
    }

    function parseRetryAfterMs(headerVal, maxWaitMs = 15000) {
      if (!headerVal) return null;
      const trimmed = String(headerVal).trim();
      if (!trimmed) return null;
      if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
        const sec = Number(trimmed);
        if (!Number.isFinite(sec) || sec < 0) return null;
        return Math.min(maxWaitMs, Math.round(sec * 1000));
      }
      const dateMs = Date.parse(trimmed);
      if (!Number.isNaN(dateMs)) {
        return Math.min(maxWaitMs, Math.max(0, dateMs - Date.now()));
      }
      return null;
    }

    function waitWithAbort(ms, signal) {
      if (signal?.aborted) {
        return Promise.reject(new DOMException('Aborted', 'AbortError'));
      }
      return new Promise((resolve, reject) => {
        let timerId = null;
        const onAbort = () => {
          if (timerId !== null) clearTimeout(timerId);
          reject(new DOMException('Aborted', 'AbortError'));
        };
        timerId = setTimeout(() => {
          if (signal) signal.removeEventListener('abort', onAbort);
          resolve();
        }, Math.max(0, ms));
        if (signal) {
          signal.addEventListener('abort', onAbort, { once: true });
        }
      });
    }

    async function fetchWithRetry(url, options = {}, retries = 2) {
      let attempt = 0;
      let refreshed401 = false;
      while (true) {
        if (options?.signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const res = await fetch(url, options);
        if (res.status === 401 && !refreshed401 && options?.headers?.Authorization) {
          refreshed401 = true;
          invalidateAuthToken();
          const fresh = resolveSubscriberTokens();
          if (fresh.authHeader) {
            options = {
              ...options,
              headers: {
                ...options.headers,
                Authorization: fresh.authHeader,
                ...(fresh.userToken ? { 'Media-User-Token': fresh.userToken } : {})
              }
            };
            continue;
          }
        }
        if ((res.status === 429 || res.status >= 500) && attempt < retries) {
          attempt++;
          const retryAfterMs = parseRetryAfterMs(res.headers?.get?.('retry-after'));
          const backoffMs = retryAfterMs !== null ? retryAfterMs : (350 * Math.pow(2, attempt - 1));
          await waitWithAbort(backoffMs, options?.signal);
          continue;
        }
        return res;
      }
    }

    /**
     * Follows `relationships.tracks.next` for large playlists/albums (100–300 tracks)
     * so tracks beyond the first 100 are included in Quality, Lyrics, and Bundle .ZIP.
     */
    const activePaginationRuns = new Map();
    let paginationRunSeq = 0;

    function applyPaginationStatusOnly(recordId, nextUrl, state, note) {
      const latest = BoundedStore.getActive();
      if (!latest || latest.id !== recordId) return;
      BoundedStore.set(latest.id, {
        ...latest,
        metadata: {
          ...latest.metadata,
          tracksNextUrl: nextUrl,
          tracksPaginationState: state,
          tracksPaginationNote: note
        }
      });
    }

    async function hydrateRemainingTracks(record) {
      if (!record || !record.metadata?.tracksNextUrl) return;
      if (activePaginationRuns.has(record.id)) return;

      const { authHeader, userToken } = resolveSubscriberTokens();
      if (!authHeader) {
        applyPaginationStatusOnly(
          record.id,
          record.metadata.tracksNextUrl,
          'unavailable',
          'Unavailable — authorization token missing'
        );
        return;
      }
      const MAX_EXTRA_PAGES = 3;
      const MAX_EXTRA_TRACKS = 250;
      const runSeq = ++paginationRunSeq;
      activePaginationRuns.set(record.id, runSeq);
      const isStaleRun = () => paginationRunSeq !== runSeq || BoundedStore.getActive()?.id !== record.id;

      const headers = { Authorization: authHeader, Accept: 'application/json' };
      if (userToken) headers['Media-User-Token'] = userToken;

      let nextUrl = record.metadata.tracksNextUrl;
      const extraRawTracks = [];
      const extraResourceMap = new Map();
      const seenTrackIds = new Set(
        record.quality.tracks.flatMap((t) => [t.id, t.catalogId].filter(Boolean).map(String))
      );
      let pagesFetched = 0;
      let stopReason = 'complete';
      let hitTrackCapMidPage = false;

      try {
        while (nextUrl && pagesFetched < MAX_EXTRA_PAGES && extraRawTracks.length < MAX_EXTRA_TRACKS) {
          if (isStaleRun()) return;
          const fullUrl = nextUrl.startsWith('http') ? nextUrl : `https://amp-api.music.apple.com${nextUrl}`;
          const res = await fetchWithRetry(fullUrl, { headers, credentials: 'include' }, 1);
          if (isStaleRun()) return;
          if (!res.ok) {
            stopReason = 'partial-error';
            break;
          }
          const json = await res.json();
          if (!Array.isArray(json?.data) || json.data.length === 0) {
            stopReason = 'partial-error';
            break;
          }

          for (const item of json.data) {
            const itemId = item?.id ? String(item.id) : '';
            const catId = item?.attributes?.playParams?.catalogId ? String(item.attributes.playParams.catalogId) : '';
            if ((itemId && seenTrackIds.has(itemId)) || (catId && seenTrackIds.has(catId))) continue;
            if (extraRawTracks.length >= MAX_EXTRA_TRACKS) {
              hitTrackCapMidPage = true;
              break;
            }
            if (itemId) seenTrackIds.add(itemId);
            if (catId) seenTrackIds.add(catId);
            extraRawTracks.push(item);
          }

          const pageMap = MetadataParser.buildResourceMap(json);
          pageMap.forEach((v, k) => extraResourceMap.set(k, v));

          const apiNextUrl = typeof json?.next === 'string' ? json.next : '';
          if (!hitTrackCapMidPage) nextUrl = apiNextUrl;
          pagesFetched++;
        }

        const hasRemainingTracks = Boolean(nextUrl || hitTrackCapMidPage);
        if (hasRemainingTracks && stopReason === 'complete') {
          stopReason = 'partial-limit';
        }

        const stateNotes = {
          'complete': '',
          'partial-limit': 'Partial — safety limit reached (more tracks remain)',
          'partial-error': 'Partial — request failed or returned unusable page',
          'unavailable': 'Unavailable — authorization token missing'
        };
        const finalState = hasRemainingTracks ? stopReason : 'complete';
        const finalNote = stateNotes[finalState] || '';

        if (extraRawTracks.length > 0) {
          const latest = BoundedStore.getActive();
          if (!latest || isStaleRun()) return;

          const baseEntity = {
            id: latest.id,
            type: latest.type,
            attributes: {
              name: latest.title,
              artistName: latest.artist,
              artistNames: latest.artists,
              releaseDate: latest.metadata.releaseDate,
              recordLabel: latest.metadata.recordLabel,
              copyright: latest.metadata.copyright,
              upc: latest.metadata.upc,
              isrc: latest.metadata.isrc,
              genreNames: latest.metadata.genreNames,
              url: latest.metadata.url,
              artwork: {
                url: latest.assets.artworkUrl,
                width: latest.assets.artworkWidth,
                height: latest.assets.artworkHeight
              },
              editorialVideo: {
                motionDetailSquare: { video: latest.assets.motionSquareUrl },
                motionDetailTall: { video: latest.assets.motionTallUrl }
              }
            },
            relationships: {
              tracks: {
                data: [
                  ...latest.quality.tracks.map((t) => ({
                    id: t.id,
                    type: t.type,
                    attributes: {
                      name: t.name,
                      artistName: t.artist,
                      albumName: t.albumName,
                      composerName: t.composer,
                      isrc: t.isrc,
                      url: t.url,
                      durationInMillis: t.durationMs,
                      hasLyrics: t.hasLyrics,
                      hasTimeSyncedLyrics: t.hasTimeSyncedLyrics,
                      trackNumber: t.num,
                      discNumber: t.disc,
                      isAppleDigitalMaster: t.isMaster,
                      audioTraits: [
                        t.tier === 'Hi-Res' ? 'hi-res-lossless' : (t.tier === 'Lossless' ? 'lossless' : 'lossy-stereo'),
                        ...(t.hasAtmos ? ['dolby-atmos'] : []),
                        ...(t.hasDolbyAudio ? ['dolby-audio'] : [])
                      ]
                    }
                  })),
                  ...extraRawTracks
                ],
                next: nextUrl,
                _paginationState: finalState,
                _paginationNote: finalNote
              }
            }
          };

          const rebuilt = MetadataParser.buildRecord(baseEntity, extraResourceMap);
          if (rebuilt) {
            BoundedStore.set(latest.id, rebuilt);
          }
        } else if (!isStaleRun()) {
          applyPaginationStatusOnly(record.id, nextUrl, finalState, finalNote);
        }
      } catch (err) {
        if (!isStaleRun()) {
          applyPaginationStatusOnly(record.id, nextUrl, 'partial-error', 'Partial — request failed or returned unusable page');
        }
        Diagnostics.log('Pagination', err?.message || 'Track pagination error');
      } finally {
        if (activePaginationRuns.get(record.id) === runSeq) {
          activePaginationRuns.delete(record.id);
        }
      }
    }


    function extractTtmlFromJson(json, urlHint = '') {
      if (urlHint && !isAppleMusicHost(urlHint)) return;

      const songMatch = (urlHint || '').match(/\/songs\/(\d+)\/(?:syllable-)?lyrics/i);
      const item = Array.isArray(json?.data) ? json.data[0] : json?.data;
      const ttml = item?.attributes?.ttml;
      const songId = songMatch ? songMatch[1] : (item?.id ? String(item.id) : null);

      if (ttml && songId) {
        const active = BoundedStore.getActive();
        const trackMeta = active?.quality?.tracks?.find(
          (t) => String(t.id) === songId || String(t.catalogId) === songId
        );
        const itemAttr = item?.attributes || {};

        const meta = trackMeta
          ? {
              title: trackMeta.name || itemAttr.name || '',
              artist: trackMeta.artist || active?.artist || itemAttr.artistName || '',
              album: trackMeta.albumName || active?.title || itemAttr.albumName || ''
            }
          : {
              title: itemAttr.name || '',
              artist: itemAttr.artistName || '',
              album: itemAttr.albumName || ''
            };

        const parsed = LyricsParser.parseTtmlXml(ttml, meta);
        if (parsed) {
          Diagnostics.status.lyricsOk = 'OK';
          BoundedStore.setLyrics(songId, parsed);
        }
      }
    }


async function fetchLyricsForSong(songId, pageStorefront = '', meta = {}, signal = undefined) {
  const cleanId = String(songId || '');
  if (!cleanId) return { data: null, status: 'missing-id' };

  // Check positive lyrics cache first.
  const cached = BoundedStore.getLyrics(cleanId);
  if (cached) return { data: cached, status: 'ok' };

  // Avoid repeating requests for confirmed missing lyrics.
  if (BoundedStore.hasMissingLyrics(cleanId)) {
    return { data: null, status: 'not-found' };
  }

  const { authHeader, userToken, storefront: accountSf } = resolveSubscriberTokens();
  const primarySf = (
    pageStorefront ||
    MetadataParser.getPageStorefront() ||
    accountSf ||
    'us'
  ).toLowerCase();

  const fallbackSf = (accountSf || '').toLowerCase();

  const storefrontsToTry =
    fallbackSf && fallbackSf !== primarySf
      ? [primarySf, fallbackSf]
      : [primarySf];

  const lang = encodeURIComponent(navigator.language || 'en-US');

  if (authHeader) {
    const headers = {
      Authorization: authHeader,
      Accept: 'application/json'
    };

    if (userToken) {
      headers['Media-User-Token'] = userToken;
    }

    let lastHttpStatus = 0;

    for (const sf of storefrontsToTry) {
      const endpoints = [
        `https://amp-api.music.apple.com/v1/catalog/${sf}/songs/${cleanId}/syllable-lyrics?l=${lang}`,
        `https://amp-api.music.apple.com/v1/catalog/${sf}/songs/${cleanId}/lyrics?l=${lang}`
      ];

      for (const ep of endpoints) {
        try {
          const res = await fetchWithRetry(ep, {
            headers,
            credentials: 'include',
            signal
          }, 2);

          lastHttpStatus = res.status;

          if (!res.ok) continue;

          const json = await res.json();
          const ttml = json?.data?.[0]?.attributes?.ttml;

          if (ttml) {
            const parsed = LyricsParser.parseTtmlXml(ttml, meta);

            if (parsed) {
              Diagnostics.status.lyricsOk = 'OK';
              BoundedStore.setLyrics(cleanId, parsed);
              return { data: parsed, status: 'ok' };
            }
          }
        } catch (err) {
          if (err && err.name === 'AbortError') throw err;

          // Do not reuse an earlier HTTP status after a failed request.
          lastHttpStatus = 0;
        }
      }
    }

    if (lastHttpStatus === 401 || lastHttpStatus === 403) {
      Diagnostics.status.lyricsOk = `HTTP ${lastHttpStatus}`;
      return { data: null, status: 'unauthorized' };
    }

    if (lastHttpStatus === 404) {
      Diagnostics.status.lyricsOk = '404';
      BoundedStore.setMissingLyrics(cleanId);
      return { data: null, status: 'not-found' };
    }

    if (lastHttpStatus !== 200) {
      return { data: null, status: 'not-found', transient: true };
    }
  }

  return { data: null, status: authHeader ? 'not-found' : 'no-token' };
}

    async function fetchCreditsForRecord(record, storefront = '') {
      if (!record) return [];
      const cached = BoundedStore.getCredits(record.id);
      if (cached && cached.length > 0) return cached;

      const { authHeader, userToken, storefront: mkSf } = resolveSubscriberTokens();
      const sf = (storefront || MetadataParser.getPageStorefront() || mkSf || 'us').toLowerCase();

      const roleGroups = new Map();
      const addContributor = (role, name) => {
        if (!role || !name) return;
        const cleanRole = String(role).trim();
        const cleanName = String(name).trim();
        if (!roleGroups.has(cleanRole)) roleGroups.set(cleanRole, new Set());
        roleGroups.get(cleanRole).add(cleanName);
      };

      record.quality.tracks.forEach((t) => {
        if (t.composer) {
          t.composer.split(/[,;&]/).forEach((c) => {
            if (c.trim()) addContributor('Composer / Songwriter', c.trim());
          });
        }
      });

      const candidateSongIds = record.type === 'songs'
        ? [record.id]
        : record.quality.tracks
            .filter((t) => !t.isVideo)
            .slice(0, 3)
            .map((t) => t.catalogId || t.id)
            .filter((sid) => sid && /^\d+$/.test(String(sid)));

      if (authHeader && candidateSongIds.length > 0) {
        const headers = { Authorization: authHeader, Accept: 'application/json' };
        if (userToken) headers['Media-User-Token'] = userToken;

        for (const songId of candidateSongIds) {
          const urls = [
            `https://amp-api.music.apple.com/v1/catalog/${sf}/songs/${songId}/credits`,
            `https://amp-api.music.apple.com/v1/catalog/${sf}/songs/${songId}?include=credits`
          ];

          for (const u of urls) {
            try {
              const res = await fetchWithRetry(u, { headers, credentials: 'include' }, 1);
              if (!res.ok) continue;
              const json = await res.json();

              const creditItems = [
                ...(Array.isArray(json?.data) ? json.data : []),
                ...(json?.resources?.credits ? Object.values(json.resources.credits) : [])
              ];

              for (const item of creditItems) {
                const attr = item?.attributes || {};
                const roles = Array.isArray(attr.roleNames)
                  ? attr.roleNames
                  : (Array.isArray(attr.roles) ? attr.roles : (attr.roleName ? [attr.roleName] : []));
                if (roles.length > 0 && attr.name) {
                  roles.forEach((r) => addContributor(r, attr.name));
                }
              }
              if (creditItems.length > 0) break;
            } catch (_) {}
          }
        }
      }

      const result = Array.from(roleGroups.entries()).map(([role, namesSet]) => ({
        role,
        names: Array.from(namesSet).join(', ')
      }));

      if (result.length > 0) {
        Diagnostics.status.creditsOk = 'OK';
        BoundedStore.setCredits(record.id, result);
      } else {
        Diagnostics.status.creditsOk = 'Empty';
      }
      return result;
    }

    const probedStreamIds = new Set();
    async function probeExactAudioQualityInner(record) {
      if (!record || record.type === 'music-videos' || record.type === 'stations' || record.type === 'radio-episodes') return;
      if (record.quality.maxSpec && (record.quality.maxSpec.includes('(Manifest max') || record.quality.maxSpec.includes('(Measured'))) return;
      if (probedStreamIds.has(record.id)) return;

      const { authHeader, userToken } = resolveSubscriberTokens();
      if (!authHeader || !userToken) { Diagnostics.log('QualityProbe', 'Skipped: subscriber playback tokens unavailable'); return false; }

      const audioTracks = record.quality.tracks.filter((t) => !t.isVideo);
      if (!audioTracks.length) { Diagnostics.log('QualityProbe', 'Skipped: no audio tracks'); return false; }
      const targetTrack = audioTracks.find((t) => t.tier === 'Hi-Res')
        || audioTracks.find((t) => t.tier === 'Lossless')
        || audioTracks[0];
      const songId = targetTrack?.catalogId || targetTrack?.id;
      if (!songId || !/^\d+$/.test(String(songId))) { Diagnostics.log('QualityProbe', 'Skipped: no numeric catalog track ID'); return false; }

      try {
        const rawMk = pageWindow.MusicKit?.getInstance?.();
        const mk = rawMk?.wrappedJSObject || rawMk;
        const guid = mk?._bag?.guid || localStorage.getItem('music.amp.guid') || '';

        const res = await fetch('https://play.music.apple.com/WebObjects/MZPlay.woa/wa/webPlayback', {
          method: 'POST',
          headers: {
            Authorization: authHeader,
            'Media-User-Token': userToken,
            'Content-Type': 'application/json',
            Accept: 'application/json'
          },
          credentials: 'include',
          body: JSON.stringify(guid ? { salableAdamId: String(songId), guid } : { salableAdamId: String(songId) })
        });
        if (!res.ok) {
          Diagnostics.log('QualityProbe', `webPlayback HTTP ${res.status}`);
          return false;
        }
        const json = await res.json();
        const songList = Array.isArray(json?.songList) ? json.songList : [];
        const assets = Array.isArray(songList[0]?.assets) ? songList[0].assets : [];
        const MAX_HLS_ASSETS_TO_PROBE = 8;
        const uniqueHlsAssets = [];
        const seenUrls = new Set();

        for (const asset of assets) {
          const url = typeof asset?.URL === 'string' ? asset.URL.trim() : '';
          if (!url || !url.includes('.m3u8') || seenUrls.has(url)) continue;
          seenUrls.add(url);
          uniqueHlsAssets.push({
            url,
            flavor: typeof asset?.flavor === 'string' ? asset.flavor.trim() : ''
          });
          if (uniqueHlsAssets.length >= MAX_HLS_ASSETS_TO_PROBE) break;
        }
        if (uniqueHlsAssets.length === 0) { Diagnostics.log('QualityProbe', `No HLS assets in webPlayback response (assets: ${assets.length})`); return false; }
        Diagnostics.log('QualityProbe', `Selected ${targetTrack.tier || 'audio'} track; ${assets.length} assets, ${uniqueHlsAssets.length} HLS manifest(s)`);

        const mergedCodecs = new Set(record.quality.codecs);
        const mergedFormats = [];
        const seenFormatKeys = new Set();
        let bestMaxSpec = null;
        let bestSampleRateHz = 0;
        let bestBitDepth = 0;
        let anyManifestSucceeded = false;
        let manifestFetchCount = 0;
        let alacManifestCount = 0;
        let exactPairCount = 0;

        await Promise.all(uniqueHlsAssets.map(async (assetItem) => {
          try {
            const m3u8Res = await crossFetch(assetItem.url, { cache: 'force-cache' });
            if (!m3u8Res || !m3u8Res.ok) return;
            manifestFetchCount++;
            const m3u8Text = await m3u8Res.text();
            if (!m3u8Text || !m3u8Text.includes('#EXTM3U')) return;
            const parsed = MetadataParser.extractSpecFromManifestText(m3u8Text, false);
            const hasUsefulData =
              Boolean(parsed.maxSpec) ||
              (Array.isArray(parsed.codecs) && parsed.codecs.length > 0) ||
              (Array.isArray(parsed.formats) && parsed.formats.length > 0);
            if (!hasUsefulData) return;

            anyManifestSucceeded = true;

            if (Array.isArray(parsed.codecs) && parsed.codecs.includes('ALAC')) alacManifestCount++;
            if (Array.isArray(parsed.formats)) {
              exactPairCount += parsed.formats.filter(f => f && f.bitDepth > 0 && f.sampleRateHz > 0).length;
            }

            if (Array.isArray(parsed.codecs)) {
              for (const c of parsed.codecs) {
                if (typeof c === 'string' && c.trim()) mergedCodecs.add(c.trim());
              }
            }

            if (Array.isArray(parsed.formats)) {
              for (const fmt of parsed.formats) {
                if (!fmt || typeof fmt !== 'object') continue;
                const fmtCodecs = Array.isArray(fmt.codecs)
                  ? Array.from(new Set(fmt.codecs.filter((c) => typeof c === 'string' && c.trim()).map((c) => c.trim())))
                  : [];
                const bd = Number.isInteger(fmt.bitDepth) && fmt.bitDepth >= 8 && fmt.bitDepth <= 64 ? fmt.bitDepth : null;
                const sr = Number.isFinite(fmt.sampleRateHz) && fmt.sampleRateHz >= 8000 && fmt.sampleRateHz <= 768000
                  ? Math.round(fmt.sampleRateHz)
                  : null;
                if (fmtCodecs.length === 0 && bd === null && sr === null) continue;
                const fmtKey = `${fmtCodecs.join(',')}|${bd ?? ''}|${sr ?? ''}`;
                if (!seenFormatKeys.has(fmtKey)) {
                  seenFormatKeys.add(fmtKey);
                  mergedFormats.push({
                    codecs: fmtCodecs,
                    bitDepth: bd,
                    sampleRateHz: sr
                  });
                }
                if (sr !== null && bd !== null && fmtCodecs.includes('ALAC')) {
                  if (sr > bestSampleRateHz) { bestSampleRateHz = sr; bestBitDepth = bd; }
                }
              }
            }

          } catch (_) {}
        }));

        Diagnostics.log('QualityProbe', `Fetched ${manifestFetchCount}/${uniqueHlsAssets.length}; ALAC manifests ${alacManifestCount}; exact pairs ${exactPairCount}`);
        if (!anyManifestSucceeded) { Diagnostics.log('QualityProbe', 'No usable HLS manifest parsed'); return false; }

        if (bestSampleRateHz > 0 && bestBitDepth > 0) {
          const khzLabel = (bestSampleRateHz / 1000) % 1 === 0
            ? `${bestSampleRateHz / 1000} kHz`
            : `${(bestSampleRateHz / 1000).toFixed(1)} kHz`;
          bestMaxSpec = bestBitDepth > 0
            ? `${bestBitDepth}-bit / ${khzLabel} (Manifest max • 1 track)`
            : `${khzLabel} (Manifest max • 1 track)`;
        } else {
          bestMaxSpec = null;
          Diagnostics.log('QualityProbe', 'No exact ALAC bit-depth/sample-rate pair found; keeping Quality Unknown');
        }

        probedStreamIds.add(record.id);
        const latest = BoundedStore.getActive();
        if (!latest || latest.id !== record.id) return;

        BoundedStore.set(record.id, {
          ...latest,
          quality: {
            ...latest.quality,
            codecs: Array.from(new Set([...latest.quality.codecs, ...mergedCodecs])),
            verifiedFormats: mergedFormats,
            maxSpec: bestMaxSpec || latest.quality.maxSpec
          }
        });
        return true;
      } catch (err) {
        Diagnostics.log('QualityProbe', err?.message || 'Probe failed');
        return false;
      }
    }

    const probeBusy = new Set();
    const probeFailAt = new Map();
    async function probeExactAudioQuality(record) {
      if (!record) return;
      if (probeBusy.has(record.id)) return;
      if (Date.now() - (probeFailAt.get(record.id) || 0) < 300000) return;
      probeBusy.add(record.id);
      try {
        const ok = await probeExactAudioQualityInner(record);
        if (ok === false) probeFailAt.set(record.id, Date.now());
      } catch (_) {
        probeFailAt.set(record.id, Date.now());
      } finally {
        probeBusy.delete(record.id);
      }
    }

    function parseInitialSsrOnce() {
      if (initialSsrParsed) return;
      const target = MetadataParser.extractDetailTargetFromUrl(location.pathname);
      if (!target) {
        initialSsrParsed = true;
        return;
      }

      const candidates = [];
      const scriptEl = document.getElementById('serialized-server-data');
      if (scriptEl && scriptEl.textContent) candidates.push(scriptEl.textContent);

      if (candidates.length === 0) {
        document.querySelectorAll('script[type="application/json"]').forEach((el) => {
          if (el.textContent && el.textContent.includes('"audioTraits"')) {
            candidates.push(el.textContent);
          }
        });
      }

      for (const rawText of candidates) {
        try {
          const json = JSON.parse(rawText);
          const parsed = MetadataParser.parsePayload(json);
          if (parsed) {
            initialSsrParsed = true;
            Diagnostics.status.ssrFound = true;
            BoundedStore.set(parsed.id, parsed);
            break;
          }
        } catch (err) {
          Diagnostics.log('SSR', err?.message || 'SSR parse error');
        }
      }
    }

    function handleRouteChange() {
      const target = MetadataParser.extractDetailTargetFromUrl(location.pathname);
      if (!target) {
        BoundedStore.clearActive();
        return;
      }
      const active = BoundedStore.getActive();
      if (active && active.id === target.id) {
        return;
      }
      if (!BoundedStore.restore(target.id)) {
        BoundedStore.clearActive();
      }
    }

    function isDetailCatalogEndpoint(urlStr) {
      return /\/v1\/catalog\/[a-z]{2}\/(?:albums|songs|playlists|music-videos|stations|radio-episodes)\/(?:[0-9]{6,}|pl\.[a-zA-Z0-9-]+|ra\.[a-zA-Z0-9-]+)/i.test(urlStr);
    }

    function scheduleIdleParse(json) {
      const run = () => {
        const parsed = MetadataParser.parsePayload(json);
        if (parsed) {
          BoundedStore.set(parsed.id, parsed);
          if (parsed.metadata?.tracksNextUrl) {
            hydrateRemainingTracks(parsed);
          }
        }
      };
      if (typeof requestIdleCallback === 'function') {
        requestIdleCallback(run, { timeout: 250 });
      } else {
        setTimeout(run, 0);
      }
    }

    try {
      const origFetch = pageWindow.fetch;
      if (typeof origFetch === 'function') {
        pageWindow.fetch = async function (...args) {
          const reqUrl = extractUrlString(args[0]);

          try {
            if (args[1]?.headers) captureHeaders(args[1].headers, reqUrl);
            else if (args[0]?.headers) captureHeaders(args[0].headers, reqUrl);
          } catch (_) {}

          const response = await origFetch.apply(this, args);
          try {
            if (isAppleMusicHost(reqUrl) && (reqUrl.includes('/lyrics') || reqUrl.includes('/syllable-lyrics'))) {
              const cloned = response.clone();
              cloned.text().then((raw) => extractTtmlFromJson(JSON.parse(raw), reqUrl)).catch(() => {});
            } else if (isAppleMusicHost(reqUrl) && isDetailCatalogEndpoint(reqUrl)) {
              const cloned = response.clone();
              cloned.text().then((raw) => scheduleIdleParse(JSON.parse(raw))).catch(() => {});
            } else if (isAppleMediaHost(reqUrl) && reqUrl.includes('.m3u8')) {
              const cloned = response.clone();
              cloned.text().then((text) => {
                if (text.includes('#EXTM3U')) {
                  MetadataParser.parseHlsManifest(text, reqUrl);
                }
              }).catch(() => {});
            }
          } catch (_) {}
          return response;
        };
      }
    } catch (e) { Diagnostics.log('Hook', 'fetch: ' + (e?.message || e)); }

    try {
      const origOpen = pageWindow.XMLHttpRequest?.prototype?.open;
      const origSetHeader = pageWindow.XMLHttpRequest?.prototype?.setRequestHeader;
      const origSend = pageWindow.XMLHttpRequest?.prototype?.send;
      if (origOpen && origSend) {
        pageWindow.XMLHttpRequest.prototype.open = function (method, url, ...rest) {
          this._a2idUrl = extractUrlString(url);
          return origOpen.call(this, method, url, ...rest);
        };
        if (origSetHeader) {
          pageWindow.XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
            if (isAppleMusicHost(this._a2idUrl || location.href)) {
              const lower = String(k || '').toLowerCase();
              if (lower === 'authorization' && v) {
                const s = String(v);
                capturedAuthToken = s.startsWith('Bearer ') ? s : `Bearer ${s}`;
                Diagnostics.status.tokenFound = true;
              }
              if (lower === 'media-user-token' && v) {
                capturedMediaUserToken = String(v);
                Diagnostics.status.userTokenFound = true;
              }
            }
            return origSetHeader.call(this, k, v);
          };
        }
        pageWindow.XMLHttpRequest.prototype.send = function (...args) {
          this.addEventListener('load', function () {
            try {
              const url = this._a2idUrl || '';
              if (isAppleMusicHost(url) && (url.includes('/lyrics') || url.includes('/syllable-lyrics'))) {
                const json = JSON.parse(this.responseText);
                extractTtmlFromJson(json, url);
              } else if (isAppleMusicHost(url) && isDetailCatalogEndpoint(url)) {
                const json = JSON.parse(this.responseText);
                scheduleIdleParse(json);
              } else if (isAppleMediaHost(url) && url.includes('.m3u8') && typeof this.responseText === 'string') {
                MetadataParser.parseHlsManifest(this.responseText, url);
              }
            } catch (_) {}
          });
          return origSend.apply(this, args);
        };
      }
    } catch (e) { Diagnostics.log('Hook', 'xhr: ' + (e?.message || e)); }

    try {
      const wrapHistory = (fn) => function (...args) {
        const ret = fn.apply(this, args);
        handleRouteChange();
        return ret;
      };
      if (pageWindow.history) {
        pageWindow.history.pushState = wrapHistory(pageWindow.history.pushState);
        pageWindow.history.replaceState = wrapHistory(pageWindow.history.replaceState);
      }
      pageWindow.addEventListener('popstate', handleRouteChange);
    } catch (e) { Diagnostics.log('Hook', 'history: ' + (e?.message || e)); }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => {
        parseInitialSsrOnce();
        setTimeout(parseInitialSsrOnce, 400);
      }, { once: true });
    } else {
      parseInitialSsrOnce();
    }

    return {
      parseInitialSsrOnce,
      fetchLyricsForSong,
      fetchCreditsForRecord,
      probeExactAudioQuality,
      resolveSubscriberTokens,
      fetchWithRetry
    };
  })();
  /**
   * 4A. LOW-RAM STREAMING ARTWORK & FILE DOWNLOADER
   */
  const AssetDownloader = (() => {
    let activeController = null;
    let activeJobId = 0;
    const motionInFlight = new Map();

    function sanitizeFilename(name) {
      return String(name || 'AppleMusic_Asset')
        .replace(/[\\/:*?"<>|]+/g, '_')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 90);
    }

    function getTotalDiscs(tracks) {
      if (!Array.isArray(tracks) || tracks.length === 0) return 1;
      const discs = new Set(tracks.map((t) => Number(t.disc) || 1));
      return discs.size;
    }

    function formatTrackFilename(track, totalDiscs, ext, suffix = '') {
      const tNum = String(track.num || 1).padStart(2, '0');
      const prefix = totalDiscs > 1
        ? `${String(track.disc || 1).padStart(2, '0')}-${tNum}`
        : tNum;
      const cleanTitle = sanitizeFilename(track.name);
      return `${prefix}. ${cleanTitle}${suffix}.${ext}`;
    }

    function formatSizeLabel(bytes) {
      if (!bytes || bytes <= 0) return '0.0MB';
      if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
      return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
    }

    function buildStaticArtUrl(templateUrl, w, h, ext) {
      if (!templateUrl) return '';
      const targetW = String(w);
      const targetH = String(h);
      return templateUrl
        .replace(/\{w\}/g, targetW)
        .replace(/\{h\}/g, targetH)
        .replace(/\{f\}/g, ext)
        .replace(/\/\d+x\d+([a-z]{2})\.(jpg|jpeg|png|webp)$/i, `/${targetW}x${targetH}$1.${ext}`);
    }

    function saveBlobToDevice(blob, filename) {
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        a.remove();
        URL.revokeObjectURL(blobUrl);
      }, 240000);
    }

    function saveTextFile(text, filename, mime = 'application/octet-stream') {
      const blob = new Blob([text], { type: mime });
      saveBlobToDevice(blob, filename);
      return blob.size;
    }

    function cancelActiveDownload() {
      const current = activeController;
      activeController = null;
      if (current) {
        try { current.abort(); } catch (_) {}
      }
    }

    function createAbortSignal() {
      cancelActiveDownload();
      const jobId = ++activeJobId;
      const controller = new AbortController();
      activeController = controller;
      controller._a2idJobId = jobId;
      return controller.signal;
    }

    function getActiveControllerForJob(signalOrController) {
      if (!activeController) return null;
      if (!signalOrController) return activeController;
      if (activeController === signalOrController) return activeController;
      if (activeController.signal === signalOrController) return activeController;
      if (typeof signalOrController === 'number' && activeController._a2idJobId === signalOrController) {
        return activeController;
      }
      if (signalOrController._a2idJobId && activeController._a2idJobId === signalOrController._a2idJobId) {
        return activeController;
      }
      return null;
    }

    function clearAbortSignal(ownerRef = null) {
      if (!activeController) return;
      if (ownerRef !== null && !getActiveControllerForJob(ownerRef)) {
        return;
      }
      activeController = null;
    }

    async function downloadWithProgress(url, filename, onProgress, fallbackUrl = '') {
      const signal = createAbortSignal();
      const jobController = activeController;

      try {
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        let res = await crossFetch(url, { signal, cache: 'force-cache' });
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        if (!res.ok && fallbackUrl && fallbackUrl !== url) {
          res = await crossFetch(fallbackUrl, { signal, cache: 'force-cache' });
          if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const contentLength = Number(res.headers.get('content-length')) || 0;
        const totalMbStr = contentLength > 0 ? `${(contentLength / (1024 * 1024)).toFixed(1)}MB` : '...';
        const reader = res.body?.getReader ? res.body.getReader() : null;

        if (!reader) {
          if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
          onProgress(50, `(.../${totalMbStr})`, '50%');
          const blob = await res.blob();
          if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
          const finalMb = `${(blob.size / (1024 * 1024)).toFixed(1)}MB`;
          onProgress(100, `(${finalMb}/${finalMb})`, '100%');
          if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
          saveBlobToDevice(blob, filename);
          clearAbortSignal(jobController);
          return 'done';
        }

        const onAbortReader = () => {
          try { reader.cancel()?.catch?.(() => {}); } catch (_) {}
        };
        if (signal.aborted) {
          onAbortReader();
          try { reader.releaseLock?.(); } catch (_) {}
          throw new DOMException('Aborted', 'AbortError');
        }
        signal.addEventListener('abort', onAbortReader, { once: true });

        const chunks = [];
        let received = 0;

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
            if (done) break;
            chunks.push(value);
            received += value.byteLength;

            const dlMb = `${(received / (1024 * 1024)).toFixed(1)}MB`;
            if (contentLength > 0) {
              const pct = Math.min(99, Math.round((received / contentLength) * 100));
              onProgress(pct, `(${dlMb}/${totalMbStr})`, `${pct}%`);
            } else {
              onProgress(65, `(${dlMb}/...)`, '...');
            }
          }

          if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
          const mime = filename.endsWith('.png') ? 'image/png' : 'image/jpeg';
          const finalBlob = new Blob(chunks, { type: mime });
          chunks.length = 0;
          const finalMb = `${(received / (1024 * 1024)).toFixed(1)}MB`;
          if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
          onProgress(100, `(${finalMb}/${contentLength > 0 ? totalMbStr : finalMb})`, '100%');
          if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
          saveBlobToDevice(finalBlob, filename);
          clearAbortSignal(jobController);
          return 'done';
        } finally {
          try { signal.removeEventListener('abort', onAbortReader); } catch (_) {}
          try { reader.releaseLock?.(); } catch (_) {}
        }
      } catch (err) {
        clearAbortSignal(jobController);
        if (err && err.name === 'AbortError') return 'cancelled';
        Diagnostics.log('ArtDownload', err?.message || 'Download error');
        return 'error';
      }
    }

    function parseStrictByteRangeAttr(rawSpec) {
      if (typeof rawSpec !== 'string') return null;
      const trimmed = rawSpec.trim().replace(/^"(.*)"$/, '$1');
      const m = /^(\d+)@(\d+)$/.exec(trimmed);
      if (!m) return null;
      const length = Number(m[1]);
      const offset = Number(m[2]);
      if (!Number.isSafeInteger(length) || length <= 0) return null;
      if (!Number.isSafeInteger(offset) || offset < 0) return null;
      const end = offset + length;
      if (!Number.isSafeInteger(end)) return null;
      return { length, offset };
    }

    function tryParseSingleResourceMp4ByteRange(mediaLines, mediaBase, mapEntries, mediaByteRangeEntries, segmentUrls, segmentDurations) {
      if (
        !Array.isArray(mediaLines) ||
        mapEntries.length !== 1 ||
        mediaByteRangeEntries.length < 1 ||
        segmentUrls.length !== mediaByteRangeEntries.length ||
        segmentDurations.length !== segmentUrls.length
      ) {
        return null;
      }

      let mapCount = 0;
      let mapLineIdx = -1;
      let mapLine = '';
      const groups = [];
      let currentGroup = null;

      for (let i = 0; i < mediaLines.length; i++) {
        const line = mediaLines[i];
        if (
          line.startsWith('#EXT-X-KEY') ||
          line.startsWith('#EXT-X-DISCONTINUITY') ||
          line.startsWith('#EXT-X-PART') ||
          line.startsWith('#EXT-X-PRELOAD-HINT') ||
          line.startsWith('#EXT-X-RENDITION-REPORT') ||
          line.startsWith('#EXT-X-STREAM-INF')
        ) {
          return null;
        }
        if (line.startsWith('#EXT-X-MAP')) {
          if (!line.startsWith('#EXT-X-MAP:') || mapCount > 0 || currentGroup !== null || groups.length > 0) {
            return null;
          }
          mapCount++;
          mapLineIdx = i;
          mapLine = line;
        } else if (line.startsWith('#EXTINF')) {
          if (mapCount !== 1 || currentGroup !== null) return null;
          const infMatch = /^#EXTINF:\s*(\d+(?:\.\d+)?)(?:\s*,.*)?$/.exec(line);
          if (!infMatch) return null;
          const durVal = Number(infMatch[1]);
          if (!Number.isFinite(durVal) || durVal <= 0) return null;
          currentGroup = {
            extinfLineIdx: i,
            duration: durVal,
            byteRangeLineIdx: -1,
            byteRangeRaw: '',
            segmentLineIdx: -1,
            segmentRawUri: ''
          };
        } else if (line.startsWith('#EXT-X-BYTERANGE')) {
          if (mapCount !== 1 || currentGroup === null || currentGroup.byteRangeLineIdx !== -1) {
            return null;
          }
          const brMatch = /^#EXT-X-BYTERANGE:\s*(.+)$/.exec(line);
          if (!brMatch) return null;
          currentGroup.byteRangeLineIdx = i;
          currentGroup.byteRangeRaw = brMatch[1];
        } else if (!line.startsWith('#')) {
          if (mapCount !== 1 || currentGroup === null || currentGroup.byteRangeLineIdx === -1) {
            return null;
          }
          currentGroup.segmentLineIdx = i;
          currentGroup.segmentRawUri = line;
          groups.push(currentGroup);
          currentGroup = null;
        }
      }

      if (mapCount !== 1 || currentGroup !== null || groups.length < 1) return null;
      if (groups.length !== mediaByteRangeEntries.length || groups.length !== segmentUrls.length) return null;
      if ((mapLine.match(/\bURI=/gi) || []).length !== 1 || (mapLine.match(/\bBYTERANGE=/gi) || []).length !== 1) {
        return null;
      }

      const mapEntry = mapEntries[0];
      if (!mapEntry || !mapEntry.uri || !mapEntry.byteRangeRaw) return null;
      const mapRange = parseStrictByteRangeAttr(mapEntry.byteRangeRaw);
      if (!mapRange || mapRange.offset !== 0) return null;

      let resolvedMapUrl = '';
      try {
        resolvedMapUrl = new URL(mapEntry.uri, mediaBase).href;
      } catch (_) {
        return null;
      }
      if (!resolvedMapUrl || !/\.mp4(\?|$)/i.test(resolvedMapUrl)) return null;

      let expectedOffset = mapRange.length;
      const validatedDurations = [];

      for (let g = 0; g < groups.length; g++) {
        const grp = groups[g];
        if (g === 0 && !(mapLineIdx < grp.extinfLineIdx)) return null;
        if (!(grp.extinfLineIdx < grp.byteRangeLineIdx && grp.byteRangeLineIdx < grp.segmentLineIdx)) {
          return null;
        }
        if (grp.byteRangeRaw !== mediaByteRangeEntries[g]) return null;

        const segRange = parseStrictByteRangeAttr(grp.byteRangeRaw);
        if (!segRange || segRange.offset !== expectedOffset) return null;

        const nextOffset = expectedOffset + segRange.length;
        if (!Number.isSafeInteger(nextOffset) || nextOffset <= expectedOffset) return null;

        let resolvedLineSegUrl = '';
        try {
          resolvedLineSegUrl = new URL(grp.segmentRawUri, mediaBase).href;
        } catch (_) {
          return null;
        }
        if (resolvedLineSegUrl !== resolvedMapUrl || segmentUrls[g] !== resolvedMapUrl) return null;

        const parsedDur = Number(segmentDurations[g]);
        if (!Number.isFinite(parsedDur) || parsedDur <= 0 || parsedDur !== grp.duration) return null;

        expectedOffset = nextOffset;
        validatedDurations.push(grp.duration);
      }

      const expectedTotalBytes = expectedOffset;
      if (!Number.isSafeInteger(expectedTotalBytes) || expectedTotalBytes <= mapRange.length) return null;

      return {
        mode: 'direct-mp4',
        mp4Url: resolvedMapUrl,
        segmentDurations: validatedDurations,
        expectedTotalBytes,
        singleResourceByteRange: true,
        byteRangeSegmentCount: groups.length
      };
    }

    async function resolveMotionStreamInfo(masterM3u8Url, consumerSignal = null) {
      if (!masterM3u8Url) return null;
      if (consumerSignal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      let entry = motionInFlight.get(masterM3u8Url);
      if (entry && entry.controller.signal.aborted) {
        if (motionInFlight.get(masterM3u8Url) === entry) {
          motionInFlight.delete(masterM3u8Url);
        }
        entry = null;
      }
      if (!entry) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 9000);
        const createdEntry = {
          controller,
          consumers: 0,
          promise: null
        };
        entry = createdEntry;

        createdEntry.promise = (async () => {
          try {
            const masterRes = await crossFetch(masterM3u8Url, { signal: controller.signal });
            if (!masterRes.ok) {
              Diagnostics.status.motionOk = `HTTP ${masterRes.status}`;
              return { failed: true };
            }
            const masterText = await masterRes.text();
            if (!masterText || !masterText.includes('#EXTM3U')) {
              Diagnostics.status.motionOk = 'Invalid M3U8';
              return { failed: true };
            }
            const masterBase = new URL(masterM3u8Url);
            const lines = masterText.split('\n').map((l) => l.trim()).filter(Boolean);

            let bestVariantUrl = null;
            let maxBandwidth = -1;
            let bestVariantInfo = '';

            for (let i = 0; i < lines.length; i++) {
              if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
                const bwMatch = lines[i].match(/BANDWIDTH=(\d+)/);
                const bw = bwMatch ? Number(bwMatch[1]) : 0;
                const nextLine = lines[i + 1];
                if (nextLine && !nextLine.startsWith('#') && bw >= maxBandwidth) {
                  maxBandwidth = bw;
                  bestVariantUrl = new URL(nextLine, masterBase).href;
                  const resMatch = lines[i].match(/RESOLUTION=(\d+x\d+)/);
                  const codecMatch = lines[i].match(/CODECS="([^"]+)"/);
                  bestVariantInfo = `${resMatch ? resMatch[1] : 'adaptive'} (${codecMatch ? codecMatch[1] : 'mp4'})`;
                }
              }
            }

            if (bestVariantInfo) {
              Diagnostics.log('MotionStream', bestVariantInfo);
            }

            let targetPlaylistUrl = masterM3u8Url;
            let mediaText = masterText;
            if (bestVariantUrl) {
              targetPlaylistUrl = bestVariantUrl;
              const mediaRes = await crossFetch(bestVariantUrl, { signal: controller.signal });
              if (!mediaRes || !mediaRes.ok) {
                Diagnostics.status.motionOk = mediaRes ? `HTTP ${mediaRes.status}` : 'Error';
                return { failed: true };
              }
              mediaText = await mediaRes.text();
            }

            if (!mediaText || !mediaText.includes('#EXTM3U')) {
              Diagnostics.status.motionOk = 'Invalid M3U8';
              return { failed: true };
            }

            const mediaBase = new URL(targetPlaylistUrl);
            const mediaLines = mediaText.split('\n').map((l) => l.trim()).filter(Boolean);

            let initUrl = null;
            const segmentUrls = [];
            const segmentDurations = [];
            const mapEntries = [];
            const mediaByteRangeEntries = [];
            let pendingDuration = 0;
            let hasByteRanges = false;
            let hasMediaTags = false;

            for (let i = 0; i < mediaLines.length; i++) {
              const line = mediaLines[i];
              if (line.startsWith('#EXT-X-STREAM-INF')) {
                Diagnostics.status.motionOk = 'Invalid Media M3U8';
                return { failed: true };
              }
              if (line.startsWith('#EXT-X-MAP:')) {
                const uriMatch = line.match(/URI="([^"]+)"/);
                const brMatch = line.match(/BYTERANGE=([^,\s]+)/i);
                if (/BYTERANGE=/i.test(line)) hasByteRanges = true;
                mapEntries.push({
                  uri: uriMatch ? uriMatch[1] : '',
                  byteRangeRaw: brMatch ? brMatch[1] : ''
                });
                if (uriMatch) {
                  initUrl = new URL(uriMatch[1], mediaBase).href;
                  hasMediaTags = true;
                }
              } else if (line.startsWith('#EXTINF:')) {
                const durMatch = line.match(/#EXTINF:([0-9.]+)/);
                pendingDuration = durMatch ? Number(durMatch[1]) : 0;
                hasMediaTags = true;
              } else if (line.startsWith('#EXT-X-BYTERANGE')) {
                hasByteRanges = true;
                hasMediaTags = true;
                const brValMatch = line.match(/^#EXT-X-BYTERANGE:(.*)$/i);
                mediaByteRangeEntries.push(brValMatch ? brValMatch[1] : '');
              } else if (!line.startsWith('#')) {
                const resolvedSegUrl = new URL(line, mediaBase).href;
                if (/\.m3u8(\?|$)/i.test(resolvedSegUrl)) {
                  Diagnostics.status.motionOk = 'Invalid Segment URL';
                  return { failed: true };
                }
                segmentUrls.push(resolvedSegUrl);
                segmentDurations.push(pendingDuration || 2.0);
                pendingDuration = 0;
              }
            }

            if (!hasMediaTags || segmentUrls.length === 0) {
              Diagnostics.status.motionOk = 'Empty Media M3U8';
              return { failed: true };
            }

            if (hasByteRanges) {
              const guardedSingleMp4 = tryParseSingleResourceMp4ByteRange(
                mediaLines,
                mediaBase,
                mapEntries,
                mediaByteRangeEntries,
                segmentUrls,
                segmentDurations
              );
              if (guardedSingleMp4) {
                Diagnostics.status.motionOk = 'OK';
                Diagnostics.log('MotionResolve', `Single-resource MP4 byte-range (${guardedSingleMp4.byteRangeSegmentCount} segs, ${guardedSingleMp4.expectedTotalBytes}B)`);
                return guardedSingleMp4;
              }
              Diagnostics.status.motionOk = 'Unsupported Byte-Range';
              return { failed: true, reason: 'unsupported-byterange' };
            }

            Diagnostics.status.motionOk = 'OK';

            if (!initUrl && segmentUrls.length === 1 && /\.mp4(\?|$)/i.test(segmentUrls[0])) {
              return { mode: 'direct-mp4', mp4Url: segmentUrls[0], segmentDurations };
            }

            if (initUrl || segmentUrls.length > 0) {
              return { mode: 'fmp4-segments', initUrl, segmentUrls, segmentDurations };
            }

            return { failed: true };
          } catch (err) {
            Diagnostics.status.motionOk = 'Error';
            Diagnostics.log('MotionResolve', err?.message || 'Motion resolve failed');
            return { failed: true };
          } finally {
            clearTimeout(timeoutId);
            if (motionInFlight.get(masterM3u8Url) === createdEntry) {
              motionInFlight.delete(masterM3u8Url);
            }
          }
        })();

        motionInFlight.set(masterM3u8Url, createdEntry);
      }

      const activeEntry = entry;
      activeEntry.consumers++;
      let consumerReleased = false;
      const releaseConsumer = () => {
        if (consumerReleased) return;
        consumerReleased = true;
        activeEntry.consumers = Math.max(0, activeEntry.consumers - 1);
        if (activeEntry.consumers === 0) {
          try { activeEntry.controller.abort(); } catch (_) {}
          if (motionInFlight.get(masterM3u8Url) === activeEntry) {
            motionInFlight.delete(masterM3u8Url);
          }
        }
      };

      if (!consumerSignal) {
        return activeEntry.promise.finally(() => {
          if (!consumerReleased) {
            consumerReleased = true;
            activeEntry.consumers = Math.max(0, activeEntry.consumers - 1);
          }
        });
      }

      return new Promise((resolve, reject) => {
        const onAbort = () => {
          releaseConsumer();
          reject(new DOMException('Aborted', 'AbortError'));
        };
        if (consumerSignal.aborted) {
          onAbort();
          return;
        }
        consumerSignal.addEventListener('abort', onAbort, { once: true });

        activeEntry.promise.then(
          (val) => {
            consumerSignal.removeEventListener('abort', onAbort);
            if (!consumerReleased) {
              consumerReleased = true;
              activeEntry.consumers = Math.max(0, activeEntry.consumers - 1);
              resolve(val);
            }
          },
          (err) => {
            consumerSignal.removeEventListener('abort', onAbort);
            if (!consumerReleased) {
              consumerReleased = true;
              activeEntry.consumers = Math.max(0, activeEntry.consumers - 1);
              reject(err);
            }
          }
        );
      });
    }

    async function prefetchMotionUrls(record) {
      if (!record || !record.assets) return;
      const recordId = record.id;
      const uiState = BoundedStore.getUiState(recordId);
      if (!uiState) return;
      const { motionSquareUrl, motionTallUrl } = record.assets;
      const cachedSquare = uiState.resolvedMotionStreams.square;
      if (motionSquareUrl && (!cachedSquare || cachedSquare.failed)) {
        resolveMotionStreamInfo(motionSquareUrl).then((info) => {
          const active = BoundedStore.getActive();
          if (info && !info.failed && active?.id === recordId && active?.assets?.motionSquareUrl === motionSquareUrl) {
            uiState.resolvedMotionStreams.square = info;
          }
        }).catch(() => {});
      }
      const cachedTall = uiState.resolvedMotionStreams.tall;
      if (motionTallUrl && (!cachedTall || cachedTall.failed)) {
        resolveMotionStreamInfo(motionTallUrl).then((info) => {
          const active = BoundedStore.getActive();
          if (info && !info.failed && active?.id === recordId && active?.assets?.motionTallUrl === motionTallUrl) {
            uiState.resolvedMotionStreams.tall = info;
          }
        }).catch(() => {});
      }
    }

    async function buildSeekableMotionBlob(streamInfo, signal, onProgress) {
      if (!streamInfo || streamInfo.failed) return null;
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      if (streamInfo.mode === 'direct-mp4' && streamInfo.mp4Url) {
        const expectedBytes = Number.isSafeInteger(streamInfo.expectedTotalBytes) && streamInfo.expectedTotalBytes > 0
          ? streamInfo.expectedTotalBytes
          : 0;
        const res = await crossFetch(streamInfo.mp4Url, { signal, cache: 'force-cache' });
        const cancelResponseBody = () => {
          try { res.body?.cancel?.()?.catch?.(() => {}); } catch (_) {}
        };
        if (expectedBytes > 0) {
          if (res.status !== 200) {
            cancelResponseBody();
            throw new Error(`Direct MP4 expected HTTP 200, got ${res.status}`);
          }
        } else if (!res.ok) {
          cancelResponseBody();
          throw new Error(`Direct MP4 HTTP ${res.status}`);
        }
        const rawContentLength = res.headers?.get ? res.headers.get('content-length') : null;
        const contentLength = Number(rawContentLength) || 0;
        if (expectedBytes > 0 && rawContentLength !== null && rawContentLength !== '') {
          const trimmedLen = String(rawContentLength).trim();
          if (!/^\d+$/.test(trimmedLen) || !Number.isSafeInteger(contentLength) || contentLength !== expectedBytes) {
            cancelResponseBody();
            throw new Error(`Direct MP4 Content-Length mismatch (${rawContentLength} !== ${expectedBytes})`);
          }
        }
        const reader = res.body?.getReader ? res.body.getReader() : null;
        if (!reader) {
          const buf = await res.arrayBuffer();
          if (signal?.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }
          if (expectedBytes > 0 && buf.byteLength !== expectedBytes) {
            throw new Error(`Direct MP4 size mismatch (${buf.byteLength} !== ${expectedBytes})`);
          }
          return Mp4SeekFixer.patchSingleFileFmp4(buf, streamInfo.segmentDurations || []);
        }
        let readerDone = false;
        let readerCancelRequested = false;
        const cancelReaderOnce = () => {
          if (readerDone || readerCancelRequested) return;
          readerCancelRequested = true;
          try { reader.cancel()?.catch?.(() => {}); } catch (_) {}
        };
        const onAbortReader = () => {
          cancelReaderOnce();
        };
        if (signal) {
          if (signal.aborted) {
            onAbortReader();
            try { reader.releaseLock?.(); } catch (_) {}
            throw new DOMException('Aborted', 'AbortError');
          }
          signal.addEventListener('abort', onAbortReader, { once: true });
        }
        const chunks = [];
        let received = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) {
              readerDone = true;
              break;
            }
            if (signal?.aborted) {
              throw new DOMException('Aborted', 'AbortError');
            }
            chunks.push(value);
            received += value.byteLength;
            if (expectedBytes > 0 && received > expectedBytes) {
              cancelReaderOnce();
              throw new Error(`Direct MP4 size exceeded expected (${received} > ${expectedBytes})`);
            }
            if (onProgress) {
              const totalHint = expectedBytes || contentLength;
              const pct = totalHint > 0 ? Math.min(95, Math.round((received / totalHint) * 95)) : 65;
              const totalStr = totalHint > 0 ? formatSizeLabel(totalHint) : '...';
              onProgress(pct, `(${formatSizeLabel(received)}/${totalStr})`, `${pct}%`);
            }
          }
          if (signal?.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }
          if (expectedBytes > 0 && received !== expectedBytes) {
            throw new Error(`Direct MP4 size mismatch (${received} !== ${expectedBytes})`);
          }
          const fullBuf = new Uint8Array(received);
          let pos = 0;
          for (const c of chunks) {
            fullBuf.set(c, pos);
            pos += c.byteLength;
          }
          chunks.length = 0;
          if (signal?.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }
          return Mp4SeekFixer.patchSingleFileFmp4(fullBuf.buffer, streamInfo.segmentDurations || []);
        } finally {
          if (!readerDone) {
            cancelReaderOnce();
          }
          if (signal) {
            try { signal.removeEventListener('abort', onAbortReader); } catch (_) {}
          }
          try { reader.releaseLock?.(); } catch (_) {}
        }
      }

      if (streamInfo.mode === 'fmp4-segments') {
        const uniqueSegs = [];
        const uniqueDurs = [];
        const seen = new Set();
        streamInfo.segmentUrls.forEach((u, idx) => {
          if (!seen.has(u)) {
            seen.add(u);
            uniqueSegs.push(u);
            uniqueDurs.push(streamInfo.segmentDurations?.[idx] || 2.0);
          }
        });

        const totalSteps = (streamInfo.initUrl ? 1 : 0) + uniqueSegs.length;
        if (totalSteps === 0) return null;

        let initBuffer = null;
        let completed = 0;
        let totalBytes = 0;

        if (streamInfo.initUrl) {
          const initRes = await crossFetch(streamInfo.initUrl, { signal, cache: 'force-cache' });
          if (!initRes.ok) throw new Error(`Init HTTP ${initRes.status}`);
          initBuffer = await initRes.arrayBuffer();
          if (signal?.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }
          completed++;
          totalBytes += initBuffer.byteLength;
          if (onProgress) {
            const pct = Math.min(95, Math.round((completed / totalSteps) * 100));
            onProgress(pct, `(${formatSizeLabel(totalBytes)}/...)`, `${pct}%`);
          }
        }

        const segBuffers = new Array(uniqueSegs.length);
        const CONCURRENCY = 4;

        for (let i = 0; i < uniqueSegs.length; i += CONCURRENCY) {
          if (signal?.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }

          const batchIndices = [];
          for (let j = i; j < Math.min(i + CONCURRENCY, uniqueSegs.length); j++) {
            batchIndices.push(j);
          }

          const batchController = new AbortController();
          let firstBatchFailure = null;
          const recordFirstFailure = (rawErr) => {
            if (firstBatchFailure) return firstBatchFailure;
            const normalizedErr = (rawErr && rawErr.name === 'AbortError')
              ? new Error(rawErr.message || 'Segment aborted unexpectedly')
              : (rawErr || new Error('Segment download failed'));
            firstBatchFailure = normalizedErr;
            try { batchController.abort(); } catch (_) {}
            return firstBatchFailure;
          };
          const onParentAbort = () => {
            try { batchController.abort(); } catch (_) {}
          };
          if (signal) {
            if (signal.aborted) {
              onParentAbort();
              throw new DOMException('Aborted', 'AbortError');
            }
            signal.addEventListener('abort', onParentAbort, { once: true });
          }

          try {
            await Promise.all(batchIndices.map(async (idx) => {
              try {
                const res = await crossFetch(uniqueSegs[idx], { signal: batchController.signal, cache: 'force-cache' });
                if (!res.ok) throw new Error(`Segment HTTP ${res.status}`);
                const buf = await res.arrayBuffer();
                if (signal?.aborted) {
                  throw new DOMException('Aborted', 'AbortError');
                }
                if (firstBatchFailure || batchController.signal.aborted) return;
                segBuffers[idx] = buf;
                completed++;
                totalBytes += buf.byteLength;

                if (onProgress && !batchController.signal.aborted && !signal?.aborted) {
                  const pct = Math.min(96, Math.round((completed / totalSteps) * 100));
                  onProgress(pct, `(${formatSizeLabel(totalBytes)}/...)`, `${pct}%`);
                }
              } catch (err) {
                if (signal?.aborted) {
                  throw new DOMException('Aborted', 'AbortError');
                }
                throw recordFirstFailure(err);
              }
            }));
          } catch (err) {
            if (signal?.aborted) {
              throw new DOMException('Aborted', 'AbortError');
            }
            throw recordFirstFailure(err);
          } finally {
            if (signal) {
              try { signal.removeEventListener('abort', onParentAbort); } catch (_) {}
            }
          }
        }

        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        return Mp4SeekFixer.assembleSeekableMp4(initBuffer, segBuffers, uniqueDurs);
      }

      return null;
    }

    async function downloadAnimatedMp4(streamInfo, filename, onProgress, existingSignal = null) {
      if (!streamInfo || streamInfo.failed) {
        if (existingSignal) clearAbortSignal(existingSignal);
        return 'error';
      }
      const signal = existingSignal || createAbortSignal();
      const jobOwner = existingSignal || activeController;

      try {
        if (signal?.aborted) {
          clearAbortSignal(jobOwner);
          return 'cancelled';
        }
        const mp4Blob = await buildSeekableMotionBlob(streamInfo, signal, onProgress);
        if (signal?.aborted) {
          clearAbortSignal(jobOwner);
          return 'cancelled';
        }
        if (!mp4Blob) {
          clearAbortSignal(jobOwner);
          return 'error';
        }
        const finalMb = formatSizeLabel(mp4Blob.size);
        onProgress(100, `(${finalMb}/${finalMb})`, '100%');
        if (signal?.aborted) {
          clearAbortSignal(jobOwner);
          return 'cancelled';
        }
        saveBlobToDevice(mp4Blob, filename);
        clearAbortSignal(jobOwner);
        return 'done';
      } catch (err) {
        clearAbortSignal(jobOwner);
        if (err && err.name === 'AbortError') return 'cancelled';
        Diagnostics.log('MotionMp4', err?.message || 'MP4 assembly failed');
        return 'error';
      }
    }

    return {
      sanitizeFilename,
      getTotalDiscs,
      formatTrackFilename,
      formatSizeLabel,
      buildStaticArtUrl,
      saveBlobToDevice,
      saveTextFile,
      downloadWithProgress,
      resolveMotionStreamInfo,
      prefetchMotionUrls,
      downloadAnimatedMp4,
      cancelActiveDownload,
      createAbortSignal,
      clearAbortSignal
    };
  })();

  /**
   * 4B. CATALOG API 25-REGION AVAILABILITY & REGIONAL AUDIO QUALITY CHECKER
   */
  const RegionChecker = (() => {
    const TARGET_REGIONS = [
      'IN', 'GB', 'US', 'JP', 'NZ',
      'AU', 'BR', 'AE', 'KR', 'SG',
      'HK', 'CN', 'ID', 'DE', 'ES',
      'CA', 'FR', 'IT', 'MX', 'RU',
      'TR', 'SA', 'TW', 'TH', 'PH'
    ];

    const REGION_NAMES = {
      IN: 'India', GB: 'United Kingdom', US: 'United States', JP: 'Japan', NZ: 'New Zealand',
      AU: 'Australia', BR: 'Brazil', AE: 'UAE', KR: 'South Korea', SG: 'Singapore',
      HK: 'Hong Kong', CN: 'China', ID: 'Indonesia', DE: 'Germany', ES: 'Spain',
      CA: 'Canada', FR: 'France', IT: 'Italy', MX: 'Mexico', RU: 'Russia',
      TR: 'Turkey', SA: 'Saudi Arabia', TW: 'Taiwan', TH: 'Thailand', PH: 'Philippines'
    };

    function formatTraitBadgeShort(traits = []) {
      const set = new Set(traits.map((t) => String(t).toLowerCase()));
      const tags = [];
      if (set.has('hi-res-lossless')) tags.push('Hi-Res');
      else if (set.has('lossless')) tags.push('Lossless');
      if (set.has('dolby-atmos') || set.has('spatial')) tags.push('Atmos');
      return tags.join('+') || 'AAC';
    }

    async function probeSingleRegionApi(record, regionCode, trackObj, authHeader, userToken) {
      const cc = regionCode.toLowerCase();
      const targetType = trackObj ? (trackObj.isVideo ? 'music-videos' : 'songs') : record.type;
      const targetId = trackObj ? (trackObj.catalogId || trackObj.id) : record.id;
      const apiUrl = `https://amp-api.music.apple.com/v1/catalog/${cc}/${targetType}/${targetId}`;

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 12000);
      try {
        const headers = { Accept: 'application/json' };
        if (authHeader) headers.Authorization = authHeader;
        if (userToken) headers['Media-User-Token'] = userToken;

        const res = await fetch(apiUrl, {
          headers,
          cache: 'no-store',
          signal: controller.signal
        });
        if (res.ok) {
          let qualityTag = '';
          try {
            const json = await res.json();
            const item = Array.isArray(json?.data) ? json.data[0] : json?.data;
            const traits = item?.attributes?.audioTraits || [];
            qualityTag = formatTraitBadgeShort(traits);
          } catch (err) {
            if (err?.name === 'AbortError') throw err;
          }
          return {
            code: regionCode,
            name: REGION_NAMES[regionCode] || regionCode,
            status: 'available',
            qualityTag
          };
        }
        if (res.status === 404) {
          return { code: regionCode, name: REGION_NAMES[regionCode] || regionCode, status: 'unavailable', qualityTag: '' };
        }
        return { code: regionCode, name: REGION_NAMES[regionCode] || regionCode, status: 'unknown', qualityTag: '' };
      } catch (_) {
        return { code: regionCode, name: REGION_NAMES[regionCode] || regionCode, status: 'error', qualityTag: '' };
      } finally {
        clearTimeout(timeoutId);
      }
    }

    async function checkAllRegions(record, trackObj, onProgress, shouldAbort = null) {
      if (!record) return [];
      if (typeof shouldAbort === 'function' && shouldAbort()) return [];
      const { authHeader, userToken } = NetworkInterceptor.resolveSubscriberTokens();
      const results = [];
      const CONCURRENCY = 4;

      for (let i = 0; i < TARGET_REGIONS.length; i += CONCURRENCY) {
        if (typeof shouldAbort === 'function' && shouldAbort()) return results;
        const batch = TARGET_REGIONS.slice(i, i + CONCURRENCY);
        const batchResults = await Promise.all(
          batch.map((code) => probeSingleRegionApi(record, code, trackObj, authHeader, userToken))
        );
        if (typeof shouldAbort === 'function' && shouldAbort()) return results;
        results.push(...batchResults);
        if (typeof onProgress === 'function') {
          onProgress([...results], TARGET_REGIONS.length);
        }
      }

      if (typeof shouldAbort === 'function' && shouldAbort()) return results;
      const uiState = BoundedStore.getUiState(record.id);
      if (uiState) {
        uiState.regionResults = results;
        uiState.regionTargetLabel = trackObj ? `${trackObj.num}. ${trackObj.name}` : 'Whole Release';
      }
      return results;
    }

    return { TARGET_REGIONS, checkAllRegions };
  })();

  /**
   * 5. SHADOW DOM A2iD UI
   */
  const ShadowUI = (() => {
    const FIXED_PILL_TOP = 62;
    const THEME_STORAGE_KEY = 'am_a2id_theme_v28';
    let shadowRoot = null;
    let hostEl = null;
    let outsidePointerController = null;
    let isExpanded = false;
    let isTracklistOpen = false;
    let isLyricsTracklistOpen = false;
    let isCheckingRegions = false;
    let regionCheckSeq = 0;
    let activeRegionCheckToken = 0;
    let isLoadingCredits = false;
    let syllableDetected = false;
    let isInstrumentalScore = false;
    let overrideInstrumentalCheck = false;
    let probedRecordId = null;
    let inFlightProbeRecordId = null;
    let inFlightProbeSeq = 0;
    let lyricsProbeSeq = 0;
    let activeTrackFilter = 'all';
    let qualitySearchQuery = '';
    let lyricsSearchQuery = '';
    let searchDebounceTimer = null;
    let activeTab = 'quality';

    let isLyricsPreviewOpen = false;
    let previewSongId = null;
    let previewRequestSeq = 0;
    const previewStatusMap = new Map();
    let lyricsOffsetSec = 0;
    let includeRomanization = false;

    let currentTheme = (() => {
      try {
        const savedTheme = localStorage.getItem(THEME_STORAGE_KEY);
        if (savedTheme === 'dark' || savedTheme === 'light') return savedTheme;
      } catch (_) {}
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    })();
    let currentRecord = null;
    let activeDlBtn = null;
    let activeDlOrigText = '';
    let activeDlOwnerToken = null;
    let dlBtnSeq = 0;
    let hideProgressTimer = null;

    let metaSectionsOpen = {
      details: false,
      credits: false,
      isrcs: false,
      notes: false,
      regions: false,
      links: false,
      health: false
    };
    let selectedRegionTrackId = 'release';

    function escapeHtml(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function copyTextSafely(text) {
      if (!text) return Promise.resolve(false);
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        return navigator.clipboard.writeText(text).then(() => true).catch(() => fallbackExecCopy(text));
      }
      return Promise.resolve(fallbackExecCopy(text));
    }

    function fallbackExecCopy(text) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return Boolean(ok);
      } catch (_) {
        return false;
      }
    }

    function getThemeSvg(theme) {
      if (theme === 'dark') {
        return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`;
      }
      return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`;
    }

    function applyTheme() {
      if (!hostEl) return;
      hostEl.setAttribute('data-theme', currentTheme);
      const themeBtn = shadowRoot?.getElementById('themeToggleBtn');
      if (themeBtn) {
        themeBtn.innerHTML = getThemeSvg(currentTheme);
      }
    }

    function getSafeViewportHeight() {
      const candidates = [
        window.visualViewport?.height,
        window.innerHeight,
        document.documentElement?.clientHeight
      ].filter((v) => typeof v === 'number' && v > 120);
      return candidates.length ? Math.min(...candidates) : 640;
    }

    function clampPillAndPanelViewport() {
      if (!hostEl || !shadowRoot) return;
      const vh = getSafeViewportHeight();
      hostEl.style.top = `${FIXED_PILL_TOP}px`;

      const panel = shadowRoot.getElementById('aioPanel');
      if (panel) {
        const availableBelow = vh - FIXED_PILL_TOP - 54;
        panel.style.marginTop = '8px';
        panel.style.marginBottom = '0';
        panel.style.maxHeight = `${Math.max(220, Math.min(Math.round(vh * 0.76), availableBelow))}px`;
        shadowRoot.querySelector('.wrapper')?.style.setProperty('flex-direction', 'column');
      }
    }

    function parseVerifiedBitDepth(rawVal) {
      if (typeof rawVal === 'number') {
        return Number.isInteger(rawVal) && rawVal >= 8 && rawVal <= 64 ? rawVal : 0;
      }
      if (typeof rawVal === 'string') {
        const m = /^\s*(\d{1,2})(?:\s*-?\s*bit)?\s*$/i.exec(rawVal);
        if (!m) return 0;
        const n = Number(m[1]);
        return Number.isInteger(n) && n >= 8 && n <= 64 ? n : 0;
      }
      return 0;
    }

    function parseVerifiedSampleRateHz(rawVal, explicitUnit = null) {
      if (explicitUnit !== 'hz' && explicitUnit !== 'khz' && explicitUnit !== null) {
        return 0;
      }
      if (typeof rawVal === 'number') {
        if (explicitUnit !== 'hz' && explicitUnit !== 'khz') return 0;
        if (!Number.isFinite(rawVal) || rawVal <= 0) return 0;
        const hz = explicitUnit === 'khz' ? Math.round(rawVal * 1000) : Math.round(rawVal);
        return hz >= 8000 && hz <= 768000 ? hz : 0;
      }
      if (typeof rawVal === 'string') {
        const m = /^\s*(\d+(?:\.\d+)?)\s*(khz|hz)?\s*$/i.exec(rawVal);
        if (!m) return 0;
        const num = Number(m[1]);
        if (!Number.isFinite(num) || num <= 0) return 0;
        const suffixUnit = m[2] ? m[2].toLowerCase() : null;
        if (explicitUnit && suffixUnit && explicitUnit !== suffixUnit) return 0;
        const resolvedUnit = suffixUnit || explicitUnit;
        if (resolvedUnit !== 'hz' && resolvedUnit !== 'khz') return 0;
        const hz = resolvedUnit === 'khz' ? Math.round(num * 1000) : Math.round(num);
        return hz >= 8000 && hz <= 768000 ? hz : 0;
      }
      return 0;
    }

    function formatCopySummary(record) {
      if (!record || typeof record !== 'object') return '';

      const title = String(record.title || '').trim() || 'Untitled';
      const releaseYear = String(record.releaseYear || '').trim();
      const quality = record.quality && typeof record.quality === 'object' ? record.quality : {};
      const isPlaylist = record.type === 'playlists';

      // 1. Resolve entity artists (deduplicated, preserving order, never pulling unrelated track/contributor credits)
      const artistList = [];
      const seenArtists = new Set();
      const addArtist = (raw) => {
        if (typeof raw !== 'string') return;
        const clean = raw.trim();
        if (!clean) return;
        const k = clean.toLowerCase();
        if (seenArtists.has(k)) return;
        seenArtists.add(k);
        artistList.push(clean);
      };
      if (Array.isArray(record.artists) && record.artists.length > 0) {
        record.artists.forEach(addArtist);
      } else if (typeof record.artist === 'string' && record.artist.trim()) {
        addArtist(record.artist);
      }
      const artistText = artistList.length > 0 ? artistList.join(', ') : 'Unknown Artist';

      // 2. Resolve deduplicated available audio formats in consistent canonical order
      const CANONICAL_CODEC_ORDER = ['ALAC', 'EAC3-JOC', 'EAC3', 'AC3 / EAC3', 'AC3/EAC3', 'AC4', 'AAC', 'AAC-LC / HE-AAC'];
      const detectedFormats = new Set();
      const addFormatToken = (raw) => {
        if (typeof raw !== 'string') return;
        const t = raw.trim();
        if (!t || t === 'AVC/HEVC' || t === 'AVC / HEVC' || t === 'HEVC' || t === 'AVC') return;
        detectedFormats.add(t);
      };

      if (Array.isArray(quality.codecs)) {
        quality.codecs.forEach(addFormatToken);
      }
      if (Array.isArray(quality.badges)) {
        for (const b of quality.badges) {
          const lbl = String(b?.label || '').toLowerCase();
          if (lbl === 'dolby atmos') detectedFormats.add('EAC3-JOC');
        }
      }
      if (Array.isArray(quality.verifiedFormats)) {
        for (const fmt of quality.verifiedFormats) {
          if (!fmt || typeof fmt !== 'object') continue;
          if (Array.isArray(fmt.codecs)) fmt.codecs.forEach(addFormatToken);
          else if (typeof fmt.codec === 'string') addFormatToken(fmt.codec);
        }
      }

      const orderedFormats = [];
      for (const canon of CANONICAL_CODEC_ORDER) {
        if (detectedFormats.has(canon)) {
          orderedFormats.push(canon);
          detectedFormats.delete(canon);
        }
      }
      for (const extra of detectedFormats) {
        orderedFormats.push(extra);
      }
      const formatsLabel = orderedFormats.length > 0 ? orderedFormats.join(', ') : 'Unknown Format';

      // 3. Copy exact specs only when both values are verified together.
      // Catalog tiers (AAC/Lossless/Hi-Res) are labels, not exact bit-depth/sample-rate evidence.
      const verifiedPairs = [];
      const seenPairKeys = new Set();

      const collectVerifiedEntry = (fmt) => {
        if (!fmt || typeof fmt !== 'object') return;
        const codecList = Array.isArray(fmt.codecs)
          ? fmt.codecs
          : (typeof fmt.codec === 'string' ? [fmt.codec] : []);
        // Only ALAC stream evidence can establish a lossless bit-depth/sample-rate pair.
        if (!codecList.some((c) => typeof c === 'string' && c.trim().toUpperCase() === 'ALAC')) return;

        const bd = parseVerifiedBitDepth(fmt.bitDepth ?? fmt.bit_depth ?? fmt.bitsPerSample);
        let srHz = 0;
        if (fmt.sampleRateHz !== undefined) srHz = parseVerifiedSampleRateHz(fmt.sampleRateHz, 'hz');
        else if (fmt.sample_rate_hz !== undefined) srHz = parseVerifiedSampleRateHz(fmt.sample_rate_hz, 'hz');
        else if (fmt.sampleRateKhz !== undefined) srHz = parseVerifiedSampleRateHz(fmt.sampleRateKhz, 'khz');
        else if (fmt.sample_rate_khz !== undefined) srHz = parseVerifiedSampleRateHz(fmt.sample_rate_khz, 'khz');

        if (bd > 0 && srHz > 0) {
          const key = `${bd}:${srHz}`;
          if (!seenPairKeys.has(key)) {
            seenPairKeys.add(key);
            verifiedPairs.push({ bd, srHz });
          }
        }
      };

      if (Array.isArray(quality.verifiedFormats)) {
        quality.verifiedFormats.forEach(collectVerifiedEntry);
      }
      collectVerifiedEntry(quality);

      const spec = typeof quality.maxSpec === 'string' ? quality.maxSpec : '';
      const isMeasuredSpec = spec.includes('(Measured') || spec.includes('(Manifest max');
      const oneTrackSuffix = (isMeasuredSpec && /\b1 track\b/i.test(spec) && Array.isArray(quality.tracks) && quality.tracks.length > 1)
        ? '*1trk'
        : '';

      // A measured/manifest label is accepted only as a complete exact pair.
      if (isMeasuredSpec) {
        const exactBitRate = spec.match(/^(\d{1,2})-bit\s*\/\s*(\d+(?:\.\d+)?)\s*kHz/i);
        if (exactBitRate) {
          const parsedBd = parseVerifiedBitDepth(exactBitRate[1]);
          const parsedSr = parseVerifiedSampleRateHz(exactBitRate[2], 'khz');
          if (parsedBd > 0 && parsedSr > 0) {
            const key = `${parsedBd}:${parsedSr}`;
            if (!seenPairKeys.has(key)) {
              seenPairKeys.add(key);
              verifiedPairs.push({ bd: parsedBd, srHz: parsedSr });
            }
          }
        }
      }

      const formatKhz = (hz) => {
        const khzVal = hz / 1000;
        return Number.isInteger(khzVal) ? String(khzVal) : khzVal.toFixed(1).replace(/\.0$/, '');
      };

      let qualitySpecLabel = '';
      const breakdown = quality.breakdown || {};
      const activeAudioTiers = [
        breakdown.hiRes > 0,
        breakdown.lossless > 0,
        breakdown.aacOnly > 0
      ].filter(Boolean).length;
      const isMixedPlaylist = isPlaylist && activeAudioTiers > 1;
      // Catalog audioVariants/badges describe availability tiers, not the exact
      // stream currently delivered. Use them only when no exact pair was verified.
      const badgeLabels = Array.isArray(quality.badges)
        ? quality.badges.map((b) => String(b?.label || '').toLowerCase())
        : [];
      const trackTiers = Array.isArray(quality.tracks)
        ? quality.tracks.map((t) => String(t?.tier || '').toLowerCase())
        : [];
      const catalogHiResAvailable =
        breakdown.hiRes > 0 || badgeLabels.includes('hi-res lossless') || trackTiers.includes('hi-res');
      const catalogLosslessAvailable =
        breakdown.lossless > 0 || badgeLabels.includes('lossless') || trackTiers.includes('lossless');

      if (verifiedPairs.length > 0) {
        verifiedPairs.sort((a, b) => (b.srHz - a.srHz) || (b.bd - a.bd));
        const top = verifiedPairs[0];
        const baseSpec = `${top.bd}B-${formatKhz(top.srHz)}kHz`;
        if (isMixedPlaylist && !oneTrackSuffix) {
          qualitySpecLabel = `Mixed (${baseSpec} max)`;
        } else {
          qualitySpecLabel = `${baseSpec}${oneTrackSuffix}`;
        }
      } else if (isMixedPlaylist) {
        if (catalogHiResAvailable) qualitySpecLabel = 'Mixed (24B-192kHz max)';
        else if (catalogLosslessAvailable) qualitySpecLabel = 'Mixed (24B-48kHz max)';
        else qualitySpecLabel = 'Mixed Quality';
      } else if (catalogHiResAvailable) {
        qualitySpecLabel = '24B-192kHz';
      } else if (catalogLosslessAvailable) {
        qualitySpecLabel = '24B-48kHz';
      } else {
        qualitySpecLabel = 'Quality Unknown';
      }

      const yearSegment = releaseYear ? ` (${releaseYear})` : '';
      return `${title} - ${artistText}${yearSegment} [${formatsLabel}] [${qualitySpecLabel}]`;
    }

    function formatQualityTracklistText(record, filteredTracks) {
      const totalDiscs = AssetDownloader.getTotalDiscs(filteredTracks);
      const header = `${record.title}${record.artist ? ` - ${record.artist}` : ''} — Track Quality List`;
      const rows = filteredTracks.map((t) => {
        const numTag = totalDiscs > 1
          ? `${String(t.disc).padStart(2, '0')}-${String(t.num).padStart(2, '0')}`
          : String(t.num).padStart(2, '0');
        return `${numTag}. ${t.name} (${t.durationStr}) — [${t.codecs.join(' • ')}] ${t.spec} (${t.channels})`;
      });
      return [header, ...rows].join('\n');
    }

    function buildCleanExportJson(record) {
      if (!record) return '{}';
      const cleanRecord = {
        id: record.id,
        type: record.displayType,
        title: record.title,
        artist: record.artist,
        releaseYear: record.releaseYear,
        quality: {
          badges: record.quality.badges.map((b) => b.label),
          codecs: record.quality.codecs,
          maxSpec: record.quality.maxSpec,
          channels: record.quality.channels,
          videoRes: record.quality.videoRes,
          isAppleDigitalMaster: record.quality.hasMaster,
          tracks: record.quality.tracks.map(({ isMaster, ...restTrack }) => ({
            ...restTrack,
            isAppleDigitalMaster: isMaster
          }))
        },
        metadata: {
          releaseDate: record.metadata.releaseDate,
          recordLabel: record.metadata.recordLabel,
          copyright: record.metadata.copyright,
          upc: record.metadata.upc,
          isrc: record.metadata.isrc,
          totalDuration: record.metadata.totalDurationStr,
          contentRating: record.metadata.contentRating,
          flags: record.metadata.flagsText,
          genres: record.metadata.genreNames,
          editorialNotes: record.metadata.editorialNotes,
          url: getCleanAppleUrl(record)
        },
        assets: record.assets
      };
      return JSON.stringify(cleanRecord, null, 2);
    }

    function buildFullMetadataText(record) {
      const { id, displayType, title, artist, metadata, quality } = record;
      const uiState = BoundedStore.getUiState(id);
      const lines = [
        `Title: ${title}`,
        `Artist: ${artist || 'N/A'}`,
        `Type: ${displayType}`,
        `Catalog ID: ${id}`,
        `Release Date: ${metadata.releaseDate}`,
        `Total Duration: ${metadata.totalDurationStr}`,
        `Genre: ${metadata.genreNames.join(', ') || 'N/A'}`,
        `Record Label: ${metadata.recordLabel}`,
        `Content Rating: ${metadata.contentRating}`,
        `Release Flags: ${metadata.flagsText}`,
        metadata.upc ? `UPC: ${metadata.upc}` : null,
        metadata.isrc ? `ISRC: ${metadata.isrc}` : null,
        `Copyright: ${metadata.copyright}`,
        `Audio Quality: ${quality.codecs.join(', ')} (${quality.maxSpec} | ${quality.channels})`,
        `Clean URL: ${getCleanAppleUrl(record)}`
      ].filter(Boolean);

      const credits = BoundedStore.getCredits(id);
      if (Array.isArray(credits) && credits.length > 0) {
        lines.push('', '--- CREDITS & CONTRIBUTORS ---');
        credits.forEach((c) => lines.push(`${c.role}: ${c.names}`));
      }

      if (quality.tracks.length > 0) {
        const totalDiscs = AssetDownloader.getTotalDiscs(quality.tracks);
        lines.push('', '--- TRACKLIST ---');
        quality.tracks.forEach((t) => {
          const isrcTag = t.isrc ? ` | ISRC: ${t.isrc}` : '';
          const numTag = totalDiscs > 1
            ? `${String(t.disc).padStart(2, '0')}-${String(t.num).padStart(2, '0')}`
            : String(t.num).padStart(2, '0');
          lines.push(`${numTag}. ${t.name} (${t.durationStr}) [${t.codecs.join('/')}]${isrcTag}`);
        });
      }

      const regionResults = uiState?.regionResults;
      if (Array.isArray(regionResults) && regionResults.length > 0) {
        const avail = regionResults.filter((r) => r.status === 'available').map((r) => `${r.code}${r.qualityTag ? `(${r.qualityTag})` : ''}`);
        const unavail = regionResults.filter((r) => r.status === 'unavailable').map((r) => r.code);
        lines.push('', `--- REGION AVAILABILITY (${uiState.regionTargetLabel || 'Whole Release'}) ---`);
        lines.push(`Available (${avail.length}): ${avail.join(', ') || 'None'}`);
        lines.push(`Restricted (${unavail.length}): ${unavail.join(', ') || 'None'}`);
      }

      if (metadata.editorialNotes) {
        lines.push('', '--- EDITORIAL NOTES ---', metadata.editorialNotes);
      }

      return lines.join('\n');
    }

    function getCleanAppleUrl(record, overrideStorefront = null) {
      const rawUrl = record?.metadata?.url || location.href;
      try {
        const u = new URL(rawUrl, 'https://music.apple.com');
        let pathname = u.pathname;
        if (overrideStorefront) {
          pathname = pathname.replace(/^\/[a-z]{2}(?=\/|$)/i, `/${overrideStorefront.toLowerCase()}`);
        }
        return `https://music.apple.com${pathname}`;
      } catch (_) {
        return rawUrl.split('?')[0];
      }
    }

    function setActiveDlButton(btn, ownerToken = null) {
      resetActiveDlButton();
      if (!btn) return null;
      const token = ownerToken || { id: ++dlBtnSeq, btn };
      activeDlBtn = btn;
      activeDlOrigText = btn.dataset.origLabel || btn.textContent;
      activeDlOwnerToken = token;
      btn.textContent = '...';
      btn.disabled = true;
      return token;
    }

    function isDlButtonOwnedBy(ownerRef) {
      if (!activeDlBtn) return false;
      if (ownerRef === null) return true;
      if (typeof ownerRef === 'object' && 'id' in ownerRef && 'btn' in ownerRef) {
        return activeDlOwnerToken === ownerRef && activeDlBtn === ownerRef.btn;
      }
      return activeDlBtn === ownerRef;
    }

    function resetActiveDlButton(ownerRef = null) {
      if (ownerRef !== null && !isDlButtonOwnedBy(ownerRef)) return;
      if (activeDlBtn) {
        activeDlBtn.textContent = activeDlOrigText || activeDlBtn.dataset.origLabel || activeDlBtn.textContent;
        activeDlBtn.disabled = false;
        activeDlBtn = null;
        activeDlOrigText = '';
        activeDlOwnerToken = null;
      }
    }

    function hideDownloadProgress() {
      if (hideProgressTimer) {
        clearTimeout(hideProgressTimer);
        hideProgressTimer = null;
      }
      const box = shadowRoot?.getElementById('dlProgressBox');
      if (box) box.style.display = 'none';
    }

    function renderProgressBarHtml() {
      return `
        <div class="dl-progress-box" id="dlProgressBox">
          <div class="dl-progress-header">
            <span class="dl-progress-name" id="dlProgressText">Downloading...</span>
            <div class="dl-progress-right">
              <span class="dl-progress-pct" id="dlProgressPct">0%</span>
              <button class="dl-cancel-pill" id="dlCancelBtn" title="Cancel download">Cancel</button>
            </div>
          </div>
          <div class="dl-progress-track">
            <div class="dl-progress-fill" id="dlProgressFill"></div>
          </div>
        </div>
      `;
    }

    function updateDownloadProgress(percent, labelText, pctText = '', isError = false) {
      if (!shadowRoot) return;
      if (hideProgressTimer) {
        clearTimeout(hideProgressTimer);
        hideProgressTimer = null;
      }

      const box = shadowRoot.getElementById('dlProgressBox');
      const fill = shadowRoot.getElementById('dlProgressFill');
      const text = shadowRoot.getElementById('dlProgressText');
      const pctEl = shadowRoot.getElementById('dlProgressPct');
      const cancelBtn = shadowRoot.getElementById('dlCancelBtn');
      if (!box || !fill || !text) return;

      box.style.display = 'block';
      fill.style.width = `${Math.max(4, Math.min(100, percent))}%`;
      fill.style.background = isError
        ? 'var(--apple-red)'
        : 'linear-gradient(90deg, #FA243C 0%, #FF6482 100%)';
      text.textContent = labelText;
      if (pctEl) pctEl.textContent = pctText;
      if (cancelBtn) cancelBtn.style.display = (percent >= 100 || isError) ? 'none' : 'inline-flex';

      if (percent >= 100 || isError) {
        hideProgressTimer = setTimeout(() => {
          hideDownloadProgress();
        }, 2200);
      }
    }

    function getEligibleLyricTracks(record) {
      const audioTracks = record.quality.tracks.filter((t) => !t.isVideo);
      if (!audioTracks.length) return [];
      if (overrideInstrumentalCheck) return audioTracks;

      const explicitVocal = audioTracks.filter((t) => t.hasLyrics === true);
      if (explicitVocal.length > 0) return explicitVocal;
      const allMarkedFalse = audioTracks.every((t) => t.hasLyrics === false);
      if (allMarkedFalse) return [];
      return audioTracks;
    }

    async function probeReleaseLyrics() {
      if (!currentRecord) return;
      const eligible = getEligibleLyricTracks(currentRecord);
      const probeRecordId = currentRecord.id;
      if (!eligible.length) {
        isInstrumentalScore = true;
        return;
      }
      if (probedRecordId === probeRecordId || inFlightProbeRecordId === probeRecordId) return;
      inFlightProbeRecordId = probeRecordId;
      const probeSeq = ++lyricsProbeSeq;
      inFlightProbeSeq = probeSeq;
      const isStaleProbe = () => !currentRecord || currentRecord.id !== probeRecordId || lyricsProbeSeq !== probeSeq;

      const sampleIndices = Array.from(new Set([
        0,
        Math.floor(eligible.length / 2),
        eligible.length - 1
      ])).slice(0, 3);

      const pageSf = MetadataParser.getPageStorefront();
      let foundAnyLyrics = false;
      let sawOtherStatus = false;

      try {
        for (const idx of sampleIndices) {
          if (isStaleProbe()) return;
          const trk = eligible[idx];
          try {
            const res = await NetworkInterceptor.fetchLyricsForSong(trk.catalogId || trk.id, pageSf, {
              title: trk.name,
              artist: trk.artist || currentRecord.artist,
              album: trk.albumName || currentRecord.title
            });
            if (isStaleProbe()) return;
            if (res && res.data) {
              foundAnyLyrics = true;
              if (res.data.hasSyllable) syllableDetected = true;
              break;
            }
            if (res && !res.data && (res.status !== 'not-found' || res.transient)) sawOtherStatus = true;
          } catch (_) {
            if (isStaleProbe()) return;
            sawOtherStatus = true;
          }
        }

        if (isStaleProbe()) return;
        probedRecordId = probeRecordId;

        if (!foundAnyLyrics && !sawOtherStatus && eligible.every((t) => t.hasLyrics === null) && !overrideInstrumentalCheck) {
          isInstrumentalScore = true;
        }
        if (isExpanded && activeTab === 'lyrics') renderTabContent({ preserveScroll: true });
      } finally {
        if (inFlightProbeRecordId === probeRecordId && inFlightProbeSeq === probeSeq) {
          inFlightProbeRecordId = null;
          inFlightProbeSeq = 0;
        }
      }
    }

    function getNowPlayingInfo() {
      try {
        const rawMk = pageWindow.MusicKit?.getInstance?.();
        const mk = rawMk?.wrappedJSObject || rawMk;
        const np = mk?.nowPlayingItem;
        if (!np) return null;
        const id = String(np.id || np.songId || np.playParams?.catalogId || '');
        const title = String(np.title || np.attributes?.name || '');
        const artist = String(np.artistName || np.attributes?.artistName || '');
        if (!id || !title) return null;
        return { id, title, artist };
      } catch (_) {
        return null;
      }
    }

    function mount() {
      const mountRoot = document.body || document.documentElement;
      if (!mountRoot) return;
      if (document.getElementById('am-aio-inspector-host')) return;

      hostEl = document.createElement('div');
      hostEl.id = 'am-aio-inspector-host';
      hostEl.style.cssText = `position:fixed;top:${FIXED_PILL_TOP}px;right:12px;right:calc(12px + env(safe-area-inset-right, 0px));z-index:2147483647;display:block;visibility:visible;opacity:1;pointer-events:auto;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text",sans-serif;`;
      shadowRoot = hostEl.attachShadow({ mode: 'open' });

      shadowRoot.innerHTML = `
        <style>
          :host([data-theme="dark"]) {
            --bg-surface: rgba(24, 24, 28, 0.82);
            --bg-card: rgba(38, 38, 42, 0.68);
            --bg-chip: rgba(50, 50, 56, 0.80);
            --bg-pill: rgba(24, 24, 28, 0.82);
            --border-hairline: rgba(255, 255, 255, 0.16);
            --specular-top: inset 0 1px 0 rgba(255, 255, 255, 0.22);
            --divider-light: rgba(255, 255, 255, 0.10);
            --text-primary: #F5F5F7;
            --text-secondary: #A1A1A6;
            --shadow-elevated: 0 18px 44px rgba(0, 0, 0, 0.65);
          }

          :host([data-theme="light"]) {
            --bg-surface: rgba(248, 248, 252, 0.82);
            --bg-card: rgba(255, 255, 255, 0.66);
            --bg-chip: rgba(255, 255, 255, 0.86);
            --bg-pill: rgba(250, 250, 254, 0.84);
            --border-hairline: rgba(60, 60, 67, 0.16);
            --specular-top: inset 0 1px 0 rgba(255, 255, 255, 0.80);
            --divider-light: rgba(60, 60, 67, 0.10);
            --text-primary: #1C1C1E;
            --text-secondary: #636366;
            --shadow-elevated: 0 16px 40px rgba(0, 0, 0, 0.18);
          }

          :host {
            --apple-red: #FF3B30;
            --apple-crimson: #FF2D55;
            --apple-indigo: #5E5CE6;
            --apple-green: #30D158;
            --apple-blue: #0A84FF;
            --dot-hires: #FF9F0A;
            --dot-lossless: #32ADE6;
            --dot-atmos: #BF5AF2;
            --dot-master: #FF375F;
            --dot-indigo: #5E5CE6;
            --dot-neutral: #8E8E93;
          }

          * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }

          .wrapper {
            display: flex;
            flex-direction: column;
            align-items: flex-end;
          }

          .pill {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 7px;
            height: 34px;
            padding: 0 14px;
            border-radius: 17px;
            background: var(--bg-pill);
            color: var(--text-primary);
            border: 1px solid var(--border-hairline);
            box-shadow: var(--specular-top), 0 4px 16px rgba(0, 0, 0, 0.22);
            backdrop-filter: blur(28px) saturate(190%);
            -webkit-backdrop-filter: blur(28px) saturate(190%);
            font-size: 12px;
            font-weight: 700;
            letter-spacing: 0.02em;
            cursor: pointer;
            user-select: none;
            transition: transform 0.15s ease;
          }
          .pill:active { transform: scale(0.95); }

          .status-dot {
            width: 8px;
            height: 8px;
            border-radius: 50%;
            background: var(--text-secondary);
            flex-shrink: 0;
            transition: background 0.2s ease, box-shadow 0.2s ease;
          }
          .status-dot.dot-red {
            background: var(--apple-red);
            box-shadow: 0 0 8px rgba(255, 59, 48, 0.7);
          }
          .status-dot.dot-indigo {
            background: var(--apple-indigo);
            box-shadow: 0 0 8px rgba(94, 92, 230, 0.7);
          }
          .status-dot.dot-crimson {
            background: var(--apple-crimson);
            box-shadow: 0 0 8px rgba(255, 45, 85, 0.7);
          }
          .status-dot.dot-default {
            background: var(--apple-blue);
          }

          .panel {
            display: none;
            margin-top: 8px;
            width: min(348px, calc(100vw - 24px));
            max-height: 76dvh;
            background: var(--bg-surface);
            color: var(--text-primary);
            border: 1px solid var(--border-hairline);
            border-radius: 20px;
            backdrop-filter: blur(32px) saturate(200%);
            -webkit-backdrop-filter: blur(32px) saturate(200%);
            box-shadow: var(--specular-top), var(--shadow-elevated);
            overflow: hidden;
            flex-direction: column;
          }
          .panel.open { display: flex; }

          .panel-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 9px;
            padding: 12px 14px 10px;
          }
          .header-cover {
            width: 36px;
            height: 36px;
            border-radius: 8px;
            object-fit: cover;
            border: 1px solid var(--border-hairline);
            background: var(--bg-card);
            flex-shrink: 0;
            display: none;
          }
          .meta-titles { min-width: 0; flex: 1; }
          .item-title {
            font-size: 14px;
            font-weight: 700;
            letter-spacing: -0.015em;
            color: var(--text-primary);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .item-subtitle {
            font-size: 11.5px;
            color: var(--text-secondary);
            margin-top: 2px;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .header-actions {
            display: flex;
            align-items: center;
            gap: 6px;
            flex-shrink: 0;
          }
          .icon-btn {
            width: 28px;
            height: 28px;
            border-radius: 14px;
            background: var(--bg-card);
            border: 1px solid var(--border-hairline);
            color: var(--text-primary);
            font-size: 12px;
            font-weight: 700;
            display: flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
          }
          .icon-btn:active { transform: scale(0.92); }

          .tab-bar {
            display: grid;
            grid-template-columns: repeat(4, 1fr);
            gap: 4px;
            margin: 0 12px 10px;
            padding: 3px;
            background: var(--bg-card);
            border-radius: 11px;
            border: 1px solid var(--border-hairline);
          }
          .tab-btn {
            border: none;
            background: transparent;
            color: var(--text-secondary);
            font-size: 11.5px;
            font-weight: 600;
            padding: 6px 4px;
            border-radius: 8px;
            cursor: pointer;
            transition: background 0.15s ease, color 0.15s ease;
          }
          .tab-btn.active {
            background: var(--apple-crimson);
            color: #FFFFFF;
            box-shadow: 0 2px 8px rgba(250, 36, 60, 0.34);
          }

          .panel-body {
            padding: 0 14px 14px;
            overflow-y: auto;
            overscroll-behavior: contain;
            font-size: 12px;
            line-height: 1.45;
          }

          .badges {
            display: flex;
            flex-wrap: wrap;
            gap: 6px;
            margin-bottom: 10px;
          }
          .dot-badge {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            padding: 4px 10px;
            border-radius: 999px;
            background: var(--bg-card);
            border: 1px solid var(--border-hairline);
            color: var(--text-primary);
            font-size: 11px;
            font-weight: 600;
            letter-spacing: 0.005em;
          }
          .q-dot {
            width: 6.5px;
            height: 6.5px;
            border-radius: 50%;
            flex-shrink: 0;
          }
          .q-dot.hires    { background: var(--dot-hires);    box-shadow: 0 0 6px rgba(255, 159, 10, 0.55); }
          .q-dot.lossless { background: var(--dot-lossless); box-shadow: 0 0 6px rgba(50, 173, 230, 0.55); }
          .q-dot.atmos    { background: var(--dot-atmos);    box-shadow: 0 0 6px rgba(191, 90, 242, 0.55); }
          .q-dot.master   { background: var(--dot-master);   box-shadow: 0 0 6px rgba(255, 55, 95, 0.55); }
          .q-dot.indigo   { background: var(--dot-indigo);   box-shadow: 0 0 6px rgba(94, 92, 230, 0.55); }
          .q-dot.neutral  { background: var(--dot-neutral); }

          .spec-card {
            background: var(--bg-card);
            border: 1px solid var(--border-hairline);
            border-radius: 13px;
            padding: 6px 12px;
            margin-bottom: 10px;
          }
          .spec-row {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 10px;
            padding: 6px 0;
            border-bottom: 1px solid var(--divider-light);
          }
          .spec-row:last-child { border-bottom: none; }
          .spec-label {
            color: var(--text-secondary);
            font-size: 11.5px;
            font-weight: 500;
            flex-shrink: 0;
          }
          .spec-val {
            color: var(--text-primary);
            font-size: 11.5px;
            font-weight: 700;
            text-align: right;
            word-break: break-word;
          }

          .breakdown-box {
            background: var(--bg-card);
            border: 1px solid var(--border-hairline);
            border-radius: 13px;
            padding: 9px 12px;
            margin-bottom: 10px;
          }
          .hero-spec-strip {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            padding: 8px 11px;
            margin-bottom: 10px;
            border-radius: 12px;
            background: var(--bg-card);
            border: 1px solid var(--border-hairline);
            font-size: 11px;
            font-weight: 700;
            color: var(--text-primary);
          }
          .hero-spec-strip.tier-hires {
            background: linear-gradient(135deg, rgba(255, 159, 10, 0.22) 0%, rgba(255, 214, 10, 0.14) 100%);
            border-color: rgba(255, 159, 10, 0.44);
          }
          .hero-spec-strip.tier-atmos {
            background: linear-gradient(135deg, rgba(191, 90, 242, 0.22) 0%, rgba(94, 92, 230, 0.16) 100%);
            border-color: rgba(191, 90, 242, 0.44);
          }
          .hero-spec-strip.tier-lossless {
            background: linear-gradient(135deg, rgba(50, 173, 230, 0.22) 0%, rgba(10, 132, 255, 0.15) 100%);
            border-color: rgba(50, 173, 230, 0.44);
          }
          .section-title {
            font-size: 10.5px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.04em;
            color: var(--text-secondary);
            margin-bottom: 7px;
          }
          .breakdown-pills {
            display: flex;
            flex-wrap: wrap;
            gap: 6px;
          }
          .stat-chip {
            font-size: 11px;
            font-weight: 600;
            padding: 3px 9px;
            border-radius: 7px;
            background: var(--bg-chip);
            color: var(--text-primary);
            border: 1px solid var(--border-hairline);
          }

          .accordion-box {
            background: var(--bg-card);
            border: 1px solid var(--border-hairline);
            border-radius: 13px;
            margin-bottom: 8px;
            overflow: hidden;
          }
          .accordion-header {
            width: 100%;
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 9px 12px;
            border: none;
            background: transparent;
            color: var(--text-primary);
            font-size: 11.5px;
            font-weight: 700;
            cursor: pointer;
            text-align: left;
          }
          .accordion-chevron {
            font-size: 11px;
            color: var(--text-secondary);
          }
          .accordion-body {
            padding: 2px 12px 10px;
            border-top: 1px solid var(--divider-light);
          }

          .editorial-text {
            font-size: 11px;
            color: var(--text-secondary);
            line-height: 1.5;
            white-space: pre-line;
            padding-top: 6px;
          }
          .copyright-footer {
            font-size: 10.5px;
            color: var(--text-secondary);
            padding-top: 6px;
            border-top: 1px solid var(--divider-light);
            margin-top: 6px;
          }

          .mini-select, .track-search-input {
            width: 100%;
            height: 32px;
            padding: 0 9px;
            margin: 4px 0 8px;
            border-radius: 9px;
            background: var(--bg-chip);
            color: var(--text-primary);
            border: 1px solid var(--border-hairline);
            font-size: 12px;
            font-weight: 600;
            outline: none;
          }
          .track-search-input::placeholder {
            color: var(--text-secondary);
            font-weight: 500;
          }

          .action-row {
            display: flex;
            gap: 6px;
            margin: 2px 0 8px;
          }
          .sym-action-btn {
            flex: 1;
            height: 35px;
            padding: 0 8px;
            border: none;
            border-radius: 10px;
            background: linear-gradient(135deg, #FA243C 0%, #FF6482 100%);
            color: #FFFFFF;
            font-size: 11.5px;
            font-weight: 700;
            letter-spacing: 0.01em;
            cursor: pointer;
            box-shadow: 0 3px 10px rgba(250, 36, 60, 0.25);
            transition: opacity 0.15s ease, transform 0.15s ease;
          }
          .sym-action-btn:disabled { opacity: 0.55; cursor: default; }
          .copy-spec-btn {
            height: 35px;
            padding: 0 10px;
            border-radius: 10px;
            background: var(--bg-card);
            border: 1px solid var(--border-hairline);
            color: var(--text-primary);
            font-size: 11.5px;
            font-weight: 700;
            cursor: pointer;
            flex-shrink: 0;
            transition: transform 0.15s ease;
          }
          .copy-spec-btn:disabled { opacity: 0.55; cursor: default; }
          .sym-action-btn:active, .copy-spec-btn:active { transform: scale(0.97); }

          .filter-bar {
            display: flex;
            align-items: center;
            gap: 5px;
            margin-bottom: 8px;
            flex-wrap: wrap;
          }
          .filter-chip {
            border: 1px solid var(--border-hairline);
            background: var(--bg-card);
            color: var(--text-secondary);
            font-size: 11px;
            font-weight: 600;
            padding: 4px 9px;
            border-radius: 8px;
            cursor: pointer;
          }
          .filter-chip.active {
            background: var(--apple-crimson);
            color: #FFFFFF;
            border-color: var(--apple-crimson);
          }

          .disc-divider {
            font-size: 10px;
            font-weight: 800;
            letter-spacing: 0.06em;
            text-transform: uppercase;
            color: var(--text-secondary);
            padding: 6px 4px 2px;
          }

          .track-list {
            display: flex;
            flex-direction: column;
            gap: 5px;
          }
          .track-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            padding: 7px 10px;
            border-radius: 10px;
            background: var(--bg-card);
            border: 1px solid var(--border-hairline);
          }
          .track-left {
            display: flex;
            align-items: center;
            gap: 7px;
            min-width: 0;
            flex: 1;
          }
          .track-num {
            font-size: 11px;
            color: var(--text-secondary);
            width: 20px;
            text-align: right;
            flex-shrink: 0;
          }
          .track-name {
            font-size: 11.5px;
            font-weight: 600;
            color: var(--text-primary);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .track-sub-meta {
            font-size: 10px;
            color: var(--text-secondary);
            display: flex;
            align-items: center;
            gap: 5px;
            margin-top: 1px;
          }
          .syllable-pill {
            display: inline-flex;
            align-items: center;
            gap: 3px;
            padding: 1px 6px;
            border-radius: 999px;
            background: rgba(191, 90, 242, 0.16);
            border: 1px solid rgba(191, 90, 242, 0.42);
            color: #BF5AF2;
            font-size: 9.5px;
            font-weight: 700;
          }
          .track-right {
            display: flex;
            flex-direction: column;
            align-items: flex-end;
            flex-shrink: 0;
          }
          .track-codecs {
            font-size: 10.5px;
            font-weight: 700;
            color: var(--text-primary);
          }
          .track-spec {
            font-size: 10px;
            color: var(--text-secondary);
          }

          .art-matrix {
            background: var(--bg-card);
            border: 1px solid var(--border-hairline);
            border-radius: 13px;
            padding: 4px 12px;
            margin-bottom: 10px;
          }
          .art-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            padding: 8px 0;
            border-bottom: 1px solid var(--divider-light);
          }
          .art-row:last-child { border-bottom: none; }
          .art-res-label {
            display: flex;
            align-items: center;
            gap: 7px;
            font-size: 12px;
            font-weight: 600;
            color: var(--text-primary);
          }
          .art-btn-group {
            display: flex;
            align-items: center;
            gap: 4px;
            flex-shrink: 0;
          }
          .fmt-btn {
            height: 29px;
            padding: 0 8px;
            border-radius: 8px;
            background: var(--bg-chip);
            border: 1px solid var(--border-hairline);
            color: var(--text-primary);
            font-size: 10.5px;
            font-weight: 700;
            cursor: pointer;
            transition: transform 0.12s ease, border-color 0.15s ease;
          }
          .fmt-btn:active { transform: scale(0.95); }
          .fmt-btn:disabled { opacity: 0.45; cursor: default; }
          .fmt-btn.jpg-accent {
            border-color: rgba(255, 159, 10, 0.45);
            color: #FF9F0A;
          }
          .fmt-btn.png-accent {
            border-color: rgba(50, 173, 230, 0.45);
            color: #32ADE6;
          }
          .fmt-btn.mp4-accent {
            border-color: rgba(191, 90, 242, 0.48);
            color: #BF5AF2;
          }
          .fmt-btn.syl-accent {
            border-color: rgba(48, 209, 88, 0.48);
            color: #30D158;
          }

          .preview-box {
            background: var(--bg-card);
            border: 1px solid var(--border-hairline);
            border-radius: 13px;
            padding: 10px 11px;
            margin-bottom: 10px;
          }
          .preview-toolbar {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            justify-content: space-between;
            gap: 5px;
            padding-bottom: 8px;
            margin-bottom: 8px;
            border-bottom: 1px solid var(--divider-light);
          }
          .offset-group {
            display: inline-flex;
            align-items: center;
            gap: 4px;
          }
          .offset-badge {
            font-size: 10.5px;
            font-weight: 700;
            padding: 2px 6px;
            border-radius: 6px;
            background: var(--bg-chip);
            color: var(--text-primary);
            border: 1px solid var(--border-hairline);
            min-width: 44px;
            text-align: center;
          }
          .preview-scroll {
            max-height: 190px;
            overflow-y: auto;
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            font-size: 10.5px;
            line-height: 1.5;
            white-space: pre-wrap;
            word-break: break-word;
            color: var(--text-primary);
            padding-right: 4px;
          }

          .dl-progress-box {
            display: none;
            background: var(--bg-card);
            border: 1px solid var(--border-hairline);
            border-radius: 12px;
            padding: 8px 10px;
            margin: 0 14px 10px;
            flex-shrink: 0;
          }
          .dl-progress-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 6px;
            font-size: 10.5px;
            font-weight: 700;
            color: var(--text-primary);
            margin-bottom: 6px;
          }
          .dl-progress-name {
            min-width: 0;
            flex: 1;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .dl-progress-right {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            flex-shrink: 0;
          }
          .dl-progress-pct {
            font-size: 10.5px;
            font-weight: 700;
            color: var(--text-secondary);
          }
          .dl-cancel-pill {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            height: 22px;
            padding: 0 9px;
            border-radius: 999px;
            border: 1px solid rgba(255, 255, 255, 0.22);
            background: #8E1B2E;
            color: #FFFFFF;
            font-size: 10px;
            font-weight: 700;
            letter-spacing: 0.02em;
            cursor: pointer;
            transition: transform 0.12s ease, opacity 0.12s ease;
          }
          .dl-cancel-pill:active { transform: scale(0.93); opacity: 0.85; }
          .dl-progress-track {
            width: 100%;
            height: 5px;
            border-radius: 999px;
            background: var(--divider-light);
            overflow: hidden;
          }
          .dl-progress-fill {
            width: 0%;
            height: 100%;
            border-radius: 999px;
            background: linear-gradient(90deg, #FA243C 0%, #FF6482 100%);
            transition: width 0.2s cubic-bezier(0.2, 0.9, 0.3, 1);
          }

          .region-grid {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 5px;
            margin-top: 8px;
          }
          .region-chip {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 3px;
            padding: 4px 6px;
            border-radius: 7px;
            background: var(--bg-chip);
            border: 1px solid var(--border-hairline);
            font-size: 10px;
            font-weight: 700;
          }
          .region-chip.available {
            border-color: rgba(48, 209, 88, 0.45);
          }
          .region-chip.unavailable {
            opacity: 0.50;
          }
          .region-qtag {
            font-size: 8.5px;
            font-weight: 700;
            color: var(--text-secondary);
          }
          .region-state {
            font-size: 9.5px;
            font-weight: 800;
          }
          .region-state.ok { color: var(--apple-green); }
          .region-state.no { color: var(--apple-red); }
          .region-state.unk { color: var(--text-secondary); }

          .placeholder-box {
            text-align: center;
            padding: 20px 10px;
            color: var(--text-secondary);
            font-size: 12px;
          }
        </style>

        <div class="wrapper">
          <div class="pill" id="aioPill" title="Tap to open A2iD Inspector">
            <span class="status-dot" id="statusDot"></span>
            <span id="pillLabel">A2iD</span>
          </div>

          <div class="panel" id="aioPanel">
            <div class="panel-header">
              <img class="header-cover" id="headerCover" alt="" />
              <div class="meta-titles">
                <div class="item-title" id="headerTitle">Browse Apple Music</div>
                <div class="item-subtitle" id="headerSub">Open an album, playlist, video, or radio episode</div>
              </div>
              <div class="header-actions">
                <button class="icon-btn" id="themeToggleBtn" title="Toggle iOS Dark / Light Glass"></button>
                <button class="icon-btn" id="closePanelBtn" aria-label="Close"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
              </div>
            </div>

            <div class="tab-bar" id="tabBar">
              <button class="tab-btn active" data-tab="quality">Quality</button>
              <button class="tab-btn" data-tab="artwork">Artwork</button>
              <button class="tab-btn" data-tab="lyrics">Lyrics</button>
              <button class="tab-btn" data-tab="metadata">Metadata</button>
            </div>

            ${renderProgressBarHtml()}

            <div class="panel-body" id="panelBody">
              <div class="placeholder-box">
                Open any Album, Playlist, Music Video, or Radio Episode to inspect its specs.
              </div>
            </div>
          </div>
        </div>
      `;

      mountRoot.appendChild(hostEl);
      try { setupInteractions(); } catch (e) { Diagnostics.log('Mount', 'interactions: ' + (e?.message || e)); }
      try { applyTheme(); } catch (e) { Diagnostics.log('Mount', 'theme: ' + (e?.message || e)); }
      try { clampPillAndPanelViewport(); } catch (e) { Diagnostics.log('Mount', 'position: ' + (e?.message || e)); }
      try { if (currentRecord) render(currentRecord); } catch (e) { Diagnostics.log('Mount', 'render: ' + (e?.message || e)); }
    }

    function setupInteractions() {
      const pill = shadowRoot.getElementById('aioPill');
      const panel = shadowRoot.getElementById('aioPanel');
      const closeBtn = shadowRoot.getElementById('closePanelBtn');
      const themeBtn = shadowRoot.getElementById('themeToggleBtn');
      const tabBar = shadowRoot.getElementById('tabBar');
      const panelBody = shadowRoot.getElementById('panelBody');
      const cancelDlBtnTop = shadowRoot.getElementById('dlCancelBtn');

      if (cancelDlBtnTop) {
        cancelDlBtnTop.addEventListener('click', () => {
          AssetDownloader.cancelActiveDownload();
          resetActiveDlButton();
          hideDownloadProgress();
        });
      }

      pill.addEventListener('click', () => {
        isExpanded = !isExpanded;
        panel.classList.toggle('open', isExpanded);
        if (isExpanded) {
          clampPillAndPanelViewport();
          NetworkInterceptor.parseInitialSsrOnce();
          renderTabContent();
        }
      });

      closeBtn.addEventListener('click', () => {
        isExpanded = false;
        panel.classList.remove('open');
      });

      themeBtn.addEventListener('click', () => {
        currentTheme = currentTheme === 'dark' ? 'light' : 'dark';
        try { localStorage.setItem(THEME_STORAGE_KEY, currentTheme); } catch (_) {}
        applyTheme();
      });

      if (outsidePointerController) {
        try { outsidePointerController.abort(); } catch (_) {}
      }
      outsidePointerController = new AbortController();
      document.addEventListener('pointerdown', (e) => {
        if (!isExpanded || !hostEl) return;
        if (!e.composedPath().includes(hostEl)) {
          isExpanded = false;
          panel.classList.remove('open');
        }
      }, { passive: true, signal: outsidePointerController.signal });

      tabBar.addEventListener('click', (e) => {
        const btn = e.target.closest('.tab-btn');
        if (!btn) return;
        activeTab = btn.dataset.tab;
        tabBar.querySelectorAll('.tab-btn').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        renderTabContent();
      });

      panelBody.addEventListener('input', (e) => {
        const qSearch = e.target.closest('#qualitySearchInput');
        if (qSearch) {
          qualitySearchQuery = qSearch.value ?? '';
          clearTimeout(searchDebounceTimer);
          searchDebounceTimer = setTimeout(() => {
            const listContainer = shadowRoot?.getElementById('qualityTrackListContainer');
            if (listContainer && currentRecord) {
              listContainer.innerHTML = buildQualityTrackRowsHtml(currentRecord);
            }
          }, 140);
          return;
        }

        const lSearch = e.target.closest('#lyricsSearchInput');
        if (lSearch) {
          lyricsSearchQuery = lSearch.value ?? '';
          clearTimeout(searchDebounceTimer);
          searchDebounceTimer = setTimeout(() => {
            const listContainer = shadowRoot?.getElementById('lyricsTrackListContainer');
            if (listContainer && currentRecord) {
              listContainer.innerHTML = buildLyricsTrackRowsHtml(currentRecord);
            }
          }, 140);
        }
      });

      panelBody.addEventListener('change', (e) => {
        const regionTrackSelect = e.target.closest('#regionTrackSelect');
        if (regionTrackSelect) {
          selectedRegionTrackId = regionTrackSelect.value;
          return;
        }
        const previewTrackSelect = e.target.closest('#previewTrackSelect');
        if (previewTrackSelect && currentRecord) {
          const newId = previewTrackSelect.value;
          const eligible = getEligibleLyricTracks(currentRecord);
          const trk = eligible.find((t) => (t.catalogId || t.id) === newId);
          if (trk) {
            openLyricsPreviewForTrack(trk);
          }
        }
      });

      panelBody.addEventListener('click', async (e) => {
        // 1. Copy Formatted Quality Specs Button
        const copySpecBtn = e.target.closest('#copySpecBtn');
        if (copySpecBtn && currentRecord) {
          const summary = formatCopySummary(currentRecord);
          const ok = await copyTextSafely(summary);
          const orig = copySpecBtn.textContent;
          copySpecBtn.textContent = ok ? 'Copied!' : 'Failed';
          setTimeout(() => { copySpecBtn.textContent = orig; }, 1400);
          return;
        }

        // 1B. Copy Track Quality List Button
        const copyQualityListBtn = e.target.closest('#copyQualityListBtn');
        if (copyQualityListBtn && currentRecord) {
          const filtered = getFilteredQualityTracks(currentRecord);
          const txt = formatQualityTracklistText(currentRecord, filtered);
          const ok = await copyTextSafely(txt);
          const orig = copyQualityListBtn.textContent;
          copyQualityListBtn.textContent = ok ? 'Copied!' : 'Failed';
          setTimeout(() => { copyQualityListBtn.textContent = orig; }, 1400);
          return;
        }

        // 2. Toggle Quality Tracklist ("Show All" / "Hide")
        const toggleTracksBtn = e.target.closest('#toggleTracksBtn');
        if (toggleTracksBtn) {
          isTracklistOpen = !isTracklistOpen;
          renderTabContent();
          return;
        }

        // 3. Quality Tracklist Filter Chips
        const filterChip = e.target.closest('[data-filter]');
        if (filterChip) {
          activeTrackFilter = filterChip.dataset.filter;
          renderTabContent();
          return;
        }

        // 4. Static Artwork Direct Download (.JPG / .PNG)
        const artDlBtn = e.target.closest('[data-art-dl]');
        if (artDlBtn && currentRecord) {
          AssetDownloader.cancelActiveDownload();
          const btnOwnerToken = setActiveDlButton(artDlBtn);

          const url = artDlBtn.dataset.artUrl;
          const fallbackUrl = artDlBtn.dataset.artFallback || '';
          const dim = artDlBtn.dataset.artDim;
          const ext = artDlBtn.dataset.artExt;
          const shortName = `${dim}.${ext}`;
          const baseName = AssetDownloader.sanitizeFilename(currentRecord.title);
          const filename = `${baseName} (${dim}).${ext}`;

          if (isDlButtonOwnedBy(btnOwnerToken)) {
            updateDownloadProgress(5, `${shortName} - (0.0MB/...)`, '0%');
          }
          const status = await AssetDownloader.downloadWithProgress(url, filename, (pct, sizeStr, pctStr) => {
            if (isDlButtonOwnedBy(btnOwnerToken)) {
              updateDownloadProgress(pct, `${shortName} - ${sizeStr}`, pctStr);
            }
          }, fallbackUrl);

          if (status === 'error' && isDlButtonOwnedBy(btnOwnerToken)) {
            updateDownloadProgress(100, `${shortName} - Failed`, 'Error', true);
          }
          resetActiveDlButton(btnOwnerToken);
          return;
        }

        // 4B. Inspect Now Playing Track Chip (Reuses MetadataParser.buildRecord for full duration & traits)
        const npInspectBtn = e.target.closest('#inspectNowPlayingBtn');
        if (npInspectBtn) {
          const np = getNowPlayingInfo();
          if (!np) return;
          const orig = npInspectBtn.textContent;
          npInspectBtn.textContent = 'Loading...';
          npInspectBtn.disabled = true;
          try {
            const { authHeader, userToken } = NetworkInterceptor.resolveSubscriberTokens();
            const sf = MetadataParser.getPageStorefront();
            const headers = { Accept: 'application/json' };
            if (authHeader) headers.Authorization = authHeader;
            if (userToken) headers['Media-User-Token'] = userToken;
            const res = await NetworkInterceptor.fetchWithRetry(
              `https://amp-api.music.apple.com/v1/catalog/${sf}/songs/${encodeURIComponent(np.id)}`,
              { headers, credentials: 'include' },
              1
            );
            if (res.ok) {
              const json = await res.json();
              const item = Array.isArray(json?.data) ? json.data[0] : json?.data;
              if (item) {
                const resMap = MetadataParser.buildResourceMap(json);
                const parsed = MetadataParser.buildRecord(item, resMap);
                if (parsed) {
                  parsed.metadata.flagsText = 'Now Playing Track';
                  BoundedStore.set(parsed.id, parsed);
                }
              }
            }
          } catch (_) {}
          npInspectBtn.disabled = false;
          npInspectBtn.textContent = orig;
          return;
        }

        // 5. Animated Artwork Seekable .MP4 Download
        const motionMp4Btn = e.target.closest('[data-motion-mp4]');
        if (motionMp4Btn && currentRecord) {
          const kind = motionMp4Btn.dataset.motionMp4;
          const assetField = kind === 'square' ? 'motionSquareUrl' : 'motionTallUrl';
          const m3u8Url = currentRecord.assets[assetField];
          if (!m3u8Url) return;

          const recordId = currentRecord.id;
          const recordTitle = currentRecord.title;
          const signal = AssetDownloader.createAbortSignal();
          const btnOwnerToken = setActiveDlButton(motionMp4Btn);

          const isStillValid = () => (
            !signal.aborted &&
            isDlButtonOwnedBy(btnOwnerToken) &&
            currentRecord?.id === recordId &&
            currentRecord?.assets?.[assetField] === m3u8Url
          );

          const labelTag = kind === 'square' ? 'Square Animated' : 'Tall Animated';
          const shortName = `${labelTag}.mp4`;
          updateDownloadProgress(6, `${shortName} - (0.0MB/...)`, '0%');

          const uiState = BoundedStore.getUiState(recordId);
          let streamInfo = uiState?.resolvedMotionStreams?.[kind];
          if (!streamInfo || streamInfo.failed) {
            try {
              streamInfo = await AssetDownloader.resolveMotionStreamInfo(m3u8Url, signal);
            } catch (err) {
              AssetDownloader.clearAbortSignal(signal);
              if (!err || err.name !== 'AbortError') {
                if (isStillValid()) {
                  await copyTextSafely(m3u8Url);
                  if (isStillValid()) {
                    updateDownloadProgress(100, `${shortName} - Copied .m3u8`, 'Fallback', true);
                  }
                }
              }
              resetActiveDlButton(btnOwnerToken);
              return;
            }
            if (!isStillValid()) {
              AssetDownloader.clearAbortSignal(signal);
              resetActiveDlButton(btnOwnerToken);
              return;
            }
            if (uiState) uiState.resolvedMotionStreams[kind] = streamInfo;
          }

          if (!isStillValid()) {
            AssetDownloader.clearAbortSignal(signal);
            resetActiveDlButton(btnOwnerToken);
            return;
          }

          const baseName = AssetDownloader.sanitizeFilename(recordTitle);
          const filename = `${baseName} (${labelTag}).mp4`;
          const status = await AssetDownloader.downloadAnimatedMp4(
            streamInfo,
            filename,
            (pct, sizeStr, pctStr) => {
              if (isStillValid()) {
                updateDownloadProgress(pct, `${shortName} - ${sizeStr}`, pctStr);
              }
            },
            signal
          );

          if (status === 'error') {
            if (uiState && uiState.resolvedMotionStreams[kind] === streamInfo && streamInfo?.reason !== 'unsupported-byterange') {
              uiState.resolvedMotionStreams[kind] = null;
            }
            if (isStillValid()) {
              if (streamInfo?.reason === 'unsupported-byterange') {
                updateDownloadProgress(100, 'Unsupported Byte-Range — MP4 download unavailable', 'Unsupported', true);
              } else {
                await copyTextSafely(m3u8Url);
                if (isStillValid()) {
                  updateDownloadProgress(100, `${shortName} - Copied .m3u8`, 'Fallback', true);
                }
              }
            }
          }
          resetActiveDlButton(btnOwnerToken);
          return;
        }

        // 6. Animated Artwork .m3u8 Copy Button (Reads URL from memory, zero URL bloat in DOM attributes)
        const copyM3u8Btn = e.target.closest('[data-copy-m3u8-kind]');
        if (copyM3u8Btn && currentRecord) {
          const kind = copyM3u8Btn.dataset.copyM3u8Kind;
          const url = kind === 'square'
            ? currentRecord.assets.motionSquareUrl
            : currentRecord.assets.motionTallUrl;
          if (!url) return;
          const ok = await copyTextSafely(url);
          const orig = copyM3u8Btn.textContent;
          copyM3u8Btn.textContent = ok ? 'Copied!' : 'Failed';
          setTimeout(() => { copyM3u8Btn.textContent = orig; }, 1400);
          return;
        }

        // 7. Metadata Expandable Accordions (Credits, Health Diagnostics, etc.)
        const accBtn = e.target.closest('[data-meta-acc]');
        if (accBtn && currentRecord) {
          const key = accBtn.dataset.metaAcc;
          metaSectionsOpen[key] = !metaSectionsOpen[key];
          renderTabContent();

          if (key === 'credits' && metaSectionsOpen.credits && !BoundedStore.getCredits(currentRecord.id) && !isLoadingCredits) {
            isLoadingCredits = true;
            renderTabContent();
            const pageSf = MetadataParser.getPageStorefront();
            await NetworkInterceptor.fetchCreditsForRecord(currentRecord, pageSf);
            isLoadingCredits = false;
            if (activeTab === 'metadata' && isExpanded) renderTabContent();
          }
          return;
        }

        // 7B. Copy Diagnostics Button
        const copyDiagBtn = e.target.closest('#copyDiagnosticsBtn');
        if (copyDiagBtn) {
          const report = Diagnostics.getReport(currentRecord, MetadataParser.getPageStorefront());
          const ok = await copyTextSafely(report);
          const orig = copyDiagBtn.textContent;
          copyDiagBtn.textContent = ok ? 'Copied!' : 'Failed';
          setTimeout(() => { copyDiagBtn.textContent = orig; }, 1400);
          return;
        }

        // 8. Metadata Export Actions (Copy / .TXT / .JSON / All-in-One Bundle .ZIP)
        const metaExportBtn = e.target.closest('[data-meta-export]');
        if (metaExportBtn && currentRecord) {
          const targetRecord = currentRecord;
          const mode = metaExportBtn.dataset.metaExport;
          const tracks = targetRecord.quality.tracks;
          const totalDiscs = AssetDownloader.getTotalDiscs(tracks);
          const isSingleTrack = tracks.length === 1;

          if (mode === 'copy') {
            const txt = buildFullMetadataText(targetRecord);
            const ok = await copyTextSafely(txt);
            const orig = metaExportBtn.textContent;
            metaExportBtn.textContent = ok ? 'Copied!' : 'Failed';
            setTimeout(() => { metaExportBtn.textContent = orig; }, 1400);
            return;
          }

          const btnOwnerToken = setActiveDlButton(metaExportBtn);

          if (mode === 'txt') {
            const txt = buildFullMetadataText(targetRecord);
            const filename = isSingleTrack
              ? AssetDownloader.formatTrackFilename(tracks[0], totalDiscs, 'txt', ' - Metadata')
              : `${AssetDownloader.sanitizeFilename(targetRecord.title)} - Metadata.txt`;
            const bytes = AssetDownloader.saveTextFile(txt, filename, 'text/plain;charset=utf-8');
            const sz = AssetDownloader.formatSizeLabel(bytes);
            if (isDlButtonOwnedBy(btnOwnerToken)) {
              updateDownloadProgress(100, `${filename} - (${sz}/${sz})`, '100%');
            }
            resetActiveDlButton(btnOwnerToken);
            return;
          }

          if (mode === 'json') {
            const jsonStr = buildCleanExportJson(targetRecord);
            const filename = isSingleTrack
              ? AssetDownloader.formatTrackFilename(tracks[0], totalDiscs, 'json', ' - Metadata')
              : `${AssetDownloader.sanitizeFilename(targetRecord.title)} - Metadata.json`;
            const bytes = AssetDownloader.saveTextFile(jsonStr, filename, 'application/json;charset=utf-8');
            const sz = AssetDownloader.formatSizeLabel(bytes);
            if (isDlButtonOwnedBy(btnOwnerToken)) {
              updateDownloadProgress(100, `${filename} - (${sz}/${sz})`, '100%');
            }
            resetActiveDlButton(btnOwnerToken);
            return;
          }

          // All-in-One Release Bundle (.ZIP): Max-Resolution cover.jpg + Syllable/Synced .LRC Lyrics (if Subscribed) + Clean Metadata .TXT & .JSON
          if (mode === 'bundle') {
            const sanitizedTitle = AssetDownloader.sanitizeFilename(targetRecord.title);
            const bundleFilename = `${sanitizedTitle} - Bundle.zip`;
            const signal = AssetDownloader.createAbortSignal();
            const pageSf = MetadataParser.getPageStorefront();
            const zipFiles = [];

            try {
              if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
              if (isDlButtonOwnedBy(btnOwnerToken)) {
                updateDownloadProgress(5, `${bundleFilename} - (Metadata...)`, '5%');
              }
              await NetworkInterceptor.fetchCreditsForRecord(targetRecord, pageSf);
              if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

              zipFiles.push({
                name: `${sanitizedTitle} - Metadata.txt`,
                content: buildFullMetadataText(targetRecord)
              });
              zipFiles.push({
                name: `${sanitizedTitle} - Metadata.json`,
                content: buildCleanExportJson(targetRecord)
              });

              if (targetRecord.assets.artworkUrl) {
                if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
                const maxW = Math.max(3000, Number(targetRecord.assets.artworkWidth) || 3000);
                const maxH = Math.max(3000, Number(targetRecord.assets.artworkHeight) || 3000);
                if (isDlButtonOwnedBy(btnOwnerToken)) {
                  updateDownloadProgress(18, `${bundleFilename} - (cover.jpg ${maxW}x${maxH}...)`, '18%');
                }
                const maxArtUrl = AssetDownloader.buildStaticArtUrl(targetRecord.assets.artworkUrl, maxW, maxH, 'jpg');
                const fallbackArtUrl = AssetDownloader.buildStaticArtUrl(targetRecord.assets.artworkUrl, 3000, 3000, 'jpg');
                try {
                  let artRes = await crossFetch(maxArtUrl, { signal, cache: 'force-cache' });
                  if (!artRes.ok && maxArtUrl !== fallbackArtUrl) {
                    artRes = await crossFetch(fallbackArtUrl, { signal, cache: 'force-cache' });
                  }
                  if (artRes.ok) {
                    const artBuf = await artRes.arrayBuffer();
                    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
                    zipFiles.push({ name: 'cover.jpg', content: new Uint8Array(artBuf) });
                  }
                } catch (err) {
                  if (err && err.name === 'AbortError') throw err;
                }
                if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
              }

              const { userToken } = NetworkInterceptor.resolveSubscriberTokens();
              const lyricTracks = userToken ? getEligibleLyricTracks(targetRecord) : [];
              const totalLrc = lyricTracks.length;
              if (totalLrc > 0) {
                let doneLrc = 0;
                for (let i = 0; i < totalLrc; i += 4) {
                  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
                  const batch = lyricTracks.slice(i, i + 4);
                  await Promise.all(batch.map(async (t) => {
                    const fetchRes = await NetworkInterceptor.fetchLyricsForSong(
                      t.catalogId || t.id,
                      pageSf,
                      {
                        title: t.name,
                        artist: t.artist || targetRecord.artist,
                        album: t.albumName || targetRecord.title
                      },
                      signal
                    );
                    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
                    if (fetchRes && fetchRes.data) {
                      const content = LyricsParser.formatLyricOutput(fetchRes.data, 'syllable', {
                        offsetSec: lyricsOffsetSec,
                        includeRomaji: includeRomanization
                      });
                      zipFiles.push({
                        name: `Lyrics/${AssetDownloader.formatTrackFilename(t, totalDiscs, 'lrc')}`,
                        content
                      });
                    }
                    doneLrc++;
                    if (!signal.aborted && isDlButtonOwnedBy(btnOwnerToken)) {
                      const pct = Math.min(95, 25 + Math.round((doneLrc / totalLrc) * 70));
                      updateDownloadProgress(pct, `${bundleFilename} - (${doneLrc}/${totalLrc} Lyrics)`, `${pct}%`);
                    }
                  }));
                  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
                  if (i + 4 < totalLrc) {
                    await new Promise((r) => setTimeout(r, 90));
                    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
                  }
                }
              }

              if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
              zipFiles.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
              const zipBlob = MiniZip.buildZipBlob(zipFiles);
              zipFiles.length = 0;
              if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
              const sz = AssetDownloader.formatSizeLabel(zipBlob.size);
              if (isDlButtonOwnedBy(btnOwnerToken)) {
                updateDownloadProgress(100, `${bundleFilename} - (${sz}/${sz})`, '100%');
              }
              AssetDownloader.saveBlobToDevice(zipBlob, bundleFilename);
              AssetDownloader.clearAbortSignal(signal);
            } catch (err) {
              zipFiles.length = 0;
              AssetDownloader.clearAbortSignal(signal);
              if (err?.code === 'ZIP32_LIMIT') {
                if (isDlButtonOwnedBy(btnOwnerToken)) {
                  updateDownloadProgress(100, 'Bundle exceeds ZIP32 size/entry limit', 'Limit', true);
                }
              } else if (!err || err.name !== 'AbortError') {
                if (isDlButtonOwnedBy(btnOwnerToken)) {
                  updateDownloadProgress(100, `${bundleFilename} - Failed`, 'Error', true);
                }
              }
            }

            resetActiveDlButton(btnOwnerToken);
            return;
          }
        }

        // 9. Clean Link / Storefront Switch Actions
        const linkActBtn = e.target.closest('[data-link-action]');
        if (linkActBtn && currentRecord) {
          const act = linkActBtn.dataset.linkAction;
          if (act === 'copy-clean') {
            const cleanUrl = getCleanAppleUrl(currentRecord);
            const ok = await copyTextSafely(cleanUrl);
            const orig = linkActBtn.textContent;
            linkActBtn.textContent = ok ? 'Copied!' : 'Failed';
            setTimeout(() => { linkActBtn.textContent = orig; }, 1400);
          } else if (act === 'switch-sf') {
            const sf = linkActBtn.dataset.sf;
            const targetUrl = getCleanAppleUrl(currentRecord, sf);
            window.location.href = targetUrl;
          }
          return;
        }

        // 10. Copy Region Summary Button
        const copyRegionSummaryBtn = e.target.closest('#copyRegionSummaryBtn');
        const uiState = currentRecord ? BoundedStore.getUiState(currentRecord.id) : null;
        if (copyRegionSummaryBtn && uiState?.regionResults) {
          const results = uiState.regionResults;
          const avail = results.filter((r) => r.status === 'available').map((r) => `${r.code}${r.qualityTag ? `(${r.qualityTag})` : ''}`);
          const unavail = results.filter((r) => r.status === 'unavailable').map((r) => r.code);
          const summary = `${currentRecord.title} (${uiState.regionTargetLabel}) — Available (${avail.length}): ${avail.join(', ') || 'None'} | Restricted (${unavail.length}): ${unavail.join(', ') || 'None'}`;
          const ok = await copyTextSafely(summary);
          const orig = copyRegionSummaryBtn.textContent;
          copyRegionSummaryBtn.textContent = ok ? 'Copied!' : 'Failed';
          setTimeout(() => { copyRegionSummaryBtn.textContent = orig; }, 1400);
          return;
        }

        // 11. On-Demand 25-Region Catalog API Check
        const checkRegionBtn = e.target.closest('#checkRegionsBtn');
        if (checkRegionBtn && currentRecord && !isCheckingRegions) {
          const targetRecord = currentRecord;
          const targetRecordId = targetRecord.id;
          const runToken = ++regionCheckSeq;
          activeRegionCheckToken = runToken;
          isCheckingRegions = true;

          const isStillOwner = () => (
            activeRegionCheckToken === runToken &&
            currentRecord?.id === targetRecordId
          );

          const trackObj = selectedRegionTrackId !== 'release'
            ? targetRecord.quality.tracks.find((t) => t.id === selectedRegionTrackId) || null
            : null;
          renderTabContent();
          try {
            await RegionChecker.checkAllRegions(
              targetRecord,
              trackObj,
              () => {
                if (isStillOwner() && activeTab === 'metadata' && isExpanded) {
                  renderTabContent();
                }
              },
              () => !isStillOwner()
            );
          } finally {
            if (isStillOwner()) {
              isCheckingRegions = false;
              if (activeTab === 'metadata' && isExpanded) renderTabContent();
            }
          }
          return;
        }

        // 12. Override Instrumental / Score Flag ("Load Lyrics Anyway")
        const overrideScoreBtn = e.target.closest('#overrideInstrumentalBtn');
        if (overrideScoreBtn && currentRecord) {
          overrideInstrumentalCheck = true;
          isInstrumentalScore = false;
          probedRecordId = null;
          inFlightProbeRecordId = null;
          inFlightProbeSeq = 0;
          lyricsProbeSeq++;
          renderTabContent();
          return;
        }

        // 13. Toggle Lyrics Expandable Tracklist ("Show All" / "Hide Tracks")
        const toggleLyricsBtn = e.target.closest('#toggleLyricsTracksBtn');
        if (toggleLyricsBtn) {
          isLyricsTracklistOpen = !isLyricsTracklistOpen;
          renderTabContent();
          return;
        }

        // 13B. Toggle Live Lyrics Preview Reader
        const togglePreviewBtn = e.target.closest('#toggleLyricsPreviewBtn');
        if (togglePreviewBtn && currentRecord) {
          if (isLyricsPreviewOpen) {
            isLyricsPreviewOpen = false;
            previewRequestSeq++;
            renderTabContent({ preserveScroll: true });
          } else {
            const eligible = getEligibleLyricTracks(currentRecord);
            const targetTrk = eligible.find((t) => (t.catalogId || t.id) === previewSongId) || eligible[0];
            if (targetTrk) await openLyricsPreviewForTrack(targetTrk);
          }
          return;
        }

        // 13C. Lyrics Preview Offset & Romanization Controls
        const offsetBtn = e.target.closest('[data-lrc-offset]');
        if (offsetBtn) {
          const delta = offsetBtn.dataset.lrcOffset;
          if (delta === 'reset') lyricsOffsetSec = 0;
          else lyricsOffsetSec = Math.round((lyricsOffsetSec + Number(delta)) * 10) / 10;
          renderTabContent({ preserveScroll: true });
          return;
        }

        const romajiBtn = e.target.closest('#toggleRomajiBtn');
        if (romajiBtn) {
          includeRomanization = !includeRomanization;
          renderTabContent({ preserveScroll: true });
          return;
        }

        // 13D. One-Tap Copy Lyrics Button
        const copyLrcBtn = e.target.closest('[data-lrc-copy]');
        if (copyLrcBtn && currentRecord) {
          const songId = copyLrcBtn.dataset.songId;
          const eligible = getEligibleLyricTracks(currentRecord);
          const trackObj = eligible.find((t) => (t.catalogId || t.id) === songId || t.id === songId) || eligible[0];
          if (!trackObj) return;

          const origText = copyLrcBtn.textContent;
          copyLrcBtn.textContent = '...';
          copyLrcBtn.disabled = true;

          const pageSf = MetadataParser.getPageStorefront();
          const fetchRes = await NetworkInterceptor.fetchLyricsForSong(
            trackObj.catalogId || trackObj.id,
            pageSf,
            {
              title: trackObj.name,
              artist: trackObj.artist || currentRecord.artist,
              album: trackObj.albumName || currentRecord.title
            }
          );

          copyLrcBtn.disabled = false;
          if (fetchRes && fetchRes.data) {
            const textToCopy = LyricsParser.formatLyricOutput(fetchRes.data, 'syllable', {
              offsetSec: lyricsOffsetSec,
              includeRomaji: includeRomanization
            });
            const ok = await copyTextSafely(textToCopy);
            copyLrcBtn.textContent = ok ? 'Copied!' : 'Failed';
            setTimeout(() => { copyLrcBtn.textContent = origText; }, 1400);
          } else {
            copyLrcBtn.textContent = 'N/A';
            setTimeout(() => { copyLrcBtn.textContent = origText; }, 1400);
          }
          return;
        }

        // 14. Individual Track .LRC Download
        const trackLrcBtn = e.target.closest('[data-lrc-dl]');
        if (trackLrcBtn && currentRecord) {
          const songId = trackLrcBtn.dataset.songId;
          const requestedMode = trackLrcBtn.dataset.lrcDl;
          const allTracks = currentRecord.quality.tracks.filter((t) => !t.isVideo);
          const totalDiscs = AssetDownloader.getTotalDiscs(allTracks);
          const trackObj = allTracks.find((t) => (t.catalogId || t.id) === songId || t.id === songId) || {
            id: songId,
            catalogId: songId,
            disc: 1,
            num: 1,
            name: currentRecord.title,
            artist: currentRecord.artist,
            albumName: currentRecord.title
          };

          const btnOwnerToken = setActiveDlButton(trackLrcBtn);
          const signal = AssetDownloader.createAbortSignal();
          const pageSf = MetadataParser.getPageStorefront();
          const wasSyllableDetected = syllableDetected;

          if (isDlButtonOwnedBy(btnOwnerToken)) {
            updateDownloadProgress(25, `${trackObj.name} - (Fetching...)`, '25%');
          }

          try {
            const fetchRes = await NetworkInterceptor.fetchLyricsForSong(
              trackObj.catalogId || trackObj.id,
              pageSf,
              {
                title: trackObj.name,
                artist: trackObj.artist || currentRecord.artist,
                album: trackObj.albumName || currentRecord.title
              },
              signal
            );
            AssetDownloader.clearAbortSignal(signal);

            if (!fetchRes || !fetchRes.data) {
              const reason = fetchRes?.status === 'unauthorized'
                ? 'Auth Required (401)'
                : (fetchRes?.status === 'no-token' ? 'Token Missing' : 'No Lyrics (404)');
              if (isDlButtonOwnedBy(btnOwnerToken)) {
                updateDownloadProgress(100, `${trackObj.name} - ${reason}`, 'N/A', true);
              }
              resetActiveDlButton(btnOwnerToken);
              return;
            }

            const lyricData = fetchRes.data;
            if (lyricData.hasSyllable && !syllableDetected) {
              syllableDetected = true;
            }

            const actualSyllable = requestedMode === 'syllable' && lyricData.hasSyllable;
            const suffix = requestedMode === 'normal'
              ? ' (Normal)'
              : (actualSyllable ? '' : ' (Line Synced)');
            const filename = AssetDownloader.formatTrackFilename(trackObj, totalDiscs, 'lrc', suffix);

            const content = LyricsParser.formatLyricOutput(lyricData, requestedMode, {
              offsetSec: lyricsOffsetSec,
              includeRomaji: includeRomanization
            });

            const bytes = AssetDownloader.saveTextFile(content, filename, 'application/octet-stream');
            const sz = AssetDownloader.formatSizeLabel(bytes);
            if (isDlButtonOwnedBy(btnOwnerToken)) {
              updateDownloadProgress(100, `${filename} - (${sz}/${sz})`, '100%');
            }
          } catch (err) {
            AssetDownloader.clearAbortSignal(signal);
            if ((!err || err.name !== 'AbortError') && isDlButtonOwnedBy(btnOwnerToken)) {
              updateDownloadProgress(100, `${trackObj.name} - Failed`, 'Error', true);
            }
          }

          resetActiveDlButton(btnOwnerToken);
          if (activeTab === 'lyrics' && isExpanded && syllableDetected !== wasSyllableDetected) {
            renderTabContent({ preserveScroll: true });
          }
          return;
        }

        // 15. Whole Album / Playlist Lyrics .ZIP Download
        const zipLrcBtn = e.target.closest('[data-lrc-zip]');
        if (zipLrcBtn && currentRecord) {
          const mode = zipLrcBtn.dataset.lrcZip;
          const allTracks = currentRecord.quality.tracks.filter((t) => !t.isVideo);
          const tracks = getEligibleLyricTracks(currentRecord).filter((t) => t.catalogId || t.id);
          if (!tracks.length) return;

          const btnOwnerToken = setActiveDlButton(zipLrcBtn);
          const totalDiscs = AssetDownloader.getTotalDiscs(allTracks);
          const tag = mode === 'normal'
            ? 'Normal Lyrics'
            : (mode === 'syllable' ? 'Syllable Lyrics' : 'Synced Lyrics');
          const zipFilename = `${AssetDownloader.sanitizeFilename(currentRecord.title)} (${tag}).zip`;
          const total = tracks.length;
          const wasSyllableDetected = syllableDetected;

          if (isDlButtonOwnedBy(btnOwnerToken)) {
            updateDownloadProgress(2, `${zipFilename} - (0/${total} Tracks)`, '0%');
          }
          const signal = AssetDownloader.createAbortSignal();
          const pageSf = MetadataParser.getPageStorefront();

          const zipFiles = [];
          let completed = 0;
          let skippedCount = 0;
          let lastErrorStatus = '';

          try {
            for (let i = 0; i < total; i += 4) {
              if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
              const batch = tracks.slice(i, i + 4);
              await Promise.all(batch.map(async (t) => {
                const fetchRes = await NetworkInterceptor.fetchLyricsForSong(
                  t.catalogId || t.id,
                  pageSf,
                  {
                    title: t.name,
                    artist: t.artist || currentRecord.artist,
                    album: t.albumName || currentRecord.title
                  },
                  signal
                );

                if (fetchRes && fetchRes.data) {
                  if (fetchRes.data.hasSyllable) syllableDetected = true;
                  const actualSyllable = mode === 'syllable' && fetchRes.data.hasSyllable;
                  const suffix = mode === 'normal'
                    ? ' (Normal)'
                    : (actualSyllable ? '' : ' (Line Synced)');
                  const content = LyricsParser.formatLyricOutput(fetchRes.data, mode, {
                    offsetSec: lyricsOffsetSec,
                    includeRomaji: includeRomanization
                  });
                  zipFiles.push({
                    name: AssetDownloader.formatTrackFilename(t, totalDiscs, 'lrc', suffix),
                    content
                  });
                } else {
                  skippedCount++;
                  if (fetchRes?.status) lastErrorStatus = fetchRes.status;
                }

                completed++;
                if (isDlButtonOwnedBy(btnOwnerToken)) {
                  const pct = Math.min(98, Math.round((completed / total) * 100));
                  updateDownloadProgress(pct, `${zipFilename} - (${completed}/${total} Tracks)`, `${pct}%`);
                }
              }));

              if (i + 4 < total) {
                await new Promise((r) => setTimeout(r, 90));
              }
            }

            AssetDownloader.clearAbortSignal(signal);

            if (zipFiles.length === 0) {
              const reason = lastErrorStatus === 'unauthorized'
                ? 'Auth Required (401)'
                : (lastErrorStatus === 'no-token' ? 'Token Missing' : 'No Lyrics Found');
              if (isDlButtonOwnedBy(btnOwnerToken)) {
                updateDownloadProgress(100, `${zipFilename} - ${reason}`, '0%', true);
              }
              resetActiveDlButton(btnOwnerToken);
              return;
            }

            const zipBlob = MiniZip.buildZipBlob(zipFiles);
            const builtFileCount = zipFiles.length;
            zipFiles.length = 0;
            const sz = AssetDownloader.formatSizeLabel(zipBlob.size);
            const skipNote = skippedCount > 0 ? ` • ${skippedCount} skipped` : '';
            if (isDlButtonOwnedBy(btnOwnerToken)) {
              updateDownloadProgress(100, `${zipFilename} - (${builtFileCount}/${total}${skipNote} • ${sz})`, '100%');
            }
            AssetDownloader.saveBlobToDevice(zipBlob, zipFilename);
          } catch (err) {
            zipFiles.length = 0;
            AssetDownloader.clearAbortSignal(signal);
            if (err?.code === 'ZIP32_LIMIT') {
              if (isDlButtonOwnedBy(btnOwnerToken)) {
                updateDownloadProgress(100, 'Lyrics archive exceeds ZIP32 size/entry limit', 'Limit', true);
              }
            } else if ((!err || err.name !== 'AbortError') && isDlButtonOwnedBy(btnOwnerToken)) {
              updateDownloadProgress(100, `${zipFilename} - Failed`, 'Error', true);
            }
          }

          resetActiveDlButton(btnOwnerToken);
          if (activeTab === 'lyrics' && isExpanded && syllableDetected !== wasSyllableDetected) {
            renderTabContent({ preserveScroll: true });
          }
        }
      });
    }

        function classifyPreviewFailureStatus(fetchRes) {
      if (fetchRes?.transient === true) {
        return 'error';
      }
      const rawStatus = fetchRes?.status;
      if (rawStatus === 'not-found' || rawStatus === 404 || rawStatus === '404') {
        return 'not-found';
      }
      if (
        rawStatus === 'unauthorized' ||
        rawStatus === 'no-token' ||
        rawStatus === 401 ||
        rawStatus === 403 ||
        rawStatus === '401' ||
        rawStatus === '403'
      ) {
        return 'unauthorized';
      }
      return 'error';
    }


    async function openLyricsPreviewForTrack(trackObj) {
      if (!currentRecord || !trackObj) return;
      const startRecordId = currentRecord.id;
      const songKey = trackObj.catalogId || trackObj.id;
      if (!songKey) return;
      const stateKey = `${startRecordId}:${songKey}`;
      const isSongChange = previewSongId !== songKey;
      const reqSeq = ++previewRequestSeq;

      previewSongId = songKey;
      isLyricsPreviewOpen = true;

      const cachedEarly = BoundedStore.getLyrics(songKey);
      if (cachedEarly) {
        previewStatusMap.set(stateKey, 'ok');
        renderTabContent({ preserveScroll: !isSongChange });
        return;
      }

      previewStatusMap.set(stateKey, 'loading');
      renderTabContent({ preserveScroll: !isSongChange });

      const isStillActiveRequest = () => (
        previewRequestSeq === reqSeq &&
        currentRecord?.id === startRecordId &&
        previewSongId === songKey &&
        isLyricsPreviewOpen &&
        isExpanded &&
        activeTab === 'lyrics'
      );

      const pageSf = MetadataParser.getPageStorefront();
      let fetchRes = null;
      try {
        fetchRes = await NetworkInterceptor.fetchLyricsForSong(songKey, pageSf, {
          title: trackObj.name,
          artist: trackObj.artist || currentRecord.artist,
          album: trackObj.albumName || currentRecord.title
        });
      } catch (err) {
        if (err && err.name === 'AbortError') {
          if (previewStatusMap.get(stateKey) === 'loading') {
            previewStatusMap.delete(stateKey);
          }
          return;
        }
        if (previewStatusMap.get(stateKey) === 'loading') {
          previewStatusMap.set(stateKey, 'error');
        }
        if (isStillActiveRequest()) {
          renderTabContent({ preserveScroll: true });
        }
        return;
      }

      if (fetchRes && fetchRes.data) {
        previewStatusMap.set(stateKey, 'ok');
      } else {
        const cachedAfter = BoundedStore.getLyrics(songKey);
        if (cachedAfter) {
          previewStatusMap.set(stateKey, 'ok');
        } else {
          previewStatusMap.set(stateKey, classifyPreviewFailureStatus(fetchRes));
        }
      }

      if (isStillActiveRequest()) {
        renderTabContent({ preserveScroll: true });
      }
    }

    function getFilteredQualityTracks(record) {
      const q = qualitySearchQuery.trim().toLowerCase();
      return record.quality.tracks.filter((t) => {
        if (activeTrackFilter === 'atmos' && !(t.hasAtmos || t.hasDolbyAudio)) return false;
        if (activeTrackFilter === 'hires' && t.tier !== 'Hi-Res') return false;
        if (activeTrackFilter === 'lossless' && !(t.tier === 'Lossless' || t.tier === 'Hi-Res')) return false;
        if (q && !t.name.toLowerCase().includes(q) && !String(t.num).includes(q)) return false;
        return true;
      });
    }

    function buildQualityTrackRowsHtml(record) {
      const filteredTracks = getFilteredQualityTracks(record);
      if (!filteredTracks.length) {
        return `<div class="placeholder-box" style="padding:10px;">No tracks match this filter.</div>`;
      }
      const hasMultipleDiscs = AssetDownloader.getTotalDiscs(filteredTracks) > 1;
      let lastDisc = null;

      return filteredTracks.map((t) => {
        let discHeader = '';
        if (hasMultipleDiscs && t.disc !== lastDisc) {
          lastDisc = t.disc;
          discHeader = `<div class="disc-divider">Disc ${t.disc}</div>`;
        }
        return `
          ${discHeader}
          <div class="track-row">
            <div class="track-left">
              <span class="track-num">${t.num}</span>
              <span class="track-name" title="${escapeHtml(t.name)}">${escapeHtml(t.name)}</span>
            </div>
            <div class="track-right">
              <span class="track-codecs">${escapeHtml(t.codecs.join(' • '))}</span>
              <span class="track-spec">${escapeHtml(t.spec)} (${escapeHtml(t.channels)})</span>
            </div>
          </div>
        `;
      }).join('');
    }

    function renderQualityTab(record) {
      const { quality, displayType } = record;
      const { badges, codecs, maxSpec, channels, videoRes, breakdown, tracks } = quality;

      const badgesHtml = badges.length
        ? `<div class="badges">${badges.map((b) => `
            <span class="dot-badge">
              <span class="q-dot ${b.tone}"></span>
              <span>${escapeHtml(b.label)}</span>
            </span>
          `).join('')}</div>`
        : '';

      const videoRow = videoRes
        ? `<div class="spec-row"><span class="spec-label">Video Stream</span><span class="spec-val">${escapeHtml(videoRes)}</span></div>`
        : '';

      let breakdownHtml = '';
      if (breakdown.total > 1) {
        const chips = [`<span class="stat-chip">Total: ${breakdown.total}</span>`];
        if (breakdown.hiRes > 0) chips.push(`<span class="stat-chip">Hi-Res: ${breakdown.hiRes}</span>`);
        if (breakdown.lossless > 0) chips.push(`<span class="stat-chip">Lossless: ${breakdown.lossless}</span>`);
        if (breakdown.atmos > 0) chips.push(`<span class="stat-chip">Dolby Atmos: ${breakdown.atmos}</span>`);
        if (breakdown.aacOnly > 0) chips.push(`<span class="stat-chip">AAC Only: ${breakdown.aacOnly}</span>`);
        if (breakdown.videos > 0) chips.push(`<span class="stat-chip">Videos: ${breakdown.videos}</span>`);

        breakdownHtml = `
          <div class="breakdown-box">
            <div class="section-title">Quality Breakdown</div>
            <div class="breakdown-pills">${chips.join('')}</div>
          </div>
        `;
      }

      const pagState = record.metadata?.tracksPaginationState;
      const pagNote = record.metadata?.tracksPaginationNote;
      const paginationBannerHtml = pagState && pagState !== 'complete' && pagNote
        ? `<div class="breakdown-box" style="padding:7px 12px;font-size:10.5px;color:var(--dot-hires);">${escapeHtml(pagNote)}</div>`
        : '';

      const showAllBtnHtml = tracks.length > 0
        ? `<button class="sym-action-btn" id="toggleTracksBtn">${isTracklistOpen ? 'Hide' : 'Show All'}</button>`
        : '';

      const actionRowHtml = `
        <div class="action-row">
          <button class="copy-spec-btn" id="copySpecBtn" title="Copy formatted quality summary">Copy Specs</button>
          ${showAllBtnHtml}
        </div>
      `;

      const np = getNowPlayingInfo();
      const isDifferentPlaying = np && np.id !== record.id && !tracks.some((t) => t.id === np.id || t.catalogId === np.id);
      const nowPlayingBannerHtml = isDifferentPlaying
        ? `
          <div class="track-row" style="margin-bottom:8px;padding:6px 10px;">
            <div class="track-left" style="gap:6px;">
              <span class="q-dot master"></span>
              <span class="track-name" style="font-size:11px;">Playing: ${escapeHtml(np.title)}</span>
            </div>
            <button class="fmt-btn syl-accent" id="inspectNowPlayingBtn">Inspect</button>
          </div>
        `
        : '';

      const hasHiResBadge = badges.some((b) => b.tone === 'hires');
      const hasAtmosBadge = badges.some((b) => b.tone === 'atmos');
      const hasLosslessBadge = badges.some((b) => b.tone === 'lossless');
      const heroTierClass = hasHiResBadge
        ? 'tier-hires'
        : (hasAtmosBadge ? 'tier-atmos' : (hasLosslessBadge ? 'tier-lossless' : ''));

      let expandedListHtml = '';
      if (tracks.length > 0 && isTracklistOpen) {
        const filterChips = [
          { id: 'all', label: 'All' },
          { id: 'atmos', label: 'Atmos' },
          { id: 'hires', label: 'Hi-Res' },
          { id: 'lossless', label: 'Lossless' }
        ].map((f) => `
          <button class="filter-chip ${activeTrackFilter === f.id ? 'active' : ''}" data-filter="${f.id}">${f.label}</button>
        `).join('');

        const searchInputHtml = tracks.length > 5
          ? `<input type="search" class="track-search-input" id="qualitySearchInput" placeholder="Search track name or #..." value="${escapeHtml(qualitySearchQuery)}" />`
          : '';

        expandedListHtml = `
          <div class="filter-bar">
            ${filterChips}
            <button class="fmt-btn" id="copyQualityListBtn" style="margin-left:auto;" title="Copy track quality list">Copy List</button>
          </div>
          ${searchInputHtml}
          <div class="track-list" id="qualityTrackListContainer">${buildQualityTrackRowsHtml(record)}</div>
        `;
      }

      return `
        ${nowPlayingBannerHtml}
        <div class="hero-spec-strip ${heroTierClass}">
          <span>${escapeHtml(codecs.join(' • '))}</span>
          <span>${escapeHtml(maxSpec)}</span>
        </div>
        ${badgesHtml}
        <div class="spec-card">
          <div class="spec-row">
            <span class="spec-label">Content Type</span>
            <span class="spec-val">${escapeHtml(displayType)}</span>
          </div>
          <div class="spec-row">
            <span class="spec-label">Available Codecs</span>
            <span class="spec-val">${escapeHtml(codecs.join(', '))}</span>
          </div>
          <div class="spec-row">
            <span class="spec-label">Max Spec / Rate</span>
            <span class="spec-val">${escapeHtml(maxSpec)}</span>
          </div>
          <div class="spec-row">
            <span class="spec-label">Audio Channels</span>
            <span class="spec-val">${escapeHtml(channels)}</span>
          </div>
          ${videoRow}
        </div>
        ${breakdownHtml}
        ${paginationBannerHtml}
        ${actionRowHtml}
        ${expandedListHtml}
      `;
    }

    function renderArtworkTab(record) {
      const { artworkUrl, artworkWidth, artworkHeight, motionSquareUrl, motionTallUrl } = record.assets;
      if (!artworkUrl && !motionSquareUrl && !motionTallUrl) {
        return `<div class="placeholder-box">No static or animated artwork found for this item.</div>`;
      }

      const srcW = Number(artworkWidth) || 3000;
      const srcH = Number(artworkHeight) || 3000;
      const hasAnimated = Boolean(motionSquareUrl || motionTallUrl);

      const availableSummary = [
        artworkUrl ? 'Static' : null,
        motionSquareUrl ? 'Square Motion' : null,
        motionTallUrl ? 'Tall Motion' : null
      ].filter(Boolean).join(' • ');

      const infoCardHtml = `
        <div class="spec-card">
          <div class="spec-row">
            <span class="spec-label">Source Dimensions</span>
            <span class="spec-val">${srcW} × ${srcH} px</span>
          </div>
          <div class="spec-row">
            <span class="spec-label">Available Formats</span>
            <span class="spec-val">${escapeHtml(availableSummary)}</span>
          </div>
        </div>
      `;

      let staticMatrixHtml = '';
      if (artworkUrl) {
        const tiers = [];
        if (srcW > 3000 || srcH > 3000) {
          tiers.push({
            label: `${srcW}×${srcH}`,
            w: srcW,
            h: srcH,
            dimTag: `${srcW}x${srcH}`,
            dot: 'master'
          });
        }
        tiers.push(
          {
            label: '3000×3000',
            w: 3000,
            h: 3000,
            dimTag: '3000x3000',
            dot: 'hires'
          },
          {
            label: '1500×1500',
            w: 1500,
            h: 1500,
            dimTag: '1500x1500',
            dot: 'indigo'
          },
          {
            label: '600×600',
            w: 600,
            h: 600,
            dimTag: '600x600',
            dot: 'neutral'
          }
        );

        const rowsHtml = tiers.map((t) => {
          const jpgUrl = AssetDownloader.buildStaticArtUrl(artworkUrl, t.w, t.h, 'jpg');
          const pngUrl = AssetDownloader.buildStaticArtUrl(artworkUrl, t.w, t.h, 'png');
          const fallbackJpg = t.w > 3000 ? AssetDownloader.buildStaticArtUrl(artworkUrl, 3000, 3000, 'jpg') : '';
          const fallbackPng = t.w > 3000 ? AssetDownloader.buildStaticArtUrl(artworkUrl, 3000, 3000, 'png') : '';

          return `
            <div class="art-row">
              <div class="art-res-label">
                <span class="q-dot ${t.dot}"></span>
                <span>${escapeHtml(t.label)}</span>
              </div>
              <div class="art-btn-group">
                <button class="fmt-btn jpg-accent" data-art-dl="1" data-orig-label=".JPG" data-art-url="${escapeHtml(jpgUrl)}" data-art-fallback="${escapeHtml(fallbackJpg)}" data-art-dim="${escapeHtml(t.dimTag)}" data-art-ext="jpg">.JPG</button>
                <button class="fmt-btn png-accent" data-art-dl="1" data-orig-label=".PNG" data-art-url="${escapeHtml(pngUrl)}" data-art-fallback="${escapeHtml(fallbackPng)}" data-art-dim="${escapeHtml(t.dimTag)}" data-art-ext="png">.PNG</button>
              </div>
            </div>
          `;
        }).join('');

        staticMatrixHtml = `<div class="art-matrix">${rowsHtml}</div>`;
      }

      let animatedMatrixHtml = '';
      if (hasAnimated) {
        const animRows = [];
        if (motionSquareUrl) {
          animRows.push(`
            <div class="art-row">
              <div class="art-res-label">
                <span class="q-dot atmos"></span>
                <span>Square Animated</span>
              </div>
              <div class="art-btn-group">
                <button class="fmt-btn mp4-accent" data-motion-mp4="square" data-orig-label=".MP4">.MP4</button>
                <button class="fmt-btn" data-copy-m3u8-kind="square">.m3u8</button>
              </div>
            </div>
          `);
        }
        if (motionTallUrl) {
          animRows.push(`
            <div class="art-row">
              <div class="art-res-label">
                <span class="q-dot master"></span>
                <span>Tall Animated</span>
              </div>
              <div class="art-btn-group">
                <button class="fmt-btn mp4-accent" data-motion-mp4="tall" data-orig-label=".MP4">.MP4</button>
                <button class="fmt-btn" data-copy-m3u8-kind="tall">.m3u8</button>
              </div>
            </div>
          `);
        }
        animatedMatrixHtml = `<div class="art-matrix">${animRows.join('')}</div>`;
      }

      return `
        ${infoCardHtml}
        ${staticMatrixHtml}
        ${animatedMatrixHtml}
      `;
    }

    function renderMetadataTab(record) {
      const { id, displayType, metadata, quality } = record;
      const uiState = BoundedStore.getUiState(id);
      const currentStorefront = MetadataParser.getPageStorefront().toUpperCase();
      const genresText = metadata.genreNames.length ? metadata.genreNames.join(', ') : 'N/A';

      const coreRows = [
        { label: 'Catalog ID', val: id },
        { label: 'Storefront', val: currentStorefront },
        { label: 'Release Date', val: metadata.releaseDate },
        { label: 'Total Duration', val: metadata.totalDurationStr },
        { label: 'Record Label', val: metadata.recordLabel }
      ];
      if (metadata.upc) coreRows.push({ label: 'UPC', val: metadata.upc });
      if (metadata.isrc) coreRows.push({ label: 'ISRC', val: metadata.isrc });

      const coreCardHtml = `
        <div class="spec-card">
          ${coreRows.map((r) => `
            <div class="spec-row">
              <span class="spec-label">${escapeHtml(r.label)}</span>
              <span class="spec-val">${escapeHtml(r.val)}</span>
            </div>
          `).join('')}
        </div>
      `;

      const detailsAccordion = `
        <div class="accordion-box">
          <button class="accordion-header" data-meta-acc="details">
            <span>Release Details & Copyright</span>
            <span class="accordion-chevron">${metaSectionsOpen.details ? '▾' : '▸'}</span>
          </button>
          ${metaSectionsOpen.details ? `
            <div class="accordion-body">
              <div class="spec-row"><span class="spec-label">Content Type</span><span class="spec-val">${escapeHtml(displayType)}</span></div>
              <div class="spec-row"><span class="spec-label">Genre</span><span class="spec-val">${escapeHtml(genresText)}</span></div>
              <div class="spec-row"><span class="spec-label">Content Rating</span><span class="spec-val">${escapeHtml(metadata.contentRating)}</span></div>
              <div class="spec-row"><span class="spec-label">Release Flags</span><span class="spec-val">${escapeHtml(metadata.flagsText)}</span></div>
              <div class="spec-row"><span class="spec-label">Track Count</span><span class="spec-val">${quality.breakdown.total || 1}${metadata.tracksPaginationState && metadata.tracksPaginationState !== 'complete' ? ' (Partial)' : ''}</span></div>
              <div class="copyright-footer">${escapeHtml(metadata.copyright)}</div>
            </div>
          ` : ''}
        </div>
      `;

      const cachedCredits = BoundedStore.getCredits(id);
      let creditsBodyHtml = '';
      if (metaSectionsOpen.credits) {
        if (isLoadingCredits && !cachedCredits) {
          creditsBodyHtml = `<div class="accordion-body"><div class="placeholder-box" style="padding:10px;">Loading credits & contributors...</div></div>`;
        } else if (Array.isArray(cachedCredits) && cachedCredits.length > 0) {
          creditsBodyHtml = `
            <div class="accordion-body">
              ${cachedCredits.map((c) => `
                <div class="spec-row">
                  <span class="spec-label">${escapeHtml(c.role)}</span>
                  <span class="spec-val">${escapeHtml(c.names)}</span>
                </div>
              `).join('')}
            </div>
          `;
        } else {
          creditsBodyHtml = `<div class="accordion-body"><div class="placeholder-box" style="padding:10px;">No detailed contributor credits listed for this release.</div></div>`;
        }
      }

      const creditsAccordion = `
        <div class="accordion-box">
          <button class="accordion-header" data-meta-acc="credits">
            <span>Credits & Contributors</span>
            <span class="accordion-chevron">${metaSectionsOpen.credits ? '▾' : '▸'}</span>
          </button>
          ${creditsBodyHtml}
        </div>
      `;

      const isrcAccordion = quality.tracks.length > 0 ? `
        <div class="accordion-box">
          <button class="accordion-header" data-meta-acc="isrcs">
            <span>Track ISRCs & Durations (${quality.tracks.length}${metadata.tracksPaginationState && metadata.tracksPaginationState !== 'complete' ? ' • Partial' : ''})</span>
            <span class="accordion-chevron">${metaSectionsOpen.isrcs ? '▾' : '▸'}</span>
          </button>
          ${metaSectionsOpen.isrcs ? `
            <div class="accordion-body" style="padding-top:6px;">
              <div class="track-list">
                ${quality.tracks.map((t) => `
                  <div class="track-row" style="padding:5px 8px;">
                    <div class="track-left">
                      <span class="track-num">${t.num}</span>
                      <span class="track-name">${escapeHtml(t.name)}</span>
                    </div>
                    <div class="track-right">
                      <span class="track-codecs">${escapeHtml(t.isrc || 'No ISRC')}</span>
                      <span class="track-spec">${escapeHtml(t.durationStr)}</span>
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}
        </div>
      ` : '';

      const notesAccordion = metadata.editorialNotes ? `
        <div class="accordion-box">
          <button class="accordion-header" data-meta-acc="notes">
            <span>Editorial Notes</span>
            <span class="accordion-chevron">${metaSectionsOpen.notes ? '▾' : '▸'}</span>
          </button>
          ${metaSectionsOpen.notes ? `
            <div class="accordion-body">
              <div class="editorial-text">${escapeHtml(metadata.editorialNotes)}</div>
            </div>
          ` : ''}
        </div>
      ` : '';

      const results = uiState?.regionResults;
      const totalRegions = RegionChecker.TARGET_REGIONS.length;
      const availList = Array.isArray(results) ? results.filter((r) => r.status === 'available') : [];
      const unavailList = Array.isArray(results) ? results.filter((r) => r.status === 'unavailable') : [];

      const trackOptionsHtml = quality.tracks.length > 1
        ? `<select class="mini-select" id="regionTrackSelect">
            <option value="release" ${selectedRegionTrackId === 'release' ? 'selected' : ''}>Target: Whole ${escapeHtml(displayType)}</option>
            ${quality.tracks.map((t) => `
              <option value="${escapeHtml(t.id)}" ${selectedRegionTrackId === t.id ? 'selected' : ''}>
                Track ${t.num}: ${escapeHtml(t.name)}
              </option>
            `).join('')}
          </select>`
        : '';

      const regionBtnLabel = isCheckingRegions
        ? `Checking (${results ? results.length : 0}/${totalRegions})...`
        : (results ? 'Re-Check Regions & Quality' : `Check Regions & Quality (${totalRegions})`);

      let regionResultHtml = '';
      if (Array.isArray(results) && results.length > 0) {
        const chipsHtml = results.map((r) => {
          const badgeIcon = r.status === 'available' ? '✓' : (r.status === 'unavailable' ? '✕' : '?');
          const stateCls = r.status === 'available' ? 'ok' : (r.status === 'unavailable' ? 'no' : 'unk');
          const qTagHtml = r.qualityTag ? `<span class="region-qtag">${escapeHtml(r.qualityTag)}</span>` : '';
          return `
            <div class="region-chip ${r.status}" title="${escapeHtml(r.name)}${r.qualityTag ? ` • ${r.qualityTag}` : ''}">
              <span>${escapeHtml(r.code)}</span>
              ${qTagHtml}
              <span class="region-state ${stateCls}">${badgeIcon}</span>
            </div>
          `;
        }).join('');

        regionResultHtml = `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-top:8px;">
            <span style="font-size:10.5px;color:var(--text-secondary);">
              Available (<strong style="color:var(--text-primary);">${availList.length}</strong>) • Restricted (<strong style="color:var(--text-primary);">${unavailList.length}</strong>)
            </span>
            <button class="fmt-btn" id="copyRegionSummaryBtn">Copy Summary</button>
          </div>
          <div class="region-grid">${chipsHtml}</div>
        `;
      }

      const regionAccordion = `
        <div class="accordion-box">
          <button class="accordion-header" data-meta-acc="regions">
            <span>Region & Quality Check (${totalRegions} Storefronts)</span>
            <span class="accordion-chevron">${metaSectionsOpen.regions ? '▾' : '▸'}</span>
          </button>
          ${metaSectionsOpen.regions ? `
            <div class="accordion-body">
              ${trackOptionsHtml}
              <button class="sym-action-btn" id="checkRegionsBtn" style="width:100%;" ${isCheckingRegions ? 'disabled' : ''}>
                ${escapeHtml(regionBtnLabel)}
              </button>
              ${regionResultHtml}
            </div>
          ` : ''}
        </div>
      `;

      const linksAccordion = `
        <div class="accordion-box">
          <button class="accordion-header" data-meta-acc="links">
            <span>Clean Link & Storefront Switch</span>
            <span class="accordion-chevron">${metaSectionsOpen.links ? '▾' : '▸'}</span>
          </button>
          ${metaSectionsOpen.links ? `
            <div class="accordion-body" style="padding-top:8px;">
              <div style="display:flex;flex-wrap:wrap;gap:6px;">
                <button class="fmt-btn" data-link-action="copy-clean">Copy Clean URL</button>
                <button class="fmt-btn" data-link-action="switch-sf" data-sf="in">Open IN</button>
                <button class="fmt-btn" data-link-action="switch-sf" data-sf="us">Open US</button>
                <button class="fmt-btn" data-link-action="switch-sf" data-sf="gb">Open GB</button>
                <button class="fmt-btn" data-link-action="switch-sf" data-sf="jp">Open JP</button>
                <button class="fmt-btn" data-link-action="switch-sf" data-sf="kr">Open KR</button>
                <button class="fmt-btn" data-link-action="switch-sf" data-sf="au">Open AU</button>
                <button class="fmt-btn" data-link-action="switch-sf" data-sf="de">Open DE</button>
              </div>
            </div>
          ` : ''}
        </div>
      `;

      const s = Diagnostics.status;
      const healthAccordion = `
        <div class="accordion-box">
          <button class="accordion-header" data-meta-acc="health">
            <span>Inspector Health & Diagnostics</span>
            <span class="accordion-chevron">${metaSectionsOpen.health ? '▾' : '▸'}</span>
          </button>
          ${metaSectionsOpen.health ? `
            <div class="accordion-body">
              <div class="spec-row"><span class="spec-label">Initial SSR</span><span class="spec-val">${s.ssrFound ? '🟢 Loaded' : '🟡 API Mode'}</span></div>
              <div class="spec-row"><span class="spec-label">Catalog Token</span><span class="spec-val">${s.tokenFound ? '🟢 Active' : '🔴 Missing'}</span></div>
              <div class="spec-row"><span class="spec-label">Subscriber Token</span><span class="spec-val">${s.userTokenFound ? '🟢 Active' : '🟡 Logged Out'}</span></div>
              <div class="spec-row"><span class="spec-label">Lyrics / Credits / Motion</span><span class="spec-val">${escapeHtml(`${s.lyricsOk ?? '—'} / ${s.creditsOk ?? '—'} / ${s.motionOk ?? '—'}`)}</span></div>
              <button class="fmt-btn" id="copyDiagnosticsBtn" style="width:100%;margin-top:6px;">Copy Diagnostics Log</button>
            </div>
          ` : ''}
        </div>
      `;

      const exportRowHtml = `
        <div class="action-row" style="margin-top:10px;margin-bottom:0;">
          <button class="copy-spec-btn" data-meta-export="copy" style="flex:0.8;">Copy Meta</button>
          <button class="fmt-btn png-accent" data-meta-export="txt" data-orig-label=".TXT" style="height:35px;padding:0 10px;">.TXT</button>
          <button class="fmt-btn jpg-accent" data-meta-export="json" data-orig-label=".JSON" style="height:35px;padding:0 10px;">.JSON</button>
          <button class="sym-action-btn" data-meta-export="bundle" data-orig-label="Bundle .ZIP" style="flex:1.15;" title="Max-Res cover.jpg + Lyrics + Metadata">Bundle .ZIP</button>
        </div>
      `;

      return `
        ${coreCardHtml}
        ${detailsAccordion}
        ${creditsAccordion}
        ${isrcAccordion}
        ${notesAccordion}
        ${regionAccordion}
        ${linksAccordion}
        ${healthAccordion}
        ${exportRowHtml}
      `;
    }

    function buildLyricsTrackRowsHtml(record) {
      const eligibleTracks = getEligibleLyricTracks(record);
      const q = lyricsSearchQuery.trim().toLowerCase();
      const filteredLyricsTracks = q
        ? eligibleTracks.filter((t) => t.name.toLowerCase().includes(q) || String(t.num).includes(q))
        : eligibleTracks;

      if (!filteredLyricsTracks.length) {
        return `<div class="placeholder-box" style="padding:10px;">No tracks match your search.</div>`;
      }

      const hasMultipleDiscs = AssetDownloader.getTotalDiscs(filteredLyricsTracks) > 1;
      let lastDisc = null;

      return filteredLyricsTracks.map((t) => {
        let discHeader = '';
        if (hasMultipleDiscs && t.disc !== lastDisc) {
          lastDisc = t.disc;
          discHeader = `<div class="disc-divider">Disc ${t.disc}</div>`;
        }

        const songKey = t.catalogId || t.id;
        const cached = BoundedStore.getLyrics(songKey);
        const showSylBtn = Boolean(cached && cached.hasSyllable);

        let starFill = null;
        let starLabel = '';
        if (cached) {
          if (cached.hasSyllable) {
            starFill = '#BF5AF2';
            starLabel = 'Syllable-timed lyrics';
          } else if (cached.syncedLrc && /\[\d{2,}:\d{2}\.\d{2}\]/.test(cached.syncedLrc)) {
            starFill = '#FF2D55';
            starLabel = 'Line-synced lyrics';
          } else {
            starFill = '#A1A1A6';
            starLabel = 'Normal lyrics';
          }
        } else if (t.hasTimeSyncedLyrics === true) {
          starFill = '#FF2D55';
          starLabel = 'Line-synced lyrics';
        } else if (t.hasLyrics === true) {
          starFill = '#A1A1A6';
          starLabel = 'Normal lyrics';
        }

        const starSvg = starFill
          ? `<svg width="10" height="10" viewBox="0 0 24 24" fill="${starFill}" aria-label="${starLabel}" style="flex-shrink:0;"><path d="M12 1.5l2.6 7.9 7.9 2.6-7.9 2.6-2.6 7.9-2.6-7.9-7.9-2.6 7.9-2.6z"/></svg>`
          : '';

        return `
          ${discHeader}
          <div class="track-row">
            <div class="track-left" style="flex-direction:column;align-items:flex-start;gap:2px;">
              <div style="display:flex;align-items:center;gap:6px;width:100%;">
                <span class="track-num">${t.num}</span>
                <span class="track-name" title="${escapeHtml(t.name)}">${escapeHtml(t.name)}</span>
              </div>
              <div class="track-sub-meta" style="padding-left:26px;">
                ${starSvg}
                <span>${t.durationStr}</span>
              </div>
            </div>
            <div class="art-btn-group">
              <button class="fmt-btn" data-lrc-copy="1" data-song-id="${escapeHtml(songKey)}" title="Copy lyrics">Copy</button>
              ${showSylBtn ? `<button class="fmt-btn syl-accent" data-lrc-dl="syllable" data-song-id="${escapeHtml(songKey)}" data-orig-label="Syllable" title="Download Syllable-Timed .LRC">Syllable</button>` : ''}
              <button class="fmt-btn mp4-accent" data-lrc-dl="synced" data-song-id="${escapeHtml(songKey)}" data-orig-label="Synced" title="Download Line-Synced .LRC">Synced</button>
              <button class="fmt-btn" data-lrc-dl="normal" data-song-id="${escapeHtml(songKey)}" data-orig-label="Normal" title="Download Plain .LRC">Normal</button>
            </div>
          </div>
        `;
      }).join('');
    }

    function renderLyricsTab(record) {
      const allAudioTracks = record.quality.tracks.filter((t) => !t.isVideo);
      if (!allAudioTracks.length) {
        return `<div class="placeholder-box">No audio tracks available to inspect lyrics on this page.</div>`;
      }

      const eligibleTracks = getEligibleLyricTracks(record);
      if (eligibleTracks.length === 0 || isInstrumentalScore) {
        return `
          <div class="spec-card">
            <div class="spec-row">
              <span class="spec-label">Content Type</span>
              <span class="spec-val">${escapeHtml(record.displayType)}</span>
            </div>
            <div class="spec-row">
              <span class="spec-label">Lyrics Status</span>
              <span class="spec-val" style="color:var(--text-secondary);">No Lyrics (Instrumental / Score)</span>
            </div>
          </div>
          <div class="placeholder-box" style="padding:12px 8px;">
            Apple Music marks this release as instrumental / score with no vocal lyrics detected.
            <div style="margin-top:10px;">
              <button class="fmt-btn" id="overrideInstrumentalBtn">Load Lyrics Anyway</button>
            </div>
          </div>
        `;
      }

      probeReleaseLyrics();

      const { authHeader, userToken } = NetworkInterceptor.resolveSubscriberTokens();
      const sessionHtml = userToken
        ? `<span style="color:var(--apple-green);">Active (Subscriber)</span>`
        : (authHeader ? `<span style="color:var(--dot-hires);">Logged Out (Sub Required)</span>` : `<span style="color:var(--apple-red);">Not Detected</span>`);

      for (const t of eligibleTracks) {
        const cached = BoundedStore.getLyrics(t.catalogId || t.id);
        if (cached && cached.hasSyllable) {
          syllableDetected = true;
          break;
        }
      }

      const timingHtml = syllableDetected
        ? `<span style="color:var(--apple-green);">✦ Syllable Timed (Word-by-Word)</span>`
        : 'Line Synced / Plain (.LRC)';

      const tracksReadyLabel = eligibleTracks.length < allAudioTracks.length
        ? `${eligibleTracks.length} of ${allAudioTracks.length} Tracks`
        : `${eligibleTracks.length} Track${eligibleTracks.length > 1 ? 's' : ''}`;

      const infoCardHtml = `
        <div class="spec-card">
          <div class="spec-row">
            <span class="spec-label">Subscriber Session</span>
            <span class="spec-val">${sessionHtml}</span>
          </div>
          <div class="spec-row">
            <span class="spec-label">Content Type</span>
            <span class="spec-val">${escapeHtml(record.displayType)}</span>
          </div>
          <div class="spec-row">
            <span class="spec-label">Timing Mode</span>
            <span class="spec-val">${timingHtml}</span>
          </div>
          <div class="spec-row">
            <span class="spec-label">Tracks Ready</span>
            <span class="spec-val">${escapeHtml(tracksReadyLabel)}</span>
          </div>
        </div>
      `;

      const isCollection = eligibleTracks.length > 1;
      const singleTrackObj = eligibleTracks[0];
      const singleTrackId = singleTrackObj.catalogId || singleTrackObj.id;
      const cachedSingleTrack = BoundedStore.getLyrics(singleTrackId);
      const singleTrackHasSyllable = Boolean(cachedSingleTrack && cachedSingleTrack.hasSyllable);
      const noSubNoticeHtml = !userToken
        ? `<div class="placeholder-box" style="padding:8px 6px;margin-bottom:6px;font-size:11px;">Sign in to an active Apple Music subscription to fetch timed .LRC lyrics.</div>`
        : '';

      const batchRowHtml = isCollection
        ? (syllableDetected
          ? `
            <div class="action-row">
              <button class="sym-action-btn" data-lrc-zip="syllable" data-orig-label="Syllable .ZIP" ${!userToken ? 'disabled' : ''}>Syllable .ZIP</button>
              <button class="copy-spec-btn" data-lrc-zip="synced" data-orig-label="Line Synced" style="flex:1;" ${!userToken ? 'disabled' : ''}>Line Synced</button>
              <button class="copy-spec-btn" data-lrc-zip="normal" data-orig-label="Normal .ZIP" style="flex:1;" ${!userToken ? 'disabled' : ''}>Normal .ZIP</button>
            </div>
          `
          : `
            <div class="action-row">
              <button class="sym-action-btn" data-lrc-zip="synced" data-orig-label="Synced .ZIP" ${!userToken ? 'disabled' : ''}>Synced .ZIP</button>
              <button class="copy-spec-btn" data-lrc-zip="normal" data-orig-label="Normal .ZIP" style="flex:1;" ${!userToken ? 'disabled' : ''}>Normal .ZIP</button>
            </div>
          `)
        : (singleTrackHasSyllable
          ? `
            <div class="action-row">
              <button class="copy-spec-btn" data-lrc-copy="1" data-song-id="${escapeHtml(singleTrackId)}" title="Copy lyrics">Copy Lyrics</button>
              <button class="copy-spec-btn" id="toggleLyricsPreviewBtn" title="Preview lyrics & adjust offset">${isLyricsPreviewOpen ? 'Close' : 'Preview'}</button>
              <button class="sym-action-btn" data-lrc-dl="syllable" data-song-id="${escapeHtml(singleTrackId)}" data-orig-label="Syllable">Syllable</button>
              <button class="copy-spec-btn" data-lrc-dl="synced" data-song-id="${escapeHtml(singleTrackId)}" data-orig-label="Synced">Synced</button>
              <button class="copy-spec-btn" data-lrc-dl="normal" data-song-id="${escapeHtml(singleTrackId)}" data-orig-label="Normal">Normal</button>
            </div>
          `
          : `
            <div class="action-row">
              <button class="copy-spec-btn" data-lrc-copy="1" data-song-id="${escapeHtml(singleTrackId)}" title="Copy lyrics">Copy Lyrics</button>
              <button class="copy-spec-btn" id="toggleLyricsPreviewBtn" title="Preview lyrics & adjust offset">${isLyricsPreviewOpen ? 'Close' : 'Preview'}</button>
              <button class="sym-action-btn" data-lrc-dl="synced" data-song-id="${escapeHtml(singleTrackId)}" data-orig-label="Synced .LRC">Synced .LRC</button>
              <button class="copy-spec-btn" data-lrc-dl="normal" data-song-id="${escapeHtml(singleTrackId)}" data-orig-label="Normal">Normal</button>
            </div>
          `);

      const toggleTracklistBtnHtml = isCollection
        ? `
          <div class="action-row">
            <button class="copy-spec-btn" id="toggleLyricsPreviewBtn" title="Live Lyrics Preview & Offset Tweaker">${isLyricsPreviewOpen ? 'Close Preview' : 'Preview'}</button>
            <button class="copy-spec-btn" id="toggleLyricsTracksBtn" style="flex:1;">
              ${isLyricsTracklistOpen ? 'Hide Tracks' : `Show All (${eligibleTracks.length})`}
            </button>
          </div>
        `
        : '';

      let previewCardHtml = '';
      if (isLyricsPreviewOpen) {
        const activePreviewId = previewSongId || singleTrackId;
        const previewStateKey = `${record.id}:${activePreviewId}`;
        const cachedPreview = BoundedStore.getLyrics(activePreviewId);
        const previewStatus = previewStatusMap.get(previewStateKey) || (cachedPreview ? 'ok' : 'loading');
        const offsetFormatted = lyricsOffsetSec === 0
          ? '0.0s'
          : `${lyricsOffsetSec > 0 ? '+' : ''}${lyricsOffsetSec.toFixed(1)}s`;

        const trackSelectorHtml = isCollection
          ? `<select class="mini-select" id="previewTrackSelect" style="margin:0 0 8px;">
              ${eligibleTracks.map((t) => {
                const k = t.catalogId || t.id;
                return `<option value="${escapeHtml(k)}" ${k === activePreviewId ? 'selected' : ''}>${t.num}. ${escapeHtml(t.name)}</option>`;
              }).join('')}
            </select>`
          : '';

        const romajiBtnHtml = cachedPreview?.hasRomanization
          ? `<button class="fmt-btn ${includeRomanization ? 'syl-accent' : ''}" id="toggleRomajiBtn" title="Include Romanized / Translated lines">Romaji: ${includeRomanization ? 'ON' : 'OFF'}</button>`
          : '';

        let previewContent = '';
        if (cachedPreview) {
          previewContent = escapeHtml(LyricsParser.formatLyricOutput(cachedPreview, 'syllable', {
            offsetSec: lyricsOffsetSec,
            includeRomaji: includeRomanization
          }));
        } else if (previewStatus === 'not-found') {
          previewContent = 'No lyrics available for this track.';
        } else if (previewStatus === 'unauthorized') {
          previewContent = 'Lyrics require an authorized subscriber session.';
        } else if (previewStatus === 'error') {
          previewContent = 'Unable to load lyrics. Please try again later.';
        } else {
          previewContent = 'Fetching lyrics preview...';
        }

        previewCardHtml = `
          <div class="preview-box">
            ${trackSelectorHtml}
            <div class="preview-toolbar">
              <div class="offset-group">
                <button class="fmt-btn" data-lrc-offset="-0.5">-0.5s</button>
                <button class="fmt-btn" data-lrc-offset="-0.1">-0.1s</button>
                <span class="offset-badge" title="Timestamp offset">${offsetFormatted}</span>
                <button class="fmt-btn" data-lrc-offset="0.1">+0.1s</button>
                <button class="fmt-btn" data-lrc-offset="0.5">+0.5s</button>
                ${lyricsOffsetSec !== 0 ? `<button class="fmt-btn" data-lrc-offset="reset">Reset</button>` : ''}
              </div>
              ${romajiBtnHtml}
            </div>
            <div class="preview-scroll">${previewContent}</div>
          </div>
        `;
      }

      let expandedTracksHtml = '';
      if (isCollection && isLyricsTracklistOpen) {
        const searchBarHtml = eligibleTracks.length > 5
          ? `<input type="search" class="track-search-input" id="lyricsSearchInput" placeholder="Search track name or #..." value="${escapeHtml(lyricsSearchQuery)}" />`
          : '';

        expandedTracksHtml = `
          ${searchBarHtml}
          <div class="track-list" id="lyricsTrackListContainer">${buildLyricsTrackRowsHtml(record)}</div>
        `;
      }

      return `
        ${infoCardHtml}
        ${noSubNoticeHtml}
        ${batchRowHtml}
        ${toggleTracklistBtnHtml}
        ${previewCardHtml}
        ${expandedTracksHtml}
      `;
    }

    function renderTabContent({ preserveScroll = false } = {}) {
      if (!shadowRoot) return;
      const bodyEl = shadowRoot.getElementById('panelBody');
      if (!bodyEl) return;

      if (!currentRecord) {
        bodyEl.innerHTML = `<div class="placeholder-box">Open any Album, Playlist, Music Video, or Radio Episode to inspect its specs.</div>`;
        return;
      }

      const canPreserveScroll = preserveScroll && activeTab === 'lyrics';
      const prevBodyScrollTop = canPreserveScroll ? bodyEl.scrollTop : 0;
      const prevPreviewEl = canPreserveScroll ? shadowRoot.querySelector('.preview-scroll') : null;
      const prevPreviewScrollTop = prevPreviewEl ? prevPreviewEl.scrollTop : 0;
      const prevPreviewTrackKey = canPreserveScroll && isLyricsPreviewOpen
        ? `${currentRecord.id}:${previewSongId || ''}`
        : null;

      if (activeTab === 'quality') {
        NetworkInterceptor.probeExactAudioQuality(currentRecord);
        bodyEl.innerHTML = renderQualityTab(currentRecord);
      } else if (activeTab === 'artwork') {
        AssetDownloader.prefetchMotionUrls(currentRecord);
        bodyEl.innerHTML = renderArtworkTab(currentRecord);
      } else if (activeTab === 'lyrics') {
        bodyEl.innerHTML = renderLyricsTab(currentRecord);
      } else if (activeTab === 'metadata') {
        bodyEl.innerHTML = renderMetadataTab(currentRecord);
      }

      if (canPreserveScroll) {
        bodyEl.scrollTop = prevBodyScrollTop;
        const nextPreviewTrackKey = isLyricsPreviewOpen
          ? `${currentRecord.id}:${previewSongId || ''}`
          : null;
        if (prevPreviewTrackKey && prevPreviewTrackKey === nextPreviewTrackKey) {
          const nextPreviewEl = shadowRoot.querySelector('.preview-scroll');
          if (nextPreviewEl) {
            nextPreviewEl.scrollTop = prevPreviewScrollTop;
          }
        }
      }
    }

    function isTypingInPanel() {
      const a = shadowRoot && shadowRoot.activeElement;
      return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT');
    }

    function refreshIfLyricsTab() {
      if (isExpanded && activeTab === 'lyrics' && !isTypingInPanel()) {
        renderTabContent({ preserveScroll: true });
      }
    }

    function resetToIdle() {
      currentRecord = null;
      activeRegionCheckToken = ++regionCheckSeq;
      isCheckingRegions = false;
      isLyricsPreviewOpen = false;
      previewSongId = null;
      previewRequestSeq++;
      previewStatusMap.clear();
      if (!shadowRoot) return;
      const dot = shadowRoot.getElementById('statusDot');
      const headerCover = shadowRoot.getElementById('headerCover');
      const headerTitle = shadowRoot.getElementById('headerTitle');
      const headerSub = shadowRoot.getElementById('headerSub');
      if (dot) dot.className = 'status-dot';
      if (headerCover) {
        headerCover.style.display = 'none';
        headerCover.removeAttribute('src');
      }
      if (headerTitle) headerTitle.textContent = 'Browse Apple Music';
      if (headerSub) headerSub.textContent = 'Open an album, playlist, video, or radio episode';
      if (isExpanded) renderTabContent();
    }

    function render(record) {
      const isNewEntity = !currentRecord || currentRecord.id !== record.id;
      const prevTitle = shadowRoot?.getElementById('headerTitle')?.textContent || '';
      currentRecord = record;

      if (isNewEntity) {
        isTracklistOpen = false;
        isLyricsTracklistOpen = false;
        activeRegionCheckToken = ++regionCheckSeq;
        isCheckingRegions = false;
        isLoadingCredits = false;
        syllableDetected = false;
        isInstrumentalScore = false;
        overrideInstrumentalCheck = false;
        probedRecordId = null;
        inFlightProbeRecordId = null;
        inFlightProbeSeq = 0;
        lyricsProbeSeq++;
        activeTrackFilter = 'all';
        qualitySearchQuery = '';
        lyricsSearchQuery = '';
        isLyricsPreviewOpen = false;
        previewSongId = null;
        previewRequestSeq++;
        previewStatusMap.clear();
        lyricsOffsetSec = 0;
        includeRomanization = false;
        selectedRegionTrackId = 'release';
        metaSectionsOpen = {
          details: false,
          credits: false,
          isrcs: false,
          notes: false,
          regions: false,
          links: false,
          health: false
        };
        AssetDownloader.cancelActiveDownload();
        resetActiveDlButton();
        hideDownloadProgress();
      }
      if (!shadowRoot) return;

      const dot = shadowRoot.getElementById('statusDot');
      const pillLabel = shadowRoot.getElementById('pillLabel');
      const headerCover = shadowRoot.getElementById('headerCover');
      const headerTitle = shadowRoot.getElementById('headerTitle');
      const headerSub = shadowRoot.getElementById('headerSub');

      pillLabel.textContent = 'A2iD';
      dot.className = `status-dot ${record.dotTone || 'dot-default'}`;

      if (headerCover) {
        const thumbUrl = record.assets.artworkUrl
          ? AssetDownloader.buildStaticArtUrl(record.assets.artworkUrl, 120, 120, 'jpg')
          : '';
        if (thumbUrl) {
          headerCover.src = thumbUrl;
          headerCover.style.display = 'block';
        } else {
          headerCover.style.display = 'none';
          headerCover.removeAttribute('src');
        }
      }

      headerTitle.textContent = record.title;
      headerSub.textContent = record.artist
        ? `${record.artist} • ${record.displayType}`
        : record.displayType;

      if (isExpanded && (isNewEntity || !isTypingInPanel())) {
        if (isNewEntity || prevTitle !== record.title || activeTab === 'quality') {
          renderTabContent();
        }
      }
    }

    let mountObserver = null;
    function ensureMounted() {
      const mountRoot = document.body || document.documentElement;
      if (!mountRoot) return;
      const existingHost = document.getElementById('am-aio-inspector-host');
      if (!existingHost) {
        shadowRoot = null;
        hostEl = null;
        mount();
      } else if (document.body && existingHost.parentNode !== document.body) {
        document.body.appendChild(existingHost);
      }
    }

    function startMountObserver() {
      const targetRoot = document.body || document.documentElement;
      if (!targetRoot || mountObserver) return;
      mountObserver = new MutationObserver(() => {
        if (!document.getElementById('am-aio-inspector-host')) {
          ensureMounted();
        }
      });
      mountObserver.observe(targetRoot, { childList: true });
    }

    let mkListenerAttached = false;
    function attachMusicKitListener() {
      if (mkListenerAttached) return;
      try {
        const rawMk = pageWindow.MusicKit?.getInstance?.();
        const mk = rawMk?.wrappedJSObject || rawMk;
        if (mk && typeof mk.addEventListener === 'function') {
          mk.addEventListener('mediaItemDidChange', () => {
            if (isExpanded && activeTab === 'quality' && currentRecord && !isTypingInPanel()) {
              renderTabContent();
            }
          });
          mkListenerAttached = true;
        }
      } catch (_) {}
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => {
        ensureMounted();
        startMountObserver();
        attachMusicKitListener();
      }, { once: true });
    } else {
      ensureMounted();
      startMountObserver();
      attachMusicKitListener();
    }
    document.addEventListener('visibilitychange', ensureMounted);
    let mountTries = 0;
    const mountTimer = setInterval(() => {
      ensureMounted();
      startMountObserver();
      if ((document.getElementById('am-aio-inspector-host') && mountObserver) || ++mountTries > 40) clearInterval(mountTimer);
    }, 500);

    // Backup for Firefox: poll the playing song in case the player event can't be hooked.
    let lastNpId = '';
    setInterval(() => {
      if (document.hidden || !isExpanded || activeTab !== 'quality' || !currentRecord || isTypingInPanel()) return;
      const np = getNowPlayingInfo();
      const id = np ? np.id : '';
      if (id !== lastNpId) {
        lastNpId = id;
        renderTabContent();
      }
    }, 2000);

    let mkTries = 0;
    const mkTimer = setInterval(() => {
      attachMusicKitListener();
      if (mkListenerAttached || ++mkTries > 30) clearInterval(mkTimer);
    }, 1000);

    let resizeRaf = 0;
    window.addEventListener('resize', () => {
      cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(clampPillAndPanelViewport);
    }, { passive: true });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', () => {
        cancelAnimationFrame(resizeRaf);
        resizeRaf = requestAnimationFrame(clampPillAndPanelViewport);
      }, { passive: true });
    }

    if (typeof GM_registerMenuCommand === 'function') {
      try {
        GM_registerMenuCommand('Clear A2iD Cache', () => {
          BoundedStore.clearAll();
          resetToIdle();
        });
        GM_registerMenuCommand('Copy A2iD Diagnostics', () => {
          copyTextSafely(Diagnostics.getReport(currentRecord, MetadataParser.getPageStorefront()));
        });
      } catch (_) {}
    }

    return { render, refreshIfLyricsTab, resetToIdle };
  })();

  uiReady = true;
  try {
    const earlyRecord = BoundedStore.getActive();
    if (earlyRecord) ShadowUI.render(earlyRecord);
  } catch (_) {}
})();
