/**
 * YoloDay native Android features, injected at `expo prebuild` time so no
 * android/ folder is committed:
 *
 *   - YoloDayNative RN module (lock/home wallpaper rendering, widget sync)
 *   - YoloDayWidgetProvider home-screen widget
 *   - YoloDayDreamService screensaver (Daydream)
 *
 * Kotlin/XML sources live in ./native next to this file and are copied into
 * the generated Android project by a dangerous mod. The manifest entries and
 * the MainApplication package registration are added with the standard
 * config-plugin mods. Every step guards against duplicates, so re-running
 * prebuild on an existing android/ folder is safe.
 */
const fs = require('fs');
const path = require('path');

let configPlugins;
try {
  configPlugins = require('@expo/config-plugins');
} catch (e) {
  // Fall back to the copy re-exported by the expo package itself.
  configPlugins = require('expo/config-plugins');
}
const { withAndroidManifest, withDangerousMod, withMainApplication } = configPlugins;

const PACKAGE_NAME = 'com.yoloday.app';
const PACKAGE_PATH = PACKAGE_NAME.split('.').join('/');

/** [source relative to ./native, destination relative to android/app/src/main] */
const FILES_TO_COPY = [
  ['YoloDayTasks.kt', `java/${PACKAGE_PATH}/YoloDayTasks.kt`],
  ['YoloDayNativeModule.kt', `java/${PACKAGE_PATH}/YoloDayNativeModule.kt`],
  ['YoloDayPackage.kt', `java/${PACKAGE_PATH}/YoloDayPackage.kt`],
  ['YoloDayWidgetProvider.kt', `java/${PACKAGE_PATH}/YoloDayWidgetProvider.kt`],
  ['YoloDayDreamService.kt', `java/${PACKAGE_PATH}/YoloDayDreamService.kt`],
  ['res/layout/yoloday_widget.xml', 'res/layout/yoloday_widget.xml'],
  ['res/drawable/yoloday_widget_bg.xml', 'res/drawable/yoloday_widget_bg.xml'],
  ['res/xml/yoloday_widget_info.xml', 'res/xml/yoloday_widget_info.xml'],
  ['res/xml/yoloday_dream.xml', 'res/xml/yoloday_dream.xml'],
  ['res/values/yoloday_strings.xml', 'res/values/yoloday_strings.xml'],
];

function withYoloDayManifest(config) {
  return withAndroidManifest(config, (config) => {
    const manifest = config.modResults.manifest;

    // SET_WALLPAPER is a normal (install-time) permission; no runtime prompt.
    manifest['uses-permission'] = manifest['uses-permission'] || [];
    const hasWallpaperPermission = manifest['uses-permission'].some(
      (permission) => permission.$ && permission.$['android:name'] === 'android.permission.SET_WALLPAPER',
    );
    if (!hasWallpaperPermission) {
      manifest['uses-permission'].push({
        $: { 'android:name': 'android.permission.SET_WALLPAPER' },
      });
    }

    const application = manifest.application && manifest.application[0];
    if (!application) {
      throw new Error('[withYoloDayNative] AndroidManifest.xml has no <application> element');
    }

    application.receiver = application.receiver || [];
    const hasWidgetReceiver = application.receiver.some(
      (receiver) => receiver.$ && receiver.$['android:name'] === '.YoloDayWidgetProvider',
    );
    if (!hasWidgetReceiver) {
      application.receiver.push({
        $: {
          'android:name': '.YoloDayWidgetProvider',
          'android:exported': 'false',
          'android:label': '@string/yoloday_widget_label',
        },
        'intent-filter': [
          {
            action: [{ $: { 'android:name': 'android.appwidget.action.APPWIDGET_UPDATE' } }],
          },
        ],
        'meta-data': [
          {
            $: {
              'android:name': 'android.appwidget.provider',
              'android:resource': '@xml/yoloday_widget_info',
            },
          },
        ],
      });
    }

    application.service = application.service || [];
    const hasDreamService = application.service.some(
      (service) => service.$ && service.$['android:name'] === '.YoloDayDreamService',
    );
    if (!hasDreamService) {
      application.service.push({
        $: {
          'android:name': '.YoloDayDreamService',
          'android:exported': 'true',
          'android:label': '@string/yoloday_dream_label',
          'android:permission': 'android.permission.BIND_DREAM_SERVICE',
        },
        'intent-filter': [
          {
            action: [{ $: { 'android:name': 'android.service.dreams.DreamService' } }],
            category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
          },
        ],
        'meta-data': [
          {
            $: {
              'android:name': 'android.service.dream',
              'android:resource': '@xml/yoloday_dream',
            },
          },
        ],
      });
    }

    return config;
  });
}

function withYoloDayMainApplication(config) {
  return withMainApplication(config, (config) => {
    let contents = config.modResults.contents;
    if (contents.includes('YoloDayPackage()')) {
      return config; // already registered (re-running prebuild)
    }
    // Expo SDK 58 template:
    //   PackageList(this).packages.apply {
    //     // Packages that cannot be autolinked yet can be added manually here, for example:
    //     // add(MyReactNativePackage())
    //   }
    const anchor = 'PackageList(this).packages.apply {';
    if (!contents.includes(anchor)) {
      throw new Error(
        '[withYoloDayNative] Could not find "PackageList(this).packages.apply {" in ' +
          'MainApplication; the Expo template may have changed. Add ' +
          '"add(YoloDayPackage())" to the package list manually.',
      );
    }
    contents = contents.replace(
      anchor,
      `${anchor}\n          add(YoloDayPackage()) // YoloDay native module (wallpaper/widget/dream)`,
    );
    config.modResults.contents = contents;
    return config;
  });
}

function withYoloDayNativeFiles(config) {
  return withDangerousMod(config, [
    'android',
    async (config) => {
      const sourceRoot = path.join(config.modRequest.projectRoot, 'plugins', 'native');
      const mainRoot = path.join(
        config.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
      );
      for (const [source, destination] of FILES_TO_COPY) {
        const sourcePath = path.join(sourceRoot, source);
        const destinationPath = path.join(mainRoot, destination);
        if (!fs.existsSync(sourcePath)) {
          throw new Error(`[withYoloDayNative] Missing native source file: ${sourcePath}`);
        }
        await fs.promises.mkdir(path.dirname(destinationPath), { recursive: true });
        await fs.promises.copyFile(sourcePath, destinationPath);
      }
      return config;
    },
  ]);
}

function withYoloDayNative(config) {
  config = withYoloDayManifest(config);
  config = withYoloDayMainApplication(config);
  config = withYoloDayNativeFiles(config);
  return config;
}

module.exports = withYoloDayNative;
module.exports.default = withYoloDayNative;
