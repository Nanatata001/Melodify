# Exporting TAB in MusicXML 4.0 (guitar 6-string + Thai phin 3-string) for MuseScore / Guitar Pro / Dorico / Sibelius / Finale

Research date: 2026-12-18. MuseScore findings come from reading the importer and exporter source on the `main` branch, fetched that day:
- `src/importexport/musicxml/internal/import/importmusicxmlpass2.cpp`
- `src/importexport/musicxml/internal/export/exportmusicxml.cpp`

Raw URLs:
- https://raw.githubusercontent.com/musescore/MuseScore/main/src/importexport/musicxml/internal/import/importmusicxmlpass2.cpp
- https://raw.githubusercontent.com/musescore/MuseScore/main/src/importexport/musicxml/internal/export/exportmusicxml.cpp

## Q1. TAB staff elements: clef, staff-details, staff-tuning, capo, and line vs string numbering

### Takeaway
The two numbering schemes run in opposite directions:
- `<staff-tuning line="1">` is the **bottom** staff line, which is the lowest-pitched string.
- `<technical><string>1</string>` is the **highest-pitched** string.

So on an N-string staff, `string = N + 1 - line`. The clef is `<sign>TAB</sign>`. `staff-details` children must follow a fixed order. Always emit `<staff-lines>`, because MuseScore drops tunings without it.

### Cited Findings
- `<staff-tuning>` "specifies the open, non-capo tuning of the lines on a tablature staff". Its required `line` attribute counts lines **from bottom to top**. Children appear in this order: `tuning-step` (required), `tuning-alter` (optional), `tuning-octave` (required). — [W3C staff-tuning](https://www.w3.org/2021/06/musicxml40/musicxml-reference/elements/staff-tuning/)
- `<string>`: "String numbers start with 1 for the highest pitched full-length string." — [W3C string](https://www.w3.org/2021/06/musicxml40/musicxml-reference/elements/string/)
- Tutorial: frets are numbered from 0 (open string) and strings from 1 (the highest string). `<staff-lines>` is "usually one for each string". The clef sign is `TAB`. `print-object="no"` on `<key>`/`<time>` hides those signatures on the TAB staff. — [W3C Tutorial: Tablature](https://www.w3.org/2021/06/musicxml40/tutorial/tablature/)
- The official example uses standard guitar tuning, bottom line first: line 1 = E2, 2 = A2, 3 = D3, 4 = G3, 5 = B3, 6 = E4. — [W3C staff-tuning example](https://www.w3.org/2021/06/musicxml40/musicxml-reference/examples/staff-tuning-element/)
  ```xml
  <staff-details>
    <staff-lines>6</staff-lines>
    <staff-tuning line="1"><tuning-step>E</tuning-step><tuning-octave>2</tuning-octave></staff-tuning>
    <staff-tuning line="2"><tuning-step>A</tuning-step><tuning-octave>2</tuning-octave></staff-tuning>
    <staff-tuning line="3"><tuning-step>D</tuning-step><tuning-octave>3</tuning-octave></staff-tuning>
    <staff-tuning line="4"><tuning-step>G</tuning-step><tuning-octave>3</tuning-octave></staff-tuning>
    <staff-tuning line="5"><tuning-step>B</tuning-step><tuning-octave>3</tuning-octave></staff-tuning>
    <staff-tuning line="6"><tuning-step>E</tuning-step><tuning-octave>4</tuning-octave></staff-tuning>
    <staff-size scaling="100">150</staff-size>
  </staff-details>
  ```
- `<staff-details>` content order is: `staff-type`?, (`staff-lines`, `line-detail`*)?, `staff-tuning`*, `capo`?, `staff-size`?. Its attributes are:
  - `number`: staff number within the part, default 1.
  - `show-frets`: `numbers` (the default) or `letters`.
  - `print-object`, `print-spacing`.

  — [W3C staff-details](https://www.w3.org/2021/06/musicxml40/musicxml-reference/elements/staff-details/)
- MuseScore import, `staffDetails()` in the importer source:
  - `<staff-lines>N` sizes the string table to N. Each `<staff-tuning line=L>` is then written into `stringList()[L-1]`, and index 0 is MuseScore's lowest string. If `<staff-lines>` is missing, the table has size 0 and every tuning is silently ignored.
  - String data is applied only if the staff is already a TAB staff, meaning the `<clef><sign>TAB</sign>` came first. Otherwise it logs "trying to change string data for non-TAB staff (not supported)".
  - If the instrument has no fret count, it defaults to 25 frets.

  — [MuseScore importmusicxmlpass2.cpp](https://raw.githubusercontent.com/musescore/MuseScore/main/src/importexport/musicxml/internal/import/importmusicxmlpass2.cpp)
- MuseScore requires `<tuning-step>` to be a single letter from `CDEFGAB`. Anything else (for example "C#") logs "invalid step"; use `<tuning-alter>` for sharps and flats. — [MuseScore importer source](https://raw.githubusercontent.com/musescore/MuseScore/main/src/importexport/musicxml/internal/import/importmusicxmlpass2.cpp). A forum report found a file that used tuning-step "C#/Db" instead of C plus alter 1. — [musescore.org #288076](https://musescore.org/en/node/288076)
- MuseScore maps `sign == "TAB"` to `ClefType::TAB` plus `StaffTypes::TAB_DEFAULT`; the clef sign is what turns a staff into a TAB staff. — [MuseScore importer source](https://raw.githubusercontent.com/musescore/MuseScore/main/src/importexport/musicxml/internal/import/importmusicxmlpass2.cpp)
- A TAB staff exported **without** a clef imports as an ordinary 6-line standard staff with stemless notes. — [musescore.org #302856 (search snippet)](https://musescore.org/en/node/302856)
- A MuseScore 3 report traced missing string data to spurious **empty** `<staff-details>` elements (issue #288271). — [musescore.org #288076](https://musescore.org/en/node/288076)
- `<capo>`: no `capo` element is parsed in MuseScore's pass-2 importer; the only "capo" hits are "da capo" strings. — [MuseScore importer source](https://raw.githubusercontent.com/musescore/MuseScore/main/src/importexport/musicxml/internal/import/importmusicxmlpass2.cpp)
- In Dorico, a user reports that MusicXML capo handling **adds the capo value to the fret numbers**, which shifts the tab. — [Steinberg forum: MusicXML import removes guitar capo](https://forums.steinberg.net/t/musicxml-import-removes-guitar-capo/1032919) (search snippet only)
- MuseScore exports `<staff-tuning line="ii+1">` by walking its string list from index 0, the lowest string. That confirms line 1 = lowest string in practice, and its export matches the W3C example. — [MuseScore exportmusicxml.cpp](https://raw.githubusercontent.com/musescore/MuseScore/main/src/importexport/musicxml/internal/export/exportmusicxml.cpp)

### Inferences
- Mapping for an N-string instrument:
  - `string = N + 1 - line`.
  - Guitar: string 6 = line 1 = E2.
  - Phin, 3 strings: string 3 = line 1 = low E, string 2 = line 2 = A, string 1 = line 3 = high E.
- The W3C tutorial example uses `<clef><sign>TAB</sign><line>5</line></clef>`. `<line>` is optional, and MuseScore does not need it for a TAB clef (it ignores the line for TAB). Emit `<line>5</line>` for the 6-string staff to match the tutorial. For 3 lines, omit `<line>` or use 2 (the middle line). This choice is unverified in other apps.
- Safest capo strategy: write fret numbers relative to the capo, and put the capo only in `<staff-details><capo>`. Or skip `<capo>` entirely and write absolute frets with a "Capo N" `<words>` direction, because importers disagree. Dorico adds the capo, and MuseScore ignores it.

### Gaps
- I could not confirm how Sibelius, Finale or Guitar Pro 8 map `<capo>`.
- The W3C page states the `line` direction, but no example shows `<capo>` handling.

## Q2. Per-note technical markup: string/fret, hammer-on/pull-off, slides, bends, vibrato, tremolo, dead notes, let ring

### Takeaway
Use `<notations><technical><string>` plus `<fret>` on every TAB note, and keep a correct `<pitch>`.

MuseScore deviates from the schema:
- It only reads `<hammer-on>`/`<pull-off>` as direct children of `<notations>`, and writes them there too.
- It ignores `<bend>` on import.
- It turns a `<wavy-line>` into a trill line.

So emit schema-valid technical elements **plus** a plain `<slur>` for each hammer-on/pull-off.

### Cited Findings
- W3C example of a TAB note (the note still carries `<pitch>`, and its stem is set to none):
  ```xml
  <note default-x="83" print-dot="no">
    <pitch><step>G</step><octave>3</octave></pitch>
    <duration>12</duration>
    <voice>1</voice>
    <type>half</type>
    <dot/>
    <stem>none</stem>
    <notations>
      <technical>
        <string>4</string>
        <fret>5</fret>
      </technical>
    </notations>
  </note>
  ```
  — [W3C technical (Tablature) example](https://www.w3.org/2021/06/musicxml40/musicxml-reference/examples/technical-element-tablature/)
- MuseScore handling of string and fret:
  - `<fret>` is applied with `note->setFret(fret)`, but only on a TAB staff.
  - `<string>` is applied with `note->setString(text-1)` on a TAB staff.
  - On a standard staff, `<string>` becomes a circled string-number text instead.

  — [MuseScore importer source](https://raw.githubusercontent.com/musescore/MuseScore/main/src/importexport/musicxml/internal/import/importmusicxmlpass2.cpp)
- Older MuseScore reports: string/fret data was ignored and recomputed from pitch. One report says a fix in 3.5 regressed in 3.6, and another describes fingerings being reset on import in 3.4.2. — [musescore.org #287131 (search snippet)](https://musescore.org/en/node/287131); [musescore.org #306201](https://musescore.org/en/node/306201)
- `<hammer-on>` is a child of `<technical>`. It has a required `type` (start/stop) and an optional `number` (default 1). Its text content says how to notate it, for example "H"; empty means the application decides. — [W3C hammer-on](https://www.w3.org/2021/06/musicxml40/musicxml-reference/elements/hammer-on/)
- Tutorial: hammer-on and pull-off are "usually paired with a slur", with text such as "H" and "P". In the example, two pull-offs sit under one slur. — [W3C Tutorial: Tablature](https://www.w3.org/2021/06/musicxml40/tutorial/tablature/)
- **MuseScore deviation on hammer-on/pull-off:**
  - Import: `hammer-on`, `pull-off`, `slide` and `glissando` are matched only in `MusicXmlParserNotations::parse()`, which handles the direct children of `<notations>`. Inside `technical()` they fall into `skipLogCurrElem()`, so they are dropped. A `<hammer-on>` at notations level becomes a HammerOnPullOff slur object.
  - Export: `SlurHandler::doSlurs` writes a `hammer-on`/`pull-off` tag in place of `slur`, at the notations level.

  — [MuseScore importer](https://raw.githubusercontent.com/musescore/MuseScore/main/src/importexport/musicxml/internal/import/importmusicxmlpass2.cpp); [MuseScore exporter](https://raw.githubusercontent.com/musescore/MuseScore/main/src/importexport/musicxml/internal/export/exportmusicxml.cpp)
- Slides: MuseScore imports both `<slide>` and `<glissando>` (from `<notations>`) as a Glissando object. `glissandoTag = name != "slide"` only distinguishes the two. — [MuseScore importer](https://raw.githubusercontent.com/musescore/MuseScore/main/src/importexport/musicxml/internal/import/importmusicxmlpass2.cpp)
- `<bend>` is "used in guitar notation and tablature":
  - Content: `bend-alter` (required, in semitones), then optionally `pre-bend` or `release`, then optionally `with-bar`.
  - Attributes: `shape` (angled or curved), `first-beat` (default 25%), `last-beat` (default 75%).
  - A bend followed by a release uses two `<bend>` elements.

  — [W3C bend](https://www.w3.org/2021/06/musicxml40/musicxml-reference/elements/bend/)
- The tutorial says `<bend>` and `<harmonic>` have "sporadic support" in current software. — [W3C Tutorial: Tablature](https://www.w3.org/2021/06/musicxml40/tutorial/tablature/)
- MuseScore **exports** `<bend>` inside `<technical>` (`writeGuitarBend`: `bend-alter`, `pre-bend`, `first-beat`/`last-beat`). The importer source contains **no** `bend` handling: grepping for "bend" finds only `brass-bend`. — [MuseScore exporter](https://raw.githubusercontent.com/musescore/MuseScore/main/src/importexport/musicxml/internal/export/exportmusicxml.cpp); [MuseScore importer](https://raw.githubusercontent.com/musescore/MuseScore/main/src/importexport/musicxml/internal/import/importmusicxmlpass2.cpp)
- MuseScore handling of vibrato, tremolo, dead notes and let ring:
  - Vibrato: MuseScore imports `<ornaments><wavy-line type="start|stop">` as a **trill** spanner. Use `<words>vibrato</words>` for a playing technique; MuseScore maps the text "vibrato" to `PlayingTechniqueType::Vibrato`.
  - SMuFL symbols: any `<technical>` child with a `smufl="..."` attribute is imported as that SMuFL symbol.
  - Tremolo: `<ornaments><tremolo>` is parsed.
  - `<other-technical>`: only the text "z" (buzz roll) is recognised; other text is dropped.
  - Dead notes: `<notehead>x</notehead>` maps to `HEAD_CROSS`.
  - Let ring: `<tied type="let-ring"/>` becomes a laissez-vibrer tie.

  — [MuseScore importer](https://raw.githubusercontent.com/musescore/MuseScore/main/src/importexport/musicxml/internal/import/importmusicxmlpass2.cpp)

Recommended per-note snippets, assembled from the W3C elements above:
```xml
<!-- hammer-on from fret 5 to 7 on string 3: schema-valid + slur for MuseScore -->
<note> ... <notations>
  <slur type="start" number="1"/>
  <technical><hammer-on type="start" number="1">H</hammer-on><string>3</string><fret>5</fret></technical>
</notations></note>
<note> ... <notations>
  <slur type="stop" number="1"/>
  <technical><hammer-on type="stop" number="1"/><string>3</string><fret>7</fret></technical>
</notations></note>

<!-- slide (use <slide> or <glissando>; both are direct children of <notations>) -->
<notations><slide type="start" line-type="solid" number="1"/>...</notations>
<notations><slide type="stop" line-type="solid" number="1"/>...</notations>

<!-- full-step bend and release -->
<technical><string>2</string><fret>8</fret>
  <bend><bend-alter>2</bend-alter></bend>
  <bend><bend-alter>-2</bend-alter><release/></bend>
</technical>

<!-- tremolo picking, 3 strokes (32nds) -->
<notations><ornaments><tremolo type="single">3</tremolo></ornaments>
  <technical><string>1</string><fret>0</fret></technical></notations>

<!-- dead/muted note -->
<notehead>x</notehead>  <!-- in <note>, after <stem>, before <staff> -->

<!-- let ring -->
<notations><tied type="let-ring"/>...</notations>

<!-- vibrato: wavy line (MuseScore reads it as a trill line) -->
<notations><ornaments><wavy-line type="start"/></ornaments></notations>
```

### Inferences
- Pairing a `<slur>` with every hammer-on/pull-off gives:
  - schema validity (`hammer-on` stays inside `technical`);
  - a visible arc in MuseScore, which drops the technical `hammer-on`;
  - an H/P label in apps that follow the spec.

  Do not also write a notations-level `<hammer-on>`: that fails XSD validation.
- MuseScore cannot import bends, so expect bends to be lost there. Keep `<bend>` for Finale, Sibelius and Guitar Pro.
- For phin tremolo, which is common in Isan style, `<tremolo type="single">` is the right element and MuseScore imports it.
- Always set `<stem>none</stem>` on TAB-staff notes in a two-staff part, unless you want rhythm stems on the tab.

### Gaps
- No primary sources confirmed what Guitar Pro 8, Sibelius or Finale do with `<hammer-on>`, `<bend>`, `<slide>` or `let-ring` on import. The Guitar Pro 8 import page lists no TAB specifics ([Guitar Pro docs](https://www.guitar-pro.com/docs/gp8/import-export/import/import-musicxml-powertab-tabledit)).
- I did not verify whether `tied type="let-ring"` exists in MusicXML 3.1 or only in 4.0. Check the 3.1 XSD if you need 3.1 output.

## Q3. Combined score: one part with 2 staves vs. two parts; import behaviour

### Takeaway
MuseScore's own export is the de facto convention: **one part with `<staves>2</staves>`**. Staff 1 is standard notation, and staff 2 is TAB with `<staff-details number="2"><staff-type>alternate</staff-type>`. MuseScore round-trips this. Dorico imports it badly: it creates an instrument with two staves, each with its own TAB. For broadest compatibility, offer a "TAB only" single-staff export as well.

### Cited Findings
- MuseScore export writes `<staff-type>alternate</staff-type>` when a staff is linked to the previous one, as with linked notation plus TAB. It writes `show-frets="letters"` only when the TAB uses letters. — [MuseScore exporter](https://raw.githubusercontent.com/musescore/MuseScore/main/src/importexport/musicxml/internal/export/exportmusicxml.cpp)
- MuseScore 3 had a bug where a TAB staff that was the **second** staff of a guitar+tab part got the wrong staff type on import. The fix was committed to master (09c3dcfc3c). — [musescore.org search results (#288076 thread)](https://musescore.org/en/node/288076)
- A forum workaround for MuseScore: import the file, delete the *unlinked* notation staff, keep the accurate TAB staff, then add a *linked* notation staff. MusicXML import produces **unlinked** staves. — [musescore.org search snippet](https://musescore.org/en/node/288076); [MuseScore handbook: tablature](https://musescore.org/en/handbook/tablature)
- Dorico, as diagnosed by Daniel Spreadbury: a MuseScore guitar notation+TAB MusicXML file was treated "as having two staves, each with its own TAB". The workaround is to set Fretted Instruments to "Notation and tablature", delete the notes on the lower staff, then Remove Staff. That last step is not available in Dorico SE. — [Steinberg forum](https://forums.steinberg.net/t/musescore-guitar-with-tab-musicxml-import-to-dorico/929348)
- Dorico will try to merge the two staves into a single instrument only if the notes on the notation staff and the TAB staff are identical. — [Steinberg forum search snippet](https://forums.steinberg.net/t/musescore-guitar-with-tab-musicxml-import-to-dorico/929348)
- A Dorico/Cubase user reported Dorico could not read string numbers from one file. Another user turned off TAB before exporting from Guitar Pro 8 to avoid duplicated content in Dorico. — [Steinberg forum (Cubase thread)](https://forums.steinberg.net/t/guitar-tablature-export-import-in-cubase-13-15-for-new-score-editor/1015602)
- The Guitar Pro 8 docs only say that MusicXML (`.xml`/`.mxl`) can be imported via File > Import. They give no details on TAB or staves. — [Guitar Pro 8 docs](https://www.guitar-pro.com/docs/gp8/import-export/import/import-musicxml-powertab-tabledit)

### Inferences
- Recommended default export: **one part, 2 staves**.
  - Staff 2 notes duplicate staff 1 exactly: same pitch, duration and voice, and `<staff>2</staff>`. They follow a `<backup>`, and staff 2 uses its own voice number (for example 5, as MuseScore and Finale do).
  - This satisfies Dorico's "notes identical" merge condition and MuseScore's import.
- Also offer a "TAB only" variant: one part with one TAB staff, every note carrying pitch + string + fret, and stems shown. Every importer can rebuild notation from that. Dorico users also tend to prefer importing notation only and letting Dorico generate the TAB.
- Avoid two separate parts: notation and TAB would become two instruments with duplicate playback.

### Gaps
- No primary source found on how Guitar Pro 8, Sibelius or Finale treat a two-staff guitar part from MusicXML. Testing with real files is needed.

## Q4. Non-standard 3-string instrument (phin), custom tunings, transposition/octave

### Takeaway
A 3-line TAB is just `<staff-lines>3</staff-lines>` plus 3 `<staff-tuning>` elements. MuseScore accepts any line count. For guitar-like octave-transposing notation, use a treble-8vb clef on the notation staff plus `<transpose><diatonic>0</diatonic><chromatic>0</chromatic><octave-change>-1</octave-change></transpose>`. Write `<pitch>` as **written** pitch, an octave above sounding, and `<staff-tuning>` as **sounding** open-string pitch. The common phin tuning is E–A–E, low to high, so a reasonable encoding is E3–A3–E4 sounding (see Inferences).

### Cited Findings
- `staff-lines` gives the number of lines, "usually one for each string". — [W3C Tutorial: Tablature](https://www.w3.org/2021/06/musicxml40/tutorial/tablature/)
- MuseScore's importer sizes the string table from `staff-lines` with no fixed limit (only `> 0`) and calls `setStaffLines(score, staffIdx, staffLines)`, so 3-string TAB is supported. — [MuseScore importer](https://raw.githubusercontent.com/musescore/MuseScore/main/src/importexport/musicxml/internal/import/importmusicxmlpass2.cpp)
- MuseScore export writes `<transpose>` with `<diatonic>`, `<chromatic>` and `<octave-change>` (chromatic / 12) from the instrument's transposition. It writes `<clef-octave-change>` for non-TAB clefs only, never for the TAB sign. — [MuseScore exporter](https://raw.githubusercontent.com/musescore/MuseScore/main/src/importexport/musicxml/internal/export/exportmusicxml.cpp)
- MuseScore's guitar staff-tuning export comes from the instrument string data (E2…E4 for guitar), matching the W3C example. That example's sounding pitches are E2–E4. — [MuseScore exporter](https://raw.githubusercontent.com/musescore/MuseScore/main/src/importexport/musicxml/internal/export/exportmusicxml.cpp); [W3C staff-tuning example](https://www.w3.org/2021/06/musicxml40/musicxml-reference/examples/staff-tuning-element/)
- Phin tuning:
  - "Several tunings, but E-A-E is the most common". The open strings are described as E below the staff, A on the staff and E above it.
  - The thickest string is often a drone, and tuning and string count vary by province.
  - Alternative tunings include D-G-D, E-B-E and F#-B-F#.
  - Electric phin gauges: .011 for high E, .016 for A, .024 for low E.

  — mostly commercial and forum sources: [Wikipedia Phin](https://en.wikipedia.org/wiki/Phin) (only says "two or three metal strings"; no tuning); [guitargeargeek: Electric Phin](https://guitargeargeek.com/electric-phin-or-pin-from-isan-thai-instrument); [cigarboxnation forum](https://cigarboxnation.com/forum/topics/beautiful-sounding-string-instrument-from-thailand-phin-pia); [BioResources article](https://bioresources.cnr.ncsu.edu/?p=50366) (E-A-E associated with G major), all via search summary.

Phin TAB staff (sounding pitches; string 1 = high E = line 3):
```xml
<staff-details number="2">
  <staff-type>alternate</staff-type>
  <staff-lines>3</staff-lines>
  <staff-tuning line="1"><tuning-step>E</tuning-step><tuning-octave>3</tuning-octave></staff-tuning>
  <staff-tuning line="2"><tuning-step>A</tuning-step><tuning-octave>3</tuning-octave></staff-tuning>
  <staff-tuning line="3"><tuning-step>E</tuning-step><tuning-octave>4</tuning-octave></staff-tuning>
</staff-details>
```

### Inferences
- **Phin octave (inference, not sourced).** The gauges .011, .016 and .024 are typical of guitar strings E4, around G3–B3, and around D3–G3. With a guitar-like scale length, that points to roughly E3–A3–E4 sounding, an octave above guitar strings 6 and 5. Two notation options:
  - (a) Plain treble clef with no transpose: written = sounding, E3 sits below the staff, which fits the description "E below the staff".
  - (b) Treble-8vb clef with `octave-change -1`, which would read E4–A4–E5 on the page.

  Option (a) matches the sources' description of the notes on the staff, so it is the better default. Make the octave user-configurable.
- **Guitar notation staff:**
  - Clef: `<clef number="1"><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef>`.
  - Transpose: `<transpose><diatonic>0</diatonic><chromatic>0</chromatic><octave-change>-1</octave-change></transpose>`.
  - Note `<pitch>` values are written pitches: the open low E is written E3 and sounds E2. Keep `<staff-tuning>` at sounding pitch (E2…E4), as both MuseScore and W3C do.
  - Make sure pitch and fret agree: written pitch minus 12 must equal tuning plus fret. MuseScore keeps the fret/string from the file, so a mismatch shows wrong pitches or wrong frets.
- **Custom tunings:** emit any `tuning-step`/`tuning-alter`/`tuning-octave`. Never write "C#" as a step.

### Gaps
- No authoritative (academic or organological) source fixed the absolute octave of phin strings. The E-A-E tuning itself is only from secondary or commercial pages.
- I did not verify whether Dorico, Sibelius or Guitar Pro honour a 3-line TAB from MusicXML. Some may force a 4- or 6-string template, as a MuseScore report about 4-string chord diagrams suggests ([musescore.org #325337](https://musescore.org/en/node/325337), title only).

## Q5. part-list / score-instrument / midi-instrument program numbers

### Takeaway
`<midi-program>` in MusicXML is **1-based (1–128)**. Use the GM programs:
- 25: nylon guitar.
- 26: steel guitar.
- For the phin: 26 (steel acoustic) is the safest. 106 Banjo or 107 Shamisen are characterful alternatives, and 105 Sitar is too droney or buzzy.

### Cited Findings
- `<midi-program>` "specifies a MIDI 1.0 program number ranging from 1 to 128". — [W3C midi-program](https://www.w3.org/2021/06/musicxml40/musicxml-reference/elements/midi-program/)
- GM programs (1-based): 25 Acoustic Guitar (nylon), 26 Acoustic Guitar (steel), 27 Electric Guitar (jazz), 105 Sitar, 106 Banjo, 107 Shamisen, 108 Koto. Raw MIDI program-change bytes are 0–127, one less. — [Wikipedia General MIDI](https://en.wikipedia.org/wiki/General_MIDI)

```xml
<part-list>
  <score-part id="P1">
    <part-name>Phin</part-name>
    <score-instrument id="P1-I1"><instrument-name>Phin</instrument-name></score-instrument>
    <midi-instrument id="P1-I1">
      <midi-channel>1</midi-channel>
      <midi-program>26</midi-program>   <!-- 1-based; raw MIDI byte = 25 -->
    </midi-instrument>
  </score-part>
</part-list>
```

### Inferences
- When writing a `.mid` file directly, subtract 1: the program-change value is 25 for steel guitar and 106 for Shamisen. Off-by-one is the most common bug here.
- The phin is a steel-strung plucked lute, so 26 sounds closest in most GM synths. Shamisen (107) is noticeably percussive.

### Gaps
- No source evaluated which GM patch best approximates a phin. This is a judgement call.

## Q6. Validation, a minimal valid example, and MIDI/text/PDF pitfalls

### Takeaway
Validate against the official MusicXML 4.0 XSD. Most failures come from:
- elements out of order in `<attributes>`, `<note>` or `<staff-details>`;
- notations-level `<hammer-on>`;
- `tuning-step` values like "C#";
- a missing `<staff-lines>`.

The complete example below follows W3C element order.

### Cited Findings
- Element order rules confirmed above:
  - `staff-details` children ([W3C](https://www.w3.org/2021/06/musicxml40/musicxml-reference/elements/staff-details/)).
  - `staff-tuning` children ([W3C](https://www.w3.org/2021/06/musicxml40/musicxml-reference/elements/staff-tuning/)).
  - `hammer-on` must live in `technical` ([W3C](https://www.w3.org/2021/06/musicxml40/musicxml-reference/elements/hammer-on/)).
- MuseScore logs errors for:
  - "illegal staff-lines";
  - "invalid step";
  - "<staff-tuning> on non-TAB staff";
  - "invalid clef number". This one comes from Cubase writing `clef number="2"` in a single-staff part; MuseScore falls back to staff 1.

  — [MuseScore importer](https://raw.githubusercontent.com/musescore/MuseScore/main/src/importexport/musicxml/internal/import/importmusicxmlpass2.cpp)

Minimal complete example: one guitar part with 2 staves (notation + linked TAB) and one measure of four quarter notes. Element order follows the W3C content models for `attributes` (divisions, key, time, staves, clef*, staff-details*, transpose) and `note` (pitch, duration, voice, type, stem, notehead, staff, notations).
```xml
<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0">
  <part-list>
    <score-part id="P1">
      <part-name>Guitar</part-name>
      <score-instrument id="P1-I1"><instrument-name>Acoustic Guitar (steel)</instrument-name></score-instrument>
      <midi-instrument id="P1-I1"><midi-channel>1</midi-channel><midi-program>26</midi-program></midi-instrument>
    </score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <key><fifths>0</fifths></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <staves>2</staves>
        <clef number="1"><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef>
        <clef number="2"><sign>TAB</sign><line>5</line></clef>
        <staff-details number="2">
          <staff-type>alternate</staff-type>
          <staff-lines>6</staff-lines>
          <staff-tuning line="1"><tuning-step>E</tuning-step><tuning-octave>2</tuning-octave></staff-tuning>
          <staff-tuning line="2"><tuning-step>A</tuning-step><tuning-octave>2</tuning-octave></staff-tuning>
          <staff-tuning line="3"><tuning-step>D</tuning-step><tuning-octave>3</tuning-octave></staff-tuning>
          <staff-tuning line="4"><tuning-step>G</tuning-step><tuning-octave>3</tuning-octave></staff-tuning>
          <staff-tuning line="5"><tuning-step>B</tuning-step><tuning-octave>3</tuning-octave></staff-tuning>
          <staff-tuning line="6"><tuning-step>E</tuning-step><tuning-octave>4</tuning-octave></staff-tuning>
        </staff-details>
        <transpose><diatonic>0</diatonic><chromatic>0</chromatic><octave-change>-1</octave-change></transpose>
      </attributes>
      <!-- staff 1: written pitches (sound 8vb) -->
      <note><pitch><step>E</step><octave>3</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type><stem>up</stem><staff>1</staff></note>
      <note><pitch><step>A</step><octave>3</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type><stem>up</stem><staff>1</staff></note>
      <note><pitch><step>B</step><octave>3</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type><stem>up</stem><staff>1</staff></note>
      <note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type><stem>up</stem><staff>1</staff></note>
      <backup><duration>4</duration></backup>
      <!-- staff 2: same notes + string/fret (string 6 = low E, sounding E2, written E3) -->
      <note><pitch><step>E</step><octave>3</octave></pitch><duration>1</duration><voice>5</voice><type>quarter</type><stem>none</stem><staff>2</staff>
        <notations><technical><string>6</string><fret>0</fret></technical></notations></note>
      <note><pitch><step>A</step><octave>3</octave></pitch><duration>1</duration><voice>5</voice><type>quarter</type><stem>none</stem><staff>2</staff>
        <notations><technical><string>5</string><fret>0</fret></technical></notations></note>
      <note><pitch><step>B</step><octave>3</octave></pitch><duration>1</duration><voice>5</voice><type>quarter</type><stem>none</stem><staff>2</staff>
        <notations><technical><string>5</string><fret>2</fret></technical></notations></note>
      <note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>5</voice><type>quarter</type><stem>none</stem><staff>2</staff>
        <notations><technical><string>5</string><fret>3</fret></technical></notations></note>
      <barline location="right"><bar-style>light-heavy</bar-style></barline>
    </measure>
  </part>
</score-partwise>
```
How the 3-string phin variant differs from the guitar example:
- `<staff-lines>3</staff-lines>` with tunings E3, A3, E4.
- No `<transpose>`, and a plain treble clef on staff 1.
- `<string>` values 1–3.

  Example: the open A string is `<pitch>A3</pitch>`, `<string>2</string>`, `<fret>0</fret>`.

### Inferences
- **Validation workflow (not verified in this session):**
  - Download the MusicXML 4.0 XSD from the W3C (the w3c/musicxml GitHub repo, `schema/musicxml.xsd`).
  - Run `xmllint --noout --schema musicxml.xsd file.musicxml`.
  - Add a CI test that validates one exported phin file and one guitar file.
- **Version:** set `version="4.0"` and the 4.0 DOCTYPE. For 3.1 consumers, the same structure works if 4.0-only features are avoided; `let-ring` may be one, so check.
- **MIDI export pitfalls (inference):**
  - MIDI has no string or fret data, so TAB information is lost. Importers such as MuseScore and Guitar Pro re-derive string choices from pitch.
  - `<midi-program>` is 1-based but the program-change byte is 0-based.
  - Guitar MIDI must be at sounding pitch: written pitch minus 12 when `<transpose>` is present.
- **Text/PDF tab pitfalls (inference):**
  - ASCII tab conventionally prints the **highest string on top**. That is the reverse of `staff-tuning line` order and the same as `<string>` order, so print string 1 first.
  - Two-digit frets break column alignment; pad every column to the widest fret.
  - The phin needs 3 lines labelled with tuning letters (e, A, E).
  - In PDFs, embed a font that has the TAB clef, or draw "TAB" as text.

### Gaps
- I could not access the MusicXML XSD in this session to list exact validation error messages.
- No sources were found on text/PDF tab conventions or on how Guitar Pro handles MIDI per string. Those points are inference.
- Verovio, OpenSheetMusicDisplay and music21 TAB rendering docs were not consulted, because of the tool-call budget.
