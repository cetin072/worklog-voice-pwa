const { withAppBuildGradle, withGradleProperties } = require('@expo/config-plugins');

const key = 'android.enableMinifyInReleaseBuilds';
const legacyRules = 'getDefaultProguardFile("proguard-android.txt")';
const optimizedRules = 'getDefaultProguardFile("proguard-android-optimize.txt")';

module.exports = function withWorklogReleaseR8(config) {
  config = withGradleProperties(config, (nextConfig) => {
    // This Expo property applies to release variants only.
    nextConfig.modResults = nextConfig.modResults.filter(
      item => item.type !== 'property' || item.key !== key,
    );
    nextConfig.modResults.push({ type: 'property', key, value: 'true' });
    return nextConfig;
  });
  return withAppBuildGradle(config, (nextConfig) => {
    const result = nextConfig.modResults;
    // Expo SDK 57's legacy defaults disable code optimization even with R8.
    // Keep the libraries' consumer rules and the app's own proguard-rules.pro.
    if (result.language !== 'groovy' || (!result.contents.includes(legacyRules) && !result.contents.includes(optimizedRules))) {
      throw new Error('Worklog R8: Android prebuild release rules changed; review before generating a release.');
    }
    result.contents = result.contents.replace(legacyRules, optimizedRules);
    return nextConfig;
  });
};
