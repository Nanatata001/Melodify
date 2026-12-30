import { applySmartFingering, resolveTuning } from '@/lib/v13/score-bridge';
import { fretForSemitones, type Instrument } from '@/lib/music';
import { selectedRangeWav } from '@/lib/segment';
import { tuningKeyFor } from '@/lib/server-result';
import { buildDemucsStemLayer, pitchEventsToCompositionItems } from '@/lib/v13/backend-bridge';
import { loadV13Workspace, persistV13Media, saveV13LegacyMigration } from '@/lib/v13/storage';
import type { Section } from '@/state/store';
import { createV13Project, getV13State, hasInitialV13Projects, patchV13Transport, selectV13Project } from '@/state/v13-store';
import type { RefVideo, StudioProject } from '@/types/v13';
import { hasPicture, isVideoFile } from '@/lib/media-kind';

/** `arrange` is off for migrated legacy projects, whose old choices must stay as they were. */
export function transcriptionProjectFields(section: Section, instrument: Instrument, arrange = true) {
  const settings = section.pinned;
  const tuningKey = section.tuningKey ?? tuningKeyFor(instrument, settings?.lai ?? (instrument === 'phin' ? 'yai' : 'auto'), settings?.tuning);
  const tuning = tuningKey.split(':')[1];
  const bpm = Number.isFinite(section.bpm) && section.bpm > 0 ? section.bpm : 112;
  const beatMs = 60000 / bpm;
  const capo = instrument === 'guitar' ? section.capo ?? settings?.capo ?? 0 : 0;
  const items = pitchEventsToCompositionItems(section.notes.map((note) => ({
    midi_pitch: note.midi,
    start_ms: note.startMs ?? note.beat * beatMs,
    end_ms: note.endMs ?? (note.beat + note.dur) * beatMs,
    legato_marker: note.vib ? '~' : note.tag,
    confidence: note.unsure ? 0 : 1,
    part: note.part, voice_role: note.voiceRole, legato_group_id: note.legatoGroupId, legato_cluster: note.legatoCluster,
    tremolo: note.tremolo,
  })), bpm);

  const originals = new Map(section.origNotes?.map(note => [note.id, note]));
  const { open, maxFret } = resolveTuning(instrument, tuning, capo);
  for (const [index, item] of items.entries()) {
    const note = section.notes[index];
    if (item.type !== 'note') continue;
    const original = originals.get(note.id);
    const edited = arrange && originals.size && JSON.stringify(original) !== JSON.stringify(note);
    if (edited) {
      item.userEdited = true;
      item.stringIdx = note.s - 1;
      const fret = fretForSemitones(note.midi - open[note.s], instrument === 'phin');
      if (Number.isFinite(fret)) item.fret = fret;
      if (original && original.s !== note.s) item.fingerLocked = true;
    } else if (!arrange) {
      // Legacy placements stay as chosen; only ones that still sound the note are kept.
      const fret = fretForSemitones(note.midi - open[note.s], instrument === 'phin');
      if (Number.isFinite(fret) && fret >= 0 && fret <= maxFret) { item.stringIdx = note.s - 1; item.fret = fret; }
    }
  }
  const compositionItems = !arrange ? items : applySmartFingering(items, { instrument, tuning, bpm, capo, preference: getV13State().prefs.fingeringPref });
  return { capo,
    id: `proj_transcription_${section.id}`, title: section.name, instrument, tuning, bpm, compositionItems,
    strings: instrument === 'guitar' ? 6 : 3,
    lai: instrument === 'phin' ? tuning : settings?.lai ?? 'auto',
    musicalKey: instrument === 'guitar' ? 'C_major' : 'phin_pentatonic',
    lastJobId: section.serverJobId,
  } satisfies Partial<StudioProject>;
}

export async function importTranscribedSection(section: Section, instrument: Instrument, signal: AbortSignal): Promise<void> {
  if (hasInitialV13Projects()) await loadV13Workspace();
  if (signal.aborted) return;

  const fields = transcriptionProjectFields(section, instrument);
  const { id } = fields;
  const exists = () => getV13State().projects.some((project) => project.id === id);
  if (!exists()) {
    let sourceAudioUri: string | null = null;
    let refVideo: RefVideo | null = null;
    let cutUri: string | undefined;
    let duration = section.b - section.a;
    let trimStart = section.audioStart ?? section.a;
    const fileName = section.pinned?.fileName;
    if (section.audioUri && fileName && isVideoFile(fileName) && await hasPicture(section.audioUri)) {
      // Keep the picture too, so practice can show the player's hands beside the score.
      const mediaId = `${id}-video`;
      const uri = await persistV13Media(mediaId, section.audioUri, fileName);
      if (signal.aborted) return;
      refVideo = { type: 'local', mediaId, title: fileName, uri, startSec: trimStart };
    }
    if (section.audioUri) {
      const cut = await selectedRangeWav(section.audioUri, trimStart, trimStart + duration);
      if (signal.aborted) return;
      if (cut) {
        cutUri = URL.createObjectURL(cut.blob);
        duration = cut.duration;
        trimStart = 0;
      }
      const extension = section.pinned?.fileName?.match(/\.[a-z0-9]{1,5}$/i)?.[0] ?? '.m4a';
      try {
        sourceAudioUri = await persistV13Media(`${id}-source`, cutUri ?? section.audioUri, cut ? 'section.wav' : `audio${extension}`);
      } catch (err) {
        if (cutUri) URL.revokeObjectURL(cutUri);
        throw err;
      }
    }
    if (signal.aborted || exists()) {
      if (cutUri) URL.revokeObjectURL(cutUri);
      if (signal.aborted) return;
    } else {
      if (sourceAudioUri && duration > 0) {
        const layer = buildDemucsStemLayer(section.name, sourceAudioUri, duration, 0, instrument);
        Object.assign(layer.clips[0], { duration, trimStart, mediaId: `${id}-source` });
        createV13Project({ ...fields, sourceAudioUri, refVideo, layers: [layer] });
      } else {
        createV13Project({ ...fields, sourceAudioUri, refVideo });
      }
    }
  }
  if (getV13State().activeProjectId !== id) selectV13Project(id);
  // The source mode is global; the home demo leaves it on synth, so a fresh transcription would play only the synth.
  const hasOriginal = Boolean(getV13State().projects.find((project) => project.id === id)?.sourceAudioUri);
  patchV13Transport({ audioSource: hasOriginal ? 'original' : 'synth', currentTimeSec: 0, playing: false });
  await saveV13LegacyMigration([section.id]);
}
