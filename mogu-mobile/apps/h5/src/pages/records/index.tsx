import { useEffect, useState } from 'react';
import { View, Text } from '@tarojs/components';
import Taro from '@tarojs/taro';
import Records from '../../components/Records';
import { getToken, getUser, type SessionUser } from '../../lib/store';

export default function RecordsPage() {
  const [token, setToken] = useState('');
  const [user, setUser] = useState<SessionUser | null>(null);

  useEffect(() => {
    const t = getToken();
    const u = getUser();
    if (t && u) {
      setToken(t);
      setUser(u);
    } else {
      Taro.redirectTo({ url: '/pages/index/index' });
    }
  }, []);

  if (!token || !user) {
    return (
      <View className="mogu-h5-root">
        <Text className="boot-tip">正在读取登录状态…</Text>
      </View>
    );
  }

  return (
    <View className="mogu-h5-root">
      <Records token={token} user={user} onExpire={() => Taro.redirectTo({ url: '/pages/index/index' })} />
    </View>
  );
}
