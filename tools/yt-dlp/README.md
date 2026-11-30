# yt-dlp (download linked videos)

When the owner gives a link instead of a file:

```sh
FILE=$(tools/bin/download.sh "<url>")                     # downloads into input/, prints the final path
node tools/bin/dubbai.mjs new "$FILE" --url "<url>"         # creates the job, records the source url
tools/bin/download.sh "<url>" --dry-run                   # only prints the path it would get, no download
```

`download.sh` runs:

```
yt-dlp --no-playlist --restrict-filenames -f "bv*+ba/b" --merge-output-format mp4 \
  -S "res:1080,vcodec:h264,acodec:aac" -o "input/%(title).80s.%(ext)s" --print after_move:filepath <url>
```

- `-S res:1080,vcodec:h264,acodec:aac` prefers H.264 + AAC up to 1080p (plays everywhere, renders fast). Set
  `DUBBAI_YTDLP_SORT=""` for yt-dlp defaults (may give AV1/VP9 + Opus) or any other `-S` expression.
- Extra yt-dlp args go after the url: `tools/bin/download.sh <url> --cookies-from-browser firefox` (private/age
  restricted videos), `--download-sections "*00:01:00-00:03:00"` (only a part).
- Errors: the last 15 lines of the yt-dlp log are printed; the full log is `input/.yt-dlp.last.log`.
- Do not download playlists into one job: one video = one job.
