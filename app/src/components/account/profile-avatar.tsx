import { useState } from 'react';
import { Image, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { T } from '@/components/ui/text';
import type { User } from '@/state/store';
import { useTheme } from '@/theme/use-theme';

export function ProfileAvatar({ user, size }: { user: User; size: number }) {
  const { C } = useTheme();
  const [failedPicture, setFailedPicture] = useState<string>();
  const picture = user?.picture;
  const dimensions = { width: size, height: size, borderRadius: size / 2 };

  if (picture && picture !== failedPicture) {
    return <Image source={{ uri: picture }} style={dimensions} onError={() => setFailedPicture(picture)} />;
  }
  return (
    <View style={[dimensions, { backgroundColor: C.primarySoft, alignItems: 'center', justifyContent: 'center' }]}>
      {user ? <T v="bodyBold" color={C.primaryInk}>{Array.from(user.name)[0]?.toLocaleUpperCase()}</T>
        : <Icon name="user" size={size / 2} color={C.primaryInk} />}
    </View>
  );
}
