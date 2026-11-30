# ArtCraft

Desktop AI image/video IDE from storytold (https://github.com/storytold/artcraft). Installed on this Mac as
`/Applications/ArtCraft Launcher.app` (open with `open -a "ArtCraft Launcher"`).

What it is: compose in 2D, stage scenes in 3D, generate images and video with AI models. The client is open; most
generation runs on remote servers with credits. It is a GUI app, there is no CLI for scripted pipelines.

## When DubbAI uses it (optional, owner-driven)

- **Removing burned-in subtitles** instead of covering them: inpaint the subtitle band on keyframes when the owner
  wants a cleaner look than the cover box (manual, slow, costs credits; ask the owner first).
- Thumbnails / covers for the dubbed video.
- Visual fixes on single shots (logos, text in frame that should be translated).

Rules: ask the owner before spending credits, export results into `progress/<JOB_ID>/tmp/artcraft/`, log what was
done. Record usage tips in `LESSONS.md`.
