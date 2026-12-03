import { encodeQrMatrix } from '@/components/share/qr-code';

function expectFinderPattern(matrix: boolean[][], top: number, left: number) {
  for (let dr = 0; dr < 7; dr++) {
    for (let dc = 0; dc < 7; dc++) {
      const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
      const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
      expect(matrix[top + dr][left + dc]).toBe(onBorder || inCenter);
    }
  }
}

describe('QR Code encoder', () => {
  test('generates a valid square QR matrix with finder and timing patterns for share URLs', () => {
    const url = 'https://melodify.app/s/abc123';
    const matrix = encodeQrMatrix(url);
    const n = matrix.length;

    // 29 bytes in Byte mode ECC M fits in Version 3 (29x29)
    expect(n).toBe(29);
    for (const row of matrix) {
      expect(row.length).toBe(n);
    }

    // 3 finder patterns: top-left, top-right, bottom-left
    expectFinderPattern(matrix, 0, 0);
    expectFinderPattern(matrix, 0, n - 7);
    expectFinderPattern(matrix, n - 7, 0);

    // Separators around top-left finder
    for (let i = 0; i < 8; i++) {
      expect(matrix[7][i]).toBe(false);
      expect(matrix[i][7]).toBe(false);
    }

    // Timing patterns on row 6 and col 6
    for (let i = 8; i < n - 8; i++) {
      expect(matrix[6][i]).toBe(i % 2 === 0);
      expect(matrix[i][6]).toBe(i % 2 === 0);
    }
  });

  test('encodes longer community URLs into higher QR versions cleanly', () => {
    const url = 'https://melodify.app/community/pub_0123456789abcdef0123456789abcdef';
    const matrix = encodeQrMatrix(url);
    const n = matrix.length;

    expect(n).toBeGreaterThanOrEqual(37);
    expect((n - 17) % 4).toBe(0);
    expectFinderPattern(matrix, 0, 0);
    expectFinderPattern(matrix, 0, n - 7);
    expectFinderPattern(matrix, n - 7, 0);
  });

  test('throws a clear error when payload exceeds supported capacity', () => {
    const huge = 'https://melodify.app/s/' + 'a'.repeat(200);
    expect(() => encodeQrMatrix(huge)).toThrow(/QR payload too long/);
  });
});
