import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const app = JSON.parse(readFileSync('mobile/app.json', 'utf8')).expo;
const source = readFileSync('mobile/plugins/with-worklog-release-r8.js', 'utf8');
const module = { exports: {} };
new Function('require', 'module', source)(specifier => {
  assert.equal(specifier, '@expo/config-plugins');
  return {
    withGradleProperties: (config, apply) => ({ ...config, properties: apply }),
    withAppBuildGradle: (config, apply) => ({ ...config, gradle: apply }),
  };
}, module);

test('Expo Android prebuild enables release R8 once and keeps the application rules', () => {
  assert.ok(app.plugins.includes('./plugins/with-worklog-release-r8.js'));
  const config = module.exports({});
  const key = 'android.enableMinifyInReleaseBuilds';
  const resources = { type: 'property', key: 'android.enableShrinkResourcesInReleaseBuilds', value: 'false' };
  const properties = { modResults: [resources, { type: 'property', key, value: 'false' }] };
  config.properties(properties);
  config.properties(properties);
  assert.deepEqual(properties.modResults, [resources, { type: 'property', key, value: 'true' }]);

  const gradle = { modResults: { language: 'groovy', contents: 'release { proguardFiles getDefaultProguardFile("proguard-android.txt"), "proguard-rules.pro" }' } };
  config.gradle(gradle);
  config.gradle(gradle);
  assert.equal(gradle.modResults.contents, 'release { proguardFiles getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro" }');
});
test('an incompatible generated release template fails before producing an apparently optimized build', () => {
  const config = module.exports({});
  assert.throws(() => config.gradle({ modResults: { language: 'groovy', contents: 'release {}' } }), /review before generating a release/);
});
