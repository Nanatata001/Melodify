import { loopBar } from '@/components/v13/score/score-transport';
import { v13AudioEngine } from '@/lib/v13/audio-engine';
import { createV13Project, deleteV13Project, getV13State, patchV13Transport, resetV13Store, selectV13Project, setV13Projects } from '@/state/v13-store';

jest.mock('expo-audio', () => ({ createAudioPlayer: jest.fn() }));

const loop = () => {
  const { loopOn, loopA, loopB } = getV13State().transport;
  return [loopOn, loopA, loopB];
};

beforeEach(() => {
  resetV13Store();
  jest.spyOn(v13AudioEngine, 'setLoop');
  jest.spyOn(v13AudioEngine, 'seek').mockResolvedValue();
});
afterEach(() => jest.restoreAllMocks());

test('loopBar loops a bar, extends to neighbours, and turns off on the same single bar', () => {
  // 120 bpm: one 4/4 bar = 2 s
  loopBar(2, 120);
  expect(loop()).toEqual([true, 4, 6]);
  expect(v13AudioEngine.setLoop).toHaveBeenLastCalledWith(true, 4, 6);
  expect(getV13State().transport.currentTimeSec).toBe(4);

  loopBar(3, 120);
  expect(loop()).toEqual([true, 4, 8]);
  loopBar(1, 120);
  expect(loop()).toEqual([true, 2, 8]);

  loopBar(6, 120);
  expect(loop()).toEqual([true, 12, 14]);
  loopBar(6, 120);
  expect(loop()).toEqual([false, 12, 14]);
  expect(v13AudioEngine.setLoop).toHaveBeenLastCalledWith(false, 12, 14);
});

test('loopBar does not move the playhead while playing', () => {
  patchV13Transport({ playing: true, currentTimeSec: 1 });
  loopBar(5, 60);
  expect(loop()).toEqual([true, 20, 24]);
  expect(getV13State().transport.currentTimeSec).toBe(1);
});

test('another song starts from its own beginning; the same one keeps its place', () => {
  const first = createV13Project({ id: 'one' });
  const played = { playing: true, currentTimeSec: 9, loopOn: true, loopA: 6, loopB: 10, speed: 0.75 };
  const fresh = { playing: false, currentTimeSec: 0, loopOn: false, loopA: 0, speed: 0.75 };
  patchV13Transport(played);
  selectV13Project(first.id);
  setV13Projects([first], first.id); // the other window saved it
  expect(getV13State().transport).toMatchObject(played);

  const second = createV13Project({ id: 'two' });
  expect(getV13State().transport).toMatchObject(fresh);
  patchV13Transport(played);
  selectV13Project(first.id);
  expect(getV13State().transport).toMatchObject(fresh);
  patchV13Transport(played);
  deleteV13Project(second.id); // not the open one
  expect(getV13State().transport).toMatchObject(played);
  deleteV13Project(first.id);
  expect(getV13State().transport).toMatchObject(fresh);
});
