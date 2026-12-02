/**
 * "เซิร์ฟเวอร์ถอดเสียง": where the app sends audio (the home PC running worker/melodify/server.py).
 * Empty = demo mode. Shows whether the server is reachable, its device, and how sign-in works.
 */
import { useState } from 'react';
import { TextInput, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Card, Notice, Row, Stack } from '@/components/ui/primitives';
import { T } from '@/components/ui/text';
import { checkHealth, getConfiguredApiBase, isUnreachable, normalizeBase, type Health } from '@/lib/api';
import { setServer, useStore } from '@/state/store';
import { C, F, R, S, TOUCH } from '@/theme/tokens';

type Check = { state: 'idle' | 'busy' } | { state: 'ok'; h: Health } | { state: 'err'; msg: string };

export function ServerCard() {
  const base = useStore((s) => s.serverBase);
  const [url, setUrl] = useState(base);
  const [check, setCheck] = useState<Check>({ state: 'idle' });

  const connect = async (address = url) => {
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
    setCheck({ state: 'busy' });
    try {
      const h = await checkHealth(next);
      setServer(next);
      setCheck({ state: 'ok', h });
    } catch (e) {
      setCheck({
        state: 'err',
        msg: isUnreachable(e)
          ? 'ติดต่อไม่ได้ ตรวจว่าเปิดเซิร์ฟเวอร์อยู่ ใช้เลข IP ของเครื่องในบ้าน (เช่น http://192.168.1.20:8000) และมือถืออยู่ Wi-Fi เดียวกัน'
          : e instanceof Error ? e.message : 'ติดต่อไม่ได้',
      });
    }
  };

  const signInHow = (h: Health) =>
    h.dev_login ? 'เซิร์ฟเวอร์อนุญาตบัญชีทดสอบ'
      : h.auth_configured ? 'ต้องเข้าสู่ระบบด้วย Google'
        : 'เซิร์ฟเวอร์ยังไม่ได้ตั้งค่าการเข้าสู่ระบบ';

  return (
    <Card>
      <T v="h3">เซิร์ฟเวอร์ถอดเสียง</T>
      <T v="small" muted>
        {base ? `ตอนนี้ส่งเสียงไปถอดที่ ${base}` : 'ตอนนี้เป็นโหมดสาธิต: ถอดโน้ตจำลองในเครื่อง ไม่มีเสียงออกจากเครื่อง'}
      </T>
      <Stack gap={S.sm}>
        <T v="label" muted nativeID="serverUrlLabel">ที่อยู่เซิร์ฟเวอร์ (เว้นว่าง = โหมดสาธิต)</T>
        <TextInput
          accessibilityLabelledBy="serverUrlLabel" accessibilityLabel="ที่อยู่เซิร์ฟเวอร์"
          value={url} onChangeText={setUrl} placeholder="http://192.168.1.20:8000" placeholderTextColor={C.muted}
          autoCapitalize="none" autoCorrect={false} keyboardType="url" inputMode="url" onSubmitEditing={() => void connect()}
          style={{ minHeight: TOUCH, borderWidth: 1.5, borderColor: C.lineInput, borderRadius: R.md, paddingHorizontal: S.md, fontFamily: F.regular, fontSize: 16, color: C.ink, backgroundColor: C.surface }}
        />
        <Row gap={S.sm} wrap>
          <Button label={url.trim() ? 'เชื่อมต่อ' : 'ใช้โหมดสาธิต'} icon="link" busy={check.state === 'busy'} onPress={() => void connect()} />
          {getConfiguredApiBase() && base !== getConfiguredApiBase() ? (
            <Button label="ใช้เซิร์ฟเวอร์ Melodify" kind="soft" disabled={check.state === 'busy'} onPress={() => {
              const address = getConfiguredApiBase();
              setUrl(address);
              void connect(address);
            }} />
          ) : null}
          {base ? <Button label="กลับไปโหมดสาธิต" kind="ghost" onPress={() => { setUrl(''); setServer(''); setCheck({ state: 'idle' }); }} /> : null}
        </Row>
      </Stack>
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
    </Card>
  );
}
