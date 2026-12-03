/// <reference types="jest" />
import {
  BREAKPOINT,
  MAX_FONT_SCALE,
  RAIL_W,
  SIDEBAR_W,
  computeLayout,
  listColumns,
  windowClassFor,
} from '../src/theme/layout';

describe('windowClassFor', () => {
  test('phones are compact up to the medium breakpoint', () => {
    expect(windowClassFor(320)).toBe('compact');
    expect(windowClassFor(BREAKPOINT.medium - 1)).toBe('compact');
  });

  test('tablets in portrait are medium', () => {
    expect(windowClassFor(BREAKPOINT.medium)).toBe('medium');
    expect(windowClassFor(820)).toBe('medium');
    expect(windowClassFor(BREAKPOINT.expanded - 1)).toBe('medium');
  });

  test('tablet landscape and desktop are expanded', () => {
    expect(windowClassFor(BREAKPOINT.expanded)).toBe('expanded');
    expect(windowClassFor(1440)).toBe('expanded');
  });
});

describe('computeLayout', () => {
  test('content width subtracts the rail on medium screens inside tabs', () => {
    const l = computeLayout({ width: 820, height: 1180, fontScale: 1 }, { hasNav: true });
    expect(l.windowClass).toBe('medium');
    expect(l.navWidth).toBe(RAIL_W);
    expect(l.contentWidth).toBe(820 - RAIL_W);
  });

  test('content width subtracts the sidebar on expanded screens inside tabs', () => {
    const l = computeLayout({ width: 1280, height: 800, fontScale: 1 }, { hasNav: true });
    expect(l.navWidth).toBe(SIDEBAR_W);
    expect(l.contentWidth).toBe(1280 - SIDEBAR_W);
  });

  test('stack screens and phones have no navigation column', () => {
    expect(computeLayout({ width: 1280, height: 800, fontScale: 1 }, { hasNav: false }).navWidth).toBe(0);
    expect(computeLayout({ width: 390, height: 844, fontScale: 1 }, { hasNav: true }).navWidth).toBe(0);
  });

  test('flags landscape and short windows', () => {
    const l = computeLayout({ width: 1024, height: 600, fontScale: 1 });
    expect(l.isLandscape).toBe(true);
    expect(l.isShort).toBe(true);
    const p = computeLayout({ width: 390, height: 844, fontScale: 1 });
    expect(p.isLandscape).toBe(false);
    expect(p.isShort).toBe(false);
  });

  test('caps very large system font scales and ignores invalid values', () => {
    expect(computeLayout({ width: 390, height: 844, fontScale: 2.2 }).fontScale).toBe(MAX_FONT_SCALE);
    expect(computeLayout({ width: 390, height: 844, fontScale: 0 }).fontScale).toBe(1);
    expect(computeLayout({ width: 390, height: 844, fontScale: 1.3 }).fontScale).toBe(1.3);
  });

  test('never reports a negative content width', () => {
    expect(computeLayout({ width: 0, height: 0, fontScale: 1 }, { hasNav: true }).contentWidth).toBe(0);
  });
});

describe('listColumns', () => {
  test('one column on phones, more as space grows, never above three', () => {
    expect(listColumns(343)).toBe(1);
    expect(listColumns(700)).toBe(2);
    expect(listColumns(1072)).toBe(3);
    expect(listColumns(4000)).toBe(3);
    expect(listColumns(0)).toBe(1);
  });
});
