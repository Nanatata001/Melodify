/** Why the AI flagged a note, by its `unsure` value. */
export const unsureStrings = { pitch: 'edUnsurePitch', technique: 'edUnsureTechnique', tremolo: 'edUnsureTremolo' } as const;

export const scoreStrings = {
  key: 'scoreKeyLabel',
  duration: 'scoreNoteDuration',
  layers: 'scoreNotationDisplay',
  audioSource: 'scoreAudioSource',
  hint: 'scorePlacementTips',
  zoomIn: 'scoreZoomIn',
  zoomOut: 'scoreZoomOut',
  guitarFretboard: 'scoreGuitarFretboard',
  guitarFretHint: 'scoreGuitarFretHint',
  guitarTab: 'scoreGuitarTab',
  scoreTabFingerNumber: 'scoreTabFingerNumber',
  staff: 'scoreStaff',
  staffAdd: 'scoreStaffAdd',
  keyboardHint: 'scoreKeyboardHint',
  clearConfirm: 'scoreClearConfirm',
} as const;
