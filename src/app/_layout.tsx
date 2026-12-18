import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { bootstrap } from '../lib/bootstrap';
import { colors } from '../theme';

export default function RootLayout() {
  useEffect(() => {
    void bootstrap();
  }, []);

  return (
    <SafeAreaProvider>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <StatusBar style="dark" />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.bg },
          }}
        >
          <Stack.Screen name="index" />
          <Stack.Screen
            name="camera"
            options={{ presentation: 'fullScreenModal' }}
          />
          <Stack.Screen name="meshtest" />
        </Stack>
      </View>
    </SafeAreaProvider>
  );
}
