/**
 * CONTRACT (owned by the note-editor work): the panel shown when a note is selected in แก้ mode.
 * The score screen renders <NoteEditor .../> and relies only on these props; keep them stable.
 */
import { type ReactNode } from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';

import { Button, IconButton } from '@/components/ui/button';
import { Badge, Chip, Row } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import {
  DUR_CHOICES, SYL_PCS, confirmOk, setGuitarPosition, setDuration, setOctave, setString, setSyllable, setTremoloRate, shiftSemitones, stringCount, toggleAccent, toggleTag, toggleTremolo, toggleVib,
  type Edit,
} from '@/lib/note-edit';
import { TAG_TH, maxFret, fretOf, playable, noteName, oct, outOfScale, pc, SOLF, sylOf, validString, type Instrument, type Note } from '@/lib/music';
import { R, S, TOUCH } from '@/theme/tokens';
import { useTheme, useThemedStyles, type Colors } from '@/theme/use-theme';

export type ReviewStatus = {
  current: number;
  total: number;
  onNext?: () => void;
  onConfirmNext?: () => void;
};

export type NoteEditorProps = {
  note: Note;
  instrument: Instrument;
  /** section tempo, so a new length also sets the real end time */
  bpm: number;
  /** replace the selected note (pitch, string, tag, duration…) */
  onChange: (next: Note, label: string) => void;
  /** move the note in time by `beats` (negative = earlier) */
  onNudge: (beats: number) => void;
  /** fine move in real time by `ms` (±20); the sheet beat follows */
  onNudgeMs: (ms: number) => void;
  onDelete: () => void;
  onClose: () => void;
  /** play this pitch once so the player can compare with the recording */
  onPreview: (midi: number) => void;
  /** compact peek sheet on narrow screens */
  compact?: boolean;
  /** guided review progress for flagged notes */
  reviewStatus?: ReviewStatus;
  /** notes sharing this note's legatoGroupId (2–4 note cluster), sorted in time */
  chainNotes?: Note[];
  /** select another note directly (e.g. from a tight legato cluster stepper) */
  onSelectNote?: (id: number) => void;
};

const TREMOLO_RATES: readonly { rate: number; label: string }[] = [
  { rate: 8, label: 'ช้า (8/วิ)' },
  { rate: 12, label: 'กลาง (12/วิ)' },
  { rate: 16, label: 'เร็ว (16/วิ)' },
];

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ gap: S.xs }}>
      <T v="label" muted>{label}</T>
      {children}
    </View>
  );
}

function reason(n: Note): string | null {
  if (n.unsure) return 'ไม่มั่นใจโน้ต';
  if (n.tremolo && n.tremoloUnsure) return 'AI เดาว่ากรอปิ๊ก';
  if (n.tagUnsure || (n.vib && n.vibUnsure)) return 'ไม่มั่นใจเทคนิค';
  if (!playable(n.midi)) return 'สูงหรือต่ำเกินเครื่องนี้';
  if (!validString(n.midi, n.s)) return 'สายนี้เล่นโน้ตนี้ไม่ได้';
  if (outOfScale(n)) return 'นอกบันไดเสียง';
  return null;
}

export function NoteEditor({
  note,
  instrument,
  bpm,
  onChange,
  onNudge,
  onNudgeMs,
  onDelete,
  onClose,
  onPreview,
  compact = false,
  reviewStatus,
  chainNotes,
  onSelectNote,
}: NoteEditorProps) {
  const { C } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const strings = stringCount(instrument);
  const why = reason(note);
  const octave = oct(note.midi);
  const guitar = instrument === 'guitar';
  const currentFret = fretOf(note.midi, note.s);
  const needsConfirm =
    note.unsure ||
    note.tagUnsure ||
    Boolean(note.vib && note.vibUnsure) ||
    Boolean(note.tremolo && note.tremoloUnsure) ||
    outOfScale(note);
  const badgeTone =
    outOfScale(note) && !note.unsure && !note.tagUnsure && !(note.tremolo && note.tremoloUnsure) ? 'err' : 'warn';
  const activeTremRate = (note.tremoloRateHz ?? 12) <= 10 ? 8 : (note.tremoloRateHz ?? 12) >= 14 ? 16 : 12;

  const commit = (e: Edit | null, preview = false) => {
    if (!e) return;
    onChange(e.note, e.label);
    if (preview) onPreview(e.note.midi);
  };

  const chainStrip = chainNotes && chainNotes.length > 1 && onSelectNote ? (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.chainRow}
      accessibilityLabel="กลุ่มโน้ตเชื่อมต่อ">
      {chainNotes.map((cn, idx) => {
        const active = cn.id === note.id;
        const tagPrefix = cn.tag ? `${cn.tag.toUpperCase()} ` : '';
        const pitchText = guitar
          ? validString(cn.midi, cn.s) ? String(fretOf(cn.midi, cn.s)) : '–'
          : sylOf(cn.midi);
        const label = `${idx + 1}: ${tagPrefix}${pitchText}`;
        return (
          <Pressable
            key={cn.id}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`เลือกโน้ตที่ ${idx + 1} ในกลุ่ม ${tagPrefix}${pitchText}`}
            onPress={() => onSelectNote(cn.id)}
            style={({ pressed }) => [
              styles.chainBtn,
              active && styles.chainBtnOn,
              pressed && { opacity: 0.8 },
            ]}>
            <T v="smallBold" color={active ? C.primaryInk : C.ink}>{label}</T>
          </Pressable>
        );
      })}
    </ScrollView>
  ) : null;

  const confirmButton = needsConfirm ? (
    reviewStatus?.onConfirmNext ? (
      <Button label="ยืนยัน → ถัดไป" kind="soft" icon="check" onPress={reviewStatus.onConfirmNext} />
    ) : (
      <Button label="ยืนยันว่าถูก" kind="soft" icon="check" onPress={() => commit(confirmOk(note))} />
    )
  ) : reviewStatus?.onNext ? (
    <Button label={`จุดถัดไป (${reviewStatus.current}/${reviewStatus.total})`} kind="soft" icon="flag" onPress={reviewStatus.onNext} />
  ) : null;

  if (compact) {
    return (
      <View style={{ gap: S.sm }} accessibilityLabel="แผงแก้โน้ต">
        <Row style={{ justifyContent: 'space-between' }}>
          <Row gap={S.sm} wrap style={{ flex: 1 }}>
            <T v="h2" accessibilityLiveRegion="polite">
              {guitar ? `สาย ${note.s} ช่อง ${validString(note.midi, note.s) ? currentFret : 'เล่นไม่ได้'}` : noteName(note)}
            </T>
            {why ? <Badge label={why} tone={badgeTone} /> : null}
            {reviewStatus ? <T v="label" muted>{`${reviewStatus.current}/${reviewStatus.total}`}</T> : null}
          </Row>
          <IconButton icon="x" label="ปิดแผงแก้โน้ต" onPress={onClose} />
        </Row>

        {chainStrip}

        <Row gap={S.xs} wrap>
          {confirmButton}
          <IconButton
            icon="down"
            label={guitar ? 'ลดช่อง' : 'ต่ำลงครึ่งเสียง'}
            kind="soft"
            disabled={guitar ? currentFret <= 0 : false}
            onPress={() => commit(guitar ? setGuitarPosition(note, note.s, currentFret - 1) : shiftSemitones(note, -1, strings), true)}
          />
          <IconButton
            icon="up"
            label={guitar ? 'เพิ่มช่อง' : 'สูงขึ้นครึ่งเสียง'}
            kind="soft"
            disabled={guitar ? currentFret >= maxFret() : false}
            onPress={() => commit(guitar ? setGuitarPosition(note, note.s, currentFret + 1) : shiftSemitones(note, 1, strings), true)}
          />
          <IconButton icon="headphones" label="ฟังโน้ตนี้" kind="soft" onPress={() => onPreview(note.midi)} />
          <IconButton icon="left" label="เลื่อนโน้ตไปก่อนครึ่งจังหวะ" kind="soft" onPress={() => onNudge(-0.5)} />
          <IconButton icon="right" label="เลื่อนโน้ตไปหลังครึ่งจังหวะ" kind="soft" onPress={() => onNudge(0.5)} />
          <Chip label="/// กรอปิ๊ก" selected={!!note.tremolo} onPress={() => commit(toggleTremolo(note))} />
          <Chip label="> เน้น" selected={!!note.accent} onPress={() => commit(toggleAccent(note))} />
          <IconButton icon="trash" label="ลบ" kind="danger" onPress={onDelete} />
        </Row>
      </View>
    );
  }

  return (
    <View style={{ gap: S.md }} accessibilityLabel="แผงแก้โน้ต">
      <Row style={{ justifyContent: 'space-between' }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Row gap={S.sm} wrap>
            <T v="h1" accessibilityLiveRegion="polite">{guitar ? `สาย ${note.s} ช่อง ${validString(note.midi, note.s) ? currentFret : 'เล่นไม่ได้'}` : noteName(note)}</T>
            {!guitar ? <T v="small" muted>{validString(note.midi, note.s) ? `สาย ${note.s} ช่อง ${fretOf(note.midi, note.s)}` : `สาย ${note.s} · เล่นไม่ได้`}</T> : null}
          </Row>
          <Row gap={S.xs} wrap>
            {why ? <Badge label={why} tone={badgeTone} /> : null}
            {reviewStatus ? <T v="label" muted>{`จุดที่ตรวจ ${reviewStatus.current}/${reviewStatus.total}`}</T> : null}
          </Row>
        </View>
        <IconButton icon="x" label="ปิดแผงแก้โน้ต" onPress={onClose} />
      </Row>

      {chainStrip ? <Group label={`กลุ่มเชื่อมต่อ (${chainNotes?.length ?? 0} โน้ต)`}>{chainStrip}</Group> : null}

      {confirmButton}

      {!guitar ? <Group label="เสียง">
        <Row gap={S.sm} wrap>
          <IconButton icon="down" label="ต่ำลงครึ่งเสียง" kind="soft" onPress={() => commit(shiftSemitones(note, -1, strings), true)} />
          <IconButton icon="up" label="สูงขึ้นครึ่งเสียง" kind="soft" onPress={() => commit(shiftSemitones(note, 1, strings), true)} />
          <View style={{ width: S.sm }} />
          {([['ต่ำ', -1], ['กลาง', 0], ['สูง', 1]] as const).map(([l, o]) => (
            <Chip key={l} label={l} selected={octave === o} onPress={() => commit(setOctave(note, o, strings), true)} />
          ))}
        </Row>
        <Row gap={S.sm} wrap>
          {SYL_PCS.map((p) => (
            <Chip key={p} label={SOLF[p]} selected={pc(note.midi) === p} onPress={() => commit(setSyllable(note, p, strings), true)} />
          ))}
        </Row>
      </Group> : null}

      <Group label="สาย">
        <Row gap={S.sm} wrap>
          {Array.from({ length: strings }, (_, i) => i + 1).map((s) => {
            const ok = guitar || validString(note.midi, s, instrument);
            return (
              <Chip key={s} label={guitar ? `สาย ${s}` : ok ? `สาย ${s} · ${fretOf(note.midi, s, instrument)}` : `สาย ${s} · –`} selected={note.s === s} disabled={!ok}
                onPress={() => commit(guitar ? setGuitarPosition(note, s, Math.max(0, Math.min(maxFret(), currentFret))) : setString(note, s, instrument), guitar)} />
            );
          })}
        </Row>
      </Group>

      {guitar ? (
        <Group label="ช่อง">
          <Row gap={S.sm}>
            <IconButton icon="down" label="ลดช่อง" kind="soft" disabled={currentFret <= 0}
              onPress={() => commit(setGuitarPosition(note, note.s, currentFret - 1), true)} />
            <TextInput key={`${note.id}-${note.s}-${currentFret}`} defaultValue={String(currentFret)} keyboardType="number-pad" accessibilityLabel="หมายเลขช่อง"
              onEndEditing={(event) => {
                const input = event.nativeEvent.text;
                const n = /^\d+$/.test(input) ? Number(input) : NaN;
                const edit = setGuitarPosition(note, note.s, n);
                if (edit) commit(edit, true);
                else if (event.target && typeof event.target !== 'number') event.target.setNativeProps({ text: String(currentFret) });
              }}
              style={{ minWidth: 56, minHeight: TOUCH, textAlign: 'center', borderWidth: 1, borderColor: C.lineInput, borderRadius: 10, color: C.ink }} />
            <IconButton icon="up" label="เพิ่มช่อง" kind="soft" disabled={currentFret >= maxFret()}
              onPress={() => commit(setGuitarPosition(note, note.s, currentFret + 1), true)} />
          </Row>
        </Group>
      ) : null}

      <Group label="เทคนิค">
        <Row gap={S.sm} wrap>
          {/* guitar already has its own slide (guitarTechnique) below: one slide chip per instrument */}
          {(guitar ? (['h', 'p'] as const) : (['h', 'p', 's'] as const)).map((t) => (
            <Chip key={t} label={`${t.toUpperCase()} ${TAG_TH[t]}`} selected={note.tag === t} onPress={() => commit(toggleTag(note, t))} />
          ))}
          {guitar ? (['slide', 'bend'] as const).map((technique) => (
            <Chip key={technique} label={technique === 'slide' ? 'สไลด์' : 'ดันสาย'}
              selected={note.guitarTechnique === technique} onPress={() => {
                const next = note.guitarTechnique === technique ? undefined : technique;
                onChange({ ...note, guitarTechnique: next }, next === 'slide' ? 'ใส่สไลด์' : next === 'bend' ? 'ใส่ดันสาย' : 'เอาเครื่องหมายออก');
              }} />
          )) : null}
          <Chip label="/// กรอปิ๊ก" selected={!!note.tremolo} onPress={() => commit(toggleTremolo(note))} />
          <Chip label="~ สั่นสาย" selected={!!note.vib} onPress={() => commit(toggleVib(note))} />
          <Chip label="> เน้น" selected={!!note.accent} onPress={() => commit(toggleAccent(note))} />
        </Row>
        {note.tremolo ? (
          <Row gap={S.sm} wrap>
            {TREMOLO_RATES.map((r) => (
              <Chip
                key={r.rate}
                label={r.label}
                selected={activeTremRate === r.rate}
                onPress={() => commit(setTremoloRate(note, r.rate))}
              />
            ))}
          </Row>
        ) : null}
      </Group>

      <Group label="จังหวะ">
        <Row gap={S.sm} wrap>
          <Button label="ก่อน" kind="soft" icon="left" onPress={() => onNudge(-0.5)} accessibilityLabel="เลื่อนโน้ตไปก่อนครึ่งจังหวะ" />
          <Button label="หลัง" kind="soft" iconRight="right" onPress={() => onNudge(0.5)} accessibilityLabel="เลื่อนโน้ตไปหลังครึ่งจังหวะ" />
          <Button label="−20 ms" kind="ghost" onPress={() => onNudgeMs(-20)} accessibilityLabel="ขยับโน้ตเร็วขึ้น 20 มิลลิวินาที" />
          <Button label="+20 ms" kind="ghost" onPress={() => onNudgeMs(20)} accessibilityLabel="ขยับโน้ตช้าลง 20 มิลลิวินาที" />
        </Row>
        <Row gap={S.sm} wrap>
          {DUR_CHOICES.map((d) => (
            <Chip key={d.dur} label={`${d.label} จังหวะ`} selected={note.dur === d.dur} onPress={() => commit(setDuration(note, d.dur, bpm))} />
          ))}
        </Row>
      </Group>

      <Row gap={S.sm} wrap style={{ borderTopWidth: 1, borderTopColor: C.line, paddingTop: S.md }}>
        <Button label="ฟังโน้ตนี้" icon="headphones" onPress={() => onPreview(note.midi)} />
        <Button label="ลบ" kind="danger" icon="trash" onPress={onDelete} />
        <Button label="ปิด" kind="ghost" onPress={onClose} />
      </Row>
    </View>
  );
}

const makeStyles = (C: Colors) => ({
  chainRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: S.xs,
    paddingVertical: 2,
  },
  chainBtn: {
    minWidth: TOUCH,
    minHeight: TOUCH,
    paddingHorizontal: S.sm,
    borderRadius: R.sm,
    borderWidth: 1.5,
    borderColor: C.line,
    backgroundColor: C.surface2,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  chainBtnOn: {
    borderColor: C.primary,
    backgroundColor: C.primarySoft,
  },
});
