const path = require('node:path');
const { devDependencies } = require('./package.json');

const arch = process.env.DESKTOP_TARGET_ARCH || process.arch;
const developerIdSigning = process.platform === 'darwin' && process.env.DESKTOP_SIGNING_ENABLED === '1';

module.exports = {
  appId: 'com.diverhansun.openimagegenerator',
  productName: 'open image generator',
  electronVersion: devDependencies.electron,
  asar: true,
  npmRebuild: false,
  forceCodeSigning: developerIdSigning,
  directories: {
    app: '.',
    output: path.resolve(__dirname, 'dist', 'desktop'),
  },
  files: ['**/*', '!package-lock.json'],
  extraResources: [
    {
      from: path.resolve(__dirname, '.desktop-runtime', arch),
      to: 'app-runtime',
      filter: ['**/*', '!runtime-modules/**'],
    },
    {
      // Copy from a differently named source to avoid the builder's node_modules
      // exclusions while giving the packaged runtime normal ESM and CJS lookup.
      from: path.resolve(__dirname, '.desktop-runtime', arch, 'runtime-modules'),
      to: 'app-runtime/node_modules',
      filter: ['**/*'],
    },
  ],
  win: {
    target: ['nsis'],
    icon: path.resolve(__dirname, 'electron', 'assets', 'icon.ico'),
    signExecutable: false,
    artifactName: 'open-img-generator-${version}-win-${arch}-setup.${ext}',
  },
  nsis: {
    oneClick: true,
    perMachine: false,
  },
  mac: {
    category: 'public.app-category.graphics-design',
    icon: path.resolve(__dirname, 'electron', 'assets', 'icon.icns'),
    identity: developerIdSigning ? undefined : '-',
    hardenedRuntime: developerIdSigning,
    notarize: developerIdSigning,
    target: ['dmg'],
    artifactName: 'open-img-generator-${version}-${arch}.${ext}',
  },
  dmg: {
    sign: false,
  },
};
