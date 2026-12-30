import React from 'react';
import { Stack } from 'expo-router';
import { colors } from '../../src/lib/theme';

/**
 * 管理端独立 Stack
 * ------------------------------------------------------------------
 * 刻意不挂在 (tabs) 组里：管理员不该看到员工端底部四个 tab。
 * expo-router 58 要求分组导航带 id。
 */
export default function AdminLayout() {
  return (
    <Stack
      id="admin"
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.bg },
        animation: 'slide_from_right',
      }}
    >
      <Stack.Screen name="index" options={{ animation: 'fade' }} />
      <Stack.Screen name="[empId]" />
    </Stack>
  );
}
