import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.fechaconta.pdv',
  appName: 'FechaConta PDV',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    url: 'https://fechaconta.app/waiter?tenant=c5c88a54-4bcc-477d-aa8e-d095423484d6',
    cleartext: false,
  },
  plugins: {
    App: {
      // Deep link scheme handled via AndroidManifest.xml intent-filter
    },
  },
};

export default config;
