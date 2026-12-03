/* EarMemo audiobook metadata viewer: shows every tag, the chapters and the
   cover of an audio file, and exports them (JSON, CSV, chapter list,
   FFMETADATA, cover image). Parsing is audio-check.js (loaded first);
   files are read with File.slice() in this tab, and exports are built as
   in-memory Blobs. Nothing is uploaded, stored or sent. */
(function (root) {
  'use strict';
  var check = root.EarMemoAudioCheck;

  // Tag ids from the three tag systems, with a readable label. Anything not
  // listed is shown under its raw id. "group" orders the table.
  var LABELS = {
    // MP4 / M4B (iTunes item list)
    '©nam': 'Title', '©ART': 'Artist / author', aART: 'Album artist', '©alb': 'Album / book',
    '©wrt': 'Composer (often the narrator)', '©nrt': 'Narrator', '©day': 'Year / date', '©gen': 'Genre', gnre: 'Genre (number)',
    '©cmt': 'Comment', desc: 'Description', ldes: 'Long description', '©pub': 'Publisher', cprt: 'Copyright',
    '©grp': 'Grouping (sometimes the series)', '©mvn': 'Movement name (sometimes the series)', '©mvi': 'Movement number',
    '©mvc': 'Movement count', trkn: 'Track', disk: 'Disc', '©too': 'Encoded with', '©enc': 'Encoded by',
    '©lyr': 'Lyrics', '©st3': 'Subtitle', sonm: 'Sort title', soar: 'Sort artist', soaa: 'Sort album artist',
    soal: 'Sort album', soco: 'Sort composer', stik: 'Media kind', tmpo: 'Tempo', cpil: 'Compilation',
    pgap: 'Gapless', rtng: 'Rating', '----:ASIN': 'ASIN', '----:asin': 'ASIN', '----:ISBN': 'ISBN',
    '----:SERIES': 'Series', '----:SERIES-PART': 'Series part', '----:NARRATOR': 'Narrator', '----:narrator': 'Narrator',
    // QuickTime 'keys' metadata (ffmpeg use_metadata_tags, some Apple tools)
    'key:title': 'Title', 'key:artist': 'Artist / author', 'key:album_artist': 'Album artist', 'key:album': 'Album / book',
    'key:composer': 'Composer (often the narrator)', 'key:date': 'Year / date', 'key:genre': 'Genre',
    'key:comment': 'Comment', 'key:description': 'Description', 'key:encoder': 'Encoded with',
    'key:com.apple.quicktime.title': 'Title', 'key:com.apple.quicktime.artist': 'Artist / author',
    'key:com.apple.quicktime.album': 'Album / book', 'key:com.apple.quicktime.author': 'Author',
    // ID3v2 (2.3/2.4 and 2.2 three-letter ids)
    TIT2: 'Title', TT2: 'Title', TPE1: 'Artist / author', TP1: 'Artist / author', TPE2: 'Album artist', TP2: 'Album artist',
    TALB: 'Album / book', TAL: 'Album / book', TCOM: 'Composer (often the narrator)', TCM: 'Composer (often the narrator)',
    TPE3: 'Conductor', TPE4: 'Remixed by', TYER: 'Year', TYE: 'Year', TDRC: 'Recording date', TDRL: 'Release date',
    TCON: 'Genre', TCO: 'Genre', TPUB: 'Publisher', TPB: 'Publisher', TCOP: 'Copyright', TCR: 'Copyright',
    TIT1: 'Grouping (sometimes the series)', TT1: 'Grouping', TIT3: 'Subtitle', TT3: 'Subtitle', TRCK: 'Track', TRK: 'Track',
    TPOS: 'Disc', TPA: 'Disc', TLEN: 'Length (ms)', TLAN: 'Language', TSSE: 'Encoded with', TSS: 'Encoded with',
    TENC: 'Encoded by', TEN: 'Encoded by', TSOT: 'Sort title', TSOP: 'Sort artist', TSOA: 'Sort album',
    MVNM: 'Movement name (sometimes the series)', MVIN: 'Movement number', COMM: 'Comment', COM: 'Comment',
    USLT: 'Lyrics', 'TXXX:SERIES': 'Series', 'TXXX:series': 'Series', 'TXXX:NARRATOR': 'Narrator', 'TXXX:narrator': 'Narrator',
    'TXXX:ASIN': 'ASIN', 'TXXX:ISBN': 'ISBN', 'TXXX:description': 'Description', 'TXXX:comment': 'Comment',
    // ID3v1
    'v1:title': 'Title (ID3v1)', 'v1:artist': 'Artist (ID3v1)', 'v1:album': 'Album (ID3v1)', 'v1:year': 'Year (ID3v1)',
    'v1:comment': 'Comment (ID3v1)', 'v1:track': 'Track (ID3v1)',
    // Vorbis comments (FLAC, Ogg, Opus)
    TITLE: 'Title', ARTIST: 'Artist / author', ALBUMARTIST: 'Album artist', 'ALBUM ARTIST': 'Album artist', ALBUM: 'Album / book',
    COMPOSER: 'Composer (often the narrator)', PERFORMER: 'Performer (often the narrator)', NARRATOR: 'Narrator',
    DATE: 'Year / date', YEAR: 'Year', GENRE: 'Genre', COMMENT: 'Comment', DESCRIPTION: 'Description', PUBLISHER: 'Publisher',
    COPYRIGHT: 'Copyright', TRACKNUMBER: 'Track', DISCNUMBER: 'Disc', SERIES: 'Series', ENCODER: 'Encoded with', LANGUAGE: 'Language'
  };
  var STIK = { 0: 'Movie (old)', 1: 'Music', 2: 'Audiobook', 6: 'Music video', 9: 'Movie', 10: 'TV show', 11: 'Booklet', 14: 'Ringtone', 21: 'Podcast', 23: 'iTunes U' };

  // The common fields, for the CSV and FFMETADATA. First id present wins.
  var COMMON = {
    title: ['©nam', 'key:title', 'key:com.apple.quicktime.title', 'TIT2', 'TT2', 'TITLE', 'v1:title'],
    artist: ['©ART', 'key:artist', 'key:com.apple.quicktime.artist', 'TPE1', 'TP1', 'ARTIST', 'v1:artist'],
    album_artist: ['aART', 'key:album_artist', 'TPE2', 'TP2', 'ALBUMARTIST', 'ALBUM ARTIST'],
    album: ['©alb', 'key:album', 'key:com.apple.quicktime.album', 'TALB', 'TAL', 'ALBUM', 'v1:album'],
    composer: ['©wrt', 'key:composer', 'TCOM', 'TCM', 'COMPOSER'],
    narrator: ['©nrt', '----:NARRATOR', '----:narrator', 'TXXX:NARRATOR', 'TXXX:narrator', 'NARRATOR', 'PERFORMER'],
    series: ['----:SERIES', 'TXXX:SERIES', 'TXXX:series', 'SERIES', '©mvn', 'MVNM', 'key:series'],
    date: ['©day', 'key:date', 'TDRC', 'TYER', 'TYE', 'DATE', 'YEAR', 'v1:year'],
    genre: ['©gen', 'key:genre', 'TCON', 'TCO', 'GENRE'],
    publisher: ['©pub', 'TPUB', 'TPB', 'PUBLISHER'],
    copyright: ['cprt', 'TCOP', 'TCR', 'COPYRIGHT'],
    description: ['ldes', 'desc', 'key:description', 'TXXX:description', 'DESCRIPTION'],
    comment: ['©cmt', 'key:comment', 'COMM', 'COM', 'TXXX:comment', 'COMMENT', 'v1:comment']
  };
  var FF_KEYS = ['title', 'artist', 'album_artist', 'album', 'composer', 'date', 'genre', 'publisher', 'copyright', 'description', 'comment'];

  function label(id) {
    if (LABELS[id]) return LABELS[id];
    if (/^COMM:/.test(id)) return 'Comment (' + id.slice(5) + ')';
    if (/^TXXX:/.test(id)) return id.slice(5);
    if (/^----:/.test(id)) return id.slice(5);
    if (/^key:/.test(id)) return id.slice(4);
    return id;
  }
  function display(t) {
    if ((t.id === 'stik' || t.id === 'key:stik') && STIK[t.value]) return t.value + ' (' + STIK[t.value] + ')';
    return t.value;
  }
  function common(info) {
    var out = {};
    Object.keys(COMMON).forEach(function (k) {
      for (var i = 0; i < COMMON[k].length; i++) {
        var hit = info.tags.filter(function (t) { return t.id === COMMON[k][i]; })[0];
        if (hit) { out[k] = hit.value; return; }
      }
    });
    return out;
  }

  // ---------- time formats ----------
  function pad(n, w) { n = String(n); while (n.length < w) n = '0' + n; return n; }
  function hms(s, ms) {
    if (!isFinite(s) || s < 0) s = 0;
    var t = Math.round(s * 1000), h = Math.floor(t / 3600000), m = Math.floor(t % 3600000 / 60000);
    var x = Math.floor(t % 60000 / 1000), f = t % 1000;
    return pad(h, 2) + ':' + pad(m, 2) + ':' + pad(x, 2) + (ms ? '.' + pad(f, 3) : '');
  }
  function short(s) {
    if (!isFinite(s) || s < 0) return '';
    s = Math.round(s);
    var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
    return (h ? h + ':' + pad(m, 2) : m) + ':' + pad(x, 2);
  }
  function chapterRows(info) {
    if (!info.chapters) return [];
    var list = info.chapters.list;
    return list.map(function (c, i) {
      var end = i + 1 < list.length ? list[i + 1].start : (info.duration || null);
      return { index: i + 1, title: c.title || '', start: c.start, end: end };
    });
  }
  var SOURCE = {
    qt: 'QuickTime chapter track (read by iOS)',
    id3: 'ID3 CHAP frames (read by iOS)',
    nero: 'Nero chpl only (not read by iOS)',
    vorbis: 'Vorbis comment CHAPTERxxx'
  };

  // ---------- exports ----------
  var GENERATOR = 'https://earmemo.app/tools/audiobook-metadata-viewer';
  function toJson(info) {
    var rows = chapterRows(info);
    return {
      file: { name: info.name, sizeBytes: info.size },
      format: {
        container: check.CONTAINER_NICE[info.container] || info.container,
        audio: check.NICE[info.codec] || info.codec,
        durationSeconds: info.duration ? Math.round(info.duration * 1000) / 1000 : null,
        durationApprox: !!info.durationApprox,
        sampleRateHz: info.rate || null,
        channels: info.channels || null
      },
      common: common(info),
      tags: info.tags.map(function (t) { return { key: t.id, label: label(t.id), value: t.value }; }),
      chapters: info.chapters ? {
        format: info.chapters.source,
        items: rows.map(function (r) {
          return { index: r.index, title: r.title, startSeconds: Math.round(r.start * 1000) / 1000,
                   endSeconds: r.end === null ? null : Math.round(r.end * 1000) / 1000, start: hms(r.start, true) };
        })
      } : null,
      cover: info.cover ? { embedded: true, count: info.coverCount || 1, mimeType: info.coverImage ? info.coverImage.mime : null,
                            sizeBytes: info.coverImage ? info.coverImage.bytes.length : null } : null,
      generator: GENERATOR
    };
  }
  function chaptersTxt(info) {
    return chapterRows(info).map(function (r) { return hms(r.start) + ' ' + (r.title || 'Chapter ' + r.index); }).join('\n') + '\n';
  }
  function csvCell(v) {
    v = v === null || v === undefined ? '' : String(v);
    return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }
  function csv(rows) { return '﻿' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n') + '\r\n'; }
  function chaptersCsv(info) {
    var rows = [['index', 'title', 'start', 'end', 'start_seconds', 'end_seconds']];
    chapterRows(info).forEach(function (r) {
      rows.push([r.index, r.title, hms(r.start, true), r.end === null ? '' : hms(r.end, true),
                 r.start.toFixed(3), r.end === null ? '' : r.end.toFixed(3)]);
    });
    return csv(rows);
  }
  function ffEsc(v) { return String(v).replace(/([=;#\\\n])/g, '\\$1'); }
  function ffmetadata(info) {
    var c = common(info), out = [';FFMETADATA1'];
    FF_KEYS.forEach(function (k) { if (c[k]) out.push(k + '=' + ffEsc(c[k])); });
    chapterRows(info).forEach(function (r) {
      out.push('', '[CHAPTER]', 'TIMEBASE=1/1000', 'START=' + Math.round(r.start * 1000));
      if (r.end !== null) out.push('END=' + Math.round(r.end * 1000));
      out.push('title=' + ffEsc(r.title || 'Chapter ' + r.index));
    });
    return out.join('\n') + '\n';
  }
  var LIB_COLS = ['file', 'title', 'artist', 'album', 'album_artist', 'composer', 'narrator', 'series', 'date', 'genre',
                  'duration', 'duration_seconds', 'chapters', 'chapter_format', 'cover', 'format', 'audio', 'size_bytes'];
  function libraryRow(info) {
    var c = common(info);
    return [info.name, c.title, c.artist, c.album, c.album_artist, c.composer, c.narrator, c.series, c.date, c.genre,
            info.duration ? hms(info.duration) : '', info.duration ? info.duration.toFixed(1) : '',
            info.chapters ? info.chapters.list.length : 0, info.chapters ? info.chapters.source : '',
            info.cover ? 'yes' : 'no', check.CONTAINER_NICE[info.container] || info.container,
            check.NICE[info.codec] || info.codec, info.size];
  }

  var api = { toJson: toJson, chaptersTxt: chaptersTxt, chaptersCsv: chaptersCsv, ffmetadata: ffmetadata,
              libraryRow: libraryRow, LIB_COLS: LIB_COLS, csv: csv, label: label, common: common };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.EarMemoMetadataView = api;

  // ---------- page UI ----------
  if (typeof document === 'undefined') return;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function stem(name) { return (name || 'audio').replace(/\.[^.]*$/, ''); }
  function save(name, data, type) {
    var url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: type }));
    var a = el('a'); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
  }
  function button(text, onClick) {
    var b = el('button', 'mv-btn', text);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }
  function copyButton(text, getText) {
    return button(text, function (e) {
      var btn = e.currentTarget, old = btn.textContent;
      if (!navigator.clipboard) return;
      navigator.clipboard.writeText(getText()).then(function () {
        btn.textContent = 'Copied';
        setTimeout(function () { btn.textContent = old; }, 1500);
      }, function () {});
    });
  }
  function fmtSize(n) {
    if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB';
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n + ' bytes';
  }

  function render(info) {
    var card = el('article', 'fc-card mv-card');
    var head = el('div', 'fc-head');
    head.appendChild(el('h3', 'fc-name', info.name));
    card.appendChild(head);

    var summary = [check.CONTAINER_NICE[info.container] || info.container];
    if (info.codec && info.codec !== 'none') summary.push(check.NICE[info.codec] || info.codec);
    if (info.duration) summary.push((info.durationApprox ? '≈ ' : '') + short(info.duration));
    summary.push(fmtSize(info.size));
    card.appendChild(el('p', 'mv-summary', summary.join(' · ')));

    var top = el('div', 'mv-top');
    if (info.coverImage) {
      var fig = el('figure', 'mv-cover');
      var url = URL.createObjectURL(new Blob([info.coverImage.bytes], { type: info.coverImage.mime }));
      var img = el('img'); img.src = url; img.alt = 'Embedded cover of ' + info.name;
      var cap = el('figcaption', null, info.coverImage.mime.replace('image/', '').toUpperCase() + ' · ' + fmtSize(info.coverImage.bytes.length));
      img.addEventListener('load', function () { cap.textContent += ' · ' + img.naturalWidth + '×' + img.naturalHeight; });
      fig.appendChild(img); fig.appendChild(cap);
      var ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' }[info.coverImage.mime] || 'bin';
      fig.appendChild(button('Save cover', function () { save(stem(info.name) + '-cover.' + ext, new Blob([info.coverImage.bytes], { type: info.coverImage.mime })); }));
      top.appendChild(fig);
    }

    var tags = el('div', 'mv-tags');
    if (info.tags.length) {
      var table = el('table', 'mv-table');
      var thead = el('thead'), hr = el('tr');
      ['Field', 'Value'].forEach(function (h) { hr.appendChild(el('th', null, h)); });
      thead.appendChild(hr); table.appendChild(thead);
      var tb = el('tbody');
      info.tags.forEach(function (t) {
        var tr = el('tr');
        var th = el('th'); th.scope = 'row';
        th.appendChild(document.createTextNode(label(t.id)));
        if (label(t.id) !== t.id) th.appendChild(el('code', 'mv-key', t.id));
        tr.appendChild(th);
        var td = el('td', null, display(t));
        tr.appendChild(td);
        tb.appendChild(tr);
      });
      table.appendChild(tb);
      tags.appendChild(table);
    } else {
      tags.appendChild(el('p', 'fc-note', /^(mp4|mp3|flac|ogg)$/.test(info.container)
        ? 'No tags in this file. Players will show the file name instead.'
        : 'This viewer reads tags from M4B/M4A/MP4, MP3, FLAC, Ogg and Opus files. No tags were found here.'));
    }
    var notes = [];
    if (info.cover && !info.coverImage) notes.push('There is a cover, stored as a video frame rather than a tag; this page cannot save that kind.');
    if ((info.coverCount || 0) > 1) notes.push('The file holds ' + info.coverCount + ' cover images; the first is shown.');
    notes.forEach(function (n) { tags.appendChild(el('p', 'fc-note', n)); });
    top.appendChild(tags);
    card.appendChild(top);

    if (info.chapters && info.chapters.list.length) {
      var rows = chapterRows(info);
      var det = el('details', 'fc-chapters mv-chapters');
      det.open = rows.length <= 40;
      det.appendChild(el('summary', null, rows.length + ' chapter' + (rows.length === 1 ? '' : 's') + ' — ' + SOURCE[info.chapters.source]));
      var ct = el('table', 'mv-table mv-chtable');
      var ch = el('thead'), chr = el('tr');
      ['#', 'Start', 'Length', 'Title'].forEach(function (h) { chr.appendChild(el('th', null, h)); });
      ch.appendChild(chr); ct.appendChild(ch);
      var cb = el('tbody');
      rows.slice(0, 1000).forEach(function (r) {
        var tr = el('tr');
        tr.appendChild(el('td', 'fc-t', String(r.index)));
        tr.appendChild(el('td', 'fc-t', hms(r.start)));
        tr.appendChild(el('td', 'fc-t', r.end === null ? '' : short(r.end - r.start)));
        tr.appendChild(el('td', null, r.title || '(untitled)'));
        cb.appendChild(tr);
      });
      ct.appendChild(cb);
      var wrap = el('div', 'mv-chwrap'); wrap.appendChild(ct); det.appendChild(wrap);
      card.appendChild(det);
      if (info.chapters.source === 'nero') {
        var nn = el('p', 'fc-note');
        nn.appendChild(document.createTextNode('These chapters are stored only in the Nero format, which iPhone players do not read. '));
        var fix = el('a', null, 'Rewrite them with one command'); fix.href = './iphone-audio-file-checker#chapters';
        nn.appendChild(fix); nn.appendChild(document.createTextNode('.'));
        card.appendChild(nn);
      }
    } else if (/^(mp4|mp3)$/.test(info.container)) {
      card.appendChild(el('p', 'fc-note', 'No chapters in this file.'));
    }

    var bar = el('div', 'mv-actions');
    var s = stem(info.name);
    bar.appendChild(button('JSON', function () { save(s + '-metadata.json', JSON.stringify(toJson(info), null, 2) + '\n', 'application/json'); }));
    if (info.chapters && info.chapters.list.length) {
      bar.appendChild(button('Chapters .txt', function () { save(s + '-chapters.txt', chaptersTxt(info), 'text/plain;charset=utf-8'); }));
      bar.appendChild(button('Chapters .csv', function () { save(s + '-chapters.csv', chaptersCsv(info), 'text/csv;charset=utf-8'); }));
      bar.appendChild(copyButton('Copy chapter list', function () { return chaptersTxt(info); }));
    }
    if (info.tags.length || info.chapters) {
      bar.appendChild(button('FFMETADATA', function () { save(s + '-ffmetadata.txt', ffmetadata(info), 'text/plain;charset=utf-8'); }));
    }
    var lab = el('span', 'mv-actions-label', 'Export:');
    bar.insertBefore(lab, bar.firstChild);
    card.appendChild(bar);
    return card;
  }

  function init() {
    var input = document.getElementById('mv-input');
    var drop = document.getElementById('mv-drop');
    var out = document.getElementById('mv-results');
    var all = document.getElementById('mv-all');
    if (!input || !drop || !out || !check) return;
    var results = [];
    function handle(files) {
      out.textContent = ''; results = [];
      if (all) all.hidden = true;
      var list = Array.prototype.slice.call(files, 0, 200);
      var pending = list.length;
      list.forEach(function (file, n) {
        var slot = el('div', 'fc-slot', 'Reading ' + file.name + '…');
        out.appendChild(slot);
        var reader = {
          name: file.name, size: file.size,
          read: function (offset, len) {
            offset = Math.max(0, Math.min(offset, file.size));
            return file.slice(offset, Math.min(file.size, offset + len)).arrayBuffer().then(function (b) { return new Uint8Array(b); });
          }
        };
        check.inspect(reader, { full: true }).then(function (info) {
          results[n] = info;
          slot.replaceWith(render(info));
        }).catch(function () {
          slot.textContent = file.name + ': could not read this file.';
        }).then(function () {
          if (--pending === 0) results = results.filter(Boolean);
          if (pending === 0 && all && results.length > 1) {
            all.hidden = false;
            all.querySelector('.mv-count').textContent = results.length + ' files read. Export all:';
          }
        });
      });
    }
    if (all) {
      all.querySelector('[data-export="csv"]').addEventListener('click', function () {
        var rows = [LIB_COLS].concat(results.map(libraryRow));
        save('audiobook-metadata.csv', csv(rows), 'text/csv;charset=utf-8');
      });
      all.querySelector('[data-export="json"]').addEventListener('click', function () {
        save('audiobook-metadata.json', JSON.stringify(results.map(toJson), null, 2) + '\n', 'application/json');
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
