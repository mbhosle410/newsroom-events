module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testRegex: '(packages|services)/.*/src/.*\\.spec\\.ts$',
  // Tests use the shared package's source, so no build step is needed first.
  moduleNameMapper: {
    '^@newsroom/shared$': '<rootDir>/packages/shared/src',
    '^@newsroom/shared/(.*)$': '<rootDir>/packages/shared/src/$1',
  },
  testTimeout: 60000,
};
