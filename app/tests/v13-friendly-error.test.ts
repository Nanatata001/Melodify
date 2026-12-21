import { translate } from '@/lib/v13/i18n';
import { friendlyError } from '@/lib/v13/friendly-error';

const t = (_k: string, f?: string) => f ?? '';

describe('friendlyError', () => {
  it('translates worker details and hides unknown localized text', () => {
    const en = (key: string) => translate('en', key);
    expect(friendlyError(new Error('Segment exceeds 600 s'), en)).toBe('Select at most 600 seconds.');
    expect(friendlyError({ status: 404, message: 'Audio unavailable' }, en)).toBe(en('errAudioGone'));
    expect(friendlyError(new Error('ข้อผิดพลาด'), en)).toBe(en('errUnknown'));
  });
  it('maps status, network, timeout and unknown without raw text', () => {
    expect(friendlyError({ status: 401 }, t)).toContain('เข้าสู่ระบบ');
    expect(friendlyError(new Error('HTTP 404 Not Found'), t)).toContain('ไม่พบ');
    expect(friendlyError({ status: 413 }, t)).toContain('ใหญ่');
    expect(friendlyError({ status: 429 }, t)).toContain('รอสักครู่');
    expect(friendlyError({ status: 503 }, t)).toContain('ขัดข้อง');
    expect(friendlyError(new TypeError('Network request failed'), t)).toContain('อินเทอร์เน็ต');
    expect(friendlyError(new Error('request timed out'), t)).toContain('นานเกินไป');
    expect(friendlyError(new Error('at foo (stack)'), t)).toBe('เกิดข้อผิดพลาด ลองใหม่อีกครั้ง');
    expect(friendlyError('x', t, 'custom')).toBe('custom');
    expect(friendlyError(new Error('ไม่มีที่เก็บไฟล์'), t, 'custom')).toBe('custom');
  });
});
