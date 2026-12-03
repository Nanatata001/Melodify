import { fireEvent, render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { LatencyControl } from '@/components/score/latency-control';
import { Transport } from '@/components/score/transport';
import { createHeadStore } from '@/lib/player';
import { computeLayout, type Layout } from '@/theme/layout';
import { TOUCH } from '@/theme/tokens';

let mockLayout: Layout = computeLayout({ width: 390, height: 844, fontScale: 1 });

jest.mock('expo-audio', () => ({
  createAudioPlayer: jest.fn(),
  setAudioModeAsync: jest.fn(),
}));

jest.mock('@/hooks/use-layout', () => ({
  useLayout: () => mockLayout,
}));

function renderTransport(overrides: Partial<React.ComponentProps<typeof Transport>> = {}) {
  const head = createHeadStore();
  return render(
    <Transport
      head={head}
      playing={false}
      loading={false}
      onToggle={jest.fn()}
      onSeek={jest.fn()}
      bpm={100}
      durationMs={30000}
      bars={8}
      totalBeats={32}
      practice
      hasOrig
      origHint=""
      listen="notes"
      onListen={jest.fn()}
      speed={0.75}
      onSpeed={jest.fn()}
      loop={{ on: true, a: 0, b: 8 }}
      loopCount={0}
      onLoopToggle={jest.fn()}
      onLoopChange={jest.fn()}
      onRange={jest.fn()}
      onOpenPractice={jest.fn()}
      onResetPractice={jest.fn()}
      saved
      {...overrides}
    />,
  );
}

describe('Transport responsive layout', () => {
  test('compact mode renders "เพิ่มเติม" button that toggles fine loop and latency panel', async () => {
    mockLayout = computeLayout({ width: 375, height: 667, fontScale: 1 });
    const { getByText, queryByText, getByLabelText } = await renderTransport();

    expect(queryByText('ปรับช่วงวน')).toBeNull();
    expect(getByText('คีย์เดิม')).toBeTruthy();

    const moreText = getByText('เพิ่มเติม');
    expect(moreText).toBeTruthy();
    expect(queryByText('ปรับให้ตรงเสียง')).toBeNull();

    await fireEvent.press(moreText);

    expect(getByText('ปรับให้ตรงเสียง')).toBeTruthy();
    expect(getByText('คืนค่าการฝึก')).toBeTruthy();

    const nudgeA = getByLabelText('เลื่อนจุดเริ่มวนไปก่อนครึ่งจังหวะ');
    const nudgeStyle = StyleSheet.flatten(nudgeA.props.style);
    expect(nudgeStyle.width).toBe(TOUCH);
    expect(nudgeStyle.height).toBe(TOUCH);

    await fireEvent.press(moreText);
    expect(queryByText('ปรับให้ตรงเสียง')).toBeNull();
  });

  test('medium/expanded mode renders "ปรับช่วงวน" and "คีย์เดิม" badge when speed !== 1', async () => {
    mockLayout = computeLayout({ width: 1024, height: 800, fontScale: 1 });
    const { getByText, queryByText } = await renderTransport({ speed: 0.75 });

    expect(queryByText('เพิ่มเติม')).toBeNull();
    expect(getByText('คีย์เดิม')).toBeTruthy();

    const toggle = getByText('ปรับช่วงวน');
    expect(toggle).toBeTruthy();
    expect(queryByText('ปรับให้ตรงเสียง')).toBeNull();

    await fireEvent.press(toggle);
    expect(getByText('ปรับให้ตรงเสียง')).toBeTruthy();
  });

  test('LatencyControl buttons enforce minHeight >= TOUCH (44)', async () => {
    const { getByLabelText } = await render(<LatencyControl compact />);
    for (const label of [
      'ไฮไลต์เร็วขึ้น 10 มิลลิวินาที',
      'ไฮไลต์ช้าลง 10 มิลลิวินาที',
      'คืนค่าความหน่วงเริ่มต้น',
    ]) {
      const btn = getByLabelText(label);
      const style = StyleSheet.flatten(btn.props.style);
      expect(style.minHeight).toBeGreaterThanOrEqual(TOUCH);
    }
  });
});
