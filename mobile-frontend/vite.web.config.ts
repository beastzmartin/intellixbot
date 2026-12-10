import path from 'node:path';

import react from '@vitejs/plugin-react';
import {defineConfig} from 'vite';

/**
 * Backend the preview proxies /api and /socket.io to. Default: local backend.
 * `npm run web:preview:live` points it at the live VPS backend.
 */
const apiProxyTarget = (process.env.API_PROXY_TARGET || 'http://localhost:4000').replace(/\/+$/, '');

export default defineConfig({
  root: path.resolve(__dirname, 'web-preview'),
  plugins: [react()],
  define: {
    __DEV__: true,
    global: 'globalThis',
    'process.env.NODE_ENV': JSON.stringify('development'),
  },
  resolve: {
    extensions: ['.web.tsx', '.web.ts', '.web.jsx', '.web.js', '.tsx', '.ts', '.jsx', '.js'],
    alias: {
      'react-native': 'react-native-web',
      'react-native-keychain': path.resolve(__dirname, 'web-preview/shims/keychain.ts'),
      'react-native-gesture-handler': path.resolve(__dirname, 'web-preview/shims/gestureHandler.tsx'),
      'react-native-reanimated': path.resolve(__dirname, 'web-preview/shims/reanimated.ts'),
      'react-native-haptic-feedback': path.resolve(__dirname, 'web-preview/shims/hapticFeedback.ts'),
      '@react-native-community/netinfo': path.resolve(__dirname, 'web-preview/shims/netinfo.ts'),
      '@react-native-community/datetimepicker': path.resolve(__dirname, 'web-preview/shims/datetimepicker.tsx'),
      '@react-native-documents/picker': path.resolve(__dirname, 'web-preview/shims/documentPicker.ts'),
      '@react-native/assets-registry/registry': path.resolve(__dirname, 'web-preview/shims/assetsRegistry.ts'),
      '@react-native-google-signin/google-signin': path.resolve(__dirname, 'web-preview/shims/googleSignin.ts'),
    },
  },
  optimizeDeps: {
    esbuildOptions: {
      resolveExtensions: ['.web.js', '.web.ts', '.web.tsx', '.js', '.ts', '.tsx'],
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    fs: {
      allow: [path.resolve(__dirname)],
    },
    proxy: {
      '/api': {
        target: apiProxyTarget,
        changeOrigin: true,
        configure: proxy => {
          proxy.on('proxyReq', proxyReq => {
            proxyReq.removeHeader('origin');
          });
        },
      },
      '/socket.io': {
        target: apiProxyTarget,
        changeOrigin: true,
        ws: true,
        configure: proxy => {
          proxy.on('proxyReq', proxyReq => {
            proxyReq.removeHeader('origin');
          });
          proxy.on('proxyReqWs', proxyReq => {
            proxyReq.removeHeader('origin');
          });
        },
      },
    },
  },
});
