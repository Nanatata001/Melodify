# Guitar tablature conventions (ASCII/text tab and printed tab, international and Thai)

## 1. String order and line labels

### Takeaway
The dominant convention, in ASCII and in printed/software tab alike, puts the thinnest, highest-pitched string (high e, string 1) on the top line and the thickest, lowest string (low E, string 6) on the bottom line. Lines are labelled `e| B| G| D| A| E|`, with lowercase `e` marking the high string. Wikipedia notes that some old tabs flip this order. Thai teaching pages also say "top line = string 1", although one Thai page contradicts itself.

### Cited Findings
- Ultimate Guitar's (UG) contribution rubric: "The top line represents the thinnest string and the bottom line represents the thickest string." The correct 6-string labels are `e|`, `B|`, `G|`, `D|`, `A|`, `E|`. The number of lines must match the number of strings. — [UG rubric](https://www.ultimate-guitar.com/contribution/help/rubric)
- Howard Wright's OLGA tab guide: "The top line is the highest pitch string, and the bottom line is the lowest pitch string." Its examples label both E strings with uppercase `E`, so they rely on position only. — [Wright guide, jonimitchell.com copy](https://jonimitchell.com/music/tab101.cfm); [classtab.org copy](https://www.classtab.org/tabbing.htm)
- Guitar Pro 8 docs: "The lowest-pitched string is shown at the bottom, and the highest-pitched string at the top", which they describe as "the view of a guitarist looking at their instrument". — [Guitar Pro 8: Musical notation](https://www.guitar-pro.com/docs/gp8/score/musical-notation)
- MusicRadar also puts thick low E at the bottom and thin high E at the top, so that "the tab on the page ... will match the strings on your guitar neck" when the guitar is seen from above in your lap. — [MusicRadar](https://www.musicradar.com/news/how-to-read-guitar-tab)
- Wikipedia says line order is not standardised. Some tabs put low E on top, so writers add pitch names on the left. Lines may also be numbered 1–6, where 1 = high e. Lowercase `e` marks the high string. — [Wikipedia: Tablature](https://en.wikipedia.org/wiki/Tablature)
- Wikipedia's example (verbatim):
  ```
  e|---0---1---3---
  B|---0---1---0---
  G|---1---2---0---
  D|---2---3---0---
  A|---2---3---2---
  E|---0---1---3---
       E   F   G
  ```
  — [Wikipedia: Tablature](https://en.wikipedia.org/wiki/Tablature)
- Thai: "เส้นบนสุด แทนสายกีต้าร์สายที่ 1" ("the top line represents string 1"). The page also gives "เลข 7 บน เส้นที่ 3" (the number 7 on line 3) as fret 7 on string 3. — [guitarlol.blogspot (Thai)](http://guitarlol.blogspot.com/2011/02/tablature.html)
- Thai: "บนสุดคือสาย 1 ไล่ลงมาเรื่อยๆจนเส้นสุดท้ายก็คือสาย 6" ("the top is string 1, counting down until the last line is string 6"). The page calls tab "กลับหัว" (upside-down compared with how you hold the guitar). Its own worked example contradicts this: it reads a 3 on the top line as "กดสายที่ 6 ช่อง 3" (press string 6, fret 3). — [musicarms.net (Thai)](https://www.musicarms.net/%E0%B8%AA%E0%B8%AD%E0%B8%99%E0%B8%AD%E0%B9%88%E0%B8%B2%E0%B8%99-tab-%E0%B9%80%E0%B8%9A%E0%B8%B7%E0%B9%89%E0%B8%AD%E0%B8%87%E0%B8%95%E0%B9%89%E0%B8%99/)

### Inferences
- The app should render high e on top and always print the string labels (`e B G D A E`, lowercase high e) so the order is never ambiguous. Wikipedia recommends adding the labels because the order varies.
- Thai learners count strings as สาย 1 (high e) to สาย 6 (low E). If the UI shows string numbers, use that numbering.

### Gaps
- No source gives a numeric share of tabs that use high-e-on-top. "Dominant" rests on agreement between UG, Guitar Pro, Wright and MusicRadar.

## 2. ASCII tab layout (dashes, bar lines, header, multi-digit frets, chords, rests)

### Takeaway
ASCII tab is monospaced text. Each line starts with a string label and `|`. Fret numbers sit on dashes, separated by at least one `-`, and vertically stacked numbers are played together. Bar lines `|` run through all six lines. Spacing gives only rough rhythm. No authority fixes a number of dashes per beat or bars per line. The header carries the title or artist, the tuning (standard is assumed if none is given), the capo, and a legend of the symbols used.

### Cited Findings
- UG rubric:
  - Each tab line begins and ends with `|`, and all lines are the same length.
  - Notes are separated by at least one hyphen, for example `E|---0--1--2--3---`.
  - Do not use `[` or `]` inside tab lines.
  - Song parts go in square brackets, such as `[Intro]`, with two line breaks between parts.
  - Repeats go on the right, as `x2`.
  - Write out repeated parts instead of referring to them in text.

  — [UG rubric](https://www.ultimate-guitar.com/contribution/help/rubric)
- Wright guide: bar lines are "a vertical line of |'s to indicate the end of a bar". Verbatim example:
  ```
  E--------|---------------|0--------4--2-|0--------------|--
  B---0----|----------0----|--------------|---------------|0-
  G------1-|-----1---------|--------------|-----1----3----|--
  D--------|2--------------|--------------|---------------|--
  A--------|---------------|--------------|---------------|--
  E--------|---------------|--------------|---------------|--
  ```
  — [classtab.org](https://www.classtab.org/tabbing.htm)
- Rhythm: "the spacing of the notes on the TAB should tell you which notes are the long ones". Evenly spaced notes are usually equal in length, but the timing is not exact. A count line can sit above the tab (verbatim):
  ```
  1---2---3---4---1---2---3---4--- etc
  d---d---d-u-d-u-d---d---d-u-d-u-
  ```
  — [Wright guide](https://jonimitchell.com/music/tab101.cfm)
- The OLGA guide suggests "one letter/symbol for each note type" written above the tab, for example q = quarter, e = eighth, t = triplet quarter, and says the letters used must be defined. — [Guide to Tab Notation (oocities mirror)](https://www.oocities.org/yesmusic/whatistab.htm)
- Wikipedia lists the note-length letters W, H, Q, E, plus `.` for dotted and `-` for tied, written along the top of the tab. — [Wikipedia: Tablature](https://en.wikipedia.org/wiki/Tablature)
- Chords are notes stacked vertically in one column. G barre chord, verbatim:
  ```
  E----3-----
  B----3-----
  G----4-----
  D----5-----
  A----5-----
  E----3-----
  ```
  Strings left as dashes are not played. In the guide's D chord, the A and E lines are plain dashes and no `x` is used. — [Wright guide](https://jonimitchell.com/music/tab101.cfm)
- A two-digit fret takes two characters, and the columns must still line up across strings (classtab notes this, using `<12>` as its example). — [classtab.org](https://www.classtab.org/tabbing.htm)
- Header:
  - If no tuning is given, assume standard tuning.
  - Note the artist, the album, any alternative tuning and any capo near the start of the file.
  - Start the file with a list of the symbols used.

  — [OLGA guide (oocities)](https://www.oocities.org/yesmusic/whatistab.htm); [classtab.org](https://www.classtab.org/tabbing.htm)
- UG says to put the legend after the tab and include only the effects actually used. — [UG rubric](https://www.ultimate-guitar.com/contribution/help/rubric)
- Rests: Wikipedia lists `N.C.` (no chord) for tacet or rest. In ASCII tab, a rest is simply an empty run of dashes. — [Wikipedia](https://en.wikipedia.org/wiki/Tablature); [UG rubric](https://www.ultimate-guitar.com/contribution/help/rubric) (N.C. when nothing is played)
- Tab gives no reliable rhythm, so learners are told to listen to the recording. Thai: "ไม่สามารถบอกจังหวะได้" ("it cannot show the rhythm"). — [musicarms.net](https://www.musicarms.net/%E0%B8%AA%E0%B8%AD%E0%B8%99%E0%B8%AD%E0%B9%88%E0%B8%B2%E0%B8%99-tab-%E0%B9%80%E0%B8%9A%E0%B8%B7%E0%B9%89%E0%B8%AD%E0%B8%87%E0%B8%95%E0%B9%89%E0%B8%99/); [MusicNotes et al. via search](https://www.musicnotes.com/now/tips/how-to-read-guitar-tabs)

### Inferences (for the app's TXT export)
- Use a fixed column width per time slot. For example, one eighth-note slot = 3 chars (`-0-` / `-12`). Pad every string in that slot to the width of its widest fret number so that multi-digit frets keep columns aligned.
- Open and close each line with `|`, put a `|` at every bar line on all six strings, and keep all six lines the same length.
- Wrap at about 4 bars per line or about 80 chars. This follows common practice; no source specifies it.
- Put the header at the top: Title / Artist, `Tuning: Standard (E A D G B E)`, `Capo: 2` (or `Capo: none`). Optionally add a count line above the tab. Put a legend after the tab.

### Gaps
- No authoritative rule for dashes per beat or bars per line was found. Both are writer's choice.
- UG's exact header field format (for example "Tuning: ..." / "Capo: ...") was not confirmed from a primary page. The rubric fetched only says non-standard tunings go in a metadata section.

## 3. Technique symbols in ASCII tab (legend)

### Takeaway
A core legend is shared across UG, the OLGA/Wright guide, Wikipedia and Thai blogs: `h` `p` `b` `r` `/` `\` `~` (or `v`) `x` `t`, harmonics in `<>`, and `PM`. Sources disagree on harmonics (`<12>` vs `+` vs `*`), vibrato (`~` vs `v`) and tremolo picking (`TP` vs `t` vs `N`), so every export should ship a legend.

### Cited Findings
- UG legend:
  - `x` dead note; `g` grace note; `(n)` ghost note
  - `+` natural harmonic; `AH` / `TH` / `SH` / `PH` artificial / tapped / semi / pinch harmonics
  - `h` hammer-on; `p` pull-off; `>` accent; `t` tapping; `s` slap
  - `b` bend; `r` release; `br` bend and release; `pb` / `pbr` pre-bend and pre-bend release
  - `/` slide up (or into from below); `\` slide down
  - `~` vibrato (placed after the note); `tr` trill
  - Passage-long techniques go above the tab: palm mute as `PM--------|`, tremolo as `N`.
  - Staccato is a dot under the line. Slides go between their two notes.
  - Any non-standard symbol must be explained in the legend.

  — [UG rubric](https://www.ultimate-guitar.com/contribution/help/rubric)
- Wright/OLGA legend: `h` hammer on, `p` pull off, `b` bend string up, `r` release bend, `/` slide up, `\` slide down, `v` vibrato (sometimes `~`), `t` tap, `x` "muted, struck string". It also says "using brackets is the standard way of writing harmonics". Verbatim examples:
  ```
  A---------5h7-----------5h7-----
  E---0--0----------0--0----------
  B------7b9--9r7-----------------
  B------7/9----------------------
  E------<12>---------------------
  ```
  — [Wright guide](https://jonimitchell.com/music/tab101.cfm); [OLGA guide](https://www.oocities.org/yesmusic/whatistab.htm)
- classtab's longer legend adds `PM` palm mute, plus tremolo-bar moves `d`, `u` and `du`. — [classtab.org](https://www.classtab.org/tabbing.htm)
- Wikipedia's table:
  - `s` legato slide, `S` shift slide
  - `*` natural harmonic, `[n]` artificial harmonic, `n(n)` tapped harmonic
  - `TP` tremolo picking
  - `PM` palm mute (also written `_` or `.`)
  - `\=` hold bend
  - `N.C.` no chord
  - It notes that publishers differ (v vs ~, PM vs _ .) and that songbooks include a legend.

  — [Wikipedia: Tablature](https://en.wikipedia.org/wiki/Tablature)
- Thai blog legend:
  - h = hammer on; p = pull off; b = bend (ดันสายขึ้น, "push the string up")
  - / = slide up (สไลด์ขึ้น); \ = slide down (สไลด์ลง)
  - v, ~ = vibrato (ทำเสียงสั่น, "make the sound shake"); tr = trill (การรัวนิ้ว, "finger roll")
  - T = tap; x = muted (เสียงบอด, "dead sound")
  - The page keeps the English letters and only translates the meanings.

  — [musicarms.net](https://www.musicarms.net/%E0%B8%AA%E0%B8%AD%E0%B8%99%E0%B8%AD%E0%B9%88%E0%B8%B2%E0%B8%99-tab-%E0%B9%80%E0%B8%9A%E0%B8%B7%E0%B9%89%E0%B8%AD%E0%B8%87%E0%B8%95%E0%B9%89%E0%B8%99/)
- MusicRadar's printed-tab legend uses PB (pre-bend), RP (re-pick), AH, TH and TCH (harmonics), PM (palm mute) and tremolo picking. — [MusicRadar](https://www.musicradar.com/news/how-to-read-guitar-tab)

### Inferences
- Recommended app legend, the most widely shared symbols:
  - `h` hammer-on, `p` pull-off, `/` slide up, `\` slide down
  - `b` bend, `r` release, `~` vibrato, `x` dead note
  - `<12>` natural harmonic, `PM----|` above the staff, `let ring----|` above the staff
  - `tr` trill, `TP` (or `≡`) tremolo picking
- Use `~` for vibrato and `<n>` for harmonics, and print the legend under the tab, including only the symbols actually used, as UG requires.
- Tremolo-picking notation (on the Melodify pin "tremolo" feature) has no single ASCII standard: UG uses `N` above the tab and Wikipedia uses `TP`. Pick one and define it in the legend.

### Gaps
- "Let ring" has no ASCII symbol in UG, Wright or classtab. I found no authoritative source. Writing `let ring----|` above the staff, by analogy with UG's `PM----|`, is my inference.
- The Hal Leonard notation legend page could not be fetched (404). Its printed-symbol definitions (bend arrows with "full" / "1/2", "P.M.", "Harm.", "let ring") are unverified here.

## 4. Printed / engraved tab (Guitar Pro, MuseScore, Dorico, publishers)

### Takeaway
Printed tab uses a 6-line staff, usually marked with a "TAB" clef, with fret numbers sitting on the lines. In combined scores it sits under a standard-notation staff, which carries the key and time signatures and the rhythm. On a tab-only staff, rhythm is shown with stems and beams. Modern guitar books hang the stems below the tab staff, though some software defaults to stems up.

### Cited Findings
- MuseScore tab staff types:
  - "Simple" shows fret marks only.
  - "Common" adds rests, stems and beams.
  - "Full" also adds half-note stems.
  - Tuning is set in Staff/Part Properties → Edit String Data, and line count follows the number of strings.

  — [MuseScore 4 Handbook: Tablature](https://musescore.org/en/handbook/4/tablature)
- Dorico: stems, flags, beams and time signatures show rhythm on tab. Stems default to up and can collide with bends, so Dorico recommends setting stems to Down. "When both are shown, it is customary to notate rhythms only on the notation staff." — [Dorico Pro help: Rhythms on tablature](https://www.steinberg.help/r/dorico-pro/5.1/en/dorico/topics/notation_reference/notation_reference_tablature/notation_reference_tablature_rhythms_c.html)
- In published guitar books, stems and beams go under the TAB numbers. abcjs draws "one stem per note column, hanging below the bottom string". Lute tablature historically put rhythm signs above the staff, and one proposed guitar standard (Sauter) also puts stems above. — [abcjs PR #1132](https://github.com/paulrosen/abcjs/pull/1132); [MuseScore forum](https://musescore.org/en/node/326269); [Donald Sauter proposal](http://www.donaldsauter.com/tablature.htm)
- Guitar Pro lets each track show any of Standard, Tablature, Slash or Jianpu notation. — [Guitar Pro 8 quick start](https://www.guitar-pro.com/docs/gp8/basics/intro/quick-start)
- MusicRadar: tab usually sits under traditional notation, and "The key and time signatures are shown in the traditional notation." — [MusicRadar](https://www.musicradar.com/news/how-to-read-guitar-tab)

### Inferences (for the PDF/preview)
- On a tab-only staff, draw 6 lines with high e on top and a vertical "T A B" clef at the start of the first system.
  - Write each fret number on its line, with a small background knockout so the line does not run through the digits.
  - Put stems and beams below the staff, one per time column.
  - Draw the time signature on the first system. This is an inference: Dorico lists it but gives no placement detail.
- When combined with standard notation, show the rhythm only on the standard staff (Dorico's convention).

### Gaps
- The exact TAB clef glyph and time-signature placement on the tab staff were not confirmed from Guitar Pro or MuseScore text. Both pages described them only in images.
- The Hal Leonard legend was not retrieved.

## 5. Thai guitar sites: how tabs and chord sheets are presented

### Takeaway
Thai tutorials use the same 6-line tab with English technique letters, and explain them in Thai (สาย = string, เส้น = line, เฟร็ต / ช่อง = fret, คอร์ด = chord). The popular chord sites (dochord, chordtabs) mostly publish chord-over-lyrics sheets with an Intro progression, a key (คีย์) and a capo (Capo N). Full tablature is a separate category ("แทปกีต้าร์").

### Cited Findings
- Thai vocabulary:
  - แท็ป (tab), เส้น (line), สาย (string), เฟร็ต (fret), คอร์ด (chord)
  - Stacked numbers = chord
  - Fingering is usually not shown on tab

  — [guitarlol.blogspot](http://guitarlol.blogspot.com/2011/02/tablature.html)
- Other Thai terms: "ช่องเฟรต" (fret slot), "ลูกล่น" (embellishments: let-go / slide figures). — [musicarms.net](https://www.musicarms.net/%E0%B8%AA%E0%B8%AD%E0%B8%99%E0%B8%AD%E0%B9%88%E0%B8%B2%E0%B8%99-tab-%E0%B9%80%E0%B8%9A%E0%B8%B7%E0%B9%89%E0%B8%AD%E0%B8%87%E0%B8%95%E0%B9%89%E0%B8%99/)
- chordtabs.in.th splits content into "คอร์ด" (chord sheets), "แทปกีต้าร์" (guitar tab) and "แทปเบส" (bass tab). Note the spelling แทป / กีต้าร์ there, versus แท็บ / กีตาร์ elsewhere. — [chordtabs.in.th](https://chordtabs.in.th/)
- dochord song pages, per search snippets, list an Intro chord progression, a Capo and a key. Examples:
  - "ซมซาน": Intro G G Em Em, Capo 1, key G
  - "ช่วงเวลาหนึ่ง": Intro C G/B Am F ×2, Capo 1, key C

  — [dochord 15536](https://www.dochord.com/15536/); [dochord 312452](https://www.dochord.com/312452/)
- UG chord-sheet rules, the international equivalent:
  - Chords go above the lyrics, aligned to where they are played.
  - The first letter is capitalised (Am, Dsus4).
  - N.C. marks silence.
  - No blank line between the chord line and the lyric line.
  - Chord shapes are written as frets from the thickest string, for example `Am 577555`, `Em7 x79787`.

  — [UG rubric](https://www.ultimate-guitar.com/contribution/help/rubric)

### Inferences
- In the Thai UI, label strings as "สาย 1–6" (1 = high e) and frets as "เฟร็ต" or "ช่อง". Keep the technique letters in English and give Thai meanings in the legend.
- Thai users expect a header line with key and capo ("คีย์ G · Capo 1").

### Gaps
- dochord returns 403 to automated fetches, so its exact page layout could not be verified: header fields, spacing, how instrumental and solo parts are shown, and whether they use tab lines or chord boxes.
- The Thai-language search engine results were mostly English (US-only search), so Thai coverage rests on three blog/tutorial pages and search snippets.

## 6. Alternate tunings and capo notation

### Takeaway
Standard tuning (E A D G B E, low to high) is assumed unless the header says otherwise. Alternate tunings are written in the header, and for clarity also as the line labels (for example `Eb Bb Gb Db Ab Eb`). Fret numbers are always relative to the capo (capo = "0"). Sources differ on whether chord names follow the shape played or the real pitch.

### Cited Findings
- If no tuning is given, assume standard. Alternative tunings and capo use should be noted at the start of the file. — [OLGA guide](https://www.oocities.org/yesmusic/whatistab.htm)
- Wright's guide writes a half-step-down tuning as line labels (verbatim):
  ```
  Eb-----0-----
  Bb-----0-----
  Gb-----1-----
  Db-----2-----
  Ab-----2-----
  Eb-----0-----
  ```
  In that tuning, chords are named by their actual pitch, not their shape. — [Wright guide](https://jonimitchell.com/music/tab101.cfm)
- Capo: fret numbers are relative to the capo. Wright's example is a D shape with capo 2, which is named E. — [Wright guide](https://jonimitchell.com/music/tab101.cfm)
- Wikipedia: with a capo, numbers count from the capo, and "chord notation is also relative to the capo", meaning names follow the shape. — [Wikipedia](https://en.wikipedia.org/wiki/Tablature)
- The OLGA guide says to describe the piece "as if played without a capo", with frets relative to the capo. — [OLGA guide](https://www.oocities.org/yesmusic/whatistab.htm)
- These sources conflict on chord naming. The Wright mirror says to name by sounding pitch (E). Wikipedia says names are relative to the capo (D). The OLGA wording is ambiguous.
- MusicRadar: "A capo on the 2nd fret moves everything two frets up", and capoed notes appear as "0". — [MusicRadar](https://www.musicradar.com/news/how-to-read-guitar-tab)
- Thai practice: dochord shows "Capo 1" alongside shape-based chord names (G, Em…), which is consistent with shape-relative naming. — [dochord 15536](https://www.dochord.com/15536/) (search snippet)
- Non-standard tunings go in UG's tuning/metadata section, and the line labels must reflect the tuning. — [UG rubric](https://www.ultimate-guitar.com/contribution/help/rubric)

### Inferences
- Header format for the app: `Tuning: Standard (E A D G B E)`, `Tuning: Drop D (D A D G B E)`, `Tuning: Half-step down (Eb Ab Db Gb Bb Eb)`, then `Capo: 2nd fret` or `Capo: none`.
- Line labels should come from the tuning, for example drop D gives `e B G D A D`.
- Fret numbers should be relative to the capo. Chord names should follow the shape, matching Thai and UG practice, optionally with the sounding key in brackets.

### Gaps
- Common alternate tunings (Drop D = DADGBE, DADGAD, Open G = DGDGBD, Open D = DADF#AD, half-step down) are standard knowledge but were not individually sourced here. Verify them before presenting them as cited.
- Hal Leonard's and Guitar Pro's capo header wording was not retrieved.
