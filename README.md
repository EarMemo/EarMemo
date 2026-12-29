# EarMemo

Marketing site for **EarMemo** — a private, offline-first iOS player for podcasts and audio notes.

Live at:
- **Canonical:** <https://earmemo.app/> — Cloudflare Pages (apex domain)
- **Redirect shell:** <https://earmemo.github.io/EarMemo/> — GitHub Pages serves only redirects to earmemo.app (see Hosting)

## Contents

| File | Purpose |
|---|---|
| `index.html` | English landing page with SoftwareApplication + FAQPage JSON-LD |
| `zh/index.html`, `ja/index.html`, `de/index.html` | Localized landing pages; Japanese/German are generated from the English markup and `tools/site-locales/home-*.json`. |
| `home.css` | Shared stylesheet for the landing pages and the tour pages. Rules under `.home` strip the playback layer for `index.html` / `zh/index.html`. |
| `demo.js` | The landing pages' silent mini player in the Notes section (mark, jump back). Nothing is stored or sent. |
| `chime.js` | The Headphones section's "Play it" button: synthesizes the app's bookmark chime (`MarkChime.swift`, same notes and envelope) on click. Nothing is fetched, stored, or sent. |
| `attribution.js` | Replaces App Store campaign token with `site_chatgpt` only when the current landing page has ChatGPT UTM/referrer; sends no event and stores no visitor data. |
| `tour.html`, `zh/tour.html`, `ja/tour.html`, `de/tour.html`, `home.js` | Opt-in "this page is a piece of audio" experience, linked from the Notes section (timecode gutter, player bar, notes drawer / phone sheet, resume card, 2× skim, Markdown export, `#t=MM:SS` deep links). Per-locale copy lives in each page's `#em-cfg` JSON; marks stay in `localStorage`. `noindex` (same content as the home page) and not in `sitemap.xml`. |
| `gresham-college-lectures-offline-iphone.html`, `librivox-audiobooks-iphone.html`, … `de/ard-hoerspiele-offline-iphone.html`, `ja/lec-tac-kogi-onsei-iphone.html` | Per-source guides: how to get one source's audio (Gresham College, Open Yale Courses, LibriVox, OTRR, Dharma Seed, LearnOutLoud, ARD Sounds, LEC/TAC) from its own download button onto an iPhone and listen offline. Content is in `tools/source_guides.py` (with the date each source's labels were checked); rendered by `tools/build-answer-pages.py`. Each guide exists only in the language its audience searches in, so it has no hreflang alternates and its language menu links to the other locales' home pages. The transfer guide links down to the guides of its language. Link these pages from posts and pitches about the source. |
| `bookplayer-alternative-audiobook-notes.html`, `zh/…`, `ja/…`, `de/…` | Comparison page for people searching for a BookPlayer alternative with notes: a side-by-side table, what BookPlayer already does, where EarMemo differs, moving files over, and when to stay with BookPlayer. Content is in `tools/comparison_pages.py` (BookPlayer facts from its App Store page, privacy policy and source, with the date checked); rendered by `tools/build-answer-pages.py`. All four languages; ja/de use their stores' prices and the localized chapter-player shot only. Re-check the BookPlayer facts before editing. |
| `noted-vs-earmemo-timestamped-notes.html`, `lectortome-vs-earmemo.html`, `zh/…` | Comparisons with the two apps ChatGPT listed next to EarMemo (2026-11-20 retest), English and Chinese. In `tools/comparison_pages.py` after BookPlayer; facts from each app's App Store page and website on `CHECKED_2`, and a feature neither source describes is written as “not described”, never “no”. |
| `bookmark-audiobook-with-airpods.html`, `lecture-recording-notes-iphone.html`, `zh/…` | Note-taking task pages (English and Chinese; the lecture page also in Japanese and Traditional Chinese): marking hands-free (which press on which headphones, car buttons, Lock Screen, Siri) and timestamped notes on recorded lectures. Content in `tools/note_pages.py` (app facts and other apps' claims checked on the date there); rendered by `tools/build-answer-pages.py`, linked from the remember and Markdown pages and the footer. |
| `notebooklm-audio-offline-iphone.html`, `zh/notebooklm-audio-offline-iphone.html` | How to download a NotebookLM (renamed Gemini Notebook, July 2026) Audio Overview to an iPhone and listen offline. Content in `tools/note_pages.py` (`NOTEBOOKLM`). The Safari download steps were tested on an iPhone on 2026-12-29 and are not documented by Google: re-test if its site changes. |
| `tools/iphone-audio-file-checker.html`, `tools/audio-check.js` | In-browser audio file checker: reads a dropped file's headers locally (MP4 boxes, ID3, RIFF, FLAC, Ogg, ASF, CAF, ZIP/EPUB) and says whether it plays in EarMemo, lists chapters (QuickTime / ID3 / Nero-only), flags DRM, and writes the fix (rename or ffmpeg command). Page copy in `tools/tool_pages.py`, rendered by `tools/build-answer-pages.py` as an English-only page one folder down (links rewritten to `../`). Verdicts follow `Library.swift` `audioExtensions` and AVFoundation fixture tests; re-test before changing one. App Store links use the shared `ct=answerpage`. |
| `tools/audiobook-metadata-viewer.html`, `tools/metadata-view.js` | In-browser audiobook metadata viewer and extractor: every tag (MP4 item list incl. QuickTime `keys` and `----` freeform, ID3v2/ID3v1, Vorbis comments), chapters with start/length, and the embedded cover, exported as JSON, chapter .txt/.csv, FFMETADATA (tested to write back with ffmpeg) and a one-row-per-file CSV for a batch. Parsing is `audio-check.js` called with `{full: true}` (keeps cover bytes); the page loads both scripts. Copy in `tools/tool_pages.py` (`VIEWER`). Says what EarMemo itself uses (file name for the title; cover and QuickTime/ID3 chapters from the file) — keep that true to `Song.swift` / `Chapters.swift`. |
| `privacy.html`, `zh/privacy.html`, `ja/privacy.html`, `de/privacy.html` | Privacy policy (EN / 简体中文 / 日本語 / Deutsch). Hand-written; the wording mirrors `PRIVACY.md` and the in-app `PrivacyPolicyView` (ja / de text taken from `Localizable.xcstrings`). The App Store ja / de listings link here; the back link returns to the matching localized homepage. |
| `about.html`, `zh/about.html`, `ja/about.html`, `de/about.html` | Entity page: what EarMemo is, who makes it (Fan YANG; App Store seller name 帆 杨), what it does and does not do, which same-named products it is not, official links. Generated by `tools/build-answer-pages.py` (`ABOUT`; ja/de copy in `tools/site-locales/about-{ja,de}.json`). Its JSON-LD defines the `Person` (`https://earmemo.app/about#person`) that the home page's `SoftwareApplication` (`https://earmemo.app/#app`) and every guide reference by `@id`. |
| `img/{en,zh,ja,de}/*.webp` | Real-UI device screenshots per locale: the App Store set (`player`, `home`, `notes`, `episode-notes`, `history`, `wifi`) and the site's own scenes (`note-editor`, `export-locked`, `offline`, `m4b-home`, `m4b-player`, `import-sheet`, the home page's `headphones`: Settings scrolled to Headphone Controls, and the chapter scenes `chapter-player` / `chapter-notes` / `chapter-contents`: a chaptered public-domain .m4b with notes in two chapters) |
| `icon.png` | App icon (favicon + apple-touch-icon) |
| `og.png` | 1200×630 Open Graph / Twitter social card |
| `llms.txt` | Plain-text summary for LLMs / AI agents ([llmstxt.org](https://llmstxt.org)) |
| `pricing.md`, `ja/pricing.md`, `de/pricing.md` | Machine-readable pricing; local prices are shown by the App Store purchase dialog. |
| `robots.txt` | Allows all search + AI crawlers; points to the sitemap |
| `_headers` | Cloudflare Pages response headers: declares `charset=utf-8` on `llms.txt`, `robots.txt` and the `pricing.md` files, which are otherwise served without a charset (non-sniffing fetchers misread 耳记 as mojibake). Add any new `.txt` / `.md` here. |
| `sitemap.xml` | Sitemap with `en` / `zh-Hans` / `ja` / `de` hreflang for all indexable pages. Generated by `tools/build-answer-pages.py`. |

## App Store attribution

The homepage and tour use the existing `ct=officialsite` App Store campaign link. All generated answer pages share `ct=answerpage`: App Store Connect hides a campaign until it has 5 first-time downloaders, so per-page tokens would stay invisible at current volume. On a landing page with `utm_source=chatgpt.com` or a `chatgpt.com` referrer, `attribution.js` changes App Store buttons to one shared `ct=site_chatgpt` token. It does not set cookies, use storage, send events, or modify links to other destinations. The signal is lost if visitors navigate to another page before clicking. Per Apple's docs the campaign name is the token, so no registration is required (adding `site_chatgpt` in App Store Connect just makes it easier to find); see `GROWTH_EXPERIMENTS.md` for the measurement protocol. The links contain no user identifier and the website adds no analytics beacon or app telemetry. A campaign identifies the last qualifying App Store link, not the visitor's original ChatGPT referral with certainty.

Run `python3 tools/build-site-locales.py`, `python3 tools/build-answer-pages.py`, then `python3 tools/check-site.py` after changing pages, translations or the generators. It checks canonical URLs, sitemap coverage, all four hreflang targets, document languages, tour config keys/placeholders and storage namespaces, internal links, JSON-LD syntax and visible FAQ questions, the `404.html` rules (noindex, no canonical, root-absolute links), and a banned list of absolute network claims ("connect to any server", "不联网", …) the app cannot back up.

`404.html` is the apex site's error page: Cloudflare Pages serves it with HTTP 404 for any unknown path. The GitHub Pages mirror skips it and writes its own redirecting 404.

## Localization

The language menu links to the same page in English, Simplified Chinese,
Japanese and German. It uses native HTML details/summary and works without
JavaScript. Tour marks and resume position use a separate localStorage
namespace for each language. There is no automatic language redirect.

- `tools/build-site-locales.py` reuses English home/tour markup. Body text,
  accessible labels, demo attributes and metadata are translated during the
  build; pages need no runtime translation fetch. Unknown source text fails
  the build so new copy cannot silently appear in English.
- `tools/site-locales/home-{ja,de}.json` holds the home/tour copy keyed by
  English source text. `tour-{ja,de}.json` holds dynamic UI and export copy.
- `tools/build-answer-pages.py` renders all six guides in all four languages.
  Japanese/German editorial content is in `answers-{ja,de}.json`, and shared
  navigation/footer copy is in `ui-{ja,de}.json`.
- Japanese/German home/tour screenshots use real localized app captures,
  including localized library content. Their alt text describes those captures.
  The shared social-card image is still the English asset.
- `tools/build-answer-pages.py` also renders `/about` in all four languages.
- Privacy and localized plain-text pricing remain hand-written.

## Images

Marketing copy is **never baked into images** — every headline is real HTML text (selectable, translatable, crawlable). Device shots are the clean app UI only, framed in a CSS iPhone bezel.

Colours are the app's Cocoa tokens (`DESIGN.md` §2): cold-grey paper `#EEEFF1`, ink `#242527`, accent `#C9531A` (buttons, dots, the axis), `#AE4816` for accent-coloured text (4.9:1 on paper). The CSS keeps the app's token names (`--cream` is the paper). Change colours in `DESIGN.md` first.

- `tools/build-site-images.sh [RAW_DIR] [SITE_RAW_DIR]` — encodes web-weight WebP (900px wide, q82) into `img/<lang>/` from the raw real-UI captures that `tools/appstore/capture.sh` writes to `marketing/appstore/raw/iphone/<lang>/` (see `tools/appstore/README.md`; same screens as the App Store shots), plus the guide-only scenes `tools/capture-site-shots.sh <UDID> <en|zh|ja|de>` writes to `marketing/site/raw/<lang>/` (DEBUG launch routes on a dedicated simulator; the M4B scenes use a real silent .m4b made with `afconvert`). Requires `cwebp` (`brew install webp`). Guide pages place them with the generator's `figure` / `figures` blocks, next to the step each one illustrates.
- `tools/render-og.py` — renders `og.png` (wordmark + tagline + listening axis + framed `player` shot) with Pillow, from the same raw capture.

## Hosting

The same files are served from two places, out of one repo (`EarMemo/EarMemo`):

- **Cloudflare Pages → https://earmemo.app/** — the canonical site (apex domain). DNS for earmemo.app is on Cloudflare; the custom domain is set in the Cloudflare Pages dashboard (not via a repo file).
- **GitHub Pages → https://earmemo.github.io/EarMemo/** — a **redirect shell**, not a mirror. The github.io URL ranked first for the brand term before earmemo.app existed (bought 2026-06-17); serving redirects moves that weight to the apex instead of splitting it. `.github/workflows/pages.yml` runs `.github/build-redirects.py`, which turns every `*.html` into a 0-second `<meta refresh>` + canonical stub pointing at the **clean** apex URL (Cloudflare strips `.html`), writes one-line pointers for `llms.txt` / `pricing.md`, a minimal `robots.txt` with no sitemap, and a `404.html` that JS-redirects any other path. Images and `sitemap.xml` are not published there. Requires repo Settings → Pages → Source = **GitHub Actions**. There is **no `CNAME` file** on purpose: a CNAME file would make GitHub Pages seize earmemo.app.

All asset/navigation links are **relative** (`./icon.png`, `../privacy`, `./zh/`) and **extension-less** — Cloudflare Pages serves clean URLs and 307s `x.html` → `/x`, so no link, canonical, or sitemap entry may carry `.html`. Every page's `canonical`, Open Graph, and JSON-LD URLs are absolute and point at **earmemo.app**.

Deploy: `tools/sync-marketing-site.sh "<msg>"` pushes `site/` (including `.github/`) to the `EarMemo/EarMemo` repo; Cloudflare Pages deploys the real site from that push and the workflow rebuilds the redirect shell on GitHub Pages.

After a deploy that adds or changes pages, ping Bing/IndexNow: `python3 tools/indexnow-submit.py <url> …` (or `--all` for the whole sitemap). It needs the IndexNow key file `site/<32-hex>.txt` to be live — don't rename or delete it.

## Contact

- Email: <earmemo@outlook.com>

### Refresh Japanese/German device images

Use `SITE_LANGS="ja de" bash tools/build-site-images.sh RAW_DIR SITE_RAW_DIR`
to encode only these locales. `RAW_DIR/<lang>/` supplies `player`, `home`,
`episode-notes`, `history`, `wifi`, and `chapter-player` PNGs. The chapter
player comes from `tools/appstore/capture_chapters.py`; keep its
`chapter-source.json` alongside the raw capture for provenance.
`SITE_RAW_DIR/<lang>/headphones.png` comes from the current app:
run `tools/capture-site-shots.sh` with `ONLY=headphones` inside a temporary
`tools/simulator_pool.py run phone --temporary -- ...` lease, passing the
leased UDID and a Debug app path. Boot the leased device before capturing.
The same script supports `note-editor`, `export-locked`, and `offline` for
these locales; their guides currently have no screenshot figures.
After encoding, run `python3 tools/build-site-locales.py` and
`python3 tools/check-site.py`. The locale generator fails on missing captures.
