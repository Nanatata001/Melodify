/// <reference types="jest" />
import { notesRender, notesSignature, tremoloInto } from '@/lib/demo-audio';
import { needsCheck, type Note } from '@/lib/music';
import { confirmOk, setTremoloRate, toggleTremolo } from '@/lib/note-edit';

const mockWrittenFiles = new Map<string, Uint8Array>();

jest.mock('expo-file-system', () => {
  class MockFile {
    uri: string;
    exists = false;
    constructor(baseOrUri: string, name?: string) {
      this.uri = name ? `${baseOrUri}/${name}` : baseOrUri;
      this.exists = mockWrittenFiles.has(this.uri);
    }
    create() {
      this.exists = true;
    }
    async write(bytes: Uint8Array) {
      mockWrittenFiles.set(this.uri, bytes);
      this.exists = true;
    }
    delete() {
      mockWrittenFiles.delete(this.uri);
      this.exists = false;
    }
  }
  return {
    File: MockFile,
    Paths: { cache: 'file:///mock-cache' },
  };
});

function makeBaseNote(overrides: Partial<Note> = {}): Note {
  return {
    id: 1,
    midi: 69, // A4 (ล)
    beat: 0,
    dur: 1,
    tag: null,
    tagUnsure: false,
    unsure: false,
    s: 1,
    startMs: 0,
    endMs: 500,
    ...overrides,
  };
}

function readWavPcm(bytes: Uint8Array): Int16Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  expect(riff).toBe('RIFF');
  const dataBytes = view.getUint32(40, true);
  const samples = new Int16Array(dataBytes / 2);
  for (let i = 0; i < samples.length; i++) {
    samples[i] = view.getInt16(44 + i * 2, true);
  }
  return samples;
}

describe('tremolo note-edit helpers', () => {
  test('toggleTremolo turns tremolo on with default 12 Hz and clears on off', () => {
    const base = makeBaseNote();
    const on = toggleTremolo(base);
    expect(on.label).toBe('ใส่กรอปิ๊ก');
    expect(on.note.tremolo).toBe(true);
    expect(on.note.tremoloBy).toBe('user');
    expect(on.note.tremoloUnsure).toBe(false);
    expect(on.note.tremoloRateHz).toBe(12);

    const off = toggleTremolo({ ...on.note, tremoloUnsure: true, tremoloRateHz: 16 });
    expect(off.label).toBe('ถอดกรอปิ๊ก');
    expect(off.note.tremolo).toBe(false);
    expect(off.note.tremoloBy).toBe('user');
    expect(off.note.tremoloUnsure).toBe(false);
    expect(off.note.tremoloRateHz).toBeUndefined();
  });

  test('setTremoloRate enables tremolo and updates speed with Thai label', () => {
    const base = makeBaseNote({ tremoloUnsure: true });
    const fast = setTremoloRate(base, 16);
    expect(fast.note.tremolo).toBe(true);
    expect(fast.note.tremoloRateHz).toBe(16);
    expect(fast.note.tremoloBy).toBe('user');
    expect(fast.note.tremoloUnsure).toBe(false);
    expect(fast.label).toContain('ความเร็วกรอปิ๊ก');
    expect(fast.label).toContain('16');
  });

  test('confirmOk clears tremoloUnsure and marks tremoloBy user when tremolo is active', () => {
    const aiTremolo = makeBaseNote({
      tremolo: true,
      tremoloUnsure: true,
      tremoloBy: 'ai',
      tremoloRateHz: 11.5,
    });
    expect(needsCheck(aiTremolo)).toBe(true);

    const confirmed = confirmOk(aiTremolo);
    expect(confirmed.note.tremoloUnsure).toBe(false);
    expect(confirmed.note.tremoloBy).toBe('user');
    expect(needsCheck(confirmed.note)).toBe(false);

    const nonTremolo = makeBaseNote({ tremolo: false, tremoloUnsure: true, tremoloBy: 'ai' });
    const confirmedPlain = confirmOk(nonTremolo);
    expect(confirmedPlain.note.tremoloUnsure).toBe(false);
    expect(confirmedPlain.note.tremoloBy).toBe('ai');
  });
});

describe('demo-audio tremolo & legato synthesis', () => {
  beforeEach(() => {
    mockWrittenFiles.clear();
  });

  test('tremoloInto renders non-silent finite samples and clamps rateHz to 6..20', () => {
    const sr = 22050;
    const bufSlow = new Float32Array(sr);
    const bufFast = new Float32Array(sr);

    tremoloInto(bufSlow, sr, 0.05, 0.6, 440, 2, 0.3); // clamped to 6 Hz
    tremoloInto(bufFast, sr, 0.05, 0.6, 440, 40, 0.3); // clamped to 20 Hz

    let peakSlow = 0;
    let peakFast = 0;
    let diff = 0;
    for (let i = 0; i < sr; i++) {
      expect(Number.isFinite(bufSlow[i])).toBe(true);
      expect(Number.isFinite(bufFast[i])).toBe(true);
      peakSlow = Math.max(peakSlow, Math.abs(bufSlow[i]));
      peakFast = Math.max(peakFast, Math.abs(bufFast[i]));
      diff += Math.abs(bufSlow[i] - bufFast[i]);
    }
    expect(peakSlow).toBeGreaterThan(0.05);
    expect(peakFast).toBeGreaterThan(0.05);
    expect(diff).toBeGreaterThan(10);
  });

  test('notesSignature and notesRender invalidate cache when tremolo or tremoloRateHz changes', async () => {
    const plain = [makeBaseNote({ id: 10, startMs: 0, endMs: 500 })];
    const trem12 = [toggleTremolo(plain[0]).note];
    const trem16 = [setTremoloRate(plain[0], 16).note];

    const sigPlain = notesSignature(plain);
    const sig12 = notesSignature(trem12);
    const sig16 = notesSignature(trem16);

    expect(sig12).not.toBe(sigPlain);
    expect(sig16).not.toBe(sig12);

    const clipPlain = await notesRender('sec-trem-test', plain, 120, 4);
    const clip12 = await notesRender('sec-trem-test', trem12, 120, 4);
    const clip16 = await notesRender('sec-trem-test', trem16, 120, 4);

    expect(clipPlain.uri).toBeTruthy();
    expect(clip12.uri).toBeTruthy();
    expect(clip16.uri).toBeTruthy();
    expect(clip12.uri).not.toBe(clipPlain.uri);
    expect(clip16.uri).not.toBe(clip12.uri);

    const wav16 = mockWrittenFiles.get(clip16.uri);
    expect(wav16).toBeDefined();
    const pcm = readWavPcm(wav16!);
    let maxAbs = 0;
    for (let i = 0; i < pcm.length; i++) {
      maxAbs = Math.max(maxAbs, Math.abs(pcm[i]));
    }
    expect(maxAbs).toBeGreaterThan(1000);
  });

  test('legato chain renders cleanly with valid non-silent WAV', async () => {
    const chain: Note[] = [
      makeBaseNote({ id: 21, midi: 69, beat: 0, dur: 0.25, s: 1, startMs: 0, endMs: 120, legatoGroupId: 1, legatoCluster: true }),
      makeBaseNote({ id: 22, midi: 71, beat: 0.25, dur: 0.25, tag: 'h', s: 1, startMs: 120, endMs: 240, legatoGroupId: 1, legatoCluster: true }),
      makeBaseNote({ id: 23, midi: 69, beat: 0.5, dur: 0.5, tag: 'p', s: 1, startMs: 240, endMs: 500, legatoGroupId: 1, legatoCluster: true }),
    ];
    const clip = await notesRender('sec-legato-test', chain, 120, 4);
    const wav = mockWrittenFiles.get(clip.uri);
    expect(wav).toBeDefined();
    const pcm = readWavPcm(wav!);
    let maxAbs = 0;
    for (let i = 0; i < pcm.length; i++) {
      maxAbs = Math.max(maxAbs, Math.abs(pcm[i]));
    }
    expect(maxAbs).toBeGreaterThan(1000);
  });
});
