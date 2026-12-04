/**
 * "เซิร์ฟเวอร์ถอดเสียง": where the app sends audio (the home PC running worker/melodify/server.py).
 * Empty = demo mode. Shows whether the server is reachable, its device, and how sign-in works.
 */
import { useState } from 'react';
import { TextInput, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Card, Notice, Row, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { checkHealth, getConfiguredApiBase, isLocalServerUrl, isUnreachable, normalizeBase, type Health } from '@/lib/api';
import { setServer, useStore } from '@/state/store';
import { F, R, S, TOUCH } from '@/theme/tokens';
import { useTheme, useThemedStyles } from '@/theme/use-theme';

type Check = { state: 'idle' } | { state: 'busy'; waking?: boolean } | { state: 'ok'; h: Health } | { state: 'err'; msg: string };

export function ServerCard({ embedded = false }: { embedded?: boolean }) {
  const { C } = useTheme();
  const styles = useThemedStyles((colors) => ({
    input: {
      minHeight: TOUCH,
      borderWidth: 1.5,
      borderColor: colors.lineInput,
      borderRadius: R.md,
      paddingHorizontal: S.md,
      fontFamily: F.regular,
      fontSize: 16,
      color: colors.ink,
      backgroundColor: colors.surface,
    },
  }));
  const base = useStore((s) => s.serverBase);
  const [url, setUrl] = useState(base);
  const [check, setCheck] = useState<Check>({ state: 'idle' });
  const [busySource, setBusySource] = useState<'configured' | 'custom' | null>(null);
  const configuredBase = getConfiguredApiBase();

  const connect = async (address = url, source: 'configured' | 'custom' = 'custom') => {
    let next = '';
    try {
      next = normalizeBase(address);
    } catch (e) {
      setCheck({ state: 'err', msg: e instanceof Error ? e.message : 'ที่อยู่ไม่ถูกต้อง' });
      return;
    }
    if (!next) {
      setServer('');
      setCheck({ state: 'idle' });
      return;
    }
    setBusySource(source);
    setCheck({ state: 'busy', waking: !isLocalServerUrl(next) });
    try {
      const h = await checkHealth(next, {
        onWaking: () => setCheck({ state: 'busy', waking: true }),
      });
      setServer(next);
      setCheck({ state: 'ok', h });
    } catch (e) {
      setCheck({
        state: 'err',
        msg: isUnreachable(e)
          ? (isLocalServerUrl(next)
            ? 'ติดต่อไม่ได้ ตรวจว่าเปิดเซิร์ฟเวอร์อยู่ ใช้เลข IP ของเครื่องในบ้าน (เช่น http://192.168.1.20:8000) และมือถืออยู่ Wi-Fi เดียวกัน'
            : 'ติดต่อเซิร์ฟเวอร์ไม่ได้ อาจกำลังเริ่มทำงานอยู่ กรุณารอสักครู่แล้วกดเชื่อมต่ออีกครั้ง')
          : e instanceof Error ? e.message : 'ติดต่อไม่ได้',
      });
    } finally {
      setBusySource(null);
    }
  };

  const signInHow = (h: Health) =>
    h.dev_login ? 'เซิร์ฟเวอร์อนุญาตบัญชีทดสอบ'
      : h.auth_configured ? 'ต้องเข้าสู่ระบบด้วย Google'
        : 'เซิร์ฟเวอร์ยังไม่ได้ตั้งค่าการเข้าสู่ระบบ';

  const body = (
    <Stack gap={S.md}>
      {!embedded ? <T v="h3">เซิร์ฟเวอร์ถอดเสียง</T> : null}
      <T v="small" muted>
        {base ? `ตอนนี้ส่งเสียงไปถอดที่ ${base}` : 'ตอนนี้เป็นโหมดสาธิต: ถอดโน้ตจำลองในเครื่อง ไม่มีเสียงออกจากเครื่อง'}
      </T>
      <Stack gap={S.sm}>
        <T v="label" muted nativeID="serverUrlLabel">ที่อยู่เซิร์ฟเวอร์ (เว้นว่าง = โหมดสาธิต)</T>
        <TextInput
          accessibilityLabelledBy="serverUrlLabel" accessibilityLabel="ที่อยู่เซิร์ฟเวอร์"
          value={url} onChangeText={setUrl} placeholder={configuredBase || 'http://192.168.1.20:8000'} placeholderTextColor={C.muted}
          autoCapitalize="none" autoCorrect={false} keyboardType="url" inputMode="url" onSubmitEditing={() => void connect(url, 'custom')}
          style={styles.input}
        />
        <Row gap={S.sm} wrap>
          {configuredBase && base !== configuredBase ? (
            <Button label="ใช้เซิร์ฟเวอร์ Melodify" icon="link" kind={!url.trim() ? 'primary' : 'soft'} busy={busySource === 'configured'} disabled={check.state === 'busy'} onPress={() => {
              setUrl(configuredBase);
              void connect(configuredBase, 'configured');
            }} />
          ) : null}
          {url.trim() || !configuredBase ? (
            <Button label={url.trim() ? 'เชื่อมต่อ' : 'ใช้โหมดสาธิต'} icon="link" busy={busySource === 'custom'} disabled={check.state === 'busy'} onPress={() => void connect(url, 'custom')} />
          ) : null}
          {base ? <Button label="กลับไปโหมดสาธิต" kind="ghost" disabled={check.state === 'busy'} onPress={() => { setUrl(''); setServer(''); setCheck({ state: 'idle' }); }} /> : null}
        </Row>
      </Stack>
      {check.state === 'busy' && check.waking ? (
        <Notice tone="info">กำลังเชื่อมต่อและปลุกเซิร์ฟเวอร์ หากเพิ่งเปิดครั้งแรกอาจใช้เวลา 30–60 วินาที</Notice>
      ) : null}
      {check.state === 'ok' ? (
        <Notice tone="ok">
          <View style={{ gap: 2 }}>
            <T v="smallBold" color={C.mintInk}>เชื่อมต่อแล้ว</T>
            <T v="small" color={C.mintInk}>
              {`ประมวลผลด้วย ${check.h.device === 'cuda' ? 'การ์ดจอ (GPU)' : check.h.device === 'cpu' ? 'CPU' : (check.h.device ?? '–')} · ${signInHow(check.h)}`}
            </T>
          </View>
        </Notice>
      ) : null}
      {check.state === 'err' ? <Notice tone="err">{check.msg}</Notice> : null}
    </Stack>
  );

  return embedded ? body : <Card>{body}</Card>;
}
