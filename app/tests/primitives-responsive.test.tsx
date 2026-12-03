import { fireEvent, render } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';

import { IconButton } from '@/components/ui/button';
import { Chip, Screen, Segmented } from '@/components/ui/primitives';
import { TopBar } from '@/components/ui/top-bar';
import { TOUCH } from '@/theme/tokens';

jest.mock('expo-router', () => ({
  router: { canGoBack: () => false, back: jest.fn(), replace: jest.fn() },
}));

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children?: unknown }) => children,
}));

describe('Responsive primitives and touch targets', () => {
  test('Chip and Segmented tab buttons enforce minHeight >= TOUCH (44)', async () => {
    const { getByRole, getAllByRole } = await render(
      <>
        <Chip label="พิณ" selected onPress={() => {}} />
        <Segmented
          label="โหมด"
          value="view"
          onChange={() => {}}
          options={[
            { key: 'view', label: 'ดู' },
            { key: 'practice', label: 'ฝึก' },
            { key: 'edit', label: 'แก้' },
          ]}
        />
      </>,
    );

    const chipStyle = StyleSheet.flatten(getByRole('button').props.style);
    expect(chipStyle.minHeight).toBeGreaterThanOrEqual(TOUCH);

    const tabs = getAllByRole('tab');
    expect(tabs).toHaveLength(3);
    for (const tab of tabs) {
      const tabStyle = StyleSheet.flatten(tab.props.style);
      expect(tabStyle.minHeight).toBeGreaterThanOrEqual(TOUCH);
    }
  });

  test('IconButton with size=32 sets hitSlop >= 6 so total hit area >= 44', async () => {
    const { getByRole } = await render(<IconButton icon="x" label="ปิด" size={32} onPress={() => {}} />);
    const btn = getByRole('button');
    expect(btn.props.hitSlop).toBeGreaterThanOrEqual(6);
    expect(32 + 2 * btn.props.hitSlop).toBeGreaterThanOrEqual(TOUCH);
  });

  test('TopBar renders onOverlinePress as a pressable button and fires callback', async () => {
    const onOverlinePress = jest.fn();
    const { getByLabelText } = await render(
      <TopBar title="ท่อนที่ 1" overline="ลายเต้ยโขง" onOverlinePress={onOverlinePress} />,
    );

    const overlineBtn = getByLabelText('ลายเต้ยโขง');
    expect(overlineBtn.props.accessibilityRole).toBe('button');
    await fireEvent.press(overlineBtn);
    expect(onOverlinePress).toHaveBeenCalledTimes(1);
  });

  test('Screen renders footer cleanly with mocked default safe area', async () => {
    const { getByText } = await render(
      <Screen widthPreset="work" footer={<Text>แถบด้านล่าง</Text>}>
        <Text>เนื้อหาหลัก</Text>
      </Screen>,
    );

    expect(getByText('เนื้อหาหลัก')).toBeTruthy();
    expect(getByText('แถบด้านล่าง')).toBeTruthy();
  });
});
