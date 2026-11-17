/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  transform: {
    '^.+\\.tsx?$': [
      'ts-jest',
      {
        tsconfig: {
          module: 'commonjs',
          types: ['jest', 'node'],
        },
      },
    ],
    '^.+\\.jsx?$': [
      'ts-jest',
      {
        tsconfig: {
          module: 'commonjs',
          allowJs: true,
          types: ['jest', 'node'],
        },
      },
    ],
  },
  // jsroot itself is never transformed here - its real modules use
  // import.meta and other syntax that can't be transpiled to CommonJS, so
  // every test that reaches a jsroot import mocks 'jsroot/io'/'jsroot/geom'
  // instead (see rntuple-event-loader.spec.ts, import-manager.spec.ts).
  transformIgnorePatterns: ['node_modules/(?!(three)/)'],
};
