# yt-dlp lessons

Format: `YYYY-MM-DD: symptom -> cause -> fix`

- 2026-11-30: with `-f "bv*+ba/b"` alone a YouTube test video came as AV1 video + Opus audio in .mp4 -> yt-dlp picks
  the best quality codecs by default -> QuickTime cannot play it and rendering is slower -> `download.sh` adds
  `-S res:1080,vcodec:h264,acodec:aac` (same test then gave avc1 + mp4a).
- 2026-11-30: `WARNING: [youtube] [jsc] Error solving n challenge ... deno` (yt-dlp 2026.10.26) -> YouTube JS challenge
  solver failed, some formats hidden; download still worked -> if downloads fail or only low quality is offered:
  `brew upgrade yt-dlp deno`.
- 2026-11-30: `--print after_move:filepath` prints nothing with `--simulate` -> no file is moved in a dry run ->
  `--dry-run` uses `--simulate --print filename` instead.
- 2026-12-01: restoring an input that must match the original probe (vp9+opus, 16,715,914 bytes) -> default
  `download.sh` sort gives h264+aac (different size/codec) -> run with `DUBBAI_YTDLP_SORT=""` to get the identical
  vp9+opus file, then rename (download.sh uses --restrict-filenames) to the original name.
