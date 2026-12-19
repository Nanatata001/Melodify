/**
 * Melody Studio v1.3 — React Native i18n.
 *
 * The six dictionaries started from the web app and include native screens.
 * They live in `src/lib/v13/lang/` and are bundled
 * statically: React Native has no `fetch('/lang/x.json')` origin and the app
 * must work fully offline. Lookup is synchronous — no loading state, no
 * failed-fetch fallback path.
 *
 * The active language lives in the v1.3 store (`prefs.lang`), so switching it
 * re-renders every screen through `useI18n()`.
 */
import { useCallback } from 'react';

import { patchV13Prefs, subscribeV13, useV13Store } from '@/state/v13-store';
import type { V13Prefs } from '@/types/v13';

import en from './lang/en.json';
import ja from './lang/ja.json';
import nan from './lang/nan.json';
import th from './lang/th.json';
import yue from './lang/yue.json';
import zh from './lang/zh.json';

export const SUPPORTED_LANGS = ['th', 'en', 'zh', 'yue', 'nan', 'ja'] as const;
export type Lang = (typeof SUPPORTED_LANGS)[number];
export type Dict = Record<string, string>;

export const LANG_LABELS: Record<Lang, { label: string; short: string }> = {
  th: { label: 'ไทย (TH)', short: 'ไทย' },
  en: { label: 'English (EN)', short: 'EN' },
  zh: { label: '中文 简体 (ZH)', short: '中文' },
  yue: { label: '粵語 (YUE)', short: '粵語' },
  nan: { label: '閩南語 (NAN)', short: '閩南' },
  ja: { label: '日本語 (JA)', short: '日本語' },
};

export const DEFAULT_LANG: Lang = 'th';

const DICTS: Record<Lang, Dict> = {
  th: th as Dict,
  en: en as Dict,
  zh: zh as Dict,
  yue: yue as Dict,
  nan: nan as Dict,
  ja: ja as Dict,
};

/**
 * Home-screen strings that the shared dictionaries do not carry (the web Home
 * reused Studio labels). Kept here so every language still reads natively
 * instead of falling back to English.
 */
const EXTRA: Record<Lang, Dict> = {
  th: {
    homeQuickStart: 'เริ่มต้นเร็ว',
    homeImportAudio: 'นำเข้าเสียง',
    homeRecord: 'อัดเสียง',
    homeYouTube: 'YouTube',
    homeBlankScore: 'โน้ตเปล่า',
    homeProjects: 'โปรเจกต์ในเครื่อง',
    homeNoProjects: 'ยังไม่มีโปรเจกต์ — เริ่มจากปุ่มด้านบนได้เลย',
    homeUpdated: 'แก้ไขล่าสุด',
    homeProjectCount: 'โปรเจกต์',
    homeEmptyHint: 'สร้างโปรเจกต์แรกเพื่อเริ่มเขียนโน้ตพิณ',
    homeActive: 'กำลังแก้ไข',
    homeDeleteTitle: 'ลบโปรเจกต์นี้?',
    homeDeleteBody: 'โปรเจกต์และโน้ตทั้งหมดจะถูกลบอย่างถาวร กู้คืนไม่ได้',
    homeLangLabel: 'ภาษา',
    btnDelete: 'ลบ',
  },
  en: {
    homeQuickStart: 'Quick start',
    homeImportAudio: 'Import Audio',
    homeRecord: 'Record',
    homeYouTube: 'YouTube',
    homeBlankScore: 'Blank Score',
    homeProjects: 'Local projects',
    homeNoProjects: 'No projects yet — start with a quick action above',
    homeUpdated: 'Updated',
    homeProjectCount: 'projects',
    homeEmptyHint: 'Create your first project to start writing Phin notation',
    homeActive: 'Editing',
    homeDeleteTitle: 'Delete this project?',
    homeDeleteBody: 'The project and all of its notes are removed permanently. This cannot be undone.',
    homeLangLabel: 'Language',
    btnDelete: 'Delete',
  },
  zh: {
    homeQuickStart: '快速开始',
    homeImportAudio: '导入音频',
    homeRecord: '录音',
    homeYouTube: 'YouTube',
    homeBlankScore: '空白乐谱',
    homeProjects: '本地项目',
    homeNoProjects: '还没有项目 — 用上面的按钮开始吧',
    homeUpdated: '最近更新',
    homeProjectCount: '个项目',
    homeEmptyHint: '创建第一个项目，开始写琴谱',
    homeActive: '正在编辑',
    homeDeleteTitle: '删除这个项目？',
    homeDeleteBody: '项目及其所有音符将被永久删除，无法恢复。',
    homeLangLabel: '语言',
    btnDelete: '删除',
  },
  yue: {
    homeQuickStart: '快速開始',
    homeImportAudio: '匯入音訊',
    homeRecord: '錄音',
    homeYouTube: 'YouTube',
    homeBlankScore: '空白樂譜',
    homeProjects: '本機項目',
    homeNoProjects: '仲未有項目 — 用上面嘅按鈕開始',
    homeUpdated: '最近更新',
    homeProjectCount: '個項目',
    homeEmptyHint: '建立第一個項目，開始寫琴譜',
    homeActive: '正在編輯',
    homeDeleteTitle: '刪除呢個項目？',
    homeDeleteBody: '項目同所有音符會被永久刪除，無法復原。',
    homeLangLabel: '語言',
    btnDelete: '刪除',
  },
  nan: {
    homeQuickStart: '緊開始',
    homeImportAudio: '入音檔',
    homeRecord: '錄音',
    homeYouTube: 'YouTube',
    homeBlankScore: '空白樂譜',
    homeProjects: '本機項目',
    homeNoProjects: '猶未有項目 — 用頂面的鈕開始',
    homeUpdated: '上尾修改',
    homeProjectCount: '个項目',
    homeEmptyHint: '建立頭一个項目，開始寫琴譜',
    homeActive: '當咧編輯',
    homeDeleteTitle: '欲刪除這个項目？',
    homeDeleteBody: '項目佮所有音符會永久刪除，無法回復。',
    homeLangLabel: '語言',
    btnDelete: '刪除',
  },
  ja: {
    homeQuickStart: 'クイックスタート',
    homeImportAudio: '音声を取り込む',
    homeRecord: '録音',
    homeYouTube: 'YouTube',
    homeBlankScore: '白紙の譜面',
    homeProjects: 'ローカルプロジェクト',
    homeNoProjects: 'プロジェクトがありません — 上のボタンから始めましょう',
    homeUpdated: '最終更新',
    homeProjectCount: '件',
    homeEmptyHint: '最初のプロジェクトを作成して、ピンの譜面を書き始めましょう',
    homeActive: '編集中',
    homeDeleteTitle: 'このプロジェクトを削除しますか？',
    homeDeleteBody: 'プロジェクトとすべての音符が完全に削除されます。元に戻せません。',
    homeLangLabel: '言語',
    btnDelete: '削除',
  },
};

// Additional native workspace strings, in SUPPORTED_LANGS order.
const WORKSPACE: Record<string, readonly [string, string, string, string, string, string]> = {
  playhead: ['ตำแหน่งเล่น', 'Playhead', '播放位置', '播放位置', '放聲位置', '再生位置'],
  standardGuitar: ["กีตาร์มาตรฐาน", "Standard guitar", "吉他标准调弦", "結他標準調弦", "吉他標準調絃", "ギター標準チューニング"],
  guideFrets: ["1. วิธีนับสายและช่อง (เฟรต)", "1. Strings and frets", "1. 琴弦和品位", "1. 琴弦同品位", "1. 琴絃佮琴格", "1. 弦とフレット"],
  guideGuitarStrings: ["เส้นบนสุดคือสาย 1 (E4) เส้นล่างสุดคือสาย 6 (E2)", "The top line is string 1 (E4). The bottom is string 6 (E2).", "顶线是第 1 弦 (E4)，底线是第 6 弦 (E2)。", "頂線係第 1 弦 (E4)，底線係第 6 弦 (E2)。", "頂線是第 1 絃 (E4)，下底是第 6 絃 (E2)。", "一番上が1弦 (E4)、一番下が6弦 (E2) です。"],
  guidePhinStrings: ["เส้นบนสุดคือสาย 1 ไล่ลงมาถึงสาย 3", "The strings run from 1 at the top to 3 at the bottom.", "琴弦从上至下为第 1 至第 3 弦。", "由上到下係第 1 至第 3 弦。", "對頂到下是第 1 到第 3 絃。", "上から順に1弦、2弦、3弦です。"],
  guideFretNumber: ["0 = ดีดสายเปล่า · 1, 2, 3… = กดเฟรตตามตัวเลขแล้วดีด", "0 means play the open string. For 1, 2, 3… hold the numbered fret.", "0 表示弹奏空弦；1、2、3… 表示按对应品位。", "0 係彈空弦，1、2、3… 就撳相應品位。", "0 是彈空絃；1、2、3… 著掣對應的琴格。", "0 は開放弦です。1、2、3… は数字のフレットを押さえます。"],
  guideThai: ["2. วิธีอ่านตารางโน้ตอักษรไทย 8 ห้อง", "2. Thai eight-room notation", "2. 泰式八格谱", "2. 泰式八格譜", "2. 泰式八格譜", "2. タイ式8小節譜"],
  guideThaiBody: ["แต่ละแถวมี 8 ห้อง ห้องละ 4 จังหวะย่อย\nจุด (.) หมายถึงจังหวะว่างหรือลากเสียงต่อ\nนิคหิตด้านบนคือเสียงสูงขึ้น 1 อ็อกเทฟ พินทุด้านล่างคือเสียงต่ำลง 1 อ็อกเทฟ\nแตะช่องเพื่อฟังหรือแก้ไขโน้ต", "Each row has 8 rooms, with 4 subdivisions per room.\nA dot (.) marks silence or a held note.\nA mark above raises the pitch by an octave. A mark below lowers it by an octave.\nTap a cell to hear or edit the note.", "每行有 8 格，每格 4 个分拍。\n点 (.) 表示休止或延音。\n音符上方的点升高一个八度，下方的点降低一个八度。\n点按谱格可试听或编辑。", "每行有 8 格，每格 4 拍。\n點 (.) 代表休止或延音。\n上面嘅點升高一個八度，下面嘅點降低一個八度。\n撳譜格可以試聽同編輯。", "逐行有 8 格，一格 4 小拍。\n點 (.) 表示歇拍抑是延長聲。\n頂懸的點提懸一个八度，下跤的點降低一个八度。\n揤譜格通試聽抑是編輯。", "1行は8小節、各小節は4区画です。\n点 (.) は休符または音の持続を表します。\n上の点は1オクターブ上、下の点は1オクターブ下です。\nマスをタップして試聴・編集できます。"],
  guideTechnique: ["3. สัญลักษณ์เทคนิคสากล (Guitar Pro & พิณ)", "3. TAB technique symbols", "3. 指法谱演奏符号", "3. 指法譜演奏符號", "3. 指法譜演奏符號", "3. タブ譜の演奏記号"],
  guideTuning: ["4. การตั้งสายมาตรฐาน", "4. Standard tunings", "4. 标准调弦", "4. 標準調弦", "4. 標準調絃", "4. 標準チューニング"],
  hammerOn: ["ตีขึ้น (Hammer-on)", "Hammer-on", "击弦", "擊弦", "擊絃", "ハンマリング・オン"],
  pullOff: ["ดึงลง (Pull-off)", "Pull-off", "勾弦", "勾弦", "勾絃", "プリング・オフ"],
  vibrato: ["สั่นสาย (Vibrato)", "Vibrato", "揉弦", "揉弦", "揉絃", "ビブラート"],
  sextuplet: ["รัว 6 ตัว (Tuplet)", "Sextuplet", "六连音", "六連音", "六連音", "6連符"],
  phinYai: ["พิณลายใหญ่ (Am)", "Phin Lai Yai (Am)", "泰国琴 Lai Yai (Am)", "泰國琴 Lai Yai (Am)", "泰國琴 Lai Yai (Am)", "ピン・ラーイ・ヤイ (Am)"],
  phinNoi: ["พิณลายน้อย (Gm)", "Phin Lai Noi (Gm)", "泰国琴 Lai Noi (Gm)", "泰國琴 Lai Noi (Gm)", "泰國琴 Lai Noi (Gm)", "ピン・ラーイ・ノーイ (Gm)"],
  phinEm: ["พิณคีย์ Em", "Phin in Em", "E 小调泰国琴", "E 小調泰國琴", "E 小調泰國琴", "ピン (Em)"],
  greeting: ["สวัสดี {name}", "Hello, {name}", "你好，{name}", "你好，{name}", "你好，{name}", "こんにちは、{name}"],
  homeDescription: ["ถอดลายพิณและกีตาร์เป็นแท็บสากล + โน้ตไทย 8 ห้อง พร้อมสตูดิโอฝึกซ้อมหลายเลเยอร์", "Transcribe phin and guitar into TAB and Thai eight-room notation in a multitrack practice studio.", "在多轨工作室将泰国琴和吉他转录为指法谱及泰式八格谱。", "喺多軌工作室將泰國琴同結他轉成指法譜同泰式八格譜。", "佇多軌工作室共泰國琴佮吉他轉做指法譜佮泰式八格譜。", "ピンとギターをタブ譜やタイ式8小節譜に採譜し、マルチトラックで練習できます。"],
  phin3: ["พิณ 3 สาย", "3-string phin", "三弦泰国琴", "三弦泰國琴", "三絃泰國琴", "3弦ピン"],
  guitar6: ["กีตาร์ 6 สาย", "6-string guitar", "六弦吉他", "六弦結他", "六絃吉他", "6弦ギター"],
  newGuitar: ["ลายกีตาร์ใหม่", "New guitar score", "新吉他谱", "新結他譜", "新吉他譜", "新しいギター譜"],
  newPhin: ["ลายพิณใหม่", "New phin score", "新泰国琴谱", "新泰國琴譜", "新泰國琴譜", "新しいピン譜"],
  openScore: ["เปิดโน้ต", "Open score", "打开乐谱", "打開樂譜", "開樂譜", "楽譜を開く"],
  openStudio: ["สตูดิโอ", "Studio", "工作室", "工作室", "工作室", "スタジオ"],
  freeTime: ["จังหวะอิสระ", "Free time", "自由节拍", "自由拍子", "自由拍仔", "自由拍子"],
  projectSummary: ["{layers} เลเยอร์ · {notes} โน้ต", "Layers: {layers} · Notes: {notes}", "{layers} 个音轨 · {notes} 个音符", "{layers} 條音軌 · {notes} 粒音符", "{layers} 條音軌 · {notes} 粒音符", "{layers} トラック · {notes} 音符"],
  selectProject: ["ยังไม่มีโปรเจกต์ที่เลือก กรุณาเลือกจากหน้าหลัก", "Select a project from Home.", "请从主页选择项目。", "請喺主頁揀一個項目。", "請佇主頁揀一个項目。", "ホームからプロジェクトを選んでください。"],
  clipAdded: ["เพิ่มคลิป “{name}” ลงไทม์ไลน์แล้ว", "Added “{name}” to the timeline.", "已将“{name}”添加到时间线。", "已將「{name}」加到時間軸。", "已經共「{name}」加到時間軸。", "「{name}」をタイムラインに追加しました。"],
  importFailed: ["นำเข้าไฟล์ไม่สำเร็จ", "Could not import file", "无法导入文件", "匯入檔案失敗", "無法度匯入檔案", "ファイルを読み込めませんでした"],
  importTranscribe: ["+ นำเข้าเสียง & ถอดโน้ต", "+ Import audio and transcribe", "+ 导入音频并转录", "+ 匯入音訊同採譜", "+ 匯入音訊閣採譜", "+ 音声を読み込んで採譜"],
  addMediaClip: ["+ เพิ่มคลิปเสียง/วิดีโอ", "+ Add audio/video clip", "+ 添加音频／视频片段", "+ 加入音訊／影片片段", "+ 加音訊／影片片段", "+ 音声・動画クリップを追加"],
  attachVideo: ["+ แนบวิดีโออ้างอิง", "+ Attach reference video", "+ 添加参考视频", "+ 加入參考影片", "+ 加參考影片", "+ 参考動画を添付"],
  transcriptionComplete: ["ถอดโน้ตสำเร็จ! อัปเดตหน้าโน้ตแล้ว", "Transcription complete. Score updated.", "转录完成，乐谱已更新。", "採譜完成，樂譜已更新。", "採譜完成，樂譜已經更新。", "採譜が完了し、楽譜を更新しました。"],
  tabOnly: ["แท็บสากลล้วน (Guitar Pro)", "TAB only (Guitar Pro)", "仅指法谱 (Guitar Pro)", "只顯示指法譜 (Guitar Pro)", "干焦指法譜 (Guitar Pro)", "タブ譜のみ (Guitar Pro)"],
  tabThai: ["แท็บสากล + โน้ตไทย", "TAB + Thai notation", "指法谱 + 泰式记谱", "指法譜 + 泰式記譜", "指法譜 + 泰式記譜", "タブ譜 + タイ式記譜"],
  thaiTable: ["ตารางโน้ตอักษรไทย 8 ห้องมาตรฐาน", "Thai eight-room notation", "泰式八格谱", "泰式八格譜", "泰式八格譜", "タイ式8小節譜"],
  thaiTableMeta: ["{rows} แถว · แถวละ {rooms} ห้อง (แตะช่องเพื่อฟัง/แก้โน้ต)", "{rows} rows · {rooms} rooms per row. Tap to hear or edit.", "{rows} 行 · 每行 {rooms} 格。点按试听或编辑。", "{rows} 行 · 每行 {rooms} 格。撳一下試聽或編輯。", "{rows} 行 · 一行 {rooms} 格。揤一下試聽抑是編輯。", "{rows} 行 · 各行 {rooms} 小節。タップして試聴・編集。"],
  tableRow: ["แถว", "Row", "行", "行", "行", "行"],
  tableRoom: ["ห้อง {number}", "Room {number}", "第 {number} 格", "第 {number} 格", "第 {number} 格", "第{number}小節"],
  scrollRight: ["เลื่อน →", "Scroll →", "滑动 →", "滑動 →", "滑動 →", "スクロール →"],
  exportNoStorage: ["ไม่พบพื้นที่สำหรับส่งออกไฟล์", "No storage available for export", "没有可用于导出的存储空间", "冇可用嘅匯出儲存空間", "無通用的匯出儲存空間", "書き出し先がありません"],
  fileSaved: ["ส่งออก {name} เรียบร้อยแล้ว", "Exported {name}", "已导出 {name}", "已匯出 {name}", "已經匯出 {name}", "{name} を書き出しました"],
  exportFailed: ["ส่งออกไฟล์ไม่สำเร็จ", "Could not export file", "文件导出失败", "匯出檔案失敗", "無法度匯出檔案", "ファイルを書き出せませんでした"],
  printOpened: ["เปิดหน้าต่างพิมพ์ PDF A4 แล้ว", "A4 print window opened", "已打开 A4 打印窗口", "已開啟 A4 列印視窗", "已經開 A4 列印視窗", "A4 印刷画面を開きました"],
  exportSummary: ["{notes} โน้ต · {tempo}", "Notes: {notes} · {tempo}", "{notes} 个音符 · {tempo}", "{notes} 粒音符 · {tempo}", "{notes} 粒音符 · {tempo}", "{notes} 音符 · {tempo}"],
  filesAndBackup: ["ไฟล์โน้ตสากล & สำรองข้อมูล", "Notation files and backups", "乐谱文件与备份", "樂譜檔案同備份", "樂譜檔案佮備份", "楽譜ファイルとバックアップ"],
  createShare: ["สร้างลิงก์แชร์", "Create share link", "创建分享链接", "建立分享連結", "建立分享連結", "共有リンクを作成"],
  linkCopied: ["คัดลอกลิงก์แล้ว", "Link copied", "已复制链接", "已複製連結", "已經複製連結", "リンクをコピーしました"],
  shareFailed: ["แชร์ลิงก์ไม่สำเร็จ", "Could not share link", "链接分享失败", "分享連結失敗", "無法度分享連結", "リンクを共有できませんでした"],
  createShareFailed: ["สร้างลิงก์แชร์ไม่สำเร็จ", "Could not create share link", "无法创建分享链接", "建立分享連結失敗", "無法度建立分享連結", "共有リンクを作成できませんでした"],
  emptyScore: ["ยังไม่มีโน้ตในเพลงนี้ กดปุ่มด้านล่างเพื่อเริ่มต้นเพิ่มโน้ตแรก", "This score is empty. Add your first note below.", "乐谱为空，请在下方添加第一个音符。", "樂譜未有音符，喺下面加入第一粒音符。", "譜內無音符，佇下跤加頭一粒音符。", "楽譜は空です。下のボタンから最初の音符を追加してください。"],
  addFirstNote: ["+ เพิ่มโน้ตแรก", "+ Add first note", "+ 添加第一个音符", "+ 加入第一粒音符", "+ 加頭一粒音符", "+ 最初の音符を追加"],
  chooseScoreNote: ["แตะที่เลขเฟรตบนแท็บสากล หรือแตะช่องในตารางโน้ตไทย 8 ห้อง เพื่อฟังเสียงและแก้ไขโน้ต", "Tap a fret number or a Thai notation cell to hear and edit the note.", "点按品位数字或泰式谱格试听并编辑音符。", "撳品位數字或泰式譜格試聽同編輯音符。", "揤琴格數字抑是泰式譜格來試聽佮編輯。", "フレット番号やタイ式楽譜のマスをタップして試聴・編集できます。"],
  noteNumber: ["โน้ต #{number}", "Note #{number}", "音符 #{number}", "音符 #{number}", "音符 #{number}", "音符 #{number}"],
  fretNumber: ["เฟรต {number}", "Fret {number}", "第 {number} 品", "第 {number} 品", "第 {number} 格", "{number} フレット"],
  fretBelow: ["ต่ำกว่าสายเปล่า ({fret})", "Below open string ({fret})", "低于空弦音 ({fret})", "低過空弦音 ({fret})", "比空絃音閣較低 ({fret})", "開放弦より低い音 ({fret})"],
  fretAbove: ["เกินเฟรต {max} ({fret})", "Above fret {max} ({fret})", "超出第 {max} 品 ({fret})", "高過第 {max} 品 ({fret})", "超過第 {max} 格 ({fret})", "{max} フレットを超えています ({fret})"],
  prevNote: ["◀ ก่อนหน้า", "◀ Previous", "◀ 上一个", "◀ 上一粒", "◀ 頂一粒", "◀ 前へ"],
  nextNote: ["ถัดไป ▶", "Next ▶", "下一个 ▶", "下一粒 ▶", "後一粒 ▶", "次へ ▶"],
  semitoneDown: ["♭ ลงครึ่งเสียง", "♭ Half step down", "♭ 降半音", "♭ 降半音", "♭ 降半音", "♭ 半音下げる"],
  semitoneUp: ["♯ ขึ้นครึ่งเสียง", "♯ Half step up", "♯ 升半音", "♯ 升半音", "♯ 升半音", "♯ 半音上げる"],
  octaveDown: ["ลง 1 ทบ", "Octave down", "降八度", "降八度", "降八度", "1オクターブ下"],
  octaveUp: ["ขึ้น 1 ทบ", "Octave up", "升八度", "升八度", "升八度", "1オクターブ上"],
  noPhinFret: ["เสียงนี้ไม่มีช่องบนพิณ", "No phin fret plays this pitch", "泰国琴没有能弹这个音的品位", "泰國琴冇品位彈到呢個音", "泰國琴無格會當彈這个音", "この音を出せるピンのフレットはありません"],
  editorKeysHint: ["คีย์ลัด: ← → เลือกโน้ต · ↑ ↓ เสียง · Enter ยืนยัน · ? ดูทั้งหมด", "Keys: ← → select · ↑ ↓ pitch · Enter confirm · ? all keys", "快捷键：← → 选择 · ↑ ↓ 音高 · Enter 确认 · ? 全部", "快捷鍵：← → 揀 · ↑ ↓ 音高 · Enter 確認 · ? 全部", "快速鍵：← → 揀 · ↑ ↓ 音懸 · Enter 確認 · ? 全部", "キー：← → 選択 · ↑ ↓ 音程 · Enter 確定 · ? 一覧"],
  modePractice: ["โหมดฝึก", "Practice", "练习", "練習", "練習", "練習"],
  scoreNextUnsure: ["ตรวจถัดไป ({count})", "Next to check ({count})", "下一个待检查 ({count})", "下一個要檢查 ({count})", "後一個愛檢查 ({count})", "次の確認箇所 ({count})"],
  scoreAllChecked: ["ไม่มีโน้ตที่ AI ไม่มั่นใจ", "No notes the AI was unsure of", "没有 AI 不确定的音符", "冇 AI 唔肯定嘅音符", "無 AI 無把握的音符", "AI が迷った音符はありません"],
  scorePickNote: ["แตะโน้ตบนแท็บเพื่อแก้", "Tap a note on the tab to edit it", "点击指法谱上的音符进行编辑", "撳指法譜上面嘅音符嚟改", "點指法譜頂懸的音符來改", "タブ譜の音符をタップして編集"],
  scorePracticeHint: ["แตะเลขห้องเพื่อวนห้องนั้น แตะห้องถัดไปเพื่อขยายช่วง", "Tap a bar number to loop it; tap the next bar to extend", "点击小节号循环该小节，再点下一小节延长", "撳小節號循環嗰小節，再撳下一小節延長", "點小節號循環彼小節，閣點後一小節延長", "小節番号をタップでループ、次の小節で範囲を延長"],
  kbTitle: ["คีย์ลัด", "Keyboard shortcuts", "键盘快捷键", "鍵盤快捷鍵", "鍵盤快速鍵", "キーボードショートカット"],
  kbGroupAll: ["ทุกโหมด", "Everywhere", "所有模式", "所有模式", "所有模式", "すべてのモード"],
  kbGroupSelected: ["เมื่อเลือกโน้ตอยู่", "With a note selected", "选中音符时", "揀咗音符嗰陣", "揀著音符的時", "音符を選択中"],
  kbGroupNone: ["เมื่อไม่ได้เลือกโน้ต", "With no note selected", "未选中音符时", "冇揀音符嗰陣", "無揀音符的時", "音符を選択していない時"],
  kbPlay: ["เล่น / หยุด", "Play / pause", "播放 / 暂停", "播放 / 暫停", "播放 / 暫停", "再生 / 一時停止"],
  kbNextUnsure: ["ไปโน้ตที่ AI ไม่มั่นใจถัดไป", "Next note the AI was unsure of", "下一个 AI 不确定的音符", "下一個 AI 唔肯定嘅音符", "後一個 AI 無把握的音符", "AI が迷った次の音符"],
  kbDeselect: ["ยกเลิกการเลือก / ปิดหน้าต่าง", "Deselect / close", "取消选择 / 关闭", "取消揀選 / 閂", "取消揀 / 關", "選択解除 / 閉じる"],
  kbHelp: ["เปิด / ปิดคีย์ลัด", "Show / hide shortcuts", "显示 / 隐藏快捷键", "顯示 / 收埋快捷鍵", "顯示 / 藏快速鍵", "ショートカットの表示切替"],
  kbUndoRedo: ["เลิกทำ / ทำซ้ำ", "Undo / redo", "撤销 / 重做", "復原 / 重做", "取消 / 重做", "元に戻す / やり直し"],
  kbPrevNext: ["โน้ตก่อนหน้า / ถัดไป", "Previous / next note", "上一个 / 下一个音符", "上一個 / 下一個音符", "頂一個 / 後一個音符", "前 / 次の音符"],
  kbSemitone: ["สูงขึ้น / ต่ำลงครึ่งเสียง", "Semitone up / down", "升 / 降半音", "升 / 降半音", "升 / 降半音", "半音上げ / 下げ"],
  kbString: ["ย้ายไปสายนั้น", "Move to that string", "换到该弦", "轉去嗰條弦", "換去彼條弦", "その弦へ移動"],
  kbTag: ["ใส่/เอาออก ตีขึ้น · ดึงลง · สั่นสาย", "Toggle hammer-on · pull-off · vibrato", "切换击弦 · 勾弦 · 揉弦", "切換擊弦 · 勾弦 · 揉弦", "切換擊弦 · 勾弦 · 揉弦", "ハンマリング · プリング · ビブラート切替"],
  kbTremolo: ["ใส่/เอาออก กรอปิ๊ก", "Toggle tremolo picking", "切换轮拨", "切換輪撥", "切換輪撥", "トレモロ切替"],
  kbMove: ["เลื่อนโน้ตไปก่อน / หลัง", "Move note earlier / later", "音符前移 / 后移", "音符前移 / 後移", "音符前徙 / 後徙", "音符を前 / 後へ移動"],
  kbConfirm: ["ยืนยันโน้ต → ถัดไป", "Confirm note → next", "确认音符 → 下一个", "確認音符 → 下一個", "確認音符 → 後一個", "音符を確定 → 次へ"],
  kbDelete: ["ลบโน้ต", "Delete note", "删除音符", "刪除音符", "刪掉音符", "音符を削除"],
  kbAddNote: ["เพิ่มโน้ต", "Add a note", "添加音符", "加音符", "加音符", "音符を追加"],
  kbAddChord: ["เพิ่มคอร์ด", "Add a chord", "添加和弦", "加和弦", "加和弦", "コードを追加"],
  edPanel: ["แผงแก้โน้ต", "Note editor", "音符编辑器", "音符編輯器", "音符編輯器", "音符エディター"],
  edClose: ["ปิดแผงแก้โน้ต", "Close note editor", "关闭音符编辑", "閂埋音符編輯", "關音符編輯", "音符編集を閉じる"],
  edUnsurePitch: ["ไม่มั่นใจโน้ต", "Unsure of pitch", "音高不确定", "音高唔確定", "音高無確定", "音程が不確か"],
  edUnsureTechnique: ["ไม่มั่นใจเทคนิค", "Unsure of technique", "技巧不确定", "技巧唔確定", "技巧無確定", "奏法が不確か"],
  edUnsureTremolo: ["AI เดาว่ากรอปิ๊ก", "AI guessed tremolo", "AI 猜测为轮拨", "AI 估係輪撥", "AI 臆是輪撥", "AIがトレモロと推定"],
  edConfirm: ["ยืนยันว่าถูก", "Mark as correct", "确认无误", "確認冇錯", "確認無錯", "正しいと確認"],
  edConfirmNext: ["ยืนยัน → ถัดไป", "Confirm → next", "确认 → 下一个", "確認 → 下一個", "確認 → 後一個", "確認 → 次へ"],
  edReviewNext: ["จุดถัดไป", "Next flagged", "下一处", "下一處", "後一位", "次の箇所"],
  edSyllable: ["ตัวโน้ต", "Syllable", "唱名", "唱名", "唱名", "階名"],
  edDuration: ["ความยาว", "Length", "时值", "時值", "時值", "音価"],
  edMove: ["ลำดับ", "Order", "顺序", "次序", "順序", "順序"],
  edMoveEarlier: ["ย้ายไปก่อน", "Move earlier", "前移", "移前", "徙頭前", "前へ移動"],
  edMoveLater: ["ย้ายไปหลัง", "Move later", "后移", "移後", "徙後壁", "後ろへ移動"],
  edNudgeEarlier: ["เลื่อนเร็วขึ้น 20 มิลลิวินาที", "Nudge 20 ms earlier", "提前 20 毫秒", "提早 20 毫秒", "提早 20 毫秒", "20ミリ秒早める"],
  edNudgeLater: ["เลื่อนช้าลง 20 มิลลิวินาที", "Nudge 20 ms later", "延后 20 毫秒", "延後 20 毫秒", "延後 20 毫秒", "20ミリ秒遅らせる"],
  tpPlay: ["เล่น", "Play", "播放", "播放", "播放", "再生"],
  tpPause: ["หยุด", "Pause", "暂停", "暫停", "暫停", "一時停止"],
  tpRegion: ["เล่นเสียง", "Playback", "播放控制", "播放控制", "播放控制", "再生コントロール"],
  tpTimeline: ["เลื่อนตำแหน่งเล่น", "Playback position", "播放位置", "播放位置", "播放位置", "再生位置"],
  tpBar: ["ห้อง {n}", "Bar {n}", "第 {n} 小节", "第 {n} 小節", "第 {n} 小節", "{n} 小節目"],
  tpLoopBar: ["วนห้อง {bar}", "Loop bar {bar}", "循环第 {bar} 小节", "循環第 {bar} 小節", "循環第 {bar} 小節", "{bar} 小節目をループ"],
  tpLoopStart: ["จุดเริ่มวน", "Loop start", "循环起点", "循環起點", "循環起點", "ループ開始"],
  tpLoopEnd: ["จุดจบวน", "Loop end", "循环终点", "循環終點", "循環終點", "ループ終了"],
  tpOrigKey: ["คีย์เดิม", "Same key", "原调", "原調", "原調", "原キー"],
  tpLoop: ["วน ห้อง {bars}", "Loop bars {bars}", "循环 第 {bars} 小节", "循環 第 {bars} 小節", "循環 第 {bars} 小節", "ループ {bars} 小節"],
  tpLoopRound: ["วน ห้อง {bars} · รอบ {n}", "Loop bars {bars} · pass {n}", "循环 第 {bars} 小节 · 第 {n} 遍", "循環 第 {bars} 小節 · 第 {n} 次", "循環 第 {bars} 小節 · 第 {n} 輪", "ループ {bars} 小節 · {n} 回目"],
  tpPrevRange: ["ช่วงก่อนหน้า", "Previous range", "上一段", "上一段", "頂一段", "前の範囲"],
  tpNextRange: ["ช่วงถัดไป", "Next range", "下一段", "下一段", "後一段", "次の範囲"],
  tpFine: ["ปรับช่วงวน", "Adjust loop", "微调循环", "微調循環", "微調循環", "ループ調整"],
  tpAEarlier: ["เลื่อนจุดเริ่มวนไปก่อนครึ่งจังหวะ", "Move loop start half a beat earlier", "循环起点提前半拍", "循環起點提前半拍", "循環起點提前半拍", "ループ開始を半拍前へ"],
  tpALater: ["เลื่อนจุดเริ่มวนไปหลังครึ่งจังหวะ", "Move loop start half a beat later", "循环起点推后半拍", "循環起點推後半拍", "循環起點延後半拍", "ループ開始を半拍後へ"],
  tpBEarlier: ["เลื่อนจุดจบวนไปก่อนครึ่งจังหวะ", "Move loop end half a beat earlier", "循环终点提前半拍", "循環終點提前半拍", "循環終點提前半拍", "ループ終了を半拍前へ"],
  tpBLater: ["เลื่อนจุดจบวนไปหลังครึ่งจังหวะ", "Move loop end half a beat later", "循环终点推后半拍", "循環終點推後半拍", "循環終點延後半拍", "ループ終了を半拍後へ"],
  tpFineHint: ["เลื่อน A/B ทีละครึ่งจังหวะ หรือลากที่แถบด้านบน", "Nudge A/B by half a beat, or drag them on the strip above", "每次移动 A/B 半拍，或在上方拖动", "每次移動 A/B 半拍，或者喺上面拖動", "逐擺徙 A/B 半拍，抑是佇頂懸拖", "A/B を半拍ずつ動かすか、上のバーでドラッグ"],
  tpPracticeControls: ["การควบคุมช่วงฝึก", "Practice controls", "练习控制", "練習控制", "練習控制", "練習コントロール"],
  tpNormalSpeed: ["ความเร็วปกติ", "Normal speed", "正常速度", "正常速度", "正常速度", "通常速度"],
  tpLooping: ["วนอยู่", "Looping", "循环中", "循環緊", "循環中", "ループ中"],
  tpNoLoop: ["ไม่วน", "No loop", "不循环", "唔循環", "無循環", "ループなし"],
  listen: ["ฟัง", "Listen", "试听", "試聽", "試聽", "試聴"],
  insertAfter: ["+ แทรก", "+ Insert after", "+ 在后面插入", "+ 喺後面插入", "+ 佇後壁插入", "+ 後ろに挿入"],
  pitch: ["ระดับเสียง", "Pitch", "音高", "音高", "音高", "音高"],
  stringLabel: ["สาย", "String", "琴弦", "琴弦", "琴絃", "弦"],
  stringNumber: ["สาย {number}", "String {number}", "第 {number} 弦", "第 {number} 弦", "第 {number} 絃", "{number} 弦"],
  stringCount: ["{count} สาย", "{count} strings", "{count} 根弦", "{count} 條弦", "{count} 條絃", "{count} 弦"],
  technique: ["เทคนิค", "Technique", "演奏技巧", "演奏技巧", "演奏技巧", "演奏技法"],
  tremolo: ["กรอพิณ", "Tremolo", "轮指", "輪指", "輪指", "トレモロ"],
  slide: ["รูดสาย", "Slide", "滑音", "滑音", "滑音", "スライド"],
  accent: ["เน้นเสียง", "Accent", "重音", "重音", "重音", "アクセント"],
  refVideo: ["วิดีโออ้างอิง", "Reference video", "参考视频", "參考影片", "參考影片", "参考動画"],
  videoMissing: ["ยังไม่มีไฟล์วิดีโอ", "No video file", "没有视频文件", "未有影片檔案", "猶未有影片檔案", "動画ファイルがありません"],
  originalAudio: ["เสียงต้นฉบับ", "Original audio", "原始音频", "原始音訊", "原始音訊", "元の音声"],
  separatedGuitar: ["เสียงแยกกีตาร์", "Isolated guitar", "分离吉他音轨", "分離結他聲", "分離吉他聲", "ギター分離音源"],
  separatedPhin: ["เสียงแยกพิณ", "Isolated phin", "分离泰国琴音轨", "分離泰國琴聲", "分離泰國琴聲", "ピン分離音源"],
  synthAudio: ["เสียงสังเคราะห์", "Synth audio", "合成音频", "合成音訊", "合成音訊", "合成音"],
  audioOffset: ["ซิงค์ Offset", "Sync offset", "同步偏移", "同步偏移", "同步偏移", "同期オフセット"],
  setA: ["ตั้ง A", "Set A", "设置 A", "設定 A", "設定 A", "A を設定"],
  setB: ["ตั้ง B", "Set B", "设置 B", "設定 B", "設定 B", "B を設定"],
  loopRange: ["วนท่อน A–B", "A–B loop", "A–B 循环", "A–B 循環", "A–B 循環", "A–B ループ"],
  addTrack: ["+ เพิ่มแทร็ก", "+ Add track", "+ 添加音轨", "+ 加入音軌", "+ 加音軌", "+ トラックを追加"],
  zoom: ["ซูม", "Zoom", "缩放", "縮放", "縮放", "ズーム"],
  selectedClip: ["คลิปที่เลือก: {name}", "Selected clip: {name}", "选中的片段：{name}", "已揀選嘅片段：{name}", "揀著的片段：{name}", "選択中のクリップ：{name}"],
  moveLeft: ["← เลื่อนซ้าย", "← Move left", "← 左移", "← 向左移", "← 往左徙", "← 左へ移動"],
  moveRight: ["เลื่อนขวา →", "Move right →", "右移 →", "向右移 →", "往右徙 →", "右へ移動 →"],
  deleteClip: ["ลบคลิป", "Delete clip", "删除片段", "刪除片段", "刣掉片段", "クリップを削除"],
  noAudibleClip: ["ไม่มีคลิปที่เปิดเสียงอยู่ (ตรวจสอบ Mute / Solo)", "No audible clips. Check Mute and Solo.", "没有可听片段，请检查静音与独奏。", "冇可播放片段，請檢查靜音同獨奏。", "無通放聲的片段，請檢查靜音佮獨奏。", "再生できるクリップがありません。ミュートとソロを確認してください。"],
  noAudioClip: ["ยังไม่มีคลิปเสียงในไทม์ไลน์ กรุณานำเข้าหรือเพิ่มคลิปเสียงก่อนเล่น", "Add an audio clip to the timeline before playing.", "播放前请将音频片段添加到时间线。", "播放之前請將音訊片段加到時間軸。", "放聲進前請共音訊片段加到時間軸。", "再生するにはタイムラインに音声クリップを追加してください。"],
  clipLoadFailed: ["ไม่สามารถโหลดไฟล์เสียงสำหรับเล่นได้", "Could not load audio for playback", "无法加载音频", "無法載入音訊", "無法度載入音訊", "再生する音声を読み込めませんでした"],
  mutedVolume: ["ปิดเสียง (0%)", "Muted (0%)", "静音 (0%)", "靜音 (0%)", "靜音 (0%)", "ミュート (0%)"],
  tape: ["เทป", "Tape", "磁带", "錄音帶", "錄音帶", "テープ"],
  clipNoFile: ["คลิปนี้ไม่มีไฟล์เสียง กรุณานำเข้าไฟล์เสียงก่อนถอดโน้ต", "Import the clip’s audio file before transcribing.", "转录前请导入此片段的音频文件。", "採譜前請匯入呢段音訊。", "採譜進前請匯入這段音訊。", "採譜の前に音声ファイルを読み込んでください。"],
  clipConsentNeeded: ["กรุณายืนยันการยินยอมส่งเสียงเพื่อถอดโน้ตก่อนดำเนินการ", "Agree to send audio before transcribing.", "请先同意发送音频以进行转录。", "請先同意傳送音訊以進行採譜。", "請先同意傳送音訊才採譜。", "採譜の前に音声の送信に同意してください。"],
  transcribing: ["กำลังถอดโน้ต...", "Transcribing…", "正在转录…", "採譜中…", "採譜中…", "採譜中…"],
  transcribeFailed: ["ถอดโน้ตไม่สำเร็จ", "Transcription failed", "转录失败", "採譜失敗", "採譜失敗", "採譜できませんでした"],
  storeAudio180: ["อนุญาตเก็บเสียงไว้ 180 วัน", "Allow audio to be stored for 180 days", "允许保留音频 180 天", "允許保留音訊 180 日", "允准留音訊 180 工", "音声を180日間保存することを許可"],
  demucsStorage: ["อนุญาตให้เก็บเสียงเพื่อโหลดแทร็กเสียงแยก (Demucs) กลับมาในสตูดิโอ", "Allow audio storage to load the separated Demucs track in Studio.", "允许保存音频，才能在工作室加载 Demucs 分离音轨。", "容許儲存音訊就可以喺工作室載入 Demucs 分離音軌。", "允准貯音訊，就會當佇工作室載入 Demucs 分離音軌。", "StudioでDemucs分離トラックを読み込むには、音声の保存を許可してください。"],
  scoreSmartFingering: ["เรียงนิ้วอัตโนมัติ (Smart Fingering)", "Smart Fingering", "智能指法", "智能指法", "智慧指法", "自動運指 (Smart Fingering)"],
  scoreFingerPosition: ["ตำแหน่งมือ", "Hand position", "把位", "把位", "手路位置", "ポジション"],
  scoreFingerAuto: ["อัตโนมัติ", "Auto", "自动", "自動", "自動", "自動"],
  scoreFingerOpen: ["Open 0-4", "Open 0-4", "开放把位 0-4", "開放把位 0-4", "開放把位 0-4", "ローポジション 0-4"],
  scoreFingerMid: ["Mid 5-8", "Mid 5-8", "中把位 5-8", "中把位 5-8", "中把位 5-8", "ミドル 5-8"],
  scoreFingerHigh: ["High 9-12", "High 9-12", "高把位 9-12", "高把位 9-12", "懸把位 9-12", "ハイ 9-12"],
  scoreFingerDone: ["จัดนิ้วใหม่แล้ว", "Refingered", "已重新安排指法", "已重新安排指法", "已經重排指法", "運指を更新しました"],
  scoreNotesUnit: ["โน้ต", "notes", "个音符", "粒音符", "粒音符", "音"],
  scoreFingerKeptLocked: ["คงโน้ตที่แก้เอง", "kept your edits", "保留手动编辑", "保留手動編輯", "保留手動編輯", "手動編集を保持"],
  scoreFingerNoChange: ["ตำแหน่งนิ้วเหมาะสมอยู่แล้ว", "Fingering is already comfortable", "指法已经合适", "指法已經啱", "指法已經適當", "運指はすでに最適です"],
  scoreTabGuide: ["คู่มืออ่านแท็บ", "TAB guide", "指法谱指南", "指法譜指南", "指法譜指南", "タブ譜ガイド"],
  scoreModePaper: ["โหมดหน้ากระดาษ A4", "A4 paper mode", "A4 纸张模式", "A4 紙張模式", "A4 紙張模式", "A4 用紙モード"],
  scoreModeEdit: ["โหมดแก้ไข", "Edit mode", "编辑模式", "編輯模式", "編輯模式", "編集モード"],
  scoreAllNotes: ["ลำดับโน้ตทั้งหมด", "All notes", "全部音符", "全部音符", "全部音符", "すべての音符"],
  scoreNoteCountUnit: ["ตัว", "notes", "个", "粒", "粒", "音"],
};

export function isLang(value: unknown): value is Lang {
  return typeof value === 'string' && (SUPPORTED_LANGS as readonly string[]).includes(value);
}

/** Raw JSON dictionary for a language. */
export function dictFor(lang: Lang): Dict {
  return DICTS[lang] ?? DICTS[DEFAULT_LANG];
}

/**
 * Translate `key` into `lang`. `fallback` wins when the dictionary has no
 * entry, so callers never render a raw key.
 */
export function translate(lang: Lang, key: string, fallback?: string): string {
  const base = dictFor(lang)[key];
  if (typeof base === 'string' && base) return base;
  const extra = EXTRA[lang]?.[key];
  if (typeof extra === 'string' && extra) return extra;
  const workspace = WORKSPACE[key];
  if (workspace) return workspace[SUPPORTED_LANGS.indexOf(lang)] ?? workspace[0];
  const shared = DICTS[DEFAULT_LANG][key];
  if (typeof shared === 'string' && shared) return shared;
  return fallback ?? key;
}

/** Set the app language through the store so every screen re-renders. */
export function setLang(lang: string | Lang): Lang {
  const next: Lang = isLang(lang) ? lang : DEFAULT_LANG;
  patchV13Prefs({ lang: next });
  return next;
}

/** Current language from the store (`prefs.lang`, Thai by default). */
export function useLang(): Lang {
  return useV13Store((s) => (isLang(s.prefs.lang) ? s.prefs.lang : DEFAULT_LANG));
}

export interface I18n {
  lang: Lang;
  /** Translate a key for the active language. */
  t: (key: string, options?: string | Record<string, string | number>) => string;
  /** Switch language (persisted in the store). */
  setLang: (lang: string | Lang) => Lang;
  label: { label: string; short: string };
}

/** Hook used by screens: `const { t } = useI18n()`. */
export function useI18n(): I18n {
  const lang = useLang();
  const t = useCallback<I18n['t']>((key, options) => {
    const text = translate(lang, key, typeof options === 'string' ? options : undefined);
    return options && typeof options === 'object'
      ? text.replace(/\{(\w+)\}/g, (placeholder, name: string) => String(options[name] ?? placeholder))
      : text;
  }, [lang]);
  return {
    lang,
    t,
    setLang,
    label: LANG_LABELS[lang],
  };
}

/** Language picker options for the Settings / Home switcher. */
export const LANG_OPTIONS = SUPPORTED_LANGS.map((code) => ({
  code,
  ...LANG_LABELS[code],
}));

/** `prefs.lang` is typed as the same union; this keeps the casts honest. */
export type StoreLang = V13Prefs['lang'];

/* Re-exported so callers that only need a subscription do not import the store. */
export { subscribeV13 };
