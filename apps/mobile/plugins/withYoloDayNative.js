/**
 * YoloDay native Android features, injected at `expo prebuild` time so no
 * android/ folder is committed:
 *
 *   - YoloDayNative RN module (lock/home wallpaper rendering, widget sync)
 *   - YoloDayWidgetProvider home-screen widget
 *   - YoloDayDreamService screensaver (Daydream)
 *   - YoloDaySyncWorker WorkManager background pull (wallpaper/widget/
 *     screensaver stay current while the JS process is suspended/killed)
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
const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withMainApplication,
} = configPlugins;

const PACKAGE_NAME = 'com.yoloday.app';
const PACKAGE_PATH = PACKAGE_NAME.split('.').join('/');

/** [source relative to ./native, destination relative to android/app/src/main] */
const FILES_TO_COPY = [
  ['YoloDayTasks.kt', `java/${PACKAGE_PATH}/YoloDayTasks.kt`],
  ['YoloDayNativeModule.kt', `java/${PACKAGE_PATH}/YoloDayNativeModule.kt`],
  ['YoloDayPackage.kt', `java/${PACKAGE_PATH}/YoloDayPackage.kt`],
  ['YoloDayWidgetProvider.kt', `java/${PACKAGE_PATH}/YoloDayWidgetProvider.kt`],
  ['YoloDayDreamService.kt', `java/${PACKAGE_PATH}/YoloDayDreamService.kt`],
  ['YoloDayWallpaper.kt', `java/${PACKAGE_PATH}/YoloDayWallpaper.kt`],
  ['YoloDaySyncWorker.kt', `java/${PACKAGE_PATH}/YoloDaySyncWorker.kt`],
  ['res/layout/yoloday_widget.xml', 'res/layout/yoloday_widget.xml'],
  ['res/layout/yoloday_widget_task_row.xml', 'res/layout/yoloday_widget_task_row.xml'],
  ['res/drawable/yoloday_check_open.xml', 'res/drawable/yoloday_check_open.xml'],
  ['res/drawable/yoloday_check_done.xml', 'res/drawable/yoloday_check_done.xml'],
  ['res/drawable/yoloday_chip_yellow.xml', 'res/drawable/yoloday_chip_yellow.xml'],
  ['res/drawable/yoloday_dot_yellow.xml', 'res/drawable/yoloday_dot_yellow.xml'],
  ['res/drawable/yoloday_chip_green.xml', 'res/drawable/yoloday_chip_green.xml'],
  ['res/drawable/yoloday_dot_green.xml', 'res/drawable/yoloday_dot_green.xml'],
  ['res/drawable/yoloday_chip_blue.xml', 'res/drawable/yoloday_chip_blue.xml'],
  ['res/drawable/yoloday_dot_blue.xml', 'res/drawable/yoloday_dot_blue.xml'],
  ['res/drawable/yoloday_chip_purple.xml', 'res/drawable/yoloday_chip_purple.xml'],
  ['res/drawable/yoloday_dot_purple.xml', 'res/drawable/yoloday_dot_purple.xml'],
  ['res/drawable/yoloday_chip_pink.xml', 'res/drawable/yoloday_chip_pink.xml'],
  ['res/drawable/yoloday_dot_pink.xml', 'res/drawable/yoloday_dot_pink.xml'],
  ['res/drawable/yoloday_chip_orange.xml', 'res/drawable/yoloday_chip_orange.xml'],
  ['res/drawable/yoloday_dot_orange.xml', 'res/drawable/yoloday_dot_orange.xml'],
  ['res/drawable/yoloday_chip_red.xml', 'res/drawable/yoloday_chip_red.xml'],
  ['res/drawable/yoloday_dot_red.xml', 'res/drawable/yoloday_dot_red.xml'],
  ['res/drawable/yoloday_chip_teal.xml', 'res/drawable/yoloday_chip_teal.xml'],
  ['res/drawable/yoloday_dot_teal.xml', 'res/drawable/yoloday_dot_teal.xml'],
  ['res/drawable/yoloday_chip_gray.xml', 'res/drawable/yoloday_chip_gray.xml'],
  ['res/drawable/yoloday_dot_gray.xml', 'res/drawable/yoloday_dot_gray.xml'],
  ['res/drawable/yoloday_widget_bg.xml', 'res/drawable/yoloday_widget_bg.xml'],
  ['res/xml/yoloday_widget_info.xml', 'res/xml/yoloday_widget_info.xml'],
  ['res/xml/yoloday_dream.xml', 'res/xml/yoloday_dream.xml'],
  ['res/values/yoloday_strings.xml', 'res/values/yoloday_strings.xml'],
];

function withYoloDayManifest(config) {
  return withAndroidManifest(config, (config) => {
    const manifest = config.modResults.manifest;

    // SET_WALLPAPER / INTERNET are normal (install-time) permissions; no
    // runtime prompt. INTERNET is for the WorkManager background pull
    // (Expo usually adds it already; guard against duplicates).
    // Deliberately no FOREGROUND_SERVICE: background sync is WorkManager
    // periodic/one-time work only, which is Play-policy safe.
    manifest['uses-permission'] = manifest['uses-permission'] || [];
    for (const name of ['android.permission.SET_WALLPAPER', 'android.permission.INTERNET']) {
      const present = manifest['uses-permission'].some(
        (permission) => permission.$ && permission.$['android:name'] === name,
      );
      if (!present) {
        manifest['uses-permission'].push({ $: { 'android:name': name } });
      }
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
      // Release builds run R8 (android.enableMinifyInReleaseBuilds=true in
      // the SDK 58 template); dev builds do not. The native module is
      // reached by reflection (@ReactMethod), the sync worker is
      // instantiated by WorkManager by class name, and the widget/dream
      // are manifest entry points — keep all YoloDay classes unobfuscated
      // so a preview/production build cannot crash where dev worked.
      const proguardPath = path.join(
        config.modRequest.platformProjectRoot,
        'app',
        'proguard-rules.pro',
      );
      // WorkManager/Room are reflection-driven too: WorkManagerInitializer
      // (via androidx.startup) instantiates WorkDatabase_Impl by name.
      // Without keeps, R8 strips its constructor and the release APK
      // crashes on launch with NoSuchMethodException: WorkDatabase_Impl
      // .<init> (confirmed by logcat on the v1.0.0 preview build).
      const keepRules = [
        '-keep class com.yoloday.app.** { *; }',
        '-keep class androidx.work.** { *; }',
        '-keep class androidx.room.** { *; }',
        '-keep class androidx.startup.** { *; }',
        '-keep class **_Impl { *; }',
        '-keep class * extends androidx.work.ListenableWorker { <init>(...); }',
      ];
      let proguard = '';
      try {
        proguard = await fs.promises.readFile(proguardPath, 'utf8');
      } catch (e) {
        proguard = '';
      }
      const missing = keepRules.filter((rule) => !proguard.includes(rule));
      if (missing.length > 0) {
        await fs.promises.writeFile(
          proguardPath,
          `${proguard}\n# YoloDay native + WorkManager/Room/startup (reflection entry points)\n${missing.join('\n')}\n`,
        );
      }
      return config;
    },
  ]);
}

const WORK_RUNTIME_DEP = 'androidx.work:work-runtime-ktx:2.10.0';

function withYoloDayWorkManager(config) {
  return withAppBuildGradle(config, (config) => {
    if (config.modResults.language !== 'groovy') {
      throw new Error(
        '[withYoloDayNative] app/build.gradle is not Groovy; add ' +
          `"implementation \"${WORK_RUNTIME_DEP}\"" manually.`,
      );
    }
    let contents = config.modResults.contents;
    if (contents.includes('work-runtime')) {
      return config; // already added (re-running prebuild)
    }
    const anchor = 'dependencies {';
    if (!contents.includes(anchor)) {
      throw new Error(
        '[withYoloDayNative] Could not find "dependencies {" in app/build.gradle; ' +
          `add "implementation \"${WORK_RUNTIME_DEP}\"" manually.`,
      );
    }
    contents = contents.replace(
      anchor,
      `${anchor}\n    implementation "${WORK_RUNTIME_DEP}" // YoloDay background sync (WorkManager)`,
    );
    config.modResults.contents = contents;
    return config;
  });
}

function withYoloDayNative(config) {
  config = withYoloDayManifest(config);
  config = withYoloDayWorkManager(config);
  config = withYoloDayMainApplication(config);
  config = withYoloDayNativeFiles(config);
  return config;
}

module.exports = withYoloDayNative;
module.exports.default = withYoloDayNative;
