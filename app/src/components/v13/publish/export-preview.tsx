import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { parse, SvgAst, type XmlAST } from 'react-native-svg';

import { keyboardStop } from '@/components/v13/glass/primitives';
import { exportSheetToTabText } from '@/lib/v13/export-tab';
import { onWidth } from '@/hooks/use-layout';
import { useI18n } from '@/lib/v13/i18n';
import type { BridgeSheet } from '@/lib/v13/score-bridge';
import { renderScoreSheet } from '@/lib/v13/score-sheet-svg';
import { F } from '@/theme/tokens';
import { V13_DARK as T } from '@/theme/v13-tokens';
import type { PdfPrintMode, StudioProject } from '@/types/v13';

export type PaperFormat = PdfPrintMode | 'tab';

// shortcut: only the start of the score is drawn; page through it when users ask to proof a whole song here.
const MAX_LINES = 40;
const MAX_BLOCKS = 12;
const PADDING = 16;

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"' };
/** react-native-svg leaves XML entities in its text as they are written. */
function decodeText(node: XmlAST): XmlAST {
  node.children = node.children.map((child) => typeof child === 'string'
    ? child.replace(/&(amp|lt|gt|quot);/g, (entity) => ENTITIES[entity]) : decodeText(child));
  return node;
}

/** The user's own score, drawn by the same code as the exported file. */
export function ExportPreview({ format, sheet, project }: { format: PaperFormat; sheet: BridgeSheet; project: StudioProject }) {
  const { t } = useI18n();
  const [width, setWidth] = useState(0);
  const room = width - PADDING * 2;
  const blocks = useMemo(() => {
    if (format === 'tab' || room <= 0) return [];
    // Phones get fewer bars per line instead of a shrunken A4 page.
    const all = renderScoreSheet(sheet, project, format, { width: room < 480 ? 400 : 720, fonts: { text: F.regular, bold: F.bold } });
    return (all.length > MAX_BLOCKS ? [...all.slice(0, MAX_BLOCKS - 1), all[all.length - 1]] : all)
      .map(({ svg, ...size }) => ({ ...size, ast: parse(svg, decodeText) }));
  }, [format, sheet, project, room]);
  return (
    <ScrollView role="region" {...keyboardStop} accessibilityLabel={t('pubPreview')} style={styles.paper} contentContainerStyle={styles.page} nestedScrollEnabled
      onLayout={onWidth(setWidth)}>
      {format === 'tab' ? (
        <ScrollView horizontal>
          <Text style={styles.tab}>{exportSheetToTabText(sheet, project).split('\n').slice(0, MAX_LINES).join('\n').trimEnd()}</Text>
        </ScrollView>
      ) : blocks.map((block, i) => (
        <SvgAst key={i} ast={block.ast} override={{ width: room, height: (room * block.height) / block.width, style: styles.block }} />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  paper: { height: 380, flexGrow: 0, borderRadius: 8, backgroundColor: T.paperBg },
  page: { padding: PADDING },
  // Table rows are separate drawings; their rules overlap by a hair so scaling leaves no gaps.
  block: { overflow: 'visible' },
  // JetBrains Mono would join "|-" into one glyph.
  tab: { color: T.paperInk, fontFamily: F.num, fontSize: 11, lineHeight: 17, fontVariant: ['no-contextual'] },
});
