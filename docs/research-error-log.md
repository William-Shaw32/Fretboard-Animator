# Research Error Log

This file records research mistakes made while preparing Fretboard Animator animations, so that future assistants can see how real errors happened and avoid repeating them. Read it together with the [Research Guide](research-guide.md).

Add an entry whenever the user finds an error in a saved animation, or whenever you find one yourself during research. Put the newest entry first. Describe what happened plainly, including mistakes made by the assistant writing the entry. The goal is to learn, not to assign blame.

## Entry template

```markdown
## YYYY-MM-DD: Song, section (assistant)

**What was asked:** The song, recording, section, and timestamps the user gave.
**What went wrong:** The error in the saved or proposed animation, and how it was found.
**Root cause:** Why it happened. Name the specific step or assumption that failed.
**Fix:** What was changed in the animation.
**Rule:** The rule in the Research Guide that prevents it, added or updated if needed.
```

---

## 2026-12-08: What Is and What Should Never Be, tonal centers (Codex)

**What was asked:** Research the tonal centers of the full *Led Zeppelin II* studio bass animation and show where they change during playback.

**What went wrong:** The saved animation showed E major from start to finish. The user heard the chorus riff move up a whole step.

**Root cause:** The original review used the published whole-song key for the entire animation. It noticed the A-centered riff but missed that the band restates the same figure around B for two bars in each pass, including during the guitar solo. The original-key edition established the song's overall key and left the local changes to be checked against the arrangement.

**Fix:** Read the guitar score at each heavy entry and aligned its repeated riff with the archived bass measures. The chorus chord chart corroborated the A-to-B move. After the user's listening review, the saved animation shows A Mixolydian at bars 10, 27, 44, and 61 and B Mixolydian at bars 14, 31, 48, and 65. The key markers were checked and read back after saving. [Guitar score](https://guitaralliance.net/ROMTOP100/songs/what_is_and_what_should_never_be/led_zeppelin-what_is_and_what_s.pdf) · [Chorus chord chart](https://www.khmerchords.com/en/led-zeppelin/what-is-and-what-should-never-be)

On the user's listening pass, the F♯ arrival still pulled toward B, and the move to A pointed back to E. The agreed markers carry B Mixolydian through the F♯ arrival and show E (blues) from the A downbeat at bars 17, 34, 51, and 68 through the held E. That pass labeled Solo A as E major from the slide pickup in bar 36. The outro uses the plain E center from bar 70. Its bass figure repeatedly leads from D natural into E and uses both G natural and G♯ across the fade.

The user then questioned the E-major verse labels. The earlier reading gave too much weight to a piano/vocal edition's overall key. The verse vamp starts and ends on A13 around E9, and Alfred's studio guitar/vocal transcription lists A major. At the user's request, the three sung verses were changed to A major at bars 1, 19, and 53. The evidence check passed, and the library readback confirmed that only those three markers changed. [John Paul Jones on the verse harmony](https://www.guitarworld.com/artists/bassists/john-paul-jones-led-zeppelin-on-leaving-space) · [Alfred guitar/vocal transcription](https://www.musicnotes.com/sheetmusic/led-zeppelin/what-is-and-what-should-never-be/MN0038007)

The user also pointed out the same verse harmony under the quiet guitar solo. The A13–E9 vamp returns at bar 37, where Page lands on C♯ over A13. The first correction put the marker on that downbeat. The user wanted A major from the Solo A entrance, so the marker now starts with the section at the slide pickup, halfway through beat 1 of bar 36. The evidence check and library readback confirmed the exact alignment. [Guitar score, p. 3](https://guitaralliance.net/ROMTOP100/songs/what_is_and_what_should_never_be/led_zeppelin-what_is_and_what_s.pdf#page=3)

**Rule:** Follow the [key research procedure](research-guide.md#research-the-key-or-tonal-center). When a riff recurs at a new pitch, compare the parts over the entire phrase. Place a marker at the first sustained new center and check the point where the harmony returns.

## 2026-12-03: The Lemon Song, first bridge chorus (Codex)

**What was asked:** John Paul Jones' bass from the start of the bridge through one full 12-bar progression on `Led Zeppelin II`, approximately 2:58–3:31 on Spotify.

**What went wrong:** A minor transcription mismatch. The user found the first animation broadly good and heard a few differences. Both CoverSolutions and Bass Tabs By Jason showed a quarter-note opening E followed by a rest, where the first animation held the E for two beats. The video scores also showed gaps and shorter attacks in the turnaround.

**Root cause:** The first pass took the notes and timing from a single Guitar Pro transcription. The other sources helped locate the bridge. An independent check of the opening and turnaround would have caught the differences in note lengths and rests.

**Fix:** The revised animation uses the CoverSolutions rhythm and positions, checked against Bass Tabs By Jason and the Guitar Pro file, and keeps the Guitar Pro tempo of 88 BPM. It restores the opening and turnaround rests and revises notes and attacks across the chorus. The user found the revision much better. The check compared the transcriptions directly. The recording comparison is still open.

**Rule:** [Build one reading from several sources](research-guide.md#build-one-reading-from-several-sources). Cross-check written rests, repeated attacks, and transition bars against independent transcriptions before using the evidence check to verify the chosen reading.

## 2026-12-03: Ramble On, bass entry (Claude)

**What was asked:** Led Zeppelin, "Ramble On" (*Led Zeppelin II*), John Paul Jones' bass from where it enters (about 0:10 on Spotify) until the line repeats (about 0:20).

**What went wrong:** It took three attempts. The first ran at medium effort, and the third at max effort.
1. **First attempt (saved).** The animation had the right pitches but the wrong rhythm, and the user heard the mismatch. The real line is sparse. Each of the first three bars starts with a short note on beat 1, rests, and enters again on the "and" of 2, and the last bar ends with a quick sixteenth-note run. The animation used even, mostly on-the-beat notes, held some too long, and grouped the notes into the wrong bars.
2. **Second attempt (proposed, not saved).** The assistant proposed a new rhythm built from a subagent's reading of a Songsterr tab. The user then said the animation was "not right at all" and sounded as if nothing had changed. Nothing had: the proposal was never saved, so the app still played the first attempt. The proposal also had errors of its own.
3. **Third attempt (saved and approved).** The rhythm was read directly from two published transcriptions and checked against an evidence table before saving.

**Root cause:** Eight mistakes across the first two attempts.

In the first attempt:
1. **No source for the rhythm.** All four sources read were ASCII tabs or articles that described the line without notating it. ASCII tabs give pitches only. Instead of treating that as a gap, the assistant made up a rhythm from vague memory.
2. **A rhythm source was found and dropped.** The first search returned Bonedo's article, whose transcription is a linked PDF with full rhythm. The fetch agent reported that it couldn't open the PDF, and its summary of the rest of the page reported no durations. The assistant accepted both and moved on. The third attempt downloaded the same PDF with `curl.exe` and read it directly.
3. **Fitting rhythm to a timestamp.** The assistant divided the user's 10-second window by the tempo to decide there were "4 bars", then spread the notes across them. A timestamp is a check, never a source.
4. **A clue not followed.** One source quoted praise for Jones' "delicate control of note duration", which hinted that the note lengths and rests mattered. The assistant didn't pursue it.
5. **Saving a rhythm no source showed.** The report did call the rhythm approximate, but the rhythm itself was invented. The assistant should have kept searching for a rhythmic source, such as the Bonedo PDF it had already found.

In the second attempt:
6. **Encoding from summaries.** A subagent read the Songsterr tab, and the assistant worked from its summaries instead of the tab itself. The first report put a C♯ in the wrong pass of the phrase and called a note "dead". A second report with raw quotes corrected both, but the proposal still differed from both published editions in several places. For example, it held B2 too short in bar 1 and too long in bar 4, added an open D in bar 4, and used a tempo of 102 BPM that the subagent had marked unverified. The official edition says 98.
7. **Access rules not checked first.** When the assistant tried to download the tab data directly, Songsterr returned an access-policy error saying that AI agents and automated tools may not fetch its licensed tabs. The earlier fetches should not have been made either. The assistant stopped and deleted the downloads.
8. **Unclear about what the app played.** The proposal asked the user to confirm the rhythm before it was encoded, but never said plainly that the app still played the first attempt. The user played the animation and heard no change.

**Fix:** The third attempt replaced the first in the library as "Intro, from the bass entry to the first verse": 4 bars, 16 attacks, 98 BPM. The rhythm and positions come from Bonedo's PDF transcription by Oliver Poschmann and from the official edition's preview on Musicnotes, which agree on all 16 onsets. Pitch-only tabs confirmed the positions. Where the editions differ, the notes on beat 1 follow the official edition's eighths, and the C♯ at the end of bar 2 is left out, following Bonedo's separately notated intro. The evidence check matched every attack before saving, and the user approved the result.

**Rule:** The [Research Guide](research-guide.md) was created after the first attempt. Codex then rewrote it from its own successful animations, and Claude extended it after the third attempt. Its [rules for every animation](research-guide.md#rules-for-every-animation) cover each cause above. [Find sources that show the rhythm](research-guide.md#2-find-sources-that-show-the-rhythm), and [download and read them yourself](research-guide.md#3-get-and-read-the-sources) after checking access rules. Place the passage by [musical landmarks](research-guide.md#1-identify-the-recording-and-passage), not the time window. Check the JSON against a [bar-by-bar evidence table](research-guide.md#5-write-a-bar-by-bar-evidence-table) with the [evidence check](research-guide.md#9-verify-source-to-json-and-json-to-playback) before saving, and [tell the user what the library now plays](research-guide.md#10-save-replace-and-report).
