const {getDefaultConfig} = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

config.resolver = {
  ...config.resolver,
  sourceExts: [...(config.resolver?.sourceExts || []), 'mjs'],
  extraNodeModules: {
    ...(config.resolver?.extraNodeModules || {}),
    '@': `${__dirname}/src`,
  },
};

module.exports = config;
