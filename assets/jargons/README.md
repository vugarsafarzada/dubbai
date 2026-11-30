# Jargons

Street/informal words that make a translation feel natural and friendly. Stored per **language** and per **group**
(dialect, region or register). Groups are never mixed.

```
assets/jargons/<lang>/<group>.json      e.g. assets/jargons/az/baku-street.json
```

```json
{
  "language": "az",
  "group": "baku-street",
  "description": "Baku street slang between friends",
  "entries": [
    { "source": "qardaş", "jargon": "brat", "note": "friendly address between male friends", "addedAt": "2026-11-30T00:00:00.000Z", "sourceJob": null }
  ]
}
```

- `source`: the neutral word/phrase in the target language. `jargon`: what to say instead.
- Same `source` can map differently in another group (example: `qardaş -> brat` in `baku-street`,
  `qardaş -> qərdeş` in a regional group). That is why groups are separate files.
- A jargon group is used only when kickoff `useJargons` is true, only that one group, and only when translating INTO
  its language. An Azerbaijani group is never used for an English translation.
- New entries: when the owner says so during a job, the chef adds them to the group the owner names (ask if unclear),
  with `addedAt` and `sourceJob` set, and logs it in the job's PROGRESS_LOG.md.
