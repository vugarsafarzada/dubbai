# Voice cast (ElevenLabs)

`cast.json` is an optional list of preferred voices. In `auto` casting the voice-director checks it first, but if it
is empty or has no fitting voice it picks a voice itself from ElevenLabs via the MCP (`creative_list_voices`).
An empty cast is never a blocker (owner rule 2026-12-01).
Use the ElevenLabs **voice_id** as the key (names can repeat or change; ids do not). Keep a readable `name` too.

```json
{
  "voices": [
    {
      "voiceId": "<ElevenLabs voice_id>",
      "name": "Murad",
      "gender": "male",
      "ageRange": "25-35",
      "accent": "neutral",
      "tone": "warm, energetic, friendly",
      "languages": ["az", "tr", "en"],
      "settings": { "stability": 0.5, "similarityBoost": 0.8, "style": 0.3, "speed": 1.0 },
      "goodFor": ["young male lead", "vlogger", "comedy"],
      "notes": ""
    }
  ]
}
```

How to find a voice_id: ElevenLabs web app > Voices > open the voice > "ID" (copy), or ask the chef to list your
voices through the ElevenLabs MCP (`search_voices` / `list voices`) and add the ones you name.

Casting rules (from CLAUDE.md): one cast voice per original speaker for the whole video, distinct voices for distinct
speakers, matched by gender, age and energy. Aim for at least 3 male and 3 female voices of different ages and
energies so casting always has options. Add them from the GUI (Assets page) or by telling the chef.
