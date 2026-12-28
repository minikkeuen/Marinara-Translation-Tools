# Marinara-Translation-Tools
AI translation presets, per-chat and reusable global/character glossaries (manual import and per-character collection; native auto-import control hidden, Shell auto-import unchanged), optional user-provided setting context, optional incoming-first previous-message context, and character voice instructions for Marinara Engine. Optional streaming split translation for official Engine 2.5.3 supports ordinary and merged roleplay and explicit retry of failed chunks. Marker-based model switching is independently configurable for AI response translation.

Downloads:
- GitHub Releases

Illustrated user guide (Korean): [Open the guide](https://minikkeuen.github.io/Marinara-Translation-Tools/) · [HTML source](docs/index.html)

Usage and structure: [README-KO.md](README-KO.md)

Release history: [CHANGELOG.md](CHANGELOG.md)

Branching a chat in the Marinara UI copies its per-chat extension settings to the new branch. The extension store has no conditional write: saves are queued within one tab only, so a simultaneous save from another tab or client can be lost.
