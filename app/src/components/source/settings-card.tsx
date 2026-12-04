import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { Card, Chip, Row, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { INSTR, type Instrument } from '@/lib/music';
import { updateDraft, useStore, type Draft } from '@/state/store';
import { S, TOUCH } from '@/theme/tokens';
import { useTheme } from '@/theme/use-theme';
import { TextField } from './field';

type Cfg = { name: string; defLai: string; lai: Record<string, readonly [string, string]>; tunings: Record<string, string> };
const cfgOf = (i: Instrument): Cfg => INSTR[i];

const SEPARATION: { key: Draft['separation']; label: string }[] = [
  { key: 'auto', label: 'ตรวจให้อัตโนมัติ (แนะนำ)' },
  { key: 'off', label: 'ปิด: เล่นเดี่ยว' },
  { key: 'on', label: 'เปิด: มีดนตรีอื่นปน' },
];

/** Section name, instrument, lai, and the collapsed "ตั้งค่าเพิ่มเติม" (tuning, separation). */
export function SettingsCard() {
  const { C } = useTheme();
  const d = useStore((s) => s.draft);
  const [more, setMore] = useState(false);
  const cfg = cfgOf(d.instrument);

  const pickInstrument = (i: Instrument) => {
    if (i === d.instrument) return;
    const c = cfgOf(i);
    updateDraft({ instrument: i, lai: c.defLai, tuning: c.lai[c.defLai][1] });
  };
  const pickLai = (k: string) => updateDraft({ lai: k, tuning: cfg.lai[k][1] });
  const sepName = d.instrument === 'guitar' ? 'กีตาร์' : 'พิณ';

  return (
    <Card>
      <T v="h3" accessibilityRole="header">ตั้งค่า</T>
      <Stack gap={S.sm}>
        <T v="label" muted>เครื่องดนตรี</T>
        <Row wrap>
          {(Object.keys(INSTR) as Instrument[]).map((k) => (
            <Chip key={k} label={INSTR[k].name} selected={d.instrument === k} onPress={() => pickInstrument(k)} />
          ))}
        </Row>
      </Stack>
      <Stack gap={S.sm}>
        <T v="label" muted>{d.instrument === 'guitar' ? 'รูปแบบการเล่น' : 'ลาย'}</T>
        <Row wrap>
          {Object.entries(cfg.lai).map(([k, [label]]) => (
            <Chip key={k} label={label} selected={d.lai === k} onPress={() => pickLai(k)} />
          ))}
        </Row>
        <T v="small" muted>
          {d.instrument === 'phin'
            ? 'ลายใหญ่ E–A–E (ด = C) · ลายเล็ก D–G–D (ด = B♭) เลือกให้ตรงกับการตั้งสายในคลิป'
            : 'เล่นทั่วไปให้ระบบหาคีย์ หรือเลือกลายใหญ่และลายเล็กสำหรับกีตาร์ที่เล่นแบบพิณ'}
        </T>
      </Stack>
      <Stack gap={S.sm}>
        <T v="label" muted>ชื่อท่อน</T>
        <TextField
          value={d.sectionName}
          onChangeText={(t) => updateDraft({ sectionName: t })}
          maxLength={120}
          placeholder="เช่น อินโทร ท่อนฮุก โซโล่"
          accessibilityLabel="ชื่อท่อน"
        />
      </Stack>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: more }}
        onPress={() => setMore((v) => !v)}
        style={{ minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <T v="smallBold" color={C.primaryInk}>ตั้งค่าเพิ่มเติม (สำหรับผู้เล่นมีประสบการณ์)</T>
        <Icon name={more ? 'up' : 'down'} size={20} color={C.primaryInk} />
      </Pressable>
      {more ? (
        <View style={{ gap: S.lg }}>
          <Stack gap={S.sm}>
            <T v="label" muted>การตั้งสาย</T>
            <Row wrap>
              {Object.entries(cfg.tunings).map(([k, label]) => (
                <Chip key={k} label={label} selected={d.tuning === k} onPress={() => updateDraft({ tuning: k })} />
              ))}
            </Row>
          </Stack>
          {d.instrument === 'guitar' ? (
            <Stack gap={S.sm}>
              <T v="label" muted>คาโป้</T>
              <T v="small" muted>เลือกช่องที่หนีบคาโป้ เลขแท็บนับจากคาโป้</T>
              <Row wrap>
                {Array.from({ length: 8 }, (_, fret) => (
                  <Chip key={fret} label={fret === 0 ? 'ไม่ใช้' : `ช่อง ${fret}`}
                    selected={(d.capo ?? 0) === fret} onPress={() => updateDraft({ capo: fret })} />
                ))}
              </Row>
            </Stack>
          ) : null}
          <Stack gap={S.sm}>
            <T v="label" muted>{`แยกเสียง${sepName}`}</T>
            <Row wrap>
              {SEPARATION.map((o) => (
                <Chip key={o.key} label={o.label} selected={d.separation === o.key} onPress={() => updateDraft({ separation: o.key })} />
              ))}
            </Row>
            <T v="small" muted>{`ถ้ามีดนตรีอื่นปน ระบบจะแยกเสียง${sepName}ก่อน ใช้เวลานานขึ้นและอาจแม่นน้อยลง`}</T>
          </Stack>
        </View>
      ) : null}
    </Card>
  );
}
