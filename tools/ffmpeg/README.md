# ffmpeg / ffprobe recipes for DubbAI

Homebrew ffmpeg 9 (`/opt/homebrew/bin/ffmpeg`). Always add `-nostdin -hide_banner -loglevel error` in scripts and
write outputs only inside `progress/<JOB_ID>/` (or `output/<JOB_ID>/`). Paths contain a space
(`/Volumes/External SSD/...`): always quote them.

**This build has no `drawtext`, `subtitles` or `ass` filters** (no libfreetype/libass). Subtitles are burned by
Remotion. For a quick text overlay, render a PNG (Python PIL) and use `overlay`.

## Probe

```sh
ffprobe -v error -print_format json -show_format -show_streams "$IN" > source/probe.json
ffprobe -v error -show_entries format=duration -of default=nw=1:nk=1 "$IN"          # seconds
ffprobe -v error -select_streams v:0 -show_entries stream=width,height,avg_frame_rate,codec_name -of compact "$IN"
```

## Audio

```sh
# job audio (what extract_audio.py does)
ffmpeg -i "$IN" -map 0:a:0 -vn -ac 2 -ar 48000 -c:a pcm_s16le audio/original.wav
ffmpeg -i audio/original.wav -ac 1 -ar 16000 -c:a pcm_s16le audio/original_16k_mono.wav
# loudness / peaks
ffmpeg -i audio/dub_mix.wav -af volumedetect -f null -
ffmpeg -i audio/dub_mix.wav -af loudnorm=print_format=summary -f null -     # integrated LUFS
# speed up a TTS clip by 8% without pitch change (keep <= 1.15 for natural speech)
ffmpeg -i voices/tts/s0003.mp3 -af atempo=1.08 tmp/s0003_fast.wav
# trim leading/trailing silence of a TTS clip
ffmpeg -i in.mp3 -af "silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse" out.wav
# find silences (gaps between lines)
ffmpeg -i audio/vocals.wav -af silencedetect=noise=-35dB:d=0.4 -f null - 2>&1 | grep silence_
# cut a listening sample
ffmpeg -ss 12.5 -t 6 -i audio/vocals.wav tmp/sample.wav
```

## Video

```sh
# one frame at 12.3 s (fast seek: -ss before -i)
ffmpeg -ss 12.3 -i "$IN" -frames:v 1 -q:v 2 subtitles/frames/check.jpg
# replace the audio track with the dub mix (no video re-encode) -> quick preview
ffmpeg -i "$IN" -i audio/dub_mix.wav -map 0:v:0 -map 1:a:0 -c:v copy -c:a aac -b:a 192k -shortest tmp/preview.mp4
# low-res preview for the GUI
ffmpeg -i "$IN" -vf scale=-2:480 -c:v libx264 -preset veryfast -crf 28 -c:a aac -b:a 96k tmp/preview_480p.mp4
# overlay a full-frame PNG (e.g. a text box) between 2 and 5 s
ffmpeg -i "$IN" -i box.png -filter_complex "[0:v][1:v]overlay=0:0:enable='between(t,2,5)'" -c:a copy out.mp4
# cover a region (normalized x,y,w,h from burned_in_region.json) with a black box, 1920x1080 example
ffmpeg -i "$IN" -vf "drawbox=x=0.107*iw:y=0.822*ih:w=0.788*iw:h=0.09*ih:color=black@1:t=fill" -c:a copy tmp/covered.mp4
# make AV1/VP9 sources editable: re-encode to H.264
ffmpeg -i "$IN" -c:v libx264 -crf 18 -preset medium -c:a aac -b:a 192k tmp/h264.mp4
```

## Test media

```sh
ffmpeg -f lavfi -i testsrc2=size=1280x720:rate=25:duration=30 -f lavfi -i "anoisesrc=color=pink:amplitude=0.03:duration=30" \
  -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest test.mp4
say -v Samantha -o line.aiff "Hello there"     # macOS TTS voices: say -v '?'
```
