const { withGradleProperties } = require('@expo/config-plugins');

module.exports = function withAndroidCmakeVersion(config) {
  return withGradleProperties(config, (config) => {
    const properties = config.modResults;
    const existing = properties.find(
      (property) => property.type === 'property' && property.key === 'android.cmakeVersion',
    );

    if (existing) {
      existing.value = '3.31.6';
    } else {
      properties.push({ type: 'property', key: 'android.cmakeVersion', value: '3.31.6' });
    }

    return config;
  });
};
