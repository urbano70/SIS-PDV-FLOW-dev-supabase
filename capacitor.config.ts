import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.fechaconta.pdv',
  appName: 'FechaConta PDV',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    App: {
      // Deep link scheme handled via AndroidManifest.xml intent-filter
    },
  },
};

export default config;
