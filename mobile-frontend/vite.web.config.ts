import path from 'node:path';

import react from '@vitejs/plugin-react';
import {defineConfig, type Plugin} from 'vite';

/**
 * Libraries such as @react-navigation/elements load images with `require('./icon.png')`. In the
 * pre-bundled deps that require returns the module namespace (`{default: url}`), which
 * react-native-web's Image ignores, so the stack header's back arrow rendered blank in the preview.
 * Also exporting `uri` turns that namespace into a valid `{uri}` image source. Preview only.
 */
function reactNativeImageUri(): Plugin {
  return {
    name: 'rn-web-image-uri',
    enforce: 'post',
    transform(code, id) {
      if (!/node_modules\/.+\.(png|jpe?g|gif|webp)(\?|$)/.test(id)) {
        return null;
      }
      const match = /^export default (.+?);?\s*$/s.exec(code);
      if (match == null) {
        return null;
      }
      return {code: `const __src = ${match[1]};\nexport default __src;\nexport const uri = __src;\n`, map: null};
    },
  };
}

/**
 * Backend the preview proxies /api and /socket.io to. Default: local backend.
 * `npm run web:preview:live` points it at the live VPS backend.
 */
const apiProxyTarget = (process.env.API_PROXY_TARGET || 'http://localhost:4000').replace(/\/+$/, '');

export default defineConfig({
  root: path.resolve(__dirname, 'web-preview'),
  plugins: [react(), reactNativeImageUri()],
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
      'expo-camera': path.resolve(__dirname, 'web-preview/shims/expoCamera.tsx'),
      'expo-sqlite': path.resolve(__dirname, 'web-preview/shims/expoSqlite.ts'),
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
