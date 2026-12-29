import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.mr46lite.aerodrift',
  appName: 'AERO//DRIFT',
  webDir: 'dist',
  android: {
    backgroundColor: '#060b12',
    allowMixedContent: false,
  },
  plugins: {
    StatusBar: {
      overlaysWebView: true,
    },
  },
};

export default config;
