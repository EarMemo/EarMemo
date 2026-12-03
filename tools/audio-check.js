/* EarMemo audio file checker: reads a file's headers in this tab and says
   whether it will play on an iPhone (in EarMemo), and how to fix it if not.
   Files are read with File.slice(); nothing is uploaded, stored or sent.
   The parser is plain functions over a reader { name, size, read(offset, len) },
   so it also runs in Node (module.exports) against real files.
   Verdicts follow EarMemo's import list (Sources/Models/Library.swift
   audioExtensions) and what AVFoundation opened in fixture tests (2026-11-22). */
(function (root) {
  'use strict';

  // ---------- byte helpers ----------
  function ascii(b, o, n) {
    var s = '';
    for (var i = 0; i < n && o + i < b.length; i++) s += String.fromCharCode(b[o + i]);
    return s;
  }
  function u16be(b, o) { return (b[o] << 8) | b[o + 1]; }
  function u24be(b, o) { return (b[o] << 16) | (b[o + 1] << 8) | b[o + 2]; }
  function u32be(b, o) { return ((b[o] << 24) >>> 0) + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]); }
  function u64be(b, o) { return u32be(b, o) * 4294967296 + u32be(b, o + 4); }
  function u16le(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32le(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + ((b[o + 3] << 24) >>> 0); }
  function u64le(b, o) { return u32le(b, o) + u32le(b, o + 4) * 4294967296; }
  function startsWith(b, o, bytes) {
    for (var i = 0; i < bytes.length; i++) if (b[o + i] !== bytes[i]) return false;
    return true;
  }
  function decodeText(bytes, enc) {
    try { return new TextDecoder(enc).decode(bytes).replace(/\u0000+$/g, '').trim(); }
    catch (_) { return ''; }
  }
  // ASF GUIDs are stored with the first three fields little-endian.
  function guid(b, o) {
    function hex(x, n) { return ('00000000' + x.toString(16)).slice(-n); }
    var s = hex(u32le(b, o), 8) + '-' + hex(u16le(b, o + 4), 4) + '-' + hex(u16le(b, o + 6), 4) + '-';
    for (var i = 8; i < 16; i++) { s += hex(b[o + i], 2); if (i === 9) s += '-'; }
    return s.toUpperCase();
  }

  function extOf(name) {
    var m = /\.([A-Za-z0-9]{1,6})$/.exec(name || '');
    return m ? m[1].toLowerCase() : '';
  }

  // ---------- ID3v2 ----------
  function id3Size(b) {
    if (!(b.length >= 10 && ascii(b, 0, 3) === 'ID3')) return 0;
    // A real tag has version 2–4 and 7-bit size bytes; text starting "ID3" does not.
    if (b[3] < 2 || b[3] > 4 || b[4] === 0xff || (b[6] | b[7] | b[8] | b[9]) & 0x80) return 0;
    var size = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
    return 10 + size + ((b[5] & 0x10) ? 10 : 0);
  }
  function id3Text(frame) {
    var enc = frame[0];
    var body = frame.subarray(1);
    if (enc === 0) return decodeText(body, 'latin1');
    if (enc === 1) return decodeText(body, 'utf-16');
    if (enc === 2) return decodeText(body, 'utf-16be');
    return decodeText(body, 'utf-8');
  }
  // A text field that ends at a terminator: one zero byte, or two aligned
  // ones in UTF-16. Returns [text, offset after the terminator].
  function id3Field(b, start, enc) {
    var wide = enc === 1 || enc === 2, i = start;
    if (wide) { while (i + 1 < b.length && (b[i] || b[i + 1])) i += 2; }
    else { while (i < b.length && b[i]) i++; }
    var name = enc === 0 ? 'latin1' : enc === 1 ? 'utf-16' : enc === 2 ? 'utf-16be' : 'utf-8';
    return [decodeText(b.subarray(start, i), name), Math.min(b.length, i + (wide ? 2 : 1))];
  }
  function imageMime(bytes, hint) {
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'image/png';
    if (bytes[0] === 0x47 && bytes[1] === 0x49) return 'image/gif';
    if (ascii(bytes, 8, 4) === 'WEBP') return 'image/webp';
    return hint || 'application/octet-stream';
  }
  // An encoding byte followed by text, as id3Text expects.
  function concat(enc, rest) {
    var out = new Uint8Array(rest.length + 1);
    out[0] = enc; out.set(rest, 1);
    return out;
  }
  function addTag(info, id, value) {
    if (value === undefined || value === null) return;
    value = String(value).replace(/\u0000+$/g, '').replace(/\u0000/g, '; ').trim();
    if (value) info.tags.push({ id: id, value: value });
  }
  function setCover(info, full, bytes, hint) {
    info.cover = true;
    info.coverCount = (info.coverCount || 0) + 1;
    if (full && !info.coverImage && bytes && bytes.length) {
      info.coverImage = { mime: imageMime(bytes, hint), bytes: bytes.slice() };
    }
  }
  // Vorbis comments (FLAC block 4, Ogg comment packet): KEY=value pairs.
  // CHAPTER001=00:00:00.000 / CHAPTER001NAME=… are read as chapters.
  function parseVorbisComments(b, info) {
    if (b.length < 8) return;
    var p = 4 + u32le(b, 0);
    if (p + 4 > b.length) return;
    var n = u32le(b, p); p += 4;
    var marks = {};
    for (var i = 0; i < n && i < 5000 && p + 4 <= b.length; i++) {
      var len = u32le(b, p); p += 4;
      if (p + len > b.length) break;
      var s = decodeText(b.subarray(p, p + len), 'utf-8'); p += len;
      var eq = s.indexOf('=');
      if (eq <= 0) continue;
      var key = s.slice(0, eq).toUpperCase(), val = s.slice(eq + 1);
      var cm = /^CHAPTER(\d+)(NAME)?$/.exec(key);
      if (cm) {
        var slot = marks[cm[1]] = marks[cm[1]] || {};
        if (cm[2]) slot.title = val;
        else {
          var t = /^(\d+):(\d+):(\d+(?:\.\d+)?)$/.exec(val.trim());
          if (t) slot.start = (+t[1]) * 3600 + (+t[2]) * 60 + parseFloat(t[3]);
        }
        continue;
      }
      if (key === 'METADATA_BLOCK_PICTURE') { info.cover = true; info.vorbisPicture = info.vorbisPicture || val; continue; }
      if (key === 'TITLE') info.title = info.title || val;
      if (key === 'ALBUM') info.album = info.album || val;
      addTag(info, key, val);
    }
    var list = Object.keys(marks).map(function (k) { return marks[k]; })
      .filter(function (c) { return typeof c.start === 'number'; })
      .map(function (c) { return { start: c.start, title: c.title || '' }; })
      .sort(function (a, c) { return a.start - c.start; });
    if (list.length && !info.chapters) info.chapters = { source: 'vorbis', list: list };
  }
  function parseFlacPicture(b, info, full) {
    if (b.length < 32) return;
    var ml = u32be(b, 4), p = 8 + ml;
    var mime = decodeText(b.subarray(8, p), 'latin1');
    p += 4 + u32be(b, p); // description
    p += 16;              // width, height, depth, colors
    var dl = u32be(b, p); p += 4;
    setCover(info, full, b.subarray(p, Math.min(b.length, p + dl)), mime);
  }

  function parseId3(tag, info, full) {
    var ver = tag[3];
    var unsync = (tag[5] & 0x80) !== 0;
    var p = 10, end = tag.length;
    if (tag[5] & 0x40 && ver >= 3) { // extended header
      p += ver === 4 ? (((tag[10] & 0x7f) << 21) | ((tag[11] & 0x7f) << 14) | ((tag[12] & 0x7f) << 7) | (tag[13] & 0x7f)) : u32be(tag, 10) + 4;
    }
    var chapters = [];
    function frames(buf, start, stop, sink) {
      var q = start;
      while (q + (ver === 2 ? 6 : 10) <= stop) {
        var id, size, hdr;
        if (ver === 2) { id = ascii(buf, q, 3); size = u24be(buf, q + 3); hdr = 6; }
        else {
          id = ascii(buf, q, 4);
          size = ver === 4 ? (((buf[q + 4] & 0x7f) << 21) | ((buf[q + 5] & 0x7f) << 14) | ((buf[q + 6] & 0x7f) << 7) | (buf[q + 7] & 0x7f)) : u32be(buf, q + 4);
          hdr = 10;
        }
        if (!/^[A-Z0-9]{3,4}$/.test(id) || size <= 0 || q + hdr + size > stop) break;
        sink(id, buf.subarray(q + hdr, q + hdr + size));
        q += hdr + size;
      }
    }
    if (unsync) return; // rare; skip rather than misread
    frames(tag, p, end, function (id, f) {
      if (id === 'TIT2' || id === 'TT2') info.title = info.title || id3Text(f);
      else if (id === 'TALB' || id === 'TAL') info.album = info.album || id3Text(f);
      if (id === 'TXXX' || id === 'TXX') {
        var tx = id3Field(f, 1, f[0]);
        addTag(info, 'TXXX:' + tx[0], id3Text(concat(f[0], f.subarray(tx[1]))));
      } else if (id[0] === 'T') addTag(info, id, id3Text(f));
      else if (id === 'COMM' || id === 'COM' || id === 'USLT' || id === 'ULT') {
        // encoding, 3-letter language, short description, text
        var cd = id3Field(f, 4, f[0]);
        var body = concat(f[0], f.subarray(cd[1]));
        addTag(info, id + (cd[0] ? ':' + cd[0] : ''), id3Text(body));
      } else if (id === 'MVNM' || id === 'MVIN') addTag(info, id, id3Text(f));
      if (id === 'APIC') {
        var am = id3Field(f, 1, 0), ad = id3Field(f, am[1] + 1, f[0]);
        setCover(info, full, f.subarray(ad[1]), am[0].indexOf('/') > 0 ? am[0] : '');
      } else if (id === 'PIC') {
        var pd = id3Field(f, 5, f[0]);
        setCover(info, full, f.subarray(pd[1]), '');
      } else if (id === 'CHAP') {
        var z = f.indexOf(0);
        if (z < 0 || z + 17 > f.length) return;
        var ch = { start: u32be(f, z + 1) / 1000, title: '' };
        frames(f, z + 17, f.length, function (sid, sf) { if (sid === 'TIT2') ch.title = id3Text(sf); });
        chapters.push(ch);
      }
    });
    if (chapters.length) {
      chapters.sort(function (a, c) { return a.start - c.start; });
      info.chapters = { source: 'id3', list: chapters };
    }
  }

  // ---------- MPEG audio (MP3 / MP2) and ADTS AAC ----------
  var MPEG_BITRATES = {
    // [versionKey][layer] -> kbps table (index 0..15)
    1: { 1: [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
         2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
         3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320] },
    2: { 1: [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
         2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
         3: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] }
  };
  var MPEG_RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
  function mpegHeader(b, o) {
    if (o + 4 > b.length || b[o] !== 0xff || (b[o + 1] & 0xe0) !== 0xe0) return null;
    var ver = (b[o + 1] >> 3) & 3, layerBits = (b[o + 1] >> 1) & 3;
    if (ver === 1 || layerBits === 0) return null;
    var layer = 4 - layerBits;
    var bri = b[o + 2] >> 4, sri = (b[o + 2] >> 2) & 3, pad = (b[o + 2] >> 1) & 1;
    if (bri === 0 || bri === 15 || sri === 3) return null;
    var kbps = MPEG_BITRATES[ver === 3 ? 1 : 2][layer][bri];
    var rate = MPEG_RATES[ver][sri];
    var len = layer === 1 ? (Math.floor(12000 * kbps / rate) + pad) * 4
      : Math.floor((layer === 3 && ver !== 3 ? 72000 : 144000) * kbps / rate) + pad;
    var spf = layer === 1 ? 384 : (layer === 3 && ver !== 3 ? 576 : 1152);
    return { ver: ver, layer: layer, kbps: kbps, rate: rate, len: len, spf: spf,
             mono: ((b[o + 3] >> 6) & 3) === 3 };
  }
  // Three frames in a row with the same version, layer and rate: random
  // bytes (or AAC data) rarely pass that, two in a row sometimes do.
  function findMpeg(b) {
    for (var o = 0; o + 4 < b.length; o++) {
      var h = mpegHeader(b, o);
      if (!h || h.len < 24) continue;
      var n = mpegHeader(b, o + h.len), n2 = n && mpegHeader(b, o + h.len + n.len);
      var same = function (x) { return x && x.ver === h.ver && x.layer === h.layer && x.rate === h.rate; };
      if (same(n) && (same(n2) || o + h.len + n.len >= b.length)) { h.offset = o; return h; }
    }
    return null;
  }
  // Average bitrate of the frames found in a buffer: total bytes / total time.
  function sampleKbps(b) {
    var start = findMpeg(b);
    if (!start) return null;
    var o = start.offset, bytes = 0, secs = 0;
    for (var i = 0; i < 400; i++) {
      var h = mpegHeader(b, o);
      if (!h || o + h.len > b.length) break;
      bytes += h.len; secs += h.spf / h.rate; o += h.len;
    }
    return secs ? { bytes: bytes, secs: secs } : null;
  }
  function findAdts(b) {
    for (var o = 0; o + 7 < b.length; o++) {
      var a = adtsHeader(b, o);
      if (!a) continue;
      var n = adtsHeader(b, o + a.len), n2 = n && adtsHeader(b, o + a.len + n.len);
      if (n && n2 && n.rate === a.rate && n2.rate === a.rate) { a.offset = o; return a; }
    }
    return null;
  }
  var ADTS_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
  function adtsHeader(b, o) {
    if (o + 7 > b.length || b[o] !== 0xff || (b[o + 1] & 0xf6) !== 0xf0) return null;
    var sri = (b[o + 2] >> 2) & 0xf;
    if (sri > 12) return null;
    var len = ((b[o + 3] & 3) << 11) | (b[o + 4] << 3) | (b[o + 5] >> 5);
    if (len < 7) return null;
    return { profile: (b[o + 2] >> 6) + 1, rate: ADTS_RATES[sri],
             channels: ((b[o + 2] & 1) << 2) | (b[o + 3] >> 6), len: len };
  }

  // ---------- MP4 / QuickTime ----------
  var CONTAINERS = { moov: 1, trak: 1, mdia: 1, minf: 1, stbl: 1, udta: 1, edts: 1, dinf: 1, ilst: 1, tref: 1 };
  function boxes(b, start, end, cb) {
    var p = start;
    while (p + 8 <= end) {
      var size = u32be(b, p), type = ascii(b, p + 4, 4), hdr = 8;
      if (size === 1) { size = u64be(b, p + 8); hdr = 16; }
      else if (size === 0) size = end - p;
      if (size < hdr || p + size > end) break;
      cb(type, p, p + hdr, p + size);
      p += size;
    }
  }
  function descLen(b, o) { // MPEG-4 descriptor length: up to 4 bytes, 7 bits each
    var len = 0, i = 0;
    for (; i < 4; i++) { var c = b[o + i]; len = (len << 7) | (c & 0x7f); if (!(c & 0x80)) break; }
    return { len: len, size: i + 1 };
  }
  function parseEsds(b, start, end) {
    var p = start + 4; // version/flags
    var out = {};
    while (p + 2 < end) {
      var tag = b[p], d = descLen(b, p + 1), body = p + 1 + d.size;
      if (tag === 0x03) { p = body + 3; if (b[body + 2] & 0x80) p += 2; if (b[body + 2] & 0x40) p += 1 + b[p]; if (b[body + 2] & 0x20) p += 2; continue; }
      if (tag === 0x04) { out.oti = b[body]; p = body + 13; continue; }
      if (tag === 0x05) { var aot = b[body] >> 3; if (aot === 31) aot = 32 + (((b[body] & 7) << 3) | (b[body + 1] >> 5)); out.aot = aot; break; }
      p = body + d.len;
    }
    return out;
  }
  // iTunes-style item list values: data boxes are type(4) locale(4) payload.
  var MP4_INT_ITEMS = { tmpo: 1, cpil: 1, pgap: 1, stik: 1, rtng: 1, hdvd: 1, shwm: 1, '©mvi': 1, '©mvc': 1, akID: 1, sfID: 1, cnID: 1, plID: 1, geID: 1, atID: 1 };
  function ilstItem(b, info, full, type, body, stop, keyName) {
    // ffmpeg's use_metadata_tags and Apple's own tools may name items through
    // a 'keys' box (QuickTime metadata): the item type is then an index.
    var id = keyName ? 'key:' + keyName : type, mean = '', name = '';
    boxes(b, body, stop, function (dt, dat, dbody, dstop) {
      if (dt === 'mean') { mean = decodeText(b.subarray(dbody + 4, dstop), 'utf-8'); return; }
      if (dt === 'name') { name = decodeText(b.subarray(dbody + 4, dstop), 'utf-8'); return; }
      if (dt !== 'data' || dbody + 8 > dstop) return;
      if (type === '----') id = '----:' + (mean === 'com.apple.iTunes' ? '' : mean + ':') + name;
      var kind = u32be(b, dbody) & 0xffffff, v = b.subarray(dbody + 8, dstop);
      var isCover = type === 'covr' || keyName === 'com.apple.quicktime.artwork';
      if (isCover || kind === 13 || kind === 14 || kind === 27) {
        if (isCover) setCover(info, full, v, kind === 14 ? 'image/png' : kind === 13 ? 'image/jpeg' : '');
        return;
      }
      if (type === 'trkn' || type === 'disk') {
        if (v.length >= 6) addTag(info, id, u16be(v, 2) + (u16be(v, 4) ? '/' + u16be(v, 4) : ''));
        return;
      }
      if (type === 'gnre' && v.length >= 2) { addTag(info, id, u16be(v, 0)); return; }
      if (kind === 1) {
        var s = decodeText(v, 'utf-8');
        if (type === '©nam' || keyName === 'title' || keyName === 'com.apple.quicktime.title') info.title = info.title || s;
        else if (type === '©alb' || keyName === 'album' || keyName === 'com.apple.quicktime.album') info.album = info.album || s;
        addTag(info, id, s);
      } else if (kind === 2) addTag(info, id, decodeText(v, 'utf-16be'));
      else if (kind === 21 || kind === 22 || MP4_INT_ITEMS[type]) {
        var n = 0;
        for (var i = 0; i < v.length && i < 8; i++) n = n * 256 + v[i];
        if (kind === 21 && v.length && v.length <= 4 && v[0] & 0x80) n -= Math.pow(2, 8 * v.length);
        addTag(info, id, n);
      }
    });
  }
  function parseMoov(b, info, trackList, full) {
    var nero = null, keys = null;
    function walk(start, end, ctx, parent) {
      boxes(b, start, end, function (type, at, body, stop) {
        if (parent === 'ilst') {
          var idx = u32be(b, at + 4);
          ilstItem(b, info, full, type, body, stop, keys && keys[idx]);
        } else if (type === 'keys') {
          keys = {};
          var kn = u32be(b, body + 4), kp = body + 8;
          for (var ki = 1; ki <= kn && kp + 8 <= stop; ki++) {
            var ks = u32be(b, kp);
            if (ks < 8) break;
            keys[ki] = decodeText(b.subarray(kp + 8, Math.min(stop, kp + ks)), 'utf-8');
            kp += ks;
          }
        } else if (type === 'trak') {
          var t = { refs: [] };
          trackList.push(t);
          walk(body, stop, t);
        } else if (type === 'meta') {
          walk(ascii(b, body + 4, 4) === 'hdlr' ? body : body + 4, stop, ctx);
        } else if (CONTAINERS[type]) {
          walk(body, stop, ctx, type);
        } else if (type === 'mvhd') {
          var v = b[body];
          var ts = v === 1 ? u32be(b, body + 20) : u32be(b, body + 12);
          var du = v === 1 ? u64be(b, body + 24) : u32be(b, body + 16);
          if (ts) info.duration = du / ts;
        } else if (type === 'tkhd' && ctx) {
          ctx.id = b[body] === 1 ? u32be(b, body + 20) : u32be(b, body + 12);
        } else if (type === 'chap' && ctx) {
          for (var q = body; q + 4 <= stop; q += 4) ctx.refs.push(u32be(b, q));
        } else if (type === 'hdlr' && ctx && !ctx.handler) {
          ctx.handler = ascii(b, body + 8, 4);
        } else if (type === 'mdhd' && ctx) {
          var mv = b[body];
          ctx.timescale = mv === 1 ? u32be(b, body + 20) : u32be(b, body + 12);
        } else if (type === 'stsd' && ctx) {
          var e = body + 8;
          ctx.format = ascii(b, e + 4, 4);
          ctx.channels = u16be(b, e + 24);
          ctx.rate = u32be(b, e + 32) >>> 16;
          var eEnd = Math.min(stop, e + u32be(b, e));
          for (var k = e + 36; k + 8 < eEnd; k++) {
            if (ascii(b, k, 4) === 'esds') { var es = parseEsds(b, k + 4, eEnd); ctx.oti = es.oti; ctx.aot = es.aot; break; }
          }
        } else if (type === 'stts' && ctx) {
          ctx.stts = []; var n = u32be(b, body + 4);
          for (var i = 0; i < n && i < 100000; i++) ctx.stts.push([u32be(b, body + 8 + i * 8), u32be(b, body + 12 + i * 8)]);
        } else if (type === 'stsz' && ctx) {
          var fixed = u32be(b, body + 4), cnt = u32be(b, body + 8);
          ctx.sampleCount = cnt;
          if (ctx.handler === 'text' || ctx.handler === 'sbtl') {
            ctx.sizes = [];
            for (var j = 0; j < cnt && j < 2000; j++) ctx.sizes.push(fixed || u32be(b, body + 12 + j * 4));
          }
        } else if (type === 'stsc' && ctx) {
          ctx.stsc = []; var m = u32be(b, body + 4);
          for (var s = 0; s < m && s < 100000; s++) ctx.stsc.push([u32be(b, body + 8 + s * 12), u32be(b, body + 12 + s * 12)]);
        } else if ((type === 'stco' || type === 'co64') && ctx && (ctx.handler === 'text' || ctx.handler === 'sbtl')) {
          ctx.chunks = []; var c = u32be(b, body + 4);
          for (var w = 0; w < c && w < 2000; w++) ctx.chunks.push(type === 'stco' ? u32be(b, body + 8 + w * 4) : u64be(b, body + 8 + w * 8));
        } else if (type === 'chpl') {
          var cv = b[body], cp = body + 4 + (cv ? 4 : 0), cn = b[cp]; cp++;
          nero = [];
          for (var x = 0; x < cn && cp + 9 <= stop; x++) {
            var st = u64be(b, cp) / 1e7, tl = b[cp + 8];
            nero.push({ start: st, title: decodeText(b.subarray(cp + 9, cp + 9 + tl), 'utf-8') });
            cp += 9 + tl;
          }
        }
      });
    }
    walk(0, b.length, null);
    return nero;
  }
  function mp4Codec(t) {
    var f = t.format;
    if (f === 'mp4a') {
      if (t.oti === 0x6b || t.oti === 0x69) return 'mp3';
      if (t.oti === 0x40 || (t.oti >= 0x66 && t.oti <= 0x68) || t.oti === undefined) {
        if (t.aot === 5) return 'he-aac';
        if (t.aot === 29) return 'he-aac-v2';
        if (t.aot === 42) return 'xhe-aac';
        return 'aac';
      }
      return 'mp4a-other';
    }
    var map = { alac: 'alac', 'ac-3': 'ac3', 'ec-3': 'eac3', Opus: 'opus', fLaC: 'flac', '.mp3': 'mp3',
                samr: 'amr', sawb: 'amr-wb', lpcm: 'pcm', sowt: 'pcm', twos: 'pcm', in24: 'pcm', fl32: 'float',
                ima4: 'ima-adpcm', ulaw: 'ulaw', alaw: 'alaw', drms: 'drm-fairplay', enca: 'drm-encrypted',
                aavd: 'drm-audible' };
    return map[f] || ('mp4:' + f);
  }
  async function readQtChapters(reader, track) {
    if (!track.sizes || !track.chunks || !track.stsc || !track.stts) return null;
    var offsets = [], si = 0;
    for (var c = 0; c < track.chunks.length && si < track.sizes.length; c++) {
      var per = 1;
      for (var k = 0; k < track.stsc.length; k++) if (track.stsc[k][0] <= c + 1) per = track.stsc[k][1];
      var off = track.chunks[c];
      for (var s = 0; s < per && si < track.sizes.length; s++) { offsets.push(off); off += track.sizes[si++]; }
    }
    var times = [], t = 0;
    track.stts.forEach(function (e) { for (var i = 0; i < e[0]; i++) { times.push(t); t += e[1]; } });
    var list = [];
    for (var n = 0; n < offsets.length && n < 500; n++) {
      var size = track.sizes[n], title = '';
      if (size >= 2 && size < 4096) {
        var d = await reader.read(offsets[n], size);
        var len = u16be(d, 0);
        var tb = d.subarray(2, 2 + len);
        title = (tb[0] === 0xfe && tb[1] === 0xff) ? decodeText(tb, 'utf-16be') : decodeText(tb, 'utf-8');
      }
      list.push({ start: (times[n] || 0) / (track.timescale || 1), title: title });
    }
    return list;
  }

  // ID3v1: a fixed 128-byte block at the very end, used by old MP3s only.
  function readId3v1(t, info) {
    if (ascii(t, 0, 3) !== 'TAG') return;
    var f = function (o, n) { return decodeText(t.subarray(o, o + n), 'latin1').replace(/\u0000.*$/, '').trim(); };
    var title = f(3, 30);
    info.title = info.title || title;
    addTag(info, 'v1:title', title); addTag(info, 'v1:artist', f(33, 30)); addTag(info, 'v1:album', f(63, 30));
    addTag(info, 'v1:year', f(93, 4)); addTag(info, 'v1:comment', f(97, t[125] === 0 && t[126] ? 28 : 30));
    if (t[125] === 0 && t[126]) addTag(info, 'v1:track', t[126]);
  }
  // Ogg: the comment header is the second packet; it may span pages (a cover
  // picture inside makes it large), so join page segments until it ends.
  async function readOggComments(reader, info, full) {
    var pos = 0, packet = 0, parts = [], total = 0;
    for (var page = 0; page < 400 && pos + 27 <= reader.size && total < 16 * 1048576; page++) {
      var h = await reader.read(pos, 27 + 255);
      if (ascii(h, 0, 4) !== 'OggS') return;
      var segs = h[26], lacing = h.subarray(27, 27 + segs), at = pos + 27 + segs;
      for (var i = 0; i < segs; i++) {
        var l = lacing[i];
        if (packet === 1 && l) { parts.push([at, l]); total += l; }
        at += l;
        if (l < 255) { if (packet === 1) return finishOggComments(reader, info, parts, total, full); packet++; }
      }
      pos = at;
    }
  }
  async function finishOggComments(reader, info, parts, total, full) {
    var buf = new Uint8Array(total), o = 0;
    for (var i = 0; i < parts.length; i++) { buf.set(await reader.read(parts[i][0], parts[i][1]), o); o += parts[i][1]; }
    var skip = ascii(buf, 0, 8) === 'OpusTags' ? 8 : ascii(buf, 1, 6) === 'vorbis' ? 7 : -1;
    if (skip < 0) return;
    parseVorbisComments(buf.subarray(skip), info);
    var pic = info.vorbisPicture;
    delete info.vorbisPicture;
    if (full && pic) {
      try { parseFlacPicture(Uint8Array.from(atob(pic.trim()), function (c) { return c.charCodeAt(0); }), info, true); } catch (_) {}
    }
  }

  // ---------- main inspection ----------
  // opts.full: also keep the embedded cover image's bytes (the metadata
  // viewer shows and exports it; the checker only needs to know it exists).
  async function inspect(reader, opts) {
    var full = !!(opts && opts.full);
    var info = { name: reader.name, size: reader.size, ext: extOf(reader.name), notes: [], tags: [] };
    var size = reader.size;
    if (!size) { info.container = 'empty'; return info; }
    var head = await reader.read(0, Math.min(size, 65536));

    // ID3v2 may sit in front of MP3, AAC (ADTS) and even FLAC data.
    var audioStart = 0;
    var tagLen = id3Size(head);
    if (tagLen >= size) {
      // The tag claims to be bigger than the file: players cannot find the
      // audio behind it (AVFoundation and ffmpeg both refuse such files).
      info.container = 'mp3'; info.codec = 'bad-id3';
      return info;
    }
    if (tagLen) {
      var tag = tagLen <= head.length ? head.subarray(0, tagLen) : await reader.read(0, Math.min(tagLen, 64 * 1048576));
      parseId3(tag, info, full);
      audioStart = tagLen;
      head = await reader.read(audioStart, Math.min(size - audioStart, 65536));
    }
    var b = head;

    if (ascii(b, 0, 4) === 'fLaC') {
      info.container = 'flac'; info.codec = 'flac';
      var p = audioStart + 4;
      for (var guard = 0; guard < 64 && p + 4 <= size; guard++) {
        var bh = await reader.read(p, 4), last = bh[0] & 0x80, type = bh[0] & 0x7f, len = u24be(bh, 1);
        if (type === 0) {
          var si = await reader.read(p + 4, 18);
          info.rate = (si[10] << 12) | (si[11] << 4) | (si[12] >> 4);
          info.channels = ((si[12] >> 1) & 7) + 1;
          var total = (si[13] & 0x0f) * 4294967296 + u32be(si, 14);
          if (info.rate && total) info.duration = total / info.rate;
        } else if (type === 4 && len < 16 * 1048576) {
          parseVorbisComments(await reader.read(p + 4, len), info);
          delete info.vorbisPicture;
        } else if (type === 6) {
          if (full && len < 32 * 1048576) parseFlacPicture(await reader.read(p + 4, len), info, full);
          else info.cover = true;
        }
        p += 4 + len;
        if (last) break;
      }
      return info;
    }
    if (ascii(b, 0, 4) === 'OggS') {
      info.container = 'ogg';
      var pay = 27 + b[26];
      if (ascii(b, pay, 7) === '\u0001vorbis') { info.codec = 'vorbis'; info.channels = b[pay + 11]; info.rate = u32le(b, pay + 12); }
      else if (ascii(b, pay, 8) === 'OpusHead') { info.codec = 'opus'; info.channels = b[pay + 9]; info.rate = 48000; info.preskip = u16le(b, pay + 10); }
      else if (ascii(b, pay, 5) === '\u007fFLAC') { info.codec = 'flac'; }
      else if (ascii(b, pay, 8) === 'Speex   ') { info.codec = 'speex'; }
      else info.codec = 'ogg-other';
      await readOggComments(reader, info, full);
      var tailLen = Math.min(size, 65536), tail = await reader.read(size - tailLen, tailLen);
      for (var q = tail.length - 14; q >= 0; q--) {
        if (tail[q] === 0x4f && ascii(tail, q, 4) === 'OggS') {
          var gran = u64le(tail, q + 6), r = info.codec === 'opus' ? 48000 : info.rate;
          if (r && gran > 0 && gran < 1e15) info.duration = (gran - (info.preskip || 0)) / r;
          break;
        }
      }
      return info;
    }
    if ((ascii(b, 0, 4) === 'RIFF' || ascii(b, 0, 4) === 'RF64') && ascii(b, 8, 4) === 'WAVE') {
      info.container = 'wav';
      var wp = 12, dataSize = 0, byteRate = 0, ds64 = 0, factSamples = 0;
      for (var g = 0; g < 64 && wp + 8 <= size; g++) {
        var ch = await reader.read(wp, 8), id = ascii(ch, 0, 4), cs = u32le(ch, 4);
        if (id === 'ds64') { var d64 = await reader.read(wp + 8, 28); ds64 = u64le(d64, 8); }
        // Compressed WAV (ADPCM, μ-law…) states its length in samples here.
        if (id === 'fact' && cs >= 4) factSamples = u32le(await reader.read(wp + 8, 4), 0);
        if (id === 'fmt ') {
          var fm = await reader.read(wp + 8, Math.min(cs, 40));
          var tagId = u16le(fm, 0);
          if (tagId === 0xfffe && fm.length >= 26) tagId = u16le(fm, 24);
          info.channels = u16le(fm, 2); info.rate = u32le(fm, 4); byteRate = u32le(fm, 8); info.bits = u16le(fm, 14);
          info.codec = { 1: 'pcm', 3: 'float', 6: 'alaw', 7: 'ulaw', 2: 'ms-adpcm', 0x11: 'ima-adpcm', 0x55: 'mp3',
                         0x50: 'mp2', 0xff: 'aac', 0x1610: 'aac', 0x161: 'wma', 0x162: 'wma-pro', 0x31: 'gsm' }[tagId] || ('wav:0x' + tagId.toString(16));
        }
        if (id === 'data') { dataSize = (cs === 0xffffffff && ds64) ? ds64 : cs; break; }
        wp += 8 + cs + (cs & 1);
      }
      if (factSamples && info.rate && !/^(pcm|float)$/.test(info.codec)) info.duration = factSamples / info.rate;
      else if (byteRate && dataSize) info.duration = Math.min(dataSize, size - wp - 8) / byteRate;
      return info;
    }
    if (ascii(b, 0, 4) === 'FORM' && (ascii(b, 8, 4) === 'AIFF' || ascii(b, 8, 4) === 'AIFC')) {
      info.container = 'aiff'; info.codec = 'pcm';
      var ap = 12;
      for (var ga = 0; ga < 64 && ap + 8 <= size; ga++) {
        var ah = await reader.read(ap, 8), aid = ascii(ah, 0, 4), asz = u32be(ah, 4);
        if (aid === 'COMM') {
          var cm = await reader.read(ap + 8, Math.min(asz, 26));
          info.channels = u16be(cm, 0); info.bits = u16be(cm, 6);
          var frames = u32be(cm, 2), ex = u16be(cm, 8) & 0x7fff, mant = u32be(cm, 10) * 4294967296 + u32be(cm, 14);
          info.rate = Math.round(mant * Math.pow(2, ex - 16383 - 63));
          if (ascii(b, 8, 4) === 'AIFC' && cm.length >= 22) {
            var ct = ascii(cm, 18, 4);
            info.codec = { NONE: 'pcm', sowt: 'pcm', twos: 'pcm', fl32: 'float', FL32: 'float', ima4: 'ima-adpcm', ulaw: 'ulaw', alaw: 'alaw' }[ct] || ('aifc:' + ct);
          }
          if (info.rate) info.duration = frames / info.rate;
          break;
        }
        ap += 8 + asz + (asz & 1);
      }
      return info;
    }
    if (ascii(b, 0, 4) === 'caff') {
      info.container = 'caf';
      var cp = 8, dataBytes = 0, bpp = 0;
      for (var gc = 0; gc < 64 && cp + 12 <= size; gc++) {
        var hh = await reader.read(cp, 12), cid = ascii(hh, 0, 4), csz = u64be(hh, 4);
        if (cid === 'desc') {
          var de = await reader.read(cp + 12, 32);
          var dv = new DataView(de.buffer, de.byteOffset, 32);
          info.rate = Math.round(dv.getFloat64(0));
          var fid = ascii(de, 8, 4);
          bpp = u32be(de, 16); info.channels = u32be(de, 24); info.bits = u32be(de, 28) || undefined;
          info.codec = { lpcm: 'pcm', 'aac ': 'aac', aach: 'he-aac', aacp: 'he-aac-v2', alac: 'alac', opus: 'opus', '.mp3': 'mp3',
                         ima4: 'ima-adpcm', ulaw: 'ulaw', alaw: 'alaw', 'ac-3': 'ac3', flac: 'flac' }[fid] || ('caf:' + fid);
        } else if (cid === 'pakt') {
          var pk = await reader.read(cp + 12, 24);
          var valid = u64be(pk, 8);
          if (info.rate && valid) info.duration = valid / info.rate;
        } else if (cid === 'data') {
          dataBytes = (csz > size || csz === 0xffffffffffffffff) ? size - cp - 12 : csz;
          if (csz > size) break; // size -1: data runs to the end of the file
        }
        if (csz > size) break;
        cp += 12 + csz;
      }
      if (!info.duration && info.codec === 'pcm' && bpp && info.rate) info.duration = (dataBytes - 4) / bpp / info.rate;
      return info;
    }
    var at4 = ascii(b, 4, 4);
    if (at4 === 'ftyp' || at4 === 'moov' || at4 === 'mdat' || at4 === 'wide' || at4 === 'free' || at4 === 'skip') {
      info.container = 'mp4';
      if (at4 === 'ftyp') { info.brand = ascii(b, 8, 4); }
      // Walk the top level with small reads so a moov after a 1 GB mdat is found.
      var mp = 0, moovAt = -1, moovSize = 0;
      for (var gm = 0; gm < 200 && mp + 8 <= size; gm++) {
        var bx = await reader.read(mp, 16), bsz = u32be(bx, 0), bt = ascii(bx, 4, 4);
        if (bsz === 1) bsz = u64be(bx, 8); else if (bsz === 0) bsz = size - mp;
        if (bsz < 8) break;
        if (bt === 'moov') { moovAt = mp; moovSize = bsz; break; }
        if (bt === 'moof') info.fragmented = true;
        mp += bsz;
      }
      if (moovAt < 0) { info.codec = 'unknown'; info.notes.push('no-moov'); return info; }
      var moov = await reader.read(moovAt, Math.min(moovSize, 200 * 1048576));
      var tracks = [];
      var nero = parseMoov(moov, info, tracks, full);
      // parseMoov saw offsets relative to the moov buffer; chunk offsets are absolute already.
      var audio = tracks.filter(function (t) { return t.handler === 'soun'; });
      info.hasVideo = tracks.some(function (t) { return t.handler === 'vide' && t.format !== 'jpeg' && t.format !== 'png ' && t.sampleCount > 1; });
      if (tracks.some(function (t) { return t.handler === 'vide' && (t.format === 'jpeg' || t.format === 'png ' || t.sampleCount === 1); })) info.cover = true;
      info.audioTracks = audio.length;
      if (audio.length) {
        var a = audio[0];
        info.codec = mp4Codec(a); info.channels = a.channels; info.rate = a.rate;
        var refIds = [];
        audio.forEach(function (t) { refIds = refIds.concat(t.refs); });
        var chapTrack = tracks.filter(function (t) { return refIds.indexOf(t.id) >= 0 && (t.handler === 'text' || t.handler === 'sbtl'); })[0];
        if (chapTrack) {
          var list = await readQtChapters(reader, chapTrack);
          if (list && list.length) info.chapters = { source: 'qt', list: list };
        }
      } else {
        info.codec = tracks.length ? 'no-audio' : 'unknown';
      }
      if (!info.chapters && nero && nero.length) info.chapters = { source: 'nero', list: nero };
      if (info.brand === 'aax ' || info.brand === 'aaxc') info.codec = 'drm-audible';
      return info;
    }
    if (startsWith(b, 0, [0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11])) {
      info.container = 'asf'; info.codec = 'wma';
      var hsize = Math.min(u64le(b, 16), size, 1048576);
      var hdr = hsize <= b.length ? b : await reader.read(0, hsize);
      var hp = 30;
      for (var ga2 = 0; ga2 < 200 && hp + 24 <= hdr.length; ga2++) {
        var gid = guid(hdr, hp), osz = u64le(hdr, hp + 16);
        if (osz < 24) break;
        if (gid === '8CABDCA1-A947-11CF-8EE4-00C00C205365') {
          var play = u64le(hdr, hp + 64), pre = u64le(hdr, hp + 80);
          info.duration = play / 1e7 - pre / 1000;
        } else if (gid === 'B7DC0791-A9B7-11CF-8EE6-00C00C205365') {
          var st = guid(hdr, hp + 24);
          if (st === 'BC19EFC0-5B4D-11CF-A8FD-00805F5C442B') info.hasVideo = true;
          if (st === 'F8699E40-5B4D-11CF-A8FD-00805F5C442B') {
            var tid = u16le(hdr, hp + 78);
            info.codec = { 0x160: 'wma', 0x161: 'wma', 0x162: 'wma-pro', 0x163: 'wma-lossless', 0x0a: 'wma-voice', 0x55: 'mp3' }[tid] || 'wma';
            info.channels = u16le(hdr, hp + 80); info.rate = u32le(hdr, hp + 82);
          }
        } else if (gid === '2211B3FB-BD23-11D2-B4B7-00A0C955FC6E' || gid === '298AE614-2622-4C17-B935-DAE07EE9289C') {
          info.drm = 'wmdrm';
        }
        hp += osz;
      }
      if (info.drm) info.codec = 'drm-wma';
      return info;
    }
    if (ascii(b, 0, 9) === '#!AMR-WB\n') { info.container = 'amr'; info.codec = 'amr-wb'; return info; }
    if (ascii(b, 0, 6) === '#!AMR\n') { info.container = 'amr'; info.codec = 'amr'; return info; }
    if (startsWith(b, 0, [0x1a, 0x45, 0xdf, 0xa3])) {
      info.container = ascii(b, 0, 64).indexOf('webm') >= 0 ? 'webm' : 'matroska'; info.codec = 'unknown'; return info;
    }
    if (startsWith(b, 4, [0x57, 0x90, 0x75, 0x36])) { info.container = 'aa'; info.codec = 'drm-audible'; return info; }
    if (ascii(b, 0, 4) === 'PK\u0003\u0004') return inspectZip(reader, info, b);
    var sig4 = ascii(b, 0, 4);
    var simple = { 'MAC ': ['ape', 'ape'], wvpk: ['wavpack', 'wavpack'], 'DSD ': ['dsf', 'dsd'], FRM8: ['dff', 'dsd'],
                   MThd: ['midi', 'midi'], '.RMF': ['realmedia', 'real'], TTA1: ['tta', 'tta'], MPCK: ['musepack', 'musepack'] };
    if (simple[sig4]) { info.container = simple[sig4][0]; info.codec = simple[sig4][1]; return info; }
    if (ascii(b, 0, 4) === '.raý') { info.container = 'realmedia'; info.codec = 'real'; return info; }
    if (/^(#EXTM3U|\[playlist\]|<\?xml)/i.test(ascii(b, 0, 16)) || /^(m3u8?|pls|cue|xspf)$/.test(info.ext)) {
      info.container = 'playlist'; info.codec = 'none'; return info;
    }

    // Raw AAC first: its sync word looks like MPEG audio to a loose scan.
    var ad = findAdts(b.subarray(0, Math.min(b.length, 8192)));
    var mpeg = ad ? null : findMpeg(b);
    if (!ad && !mpeg && size > b.length) {
      // Junk in front of the first frame (players skip it): look further in.
      var deeper = await reader.read(audioStart, Math.min(size - audioStart, 1048576));
      mpeg = findMpeg(deeper);
      if (mpeg) b = deeper;
    }
    if (mpeg) {
      info.container = mpeg.layer === 3 ? 'mp3' : 'mp' + mpeg.layer;
      info.codec = mpeg.layer === 3 ? 'mp3' : 'mp' + mpeg.layer;
      info.rate = mpeg.rate; info.channels = mpeg.mono ? 1 : 2;
      var side = mpeg.ver === 3 ? (mpeg.mono ? 17 : 32) : (mpeg.mono ? 9 : 17);
      var x = mpeg.offset + 4 + side, frames = 0, tagName = ascii(b, x, 4);
      if (tagName === 'Xing' || tagName === 'Info') { if (u32be(b, x + 4) & 1) frames = u32be(b, x + 8); info.vbr = tagName === 'Xing'; }
      else if (ascii(b, mpeg.offset + 36, 4) === 'VBRI') { frames = u32be(b, mpeg.offset + 36 + 14); info.vbr = true; }
      if (frames) info.duration = frames * mpeg.spf / mpeg.rate;
      else {
        // No frame count: estimate from the bitrate at several points, so a
        // VBR file without a Xing header is not judged by its first frame.
        var tailTag = await reader.read(size - 128, 128);
        var audioBytes = size - audioStart - mpeg.offset - (ascii(tailTag, 0, 3) === 'TAG' ? 128 : 0);
        var tb = 0, ts = 0, s0 = sampleKbps(b);
        if (s0) { tb += s0.bytes; ts += s0.secs; }
        for (var k = 1; k <= 8 && audioBytes > 2 * 1048576; k++) {
          var at = audioStart + Math.floor(audioBytes * k / 9);
          var s = sampleKbps(await reader.read(at, 65536));
          if (s) { tb += s.bytes; ts += s.secs; }
        }
        var kbps = ts ? tb * 8 / ts / 1000 : mpeg.kbps;
        info.duration = audioBytes * 8 / (kbps * 1000); info.durationApprox = true;
        info.bitrate = Math.round(kbps);
      }
      if (!info.tags.length && size > 128) readId3v1(await reader.read(size - 128, 128), info);
      return info;
    }
    if (ad) {
      info.container = 'adts'; info.codec = 'aac'; info.rate = ad.rate; info.channels = ad.channels;
      var fp = ad.offset, fn = 0, fbytes = 0;
      while (fn < 400) { var fh = adtsHeader(b, fp); if (!fh) break; fbytes += fh.len; fn++; fp += fh.len; }
      if (fn > 5) { info.duration = (size - audioStart) / (fbytes / fn) * 1024 / ad.rate; info.durationApprox = true; }
      return info;
    }
    if (u16be(b, 0) === 0x0b77) { info.container = 'ac3'; info.codec = 'ac3'; return info; }
    if (u32be(b, 0) === 0x7ffe8001) { info.container = 'dts'; info.codec = 'dts'; return info; }
    info.container = 'unknown'; info.codec = 'unknown';
    return info;
  }

  async function inspectZip(reader, info, head) {
    info.container = 'zip';
    if (ascii(head, 30, 8) === 'mimetype' && ascii(head, 38, 20) === 'application/epub+zip') info.container = 'epub';
    var size = reader.size, tl = Math.min(size, 65557), tail = await reader.read(size - tl, tl);
    var audioExts = /\.(mp3|m4a|m4b|aac|flac|wav|ogg|opus|wma|aiff?|caf|mp4)$/i;
    var entries = 0, audio = 0, folders = {};
    for (var p = tail.length - 22; p >= 0; p--) {
      if (u32le(tail, p) === 0x06054b50) {
        var cdSize = u32le(tail, p + 12), cdOff = u32le(tail, p + 16);
        if (cdOff + cdSize > size || cdSize > 32 * 1048576) break;
        var cd = await reader.read(cdOff, cdSize), q = 0;
        while (q + 46 <= cd.length && u32le(cd, q) === 0x02014b50 && entries < 20000) {
          var nl = u16le(cd, q + 28), xl = u16le(cd, q + 30), cl = u16le(cd, q + 32);
          var nm = decodeText(cd.subarray(q + 46, q + 46 + nl), 'utf-8');
          entries++;
          if (audioExts.test(nm) && nm.indexOf('__MACOSX') !== 0) { audio++; folders[nm.replace(/[^/]*$/, '')] = 1; }
          q += 46 + nl + xl + cl;
        }
        break;
      }
    }
    info.codec = 'none';
    info.zip = { entries: entries, audio: audio, folders: Object.keys(folders).length };
    return info;
  }

  // ---------- verdict ----------
  // Extensions EarMemo imports (Sources/Models/Library.swift audioExtensions).
  var EARMEMO_EXT = ['mp3', 'm4a', 'wav', 'aac', 'aif', 'aiff', 'caf', 'flac', 'mp4', 'm4b', 'm4v', 'mov'];
  // Which extensions describe which container.
  var EXT_CONTAINER = { mp3: 'mp3', m4a: 'mp4', m4b: 'mp4', mp4: 'mp4', m4v: 'mp4', mov: 'mp4', wav: 'wav',
                        aif: 'aiff', aiff: 'aiff', caf: 'caf', flac: 'flac', aac: 'adts' };
  // Codecs the iOS audio engine decodes, by how sure we are. "yes": tested
  // with AVFoundation on fixture files; "likely": AVFoundation plays them,
  // but they are uncommon enough that we say so.
  var CODEC_OK = { mp3: 'yes', aac: 'yes', 'he-aac': 'yes', 'he-aac-v2': 'yes', alac: 'yes', flac: 'yes', pcm: 'yes',
                   float: 'yes', ac3: 'likely', eac3: 'likely', ulaw: 'likely', alaw: 'likely', 'ima-adpcm': 'likely',
                   'xhe-aac': 'likely', opus: 'likely', mp2: 'likely' };
  var NICE = {
    mp3: 'MP3', aac: 'AAC', 'he-aac': 'HE-AAC', 'he-aac-v2': 'HE-AAC v2', 'xhe-aac': 'xHE-AAC', alac: 'Apple Lossless (ALAC)',
    flac: 'FLAC', pcm: 'PCM (uncompressed)', float: '32-bit float PCM', ac3: 'Dolby Digital (AC-3)', eac3: 'Dolby Digital Plus (E-AC-3)',
    ulaw: 'μ-law', alaw: 'A-law', 'ima-adpcm': 'IMA ADPCM', 'ms-adpcm': 'Microsoft ADPCM', opus: 'Opus', vorbis: 'Vorbis',
    speex: 'Speex', wma: 'Windows Media Audio', 'wma-pro': 'WMA Pro', 'wma-lossless': 'WMA Lossless', 'wma-voice': 'WMA Voice',
    amr: 'AMR-NB', 'amr-wb': 'AMR-WB', ape: "Monkey's Audio (APE)", wavpack: 'WavPack', dsd: 'DSD', midi: 'MIDI', real: 'RealAudio',
    tta: 'True Audio (TTA)', musepack: 'Musepack', mp2: 'MPEG Layer II (MP2)', mp1: 'MPEG Layer I', dts: 'DTS', gsm: 'GSM',
    'drm-audible': 'Audible (DRM-protected)', 'drm-fairplay': 'Apple FairPlay (DRM-protected)', 'drm-encrypted': 'Encrypted',
    'drm-wma': 'Windows Media DRM', 'bad-id3': 'Unreadable (damaged ID3 tag)', 'no-audio': 'No audio track', none: '—', unknown: 'Not recognized'
  };
  var CONTAINER_NICE = {
    mp3: 'MP3', mp4: 'MPEG-4 / QuickTime', wav: 'WAV', aiff: 'AIFF', caf: 'Core Audio (CAF)', flac: 'FLAC', ogg: 'Ogg',
    adts: 'Raw AAC (ADTS)', asf: 'Windows Media (ASF)', amr: 'AMR', webm: 'WebM', matroska: 'Matroska (MKA/MKV)',
    aa: 'Audible .aa', zip: 'ZIP archive', epub: 'EPUB e-book', playlist: 'Playlist', ape: "Monkey's Audio", wavpack: 'WavPack',
    dsf: 'DSD (DSF)', dff: 'DSD (DFF)', midi: 'MIDI', realmedia: 'RealMedia', tta: 'TTA', musepack: 'Musepack', mp2: 'MPEG audio',
    mp1: 'MPEG audio', ac3: 'Raw AC-3', dts: 'Raw DTS', empty: 'Empty file', unknown: 'Not recognized'
  };

  function suggestedExt(info) {
    if (info.container === 'mp4') return info.chapters || /^m4b$/.test(info.ext) ? 'm4b' : (info.hasVideo ? 'mp4' : 'm4a');
    return { mp3: 'mp3', mp2: 'mp3', wav: 'wav', aiff: 'aiff', caf: 'caf', flac: 'flac', adts: 'aac' }[info.container];
  }
  function stem(name) { return (name || 'audio').replace(/\.[^.]*$/, ''); }
  function q(name) { return '"' + name.replace(/"/g, '\\"') + '"'; }

  function verdict(info) {
    var v = { notes: [] };
    var c = info.codec || 'unknown';
    var inName = info.name || 'input';
    if (/^drm-/.test(c)) {
      v.level = 'no';
      v.headline = 'DRM-protected — no third-party player can open it';
      v.why = c === 'drm-audible'
        ? 'This is an Audible file. It only plays in the Audible app.'
        : c === 'drm-wma' ? 'This Windows Media file is copy-protected. It only plays in software licensed for it.'
        : 'This file is copy-protected (usually an Apple Books or old iTunes Store purchase). It only plays in Apple’s own apps.';
      return v;
    }
    if (info.container === 'empty') { v.level = 'no'; v.headline = 'The file is empty'; v.why = 'It is 0 bytes — the download or copy did not finish.'; return v; }
    if (info.container === 'zip' || info.container === 'epub') {
      var z = info.zip || { audio: 0 };
      v.level = 'no';
      if (info.container === 'epub') {
        v.headline = z.audio ? 'An EPUB with ' + z.audio + ' audio file' + (z.audio === 1 ? '' : 's') + ' inside' : 'An EPUB e-book — text, not audio';
        v.why = z.audio
          ? 'This is an EPUB 3 book with narration inside. EarMemo does not open EPUB files, but the audio inside is ordinary audio: rename a copy to .zip, unzip it, and send the audio files.'
          : 'An EPUB is a text e-book. There is no audio to play; it needs a text-to-speech tool first.';
      } else {
        v.headline = z.audio ? 'A ZIP with ' + z.audio + ' audio file' + (z.audio === 1 ? '' : 's') + ' inside' : 'A ZIP archive';
        v.why = z.audio
          ? 'Unzip it first (double-click on a computer, or tap it in the iPhone Files app), then send the folder to EarMemo — a folder of chapter files becomes one album.'
          : 'No audio files were found in its table of contents.';
        if (z.audio) v.level = 'fix';
      }
      return v;
    }
    if (info.container === 'playlist') {
      v.level = 'no'; v.headline = 'A playlist, not audio';
      v.why = 'This file only lists the names of other files. Send the audio files themselves.';
      return v;
    }
    if (c === 'bad-id3') {
      v.level = 'no'; v.headline = 'The file’s tag is damaged';
      v.why = 'Its ID3 tag says it is larger than the whole file, so players cannot find the audio behind it. Download or copy the file again.';
      return v;
    }
    if (c === 'no-audio') { v.level = 'no'; v.headline = 'There is no audio track'; v.why = 'The file has no sound to play.'; return v; }

    var ok = CODEC_OK[c];
    var containerOk = ['mp3', 'mp2', 'mp4', 'wav', 'aiff', 'caf', 'flac', 'adts'].indexOf(info.container) >= 0;
    // MP3 audio inside an MP4/MOV did not open in AVFoundation (tested).
    if (info.container === 'mp4' && c === 'mp3') ok = undefined;
    // Opus in MP4 opened for playback but not for decoding in tests.
    if (info.container === 'mp4' && c === 'opus') ok = 'likely';
    if (info.container === 'wav' && (c === 'mp3' || c === 'aac')) ok = 'likely';

    if (ok && containerOk) {
      var want = suggestedExt(info);
      // MP2 audio named .mp3 opened in AVFoundation (tested), so .mp3 fits both.
      var extFits = EARMEMO_EXT.indexOf(info.ext) >= 0 &&
        (EXT_CONTAINER[info.ext] === info.container || (info.ext === 'mp3' && info.container === 'mp2'));
      if (!extFits) {
        v.level = 'fix';
        v.headline = 'The audio is fine — the file name is not';
        v.why = (info.ext ? 'It is named .' + info.ext + ' but it is really ' : 'It has no extension, but it is ') +
          (CONTAINER_NICE[info.container] || info.container) + '. iOS goes by the extension, so the wrong one can stop it from opening.';
        v.fixText = 'Rename it to end in .' + want + ' — no conversion needed.';
        v.rename = stem(inName) + '.' + want;
      } else {
        v.level = ok === 'yes' ? 'yes' : 'likely';
        v.headline = ok === 'yes' ? 'Plays on iPhone in EarMemo' : 'Should play in EarMemo';
        v.why = ok === 'yes'
          ? (NICE[c] || c) + ' in a .' + info.ext + ' file is a format iOS decodes natively.'
          : (NICE[c] || c) + ' is decoded by iOS, but it is uncommon — if it does not play, convert it to M4A.';
      }
      if (info.hasVideo) v.notes.push('It has a video track. EarMemo plays the sound only, in the background.');
      if (info.chapters && info.chapters.source === 'nero') {
        v.notes.push('Its chapters are stored only in the Nero format, which iOS does not read — EarMemo, Apple Books and most iPhone players will show no chapters. The command below rewrites them in the format iOS reads, without re-encoding.');
        v.chapterFix = 'ffmpeg -i ' + q(inName) + ' -map 0:a -map "0:v?" -c copy ' + q(stem(inName) + '-chapters.m4b');
      }
      if (info.size > 4 * 1073741824) v.notes.push('It is over 4 GB, the limit for one file in EarMemo’s Wi-Fi transfer. Use the Files app or Finder instead.');
      if (info.duration && info.duration > 3600 && info.container === 'mp3' && !info.chapters) v.notes.push('A long single MP3 has no chapters here; EarMemo still remembers your place, and bookmarks work anywhere.');
      return v;
    }

    // Needs converting.
    v.level = 'no';
    var lossless = /^(ape|wavpack|wma-lossless|dsd|tta)$/.test(c);
    var out = stem(inName) + (lossless ? '.flac' : '.m4a');
    var reasons = {
      wma: 'iOS has no decoder for Windows Media Audio.', 'wma-pro': 'iOS has no decoder for Windows Media Audio.',
      'wma-lossless': 'iOS has no decoder for Windows Media Audio.', 'wma-voice': 'iOS has no decoder for Windows Media Audio.',
      vorbis: 'EarMemo does not import Ogg files.', opus: 'EarMemo does not import .opus or .ogg files.', speex: 'EarMemo does not import Ogg files.',
      amr: 'EarMemo does not import .amr voice recordings.', 'amr-wb': 'EarMemo does not import .amr voice recordings.',
      mp1: 'EarMemo does not import MPEG Layer I files.'
    };
    if (info.container === 'mp4' && c === 'mp3') {
      v.headline = 'MP3 audio inside an MP4 — needs a one-step rewrap';
      v.why = 'iOS does not open MP3 audio stored in an MP4/MOV container. Copying it out into a plain .mp3 takes seconds and does not re-encode.';
      v.cmd = 'ffmpeg -i ' + q(inName) + ' -vn -c:a copy ' + q(stem(inName) + '.mp3');
      return v;
    }
    if (info.container === 'webm' || info.container === 'matroska') v.why = 'iOS does not open ' + (CONTAINER_NICE[info.container]) + ' files.';
    else if (reasons[c]) v.why = reasons[c];
    // iOS decodes the codec, but EarMemo does not import this kind of file.
    else if (CODEC_OK[c]) v.why = 'EarMemo does not import ' + (info.ext ? '.' + info.ext : CONTAINER_NICE[info.container] || 'these') + ' files.';
    else v.why = (NICE[c] || CONTAINER_NICE[info.container] || 'This format') + ' is not something iOS can play.';
    v.headline = c === 'unknown' && info.container === 'unknown' ? 'Not recognized as audio' : 'Convert it first';
    if (c === 'unknown' && info.container === 'unknown') {
      v.why = 'The start of the file does not match any audio format this checker knows. It may be damaged, or not audio at all.';
      return v;
    }
    if (c === 'midi') { v.why = 'MIDI is sheet music for a synthesizer, not recorded sound.'; return v; }
    v.cmd = 'ffmpeg -i ' + q(inName) + ' -vn ' + (lossless ? '-c:a flac ' : '-c:a aac -b:a 128k ') + q(out);
    v.fixText = lossless
      ? 'Convert to FLAC to keep it lossless (EarMemo plays FLAC):'
      : 'Convert to M4A (AAC). 128 kbps is plenty for speech and music; use 64k for spoken word to save space:';
    return v;
  }

  var api = { inspect: inspect, verdict: verdict, NICE: NICE, CONTAINER_NICE: CONTAINER_NICE, EARMEMO_EXT: EARMEMO_EXT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.EarMemoAudioCheck = api;

  // ---------- page UI ----------
  if (typeof document === 'undefined') return;

  function fileReader(file) {
    return {
      name: file.name, size: file.size,
      read: function (offset, len) {
        offset = Math.max(0, Math.min(offset, file.size));
        return file.slice(offset, Math.min(file.size, offset + len)).arrayBuffer().then(function (buf) { return new Uint8Array(buf); });
      }
    };
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function fmtSize(n) {
    if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB';
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n + ' bytes';
  }
  function fmtTime(s) {
    if (!isFinite(s) || s < 0) return '';
    s = Math.round(s);
    var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (x < 10 ? '0' : '') + x;
  }
  function codeBlock(text) {
    var wrap = el('div', 'fc-code');
    var pre = el('pre'); var code = el('code', null, text); pre.appendChild(code); wrap.appendChild(pre);
    var btn = el('button', 'fc-copy', 'Copy');
    btn.type = 'button';
    btn.addEventListener('click', function () {
      var done = function () { btn.textContent = 'Copied'; setTimeout(function () { btn.textContent = 'Copy'; }, 1500); };
      if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, function () {});
    });
    wrap.appendChild(btn);
    return wrap;
  }

  function render(info, v) {
    var card = el('article', 'fc-card fc-' + v.level);
    var head = el('div', 'fc-head');
    head.appendChild(el('span', 'fc-pill', { yes: 'Plays', likely: 'Should play', fix: 'Easy fix', no: 'Won’t play' }[v.level]));
    head.appendChild(el('h3', 'fc-name', info.name));
    card.appendChild(head);
    card.appendChild(el('p', 'fc-headline', v.headline));
    if (v.why) card.appendChild(el('p', 'fc-why', v.why));
    if (v.fixText) card.appendChild(el('p', 'fc-fix', v.fixText));
    if (v.rename) { var rn = el('p', 'fc-rename'); rn.appendChild(document.createTextNode('New name: ')); rn.appendChild(el('code', null, v.rename)); card.appendChild(rn); }
    if (v.cmd) card.appendChild(codeBlock(v.cmd));
    v.notes.forEach(function (n) { card.appendChild(el('p', 'fc-note', n)); });
    if (v.chapterFix) card.appendChild(codeBlock(v.chapterFix));
    if (v.cmd || v.chapterFix) {
      var tip = el('p', 'fc-tip');
      tip.appendChild(document.createTextNode('No terminal? The free apps VLC (Media › Convert / Save) and Audacity do the same conversion. '));
      var a = el('a', null, 'How to install ffmpeg'); a.href = '#ffmpeg'; tip.appendChild(a);
      card.appendChild(tip);
    }

    var facts = [];
    facts.push(['Format', CONTAINER_NICE[info.container] || info.container]);
    if (info.codec && info.codec !== 'none') facts.push(['Audio', NICE[info.codec] || info.codec]);
    if (info.duration) facts.push(['Length', (info.durationApprox ? '≈ ' : '') + fmtTime(info.duration)]);
    var tech = [];
    if (info.rate) tech.push((info.rate / 1000).toFixed(info.rate % 1000 ? 1 : 0) + ' kHz');
    if (info.channels) tech.push(info.channels === 1 ? 'mono' : info.channels === 2 ? 'stereo' : info.channels + ' channels');
    if (info.bits && /pcm|float/.test(info.codec)) tech.push(info.bits + '-bit');
    if (info.bitrate) tech.push(info.bitrate + ' kbps');
    if (tech.length) facts.push(['Details', tech.join(' · ')]);
    facts.push(['Size', fmtSize(info.size)]);
    if (info.title) facts.push(['Title tag', info.title.length > 120 ? info.title.slice(0, 120) + '…' : info.title]);
    if (info.chapters) facts.push(['Chapters', info.chapters.list.length + ' — ' + { qt: 'readable by iOS', id3: 'ID3 chapters, readable by iOS', nero: 'Nero format only, not readable by iOS', vorbis: 'Vorbis comment chapters' }[info.chapters.source]]);
    else if (/^(mp4|mp3)$/.test(info.container)) facts.push(['Chapters', 'none']);
    if (/^(mp4|mp3|flac)$/.test(info.container)) facts.push(['Cover art', info.cover ? 'yes' : 'none']);
    if (info.hasVideo) facts.push(['Video', 'yes — sound only in EarMemo']);
    if (info.zip) facts.push(['Contents', info.zip.entries + ' files, ' + info.zip.audio + ' audio']);
    var dl = el('dl', 'fc-facts');
    facts.forEach(function (f) { dl.appendChild(el('dt', null, f[0])); dl.appendChild(el('dd', null, f[1])); });
    card.appendChild(dl);

    if (info.chapters && info.chapters.list.length) {
      var det = el('details', 'fc-chapters');
      det.appendChild(el('summary', null, 'Show ' + info.chapters.list.length + ' chapter' + (info.chapters.list.length === 1 ? '' : 's')));
      var ol = el('ol');
      info.chapters.list.slice(0, 300).forEach(function (c) {
        var li = el('li');
        li.appendChild(el('span', 'fc-t', fmtTime(c.start)));
        li.appendChild(document.createTextNode(' ' + (c.title || '(untitled)')));
        ol.appendChild(li);
      });
      det.appendChild(ol);
      card.appendChild(det);
    }
    if (v.level === 'yes' || v.level === 'likely' || v.level === 'fix') {
      var next = el('p', 'fc-next');
      next.appendChild(document.createTextNode('Next: '));
      var ta = el('a', null, 'get it onto your iPhone without iTunes'); ta.href = '../transfer-audio-to-iphone-without-itunes';
      next.appendChild(ta);
      card.appendChild(next);
    }
    return card;
  }

  function init() {
    var input = document.getElementById('fc-input');
    var drop = document.getElementById('fc-drop');
    var out = document.getElementById('fc-results');
    if (!input || !drop || !out) return;
    function handle(files) {
      out.textContent = '';
      Array.prototype.slice.call(files, 0, 50).forEach(function (file) {
        var slot = el('div', 'fc-slot', 'Reading ' + file.name + '…');
        out.appendChild(slot);
        inspect(fileReader(file)).then(function (info) {
          slot.replaceWith(render(info, verdict(info)));
        }).catch(function () {
          slot.textContent = file.name + ': could not read this file.';
        });
      });
    }
    input.addEventListener('change', function () { if (input.files.length) handle(input.files); });
    ['dragenter', 'dragover'].forEach(function (t) {
      drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.add('over'); });
    });
    ['dragleave', 'drop'].forEach(function (t) {
      drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.remove('over'); });
    });
    drop.addEventListener('drop', function (e) { if (e.dataTransfer && e.dataTransfer.files.length) handle(e.dataTransfer.files); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
}(typeof globalThis !== 'undefined' ? globalThis : this));
