/**
 * Melody Studio v1.3 — Publish, Export & Share Tab (app/src/app/(tabs)/publish.tsx)
 *
 * Supports:
 * - MusicXML (.musicxml) for MuseScore / Guitar Pro / Sibelius
 * - Universal TAB + 8-room Thai notation (.txt)
 * - Project Backup (.json) + Team Correction JSON (FastAPI CorrectionIn compatible)
 * - Print / PDF A4 with 3 modes (แท็บสากลล้วน, แท็บ + โน้ตไทย, ตารางโน้ตไทย 8 ห้อง)
 * - Share Snapshot preview & QR / Share link bridge
 */
import * as FileSystem from 'expo-file-system/legacy';
import { useMemo, useState } from 'react';
import { Platform, Share, StyleSheet, Text, View } from 'react-native';

import { Screen } from '@/components/ui/primitives';
import {
  GlassBadge,
  GlassButton,
  GlassCard,
  GlassPill,
} from '@/components/v13/glass/primitives';
import {
  buildShareSnapshot,
  buildTeamCorrectionPayload,
} from '@/lib/v13/backend-bridge';
import { exportSheetToMusicXml } from '@/lib/v13/export-musicxml';
import { exportPrintableA4Html, exportSheetToTabText } from '@/lib/v13/export-tab';
import { compositionItemsToSheet } from '@/lib/v13/score-bridge';
import {
  getActiveV13Project,
  patchV13Ui,
  useV13Store,
} from '@/state/v13-store';
import { useTheme } from '@/theme/use-theme';
import { V13_DARK, V13_LIGHT, V13_SPACE, type V13Colors } from '@/theme/v13-tokens';
import type { PdfPrintMode } from '@/types/v13';

const PRINT_MODES: { id: PdfPrintMode; label: string }[] = [
  { id: 'tab_only', label: 'แท็บสากลล้วน (Guitar Pro)' },
  { id: 'tab_thai', label: 'แท็บ + โน้ตไทย' },
  { id: 'thai_8room', label: 'ตารางโน้ตไทย 8 ห้อง' },
];

async function deliverTextFile(fileName: string, content: string, mimeType: string): Promise<string> {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof document !== 'undefined') {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return `ดาวน์โหลด ${fileName} เรียบร้อยแล้ว`;
  }

  const dir = (FileSystem as unknown as { cacheDirectory?: string | null }).cacheDirectory;
  if (dir) {
    const target = `${dir}${fileName}`;
    await FileSystem.writeAsStringAsync(target, content);
    await Share.share({ title: fileName, message: content.slice(0, 2000), url: target });
    return `ส่งออก ${fileName} เรียบร้อยแล้ว`;
  }

  await Share.share({ title: fileName, message: content.slice(0, 2000) });
  return `แชร์ ${fileName} เรียบร้อยแล้ว`;
}

export default function PublishScreen() {
  const { isDark } = useTheme();
  const T: V13Colors = isDark ? (V13_DARK as unknown as V13Colors) : V13_LIGHT;

  const project = useV13Store((s) => getActiveV13Project(s));
  const pdfPrintMode = useV13Store((s) => s.ui.pdfPrintMode);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const sheet = useMemo(() => {
    if (!project) return null;
    return compositionItemsToSheet(project.compositionItems, {
      bpm: project.bpm,
      instrument: project.instrument,
      tuning: project.tuning,
      strings: project.strings,
      musicalKey: project.musicalKey,
    });
  }, [project]);

  if (!project || !sheet) {
    return (
      <Screen hasNav widthPreset="list">
        <GlassCard padding="xl">
          <Text style={{ color: T.text }}>กรุณาเลือกโปรเจกต์จากหน้าหลักก่อนส่งออก</Text>
        </GlassCard>
      </Screen>
    );
  }

  const safeSlug = (project.title || 'melodify').replace(/[^a-zA-Z0-9ก-๙_-]+/g, '_');

  const handleExportMusicXml = async () => {
    const xml = exportSheetToMusicXml(sheet, {
      title: project.title,
      composer: project.composer,
      stringsCount: project.strings ?? (project.instrument === 'guitar' ? 6 : 3),
    });
    setStatusMsg(await deliverTextFile(`${safeSlug}.musicxml`, xml, 'application/vnd.recordare.musicxml+xml'));
  };

  const handleExportTabTxt = async () => {
    const txt = exportSheetToTabText(sheet, project);
    setStatusMsg(await deliverTextFile(`${safeSlug}-tab.txt`, txt, 'text/plain;charset=utf-8'));
  };

  const handlePrintPdf = async () => {
    const html = exportPrintableA4Html(sheet, project, pdfPrintMode);
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const win = window.open('', '_blank', 'width=900,height=700');
      if (win) {
        win.document.open();
        win.document.write(html);
        win.document.close();
        win.focus();
        win.print();
        setStatusMsg('เปิดหน้าต่างพิมพ์ PDF A4 แล้ว');
        return;
      }
    }
    setStatusMsg(await deliverTextFile(`${safeSlug}-a4.html`, html, 'text/html;charset=utf-8'));
  };

  const handleExportJsonBackup = async () => {
    const snapshot = buildShareSnapshot(project);
    setStatusMsg(
      await deliverTextFile(
        `${safeSlug}-snapshot.json`,
        JSON.stringify(snapshot, null, 2),
        'application/json;charset=utf-8',
      ),
    );
  };

  const handleExportCorrection = async () => {
    const corr = buildTeamCorrectionPayload(project, []);
    setStatusMsg(
      await deliverTextFile(
        `${safeSlug}-correction.json`,
        JSON.stringify(corr, null, 2),
        'application/json;charset=utf-8',
      ),
    );
  };

  return (
    <Screen hasNav widthPreset="list">
      <GlassCard elevated padding="lg" style={styles.card}>
        <GlassBadge label="EXPORT & PUBLISH" tone="accent" />
        <Text style={[styles.title, { color: T.text }]}>{project.title}</Text>
        <Text style={[styles.sub, { color: T.text2 }]}>
          {`${sheet.notes.length} โน้ต · ${project.bpm ? `${project.bpm} BPM` : 'Free-Time'} · ส่งออกได้ทั้ง Guitar Pro, MuseScore, PDF A4 และแชร์ไฟล์`}
        </Text>
        {statusMsg ? <GlassBadge label={statusMsg} tone="ok" /> : null}
      </GlassCard>

      {/* Print / PDF A4 (3 modes) */}
      <GlassCard padding="lg" style={styles.card}>
        <Text style={[styles.sectionTitle, { color: T.text }]}>พิมพ์ / PDF A4 (พร้อมเลขหน้า 1/N)</Text>
        <View style={styles.pillRow}>
          {PRINT_MODES.map((m) => (
            <GlassPill
              key={m.id}
              label={m.label}
              active={pdfPrintMode === m.id}
              onPress={() => patchV13Ui({ pdfPrintMode: m.id })}
            />
          ))}
        </View>
        <GlassButton
          variant="primary"
          size="md"
          label="พิมพ์ / บันทึกเป็น PDF A4"
          onPress={() => void handlePrintPdf()}
        />
      </GlassCard>

      {/* Universal Notation Formats */}
      <GlassCard padding="lg" style={styles.card}>
        <Text style={[styles.sectionTitle, { color: T.text }]}>ไฟล์โน้ตสากล & สำรองข้อมูล</Text>
        <View style={styles.btnGrid}>
          <GlassButton
            variant="secondary"
            size="md"
            label="MusicXML (.musicxml)"
            onPress={() => void handleExportMusicXml()}
          />
          <GlassButton
            variant="secondary"
            size="md"
            label="แท็บ + โน้ตไทย (.txt)"
            onPress={() => void handleExportTabTxt()}
          />
          <GlassButton
            variant="ghost"
            size="md"
            label="สำรองโปรเจกต์ (.json)"
            onPress={() => void handleExportJsonBackup()}
          />
          <GlassButton
            variant="ghost"
            size="md"
            label="ส่งออก Correction (AI Tuning)"
            onPress={() => void handleExportCorrection()}
          />
        </View>
      </GlassCard>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: V13_SPACE.sm,
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
  },
  sub: {
    fontSize: 13,
    lineHeight: 19,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  btnGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: V13_SPACE.sm,
  },
});
