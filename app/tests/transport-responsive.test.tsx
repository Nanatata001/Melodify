import { render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { LatencyControl } from '@/components/score/latency-control';
import { TOUCH } from '@/theme/tokens';

// The tap-along test plays its clicks with expo-audio on native, a module Jest cannot load.
jest.mock('expo-audio', () => ({ createAudioPlayer: jest.fn() }));

describe('LatencyControl responsive layout', () => {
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
