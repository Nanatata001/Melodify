# Melodify — automatic fingering design

## 1. Executive summary

**Run two independent fingering algorithms on the device, automatically, before transcription results are saved into the project.** Keep the existing worker responsible for transcription and technique detection.

| | Guitar | Isan phin |
|---|---|---|
| Recommended algorithm | Beam-search dynamic programming over hand shapes | Exact dynamic programming over melody, open strings and simultaneous positions |
| Main optimization | Hand movement, chord feasibility, finger availability, speed | Idiomatic melody strings, scale frets, open-string use, ornaments |
| Target runtime, 3-minute song | 100–250 ms | 10–60 ms |
| Additional server computation | None | None |
| User action required | None | None |

The runtime figures above are **engineering targets**, pending device benchmarks.

The current implementation is a good foundation. It already considers hand positions across a phrase. The biggest weaknesses are simultaneous notes, missing timing information, shared guitar/phin assumptions, incomplete capo support and protection of manual corrections.

### Measured evidence

I ran the existing production TypeScript directly in memory using Node 26.14.0 and compared the current Smart Fingering solver with the older string mapper.

| Synthetic test | Current Smart Fingering | Older mapper |
|---|---:|---:|
| Guitar, playable simultaneous pairs assigned to the same string | 81/418 (19.4%) | 0/418 |
| Phin, playable simultaneous pairs assigned to the same string | 53/156 (34.0%) | 0/156 |

The sweep covered ascending pitch pairs up to one octave apart, with at least one distinct-string solution spanning at most three frets for guitar or four for phin, excluding open strings from the stretch calculation.

These are synthetic failure rates, not estimates of real-song error rates. They demonstrate a specific, fixable problem.

**Expected gain:** eliminate avoidable simultaneous-string collisions, reduce difficult movements during fast passages, improve phin-specific positioning and remove the need to press Smart Fingering after every upload. The actual improvement in human playability needs player evaluation.

---

## 2. Current state and findings

### 2.1 The current Smart Fingering solver

`app/src/lib/v13/fingering.ts:33–111,119–181,188–295`

The existing solver uses Viterbi dynamic programming over the entire playable phrase.

Its state is:

```text
(string, fret, hand box)
```

The finger number is derived from the fret's offset within the box.

A box normally covers four frets, with a one-fret extension allowed in either direction. Open strings allow the hand to remain in its previous position.

Current costs include:

| Cost | Current weight |
|---|---:|
| Change hand position | 2.2 + 0.3 per fret |
| Cross strings | 0.25 per string |
| Same-string jump exceeding four frets | 8 + 0.8 per additional fret |
| Hammer-on/pull-off changing strings | 1,000 |
| Slide changing strings | 6 |
| Extended finger reach | 0.9 |
| Non-melody string | 1.0 |
| Higher fret | 0.04 per fret |
| Open string in open position | −0.3 |
| Preferred pentatonic box | −0.15 |

The shared preferred boxes are `0, 5, 7, 9, 12`. The position selector targets `0`, `5` and `9` for Open, Mid and High.

Complexity is **O(NK²) time and O(NK) memory**, where N is the number of notes and K is the number of candidate states per note.

### 2.2 Important weaknesses

| Finding | Evidence | Consequence |
|---|---|---|
| No timing in solver input | `fingering.ts:33–41`, `score-bridge.ts:208–216` | A 70 ms transition costs the same as a two-second transition. |
| No simultaneous hand state | `fingering.ts:143–148,245–285` | Two pitches can occupy the same string simultaneously. |
| Finger assignment is deterministic | `fingering.ts:135–140` | Different chord notes can receive the same finger without a valid barre. |
| Shared guitar and phin cost model | `fingering.ts:69–111,152–154` | Instrument-specific playing techniques receive limited consideration. |
| No explicit phrase breaks at rests | `fingering.ts:231–242` | Long silences still incur movement costs. |
| Missing note times sorted as zero during rearrangement | `score-bridge.ts:233–236` | Manually composed material can be solved in the wrong order. |
| Invalid stored frets can be silently corrected on locked notes | `fingering.ts:215–222`, `score-bridge.ts:248–254` | A protected manual position can change. |
| Fallback accepts any finite fret | `score-bridge.ts:426–438` | Impossible guitar fret numbers can reach the sheet. |

I reproduced the following cases:

- Simultaneous MIDI `64 + 67` becomes string 1 fret 0 and string 1 fret 3 on both instruments.
- Guitar MIDI `90` and `30` render as fret `26` and `−10`.
- Locked guitar MIDI `64`, string 2 fret 8, is silently changed to fret 5.
- The existing phin octave-pair fixture at `eval/fixtures/mapper/cases.json:85–145` places its first two notes on string 2 frets 0 and 8.

The collision is visible to users. `app/src/lib/v13/export-tab.ts:52–70` selects only the first matching note per string at an onset. I confirmed that the second note of the MIDI `64 + 67` example disappears from the exported TAB.

### 2.3 Useful functionality already exists elsewhere

The earlier mapping implementation contains several features missing from Smart Fingering.

| Existing functionality | Location |
|---|---|
| Separate instrument parts | `app/src/lib/strings.ts:96–106` |
| 40 ms onset grouping with legato exclusions | `app/src/lib/strings.ts:73–92` |
| Phin distinct-string assignments and hand-span limits | `app/src/lib/strings.ts:138–174` |
| Guitar chord refitting | `app/src/lib/strings.ts:235–250` |
| Chord search and string bitmask | `profiles/guitar-chords.ts:8–49` |
| Web equivalent with capo support | `web/src/notemapper/mapper.ts:181–245,320–339` |

Reuse these rules and candidate-generation patterns. The guitar chord fitter currently selects one locally optimal shape. The proposed guitar solver should consider multiple shapes together with their preceding and following movements.

### 2.4 What the worker already handles

The worker already performs suitable preprocessing.

- Phin drone filtering and melody extraction — `worker/melodify/pipeline.py:292–318,968–980`.
- Tremolo detection and collapsing — `pipeline.py:982–983`.
- Hammer-on and pull-off feasibility, including actual phin fret availability — `pipeline.py:611–674`.
- Complete legato-chain string feasibility and reach — `worker/melodify/legato.py:495–514`.
- Guitar capo adjustment — `pipeline.py:891–895`.
- Technique, confidence, pairing and chain metadata — `pipeline.py:1007–1029`.

The worker does not return a final string/fret assignment.

One important loss occurs in `app/src/lib/v13/backend-bridge.ts:186–211`. The conversion preserves basic pitch, timing, tremolo and tags, but drops useful fields including `part`, `voice_role`, `legato_group_id` and `legato_cluster`.

**Recover this existing information before adding more expensive algorithmic logic.**

### 2.5 Measured performance

I benchmarked `applySmartFingering` using the existing repeating phrase from `app/tests/v13-fingering-perf.test.ts:4–16`, with real instrument-specific fret conversion, five warmups and 30 measured runs.

Three minutes of continuous sixteenth notes at 120 BPM gives 1,440 notes.

| Instrument | Notes | Median | P95 |
|---|---:|---:|---:|
| Guitar | 1,440 | 24.1 ms | 33.3 ms |
| Guitar | 2,000 | 41.4 ms | 50.6 ms |
| Phin | 1,440 | 10.9 ms | 13.4 ms |
| Phin | 2,000 | 16.5 ms | 24.4 ms |

These are desktop Node measurements. They establish a useful baseline and leave room for a richer algorithm.

**The current performance test needs correction.** It omits `phinFrets: true` and validates pitch as `open + fret`. In my reproduction, 666 of its 2,000 phin assignments produced the wrong physical pitch when checked against the actual fret map. With the correct option, that dropped to zero.

Production `score-bridge.ts:237–245` already supplies the correct flag.

---

## 3. Guitar algorithm

### 3.1 Instrument constraints

The repository defines:

- Standard tuning, highest string first — `[64, 59, 55, 50, 45, 40]`.
- Maximum physical fret — 19.
- Capo — integer 0–7.

Evidence: `profiles/guitar.json:4–12`, `app/src/lib/music.ts:59–64,105–124`, `worker/melodify/server.py:1077–1088`.

For capo position `c`:

```text
effectiveOpen[s] = standardOpen[s] + c
relativeFret      = midi - effectiveOpen[s]
maximumFret       = 19 - c
```

MIDI pitch stays unchanged. All displayed fret numbers are capo-relative.

### 3.2 Options considered

| Approach | Quality potential | Computation | Decision |
|---|---|---|---|
| Existing Viterbi plus local chord repair | Good for melodies, limited chord continuity | Low | Fallback |
| Exhaustive DP over hand shapes and finger combinations | Highest within the modeled constraints | Potentially very large | Small-test reference |
| **Bounded beam DP over hand shapes** | High, with controllable search | Predictable with explicit limits | **Recommended** |

Six simultaneous pitches can have up to `6! = 720` distinct string permutations before fret, hand and finger feasibility pruning. Exhaustive finger enumeration increases this further.

### 3.3 Recommended design

Implement a pure TypeScript solver in `app/src/lib/v13/fingering-guitar.ts`.

#### Step A — Construct playing events

1. Resolve actual note times, including notes without explicit timestamps.
2. Separate instrument parts.
3. Group overlapping attacks within 40 ms of the first onset.
4. Exclude sequential legato and slide chains from chord grouping.
5. Track sustained notes across later attacks.
6. Allow approximately 30 ms of release-time uncertainty.
7. Reset movement costs after at least 400 ms of silence with no sustained notes.

The 40 ms grouping comes from existing code. The release tolerance and rest threshold are initial proposals to validate.

Chord symbols remain annotations, consistent with `score-bridge.ts:374–385`. They should never generate additional pitches.

#### Step B — Generate feasible hand shapes

Each candidate represents:

```text
hand position
occupied strings and frets
finger assignment
sustained notes and release times
optional barre
previous melody position
```

Apply hard constraints first:

- Exact pitch reconstruction.
- Valid capo-relative fret.
- One sounding pitch per string.
- Existing locked positions.
- At most four fretting fingers.
- No reuse of an occupied finger unless a valid barre permits it.
- Hammer-on and pull-off chains remain on one feasible string.
- Slides require a continuous string and fretted endpoints.

Enumerate the most constrained notes first, using the existing string-bitmask approach from `profiles/guitar-chords.ts:25–49`.

Support ordinary index-finger barres and partial barres. Reject a barre that would prevent a required open or lower-fretted string from sounding.

For example, the open E-major shape `0–2–2–1–0–0`, low to high, normally needs separate finger assignments for the two fret-2 notes. The present `fingerFor()` assigns both the same finger.

#### Step C — Optimize the phrase

Recommended initial limits:

| Parameter | Starting value |
|---|---:|
| Retained beam states | 16 |
| Candidate shapes per onset | 24 |
| Chord-search expansions per onset | 256 |
| Look-ahead for constrained notes | 4 onsets |
| Ordinary hand width | 4 frets |
| Optional extension | 1 fret |

Use whole-phrase backtracking. The short look-ahead helps protect candidates that will be needed by an upcoming lock, chord or legato chain.

Retain diverse candidates across strings and hand positions. Preserve feasible paths leading into protected notes during pruning.

### 3.4 Starting cost function

The following weights are proposed calibration values. Several deliberately retain the existing solver's successful behavior.

| Guitar cost | Initial weight |
|---|---:|
| Hand-position shift | `2.2 + 0.30 × distance` |
| Adjacent string crossing | `0.25 × strings crossed` |
| Same-string jump beyond four frets | `8 + 0.8 × excess` |
| One-fret extension | `0.9` |
| Simultaneous fretted span beyond three | `2 × excess²` |
| Same finger moving to another fret | `0.35` |
| Barre | `1.5 + 0.25 × additional strings` |
| Higher fret | `0.04 × fret` |
| Open string | `−0.30` |
| Familiar position | `−0.15` |
| Reuse of an already held compatible position | `−0.35` |
| Slide movement | `0.4 + 0.05 × distance` |
| Distance outside preferred position | `0.6 × distance` |

For fast passages, multiply movement costs by:

```text
speedFactor = clamp(200 / onsetIntervalMs, 1, 2.5)
```

A difficult shift during a 100 ms passage therefore costs twice its ordinary value.

Open strings should permit preparation for the next hand position. Sustained fretted notes continue to constrain movement.

### 3.5 Complexity and performance

Let:

- `G` = number of onset groups
- `B` = retained beam width, 16
- `C` = candidate shapes, 24
- `D` = bounded chord generation work, 256

Then:

```text
Time    O(N log N + G × (D + B × C))
Memory  O(G × B) backpointers
```

At 1,440 onsets, the main beam performs at most **552,960 transition comparisons** with those limits, plus candidate generation.

Use rolling cost arrays, compact backpointers and precomputed MIDI-to-position tables.

**Target runtime:** 100–250 ms on a representative mid-range phone for a dense three-minute song.

The expected quality improvement comes from jointly optimizing chords, held notes, finger availability and movement speed.

---

## 4. Isan phin algorithm

### 4.1 Actual phin model in Melodify

The repository already documents an exact **software fret layout**.

`profiles/phin.json:4–18`, `app/src/lib/music.ts:57–78,88–90`

| Property | Lai Yai / Am | Lai Noi / Gm |
|---|---|---|
| String 1 | E4 — MIDI 64 | D4 — MIDI 62 |
| String 2 | A3 — MIDI 57 | G3 — MIDI 55 |
| String 3 | E3 — MIDI 52 | D3 — MIDI 50 |
| Home note | A | G |
| Do | C | B♭ |
| Pentatonic pitches | A C D E G | G B♭ C D F |
| Primary melody strings | 1 and 2 | 1 and 2 |
| Open drone | String 3, E3 | String 3, D3 |

String 1 is identified as the primary melody string in the profile.

The physical fret-to-semitone mapping is:

| Physical fret | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Semitones | 0 | 1 | 2 | 3 | 5 | 7 | 8 | 10 | 12 | 13 | 15 | 17 | 19 | 20 | 22 | 24 |

This distinction is essential. Physical fret 8 is an octave above the open string.

The v1.3 bridge also supports Em `[64,59,52]` at `score-bridge.ts:155–173`. There is no matching Em lai definition in `profiles/phin.json`. Support its actual tuning with conservative fingering preferences until a player supplies validated stylistic rules.

### 4.2 Options considered

| Approach | Assessment |
|---|---|
| Existing shared box solver | Fast, but the fixed guitar-like positions provide limited phin-specific behavior. |
| Greedy preference for strings 1–2 and open notes | Extremely cheap, but makes poor decisions before ornaments and large movements. |
| **Exact DP over phin melody positions and simultaneous assignments** | Small state space, instrument-specific and globally optimized. Recommended. |

### 4.3 Recommended design

Implement a separate `app/src/lib/v13/fingering-phin.ts`.

Optimize the following state:

```text
melody string and physical fret
currently sounding string assignments
last occupied fretted hand position
```

There is no guitar barre search or fixed chromatic hand-box model.

#### A. Generate actual playable positions

Use the existing `fretForSemitones(..., true)` helper.

```text
fret = lookup(midi - open[string])
```

If the lookup fails, the pitch is unavailable on that string.

Never silently round a note to the nearest scale fret. For example, MIDI 63 is unavailable on the modeled Yai phin, as already tested in `app/tests/v13-score-bridge.test.ts:482–489`.

#### B. Optimize melody and open strings

Prefer:

- String 1 for naturally reachable higher melody.
- String 2 for lower melody and home-note returns.
- Open strings where they preserve a comfortable phrase.
- String 3 for an explicitly present drone, octave support or necessary lower melody.

A natural starting pattern derived directly from the tuning and fret map is:

| Yai pitch | String | Physical fret |
|---|---:|---:|
| A3 | 2 | 0 |
| C4 | 2 | 3 |
| D4 | 2 | 4 |
| E4 | 1 | 0 |
| G4 | 1 | 3 |
| A4 | 1 | 4 |

The same shape transposes down two semitones for Noi.

Use these positions as soft preferences. A long legato phrase may require a different string.

#### C. Handle drones and octave pairs

The worker already removes many drone notes. Its current octave-pair detection is disabled by default.

Evidence: `worker/melodify/pipeline.py:132–142,292–318`.

The phin solver should:

- Never invent a missing drone.
- Preserve an explicitly transcribed drone.
- Allow independent low open-string melody notes.
- Assign simultaneous octave partners to distinct strings.
- Prefer matching physical frets across strings 1 and 3 when musically appropriate, since their open pitches are an octave apart.

#### D. Handle fast lai patterns

The repository contains useful phrases in:

- `eval/truth/phin-teykhong-01.txt:8–18`
- `eval/truth/phin-lumploen-01.txt:8–17`
- `worker/tests/test_tremolo.py:20–60`

Use their repeated attacks, melodic turns and off-scale notes as regression inputs.

Keep an intentional repeated pitch on the same position where practical. A collapsed tremolo remains a single sustained note. Rapid hammer-ons and pull-offs should retain their one-string chain.

The exact stylistic preferences of experienced Isan phin players are not established by these files. The profile itself asks for player confirmation.

### 4.4 Starting cost function

| Phin cost | Initial weight |
|---|---:|
| Higher physical fret | `0.06 × fret` |
| Above physical fret 7 | `0.30 × excess` |
| String 3 carrying ordinary melody | `1.0` |
| Change melody string | `0.60` |
| Open melody string | `−0.30` |
| Open home note at phrase ending | Additional `−0.20` |
| Matching-fret octave support | `−0.25` |
| Changing position on rapid repeated pitch | `2.0` |
| Same-string jump beyond four physical frets | `4 + 0.5 × excess` |
| Simultaneous fretted span beyond four | Reject when a narrower complete solution exists |
| Fast movement below 150 ms | Multiply movement by `1.75` |
| Hand-position preference | `0.3 × physical frets outside region` |

Adapt the existing scaled movement model from `app/src/lib/strings.ts:40–52` to the real phin fret spacing.

For fretted anchors `a` and `b`, where `steps` is `PHIN_FRET_STEPS`:

```text
movement =
  0.30 × abs(steps[a] - steps[b])
  / (1 + (steps[a] + steps[b]) / 24)
```

This is a proposed proxy for physical movement. The repository provides semitone offsets but does not establish measured hand travel or instrument-specific neck dimensions.

The pentatonic key should influence preferred paths and resolutions. A pitch-only scale penalty would be constant across all placements of the same note and would not improve string choice.

### 4.5 Complexity and performance

Three strings permit at most six full distinct-string assignments per simultaneous group.

Use a deterministic fretted anchor, such as the lowest occupied positive fret. An all-open group can retain the previous anchor from `0–15`.

Under these assumptions, fully placeable groups need at most 21 states. Resolve overfull or impossible groups separately.

```text
Time    O(N log N + G × P²)
Memory  O(G × P)
P       ≤ 21 for the normal complete-assignment model
```

At 1,440 onsets, the conservative bound is approximately **635,000 transition comparisons**, with ordinary single-note passages usually having far fewer states.

**Target runtime:** 10–60 ms on a representative phone.

### 4.6 Two upstream phin issues to fix

1. **Lai and tuning can disagree.** The clip modal submits tuning without a matching lai at `transcribe-clip-modal.tsx:104–113`. The worker resolves these independently at `worker/melodify/profiles.py:28–46`. Choosing Noi can therefore retain the default Yai scale. Submit and persist matching settings.
2. **The worker's phin range is fixed at MIDI 52–88.** Noi physically reaches 50–86. `pipeline.py:278–289,969–970` can octave-fold the low D3 before fingering sees it. Derive the processing range from the selected tuning and fret steps, then regression-test the worker and mirrored web pipeline separately.

Neither change requires additional heavy server computation.

---

## 5. Automatic application and protection of edits

### 5.1 Proposed data flow

```text
Audio upload
    ↓
Existing worker transcription
    ↓
Pitch events + technique metadata
    ↓
Composition items
    ↓
Resolve instrument, tuning, capo and timing
    ↓
Guitar solver OR phin solver, on device
    ↓
Validate assignments and protected notes
    ↓
Save project with stringIdx and fret
    ↓
Open Score with finished TAB
```

### 5.2 Exact integration points

| Path | Current behavior | Proposed change |
|---|---|---|
| Studio transcription | `app/src/components/v13/studio/transcribe-clip-modal.tsx:104–138` | Capture tuning, lai, capo and preference when submitting. |
| Completed Studio job | `app/src/lib/v13/clip-transcription.ts:17–50` | Run the solver before assigning `compositionItems` at line 45. |
| Resumed queue job | `clip-transcription.ts:67–83` | Uses the same completion hook automatically. |
| Original upload flow | `app/src/app/processing.tsx:189–202` | Continue through the existing section import. |
| Section-to-project conversion | `app/src/lib/v13/transcription-import.ts:10–31,34–75` | Arrange fresh imported items before creating the project. |
| Existing project migration | `app/src/lib/v13/legacy-migration.ts:24–31` | Preserve historical manual choices and avoid blindly rearranging migrated projects. |

Keep `applySmartFingering()` in `score-bridge.ts` as the common entry point. Extend its options and dispatch to the two dedicated solvers.

This keeps the import code independent of algorithm details.

### 5.3 Preserve user edits

Current behavior already provides a useful foundation:

- `app/src/types/v13.ts:39–60` defines `fingerLocked`.
- `score-editor-panel.tsx:112–145` locks explicit string and fret changes.
- `app/src/app/(tabs)/score.tsx:109–116` locks notes inserted through an explicit neck position.
- `app/src/components/v13/score/editor-items.ts:12–29` records edit operations.
- `app/src/state/v13-store.ts:184–201` provides undo history.

However, pitch edits, timing changes, technique edits and some inserted notes do not currently acquire equivalent protection.

I recommend extending note ownership with one optional field:

```ts
userEdited?: boolean;
```

Continue using the existing `fingerLocked` for explicit physical-position choices.

| Note state | Rearrangement behavior |
|---|---|
| Automatically assigned, untouched | Free to optimize |
| Explicit string/fret edit | Hard anchor |
| Manually edited note with a valid placement | Preserve its position |
| Manually inserted note without a placement | Assign once, then preserve |
| Incompatible locked position after tuning change | Preserve the edit and flag the conflict |
| Pitch outside the instrument | Preserve pitch, show unresolved TAB |

Every mutation path must mark the affected notes, including keyboard shortcuts, moving, nudging, inserting and merging tremolo.

Automatic fingering should write only placement fields. Preserve IDs, MIDI, duration, timing, articulation, uncertainty flags, raw events and correction history.

The existing tuning-change handler at `score.tsx:174–188` can clear `fingerLocked` when a placement becomes invalid. Change that behavior to report a conflict.

### 5.4 Re-running transcription safely

This needs separate treatment from re-running fingering.

Currently `clip-transcription.ts:35–48` replaces the entire composition and clears `editOps`.

Also, generated note IDs depend on event index and start time at `backend-bridge.ts:201`. They are unreliable for matching separate transcription runs.

Recommended policy:

- **Rearrange existing notes:** optimize only untouched notes around protected anchors.
- **Duplicate completion of the same job:** ignore it.
- **New transcription into an untouched project:** apply normally.
- **New transcription into an edited project:** preserve the original, save the new result as a separate project when correspondence is uncertain.
- **Background completion:** verify the project ID, queue ID and score revision again before writing. Keep pending results when the intended project is unavailable.

For legacy sections, use `section.origNotes` and stable note IDs to identify edits where possible. The original data is available at `app/src/state/store.ts:30–38` and `app/src/lib/transcribe.ts:148–151`.

### 5.5 Capo and persistence

Capo handling requires an end-to-end change. The older app already supports it, but the v1.3 project and solver options lack it.

Add optional `capo` to:

- `app/src/types/v13.ts` — `StudioProject`
- `app/src/lib/api.ts` — transcription result
- `app/src/lib/v13/backend-bridge.ts` — request, result and shared-score types
- `app/src/lib/v13/storage.ts:48–56` — pending transcription
- `app/src/lib/v13/score-bridge.ts` — tuning resolution and sheet options

Propagate the resolved capo to Score, editor, fretboard, Publish, shared score, TAB and MusicXML export/import.

The cloud project schema already allows additional fields at `worker/melodify/project_routes.py:31–40`. Public sharing has an explicit allowlist at `worker/melodify/shares.py:36–51`, which must include capo.

### 5.6 Keep the button

Rename **Smart Fingering** to **Re-arrange Fingering**.

Keep Auto / Open / Mid / High as optional preferences for a deliberate rearrangement. The existing UI lives at `score.tsx:330–332,375,548–550`.

The operation should:

- Preserve protected notes.
- Produce one undoable change.
- Report changed, preserved and unresolved counts.
- Do nothing when the result is unchanged.

Update the labels in all six language files.

Finally, avoid running the expensive solver repeatedly during rendering. Score and its editor currently build overlapping sheets at `score.tsx:87–104` and `score-editor-panel.tsx:93–110,189–190`. Share the computed sheet and use a fast path for existing validated placements.

---

## 6. Quality measurement

### 6.1 Hard correctness requirements

These should be release blockers.

| Metric | Required result |
|---|---:|
| Assigned positions reconstruct the original MIDI | 100% |
| Protected manual positions overwritten | 0 |
| Avoidable simultaneous-string collisions | 0 |
| Invalid fret or string numbers displayed | 0 |
| Notes lost or silently transposed | 0 |
| Feasible hammer-on/pull-off chains broken | 0 |
| Identical repeated rearrangement changes | 0 |

Impossible inputs must remain visible as unresolved notes.

### 6.2 Playability metrics

Measure these independently for guitar and phin:

| Metric | Purpose |
|---|---|
| Hand shifts per bar | Overall movement |
| Total and maximum hand travel | Difficult position changes |
| Maximum simultaneous fretted span | Chord stretch |
| Same-string jumps over four frets | Avoidable reaches |
| Fast shifts per 100 notes | Speed-sensitive difficulty |
| String crossings per phrase | Picking and melody continuity |
| Repeated-note position changes | Tremolo and phrase consistency |
| Broken technique chains | Articulation feasibility |
| String/fret agreement with player references | Human validation |
| Manual corrections per 100 notes | Practical usefulness |

Do not judge quality using the solver's own cost alone. That would reward whichever algorithm defined its scoring function.

### 6.3 Fixtures to build

**Guitar**

- The reported `8 → 6 → 11 → 8` phrase from `app/tests/v13-score-bridge.test.ts:339–356`.
- Open chords, barre chords and partial barres.
- Sustained bass with moving melody.
- Arpeggios and near-simultaneous strumming.
- Fast scalar runs at several tempos.
- Capo positions 0, 2, 5 and 7.
- Late locked notes requiring earlier preparation.
- Impossible chords and conflicting locks.

**Phin**

- Yai and Noi transposed equivalent phrases.
- Open-string home-note returns.
- Real scale-fret gaps and top-fret boundaries.
- Drone notes and octave pairs.
- Two-to-four-note legato chains.
- Intentional two- and three-hit repeated figures versus tremolo.
- Passing notes outside the pentatonic scale.
- Tey Khong and Lam Ploen excerpts.
- Em tuning with conservative defaults.

Existing useful starting points include:

| Existing fixture or test | Coverage |
|---|---|
| `eval/fixtures/mapper/cases.json:85–145` | Phin octave pair |
| `eval/fixtures/mapper/cases.json:368–437` | Guitar open chord |
| `eval/fixtures/mapper/cases.json:521–573` | Guitar capo chord |
| `web/src/notemapper/mapper.test.ts:157–166,252–367` | Capo, span, legato and simultaneous groups |
| `app/tests/phin-scale-frets.test.ts:5–17` | Physical fret correctness |
| `worker/tests/test_onsets_legato.py:36–41,380–396` | Legato feasibility |
| `worker/tests/test_tremolo.py:20–60` | Tremolo versus repeated notes |

The mapper fixture's expected positions are generated by the web implementation, as documented at `web/src/notemapper/parity.test.ts:1–5`. They are useful regression data but do not establish human-optimal fingering.

### 6.4 Human evaluation

Build a separate collection of player-approved reference fingerings.

Suggested initial dataset:

- 20 guitar excerpts.
- 20 phin excerpts, balanced between Yai and Noi.
- At least two experienced players per instrument where available.
- Multiple acceptable positions for ambiguous passages.
- Separate development and held-out sets.

Compare the existing solver, legacy mapper and proposed solver on identical pitch events.

Use blind A/B evaluation at the intended tempo. Record whether the player can perform the phrase comfortably and which positions they change.

Proposed initial acceptance criteria:

- At least 20% fewer manual placement corrections.
- At least 20% fewer difficult fast shifts.
- New algorithm preferred in at least 65% of non-tied player comparisons.
- No regression in hard correctness.

These are proposed acceptance targets, not measured improvements.

The current evaluation suite focuses on transcription accuracy, as shown in `worker/melodify/evalrun.py:26–35`. Add a separate fingering benchmark under `eval/fixtures/fingering/` and keep audio transcription metrics independent.

### 6.5 Performance budget

Replace the current loose four-second performance gate with realistic measurements.

| Workload | Guitar target P95 | Phin target P95 |
|---|---:|---:|
| 500 notes | 100 ms | 40 ms |
| 1,440 notes | 250 ms | 60 ms |
| 2,000 notes | 350 ms | 100 ms |
| Dense 2,000-note stress case | 500 ms | 150 ms |

Measure production builds on representative Android and iOS devices, plus web. Use repeated warm and cold runs and measure peak memory.

Keep a looser Jest threshold for shared CI machines. Use deterministic search-expansion limits alongside timing gates to catch complexity regressions.

---

## 7. Step-by-step implementation plan

| Step | Work | Main files | Effort |
|---|---|---|---|
| 1 | Correct the phin performance test and capture today's failures as regression tests | `app/tests/v13-fingering-perf.test.ts`, `v13-score-bridge.test.ts` | S |
| 2 | Preserve timing, part, octave-pair and legato metadata through import | `types/v13.ts`, `backend-bridge.ts`, `transcription-import.ts` | M |
| 3 | Implement consistent capo and lai context across import, display, editing and export | `music.ts`, `score-bridge.ts`, `api.ts`, `storage.ts`, clip modal, export files, `shares.py` | M |
| 4 | Protect manual edits, validate locks and prevent stale transcription writes | `score-editor-panel.tsx`, `editor-items.ts`, `score.tsx`, `clip-transcription.ts`, `v13-store.ts` | M |
| 5 | Extract common timing, pitch validation and solver dispatch | `fingering.ts`, `score-bridge.ts`, reuse `strings.ts` rules | M |
| 6 | Implement the dedicated phin DP | New `fingering-phin.ts`, `app/tests/v13-fingering-phin.test.ts` | M |
| 7 | Implement guitar chord generation, hand-state beam and sustain constraints | New `fingering-guitar.ts`, `profiles/guitar-chords.ts`, guitar tests | L |
| 8 | Automatically arrange both transcription import paths | `clip-transcription.ts`, `transcription-import.ts`, `legacy-migration.ts` | M |
| 9 | Optimize sheet rendering and rename the button | `score.tsx`, `score-editor-panel.tsx`, `score-bridge.ts`, six translations | S |
| 10 | Validate device performance and tune costs against player-approved fixtures | Performance tests, `eval/fixtures/fingering/` | L |

### Implementation order

I would deliver this in three stages.

**Stage 1 — Correctness and automatic application**

Steps 1–5 and 8. Ship automatic placement using the existing solver as an interim engine, with distinct-string protection for simultaneous notes.

**Stage 2 — Instrument-specific quality**

Implement the phin algorithm first because its state space is smaller. Then implement the guitar beam solver. Keep the import interface unchanged.

**Stage 3 — Player validation and optimization**

Tune weights, verify exports and persistence, benchmark real phones and remove redundant rendering work.

### Risks and fallbacks

| Risk | Mitigation |
|---|---|
| Guitar chord candidate explosion | Bounded generation, beam width and reach pruning |
| Slow device | Reduce beam width from 16 to 8, then use the existing solver for simple monophonic segments |
| Beam removes a necessary path | Reserve lock-compatible paths and retry the affected phrase with a wider beam |
| No physically valid complete assignment | Preserve notes and show unresolved positions |
| Incorrect inferred legato | Preserve user edits and flag incompatible technique constraints |
| Incorrect phin stylistic assumptions | Keep bonuses soft and validate with players |
| Background job overwrites edits | Check project, queue and score revision before committing |
| Repeated rendering becomes expensive | Persist placement and share the computed sheet |

Any fallback must retain hard pitch, lock and simultaneous-string validation.

---

## Final recommendation

The highest-value architecture is **a shared import and validation layer, a dedicated guitar beam solver, and a dedicated phin melody-position solver**.

Everything can run locally in TypeScript using existing dependencies. There is no need for another AI model, GPU, additional inference endpoint or server-side search.

The first priority should be fixing collisions and protecting manual work. Those improvements have demonstrated user-facing value even before introducing the more advanced ergonomic models.

**Verification limits:** No repository files were changed. Jest was blocked by the sandbox's temporary-index write restriction, and elevated approval failed. The reported measurements came from executing the production TypeScript directly in memory.  
**Remaining risk:** New solver runtimes and human playability gains remain unverified until implementation, device benchmarking and experienced-player evaluation.