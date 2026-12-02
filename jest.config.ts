// jest.config.ts
import type { Config } from '@jest/types';

// Sync object
let config: Config.InitialOptions = {
	moduleFileExtensions: ['js', 'json', 'ts'],
	rootDir: '.',
	preset: 'ts-jest',
	testRegex: '\\.spec\\.ts$',
	// ignore legacy mocha tests
	testPathIgnorePatterns: ['^src', '^test'],
	// Jest bypasses Node 24's native require(esm); compile ESM-only test dependencies to CJS for its custom runtime
	transformIgnorePatterns: [
		'/node_modules/(?!(@faker-js/faker|sanitize-html|htmlparser2|dom-serializer|domelementtype|domutils|entities|domhandler|request-filtering-agent|promise-breaker|color|color-string|color-convert|color-name)/)',
	],
	transform: {
		'node_modules/@faker-js/faker/.+\\.js$': ['babel-jest', { presets: [['@babel/preset-env', { targets: { node: 'current' } }]] }],
		'node_modules/(request-filtering-agent|promise-breaker|color|color-string|color-convert|color-name)/.+\\.js$': [
			'babel-jest',
			{ presets: [['@babel/preset-env', { targets: { node: 'current' } }]] },
		],
		'node_modules/(sanitize-html|sanitize-html/node_modules/(htmlparser2|dom-serializer|domelementtype|domutils|entities|domhandler))/.+\\.js$':
			['babel-jest', { presets: [['@babel/preset-env', { targets: { node: 'current' } }]] }],
		'^.+\\.(t|j)s$': 'ts-jest',
	},
	collectCoverageFrom: ['apps/**/*.(t|j)s'],
	coverageDirectory: './coverage',
	coveragePathIgnorePatterns: ['.module.ts$', 'index.ts$', 'spec.ts$'],
	testEnvironment: 'node',
	// detectOpenHandles: true,
	// detectLeaks: true,
	roots: ['<rootDir>/apps/'],
	globalSetup: '<rootDir>/apps/server/test/globalSetup.ts',
	globalTeardown: '<rootDir>/apps/server/test/globalTeardown.ts',
	moduleNameMapper: {
		// add ts-config path's here as regex
		'^@core/(.*)$': '<rootDir>/apps/server/src/core/$1',
		'^@imports-from-feathers$': '<rootDir>/apps/server/src/imports-from-feathers',
		'^@infra/(.*)$': '<rootDir>/apps/server/src/infra/$1',
		'^@modules/(.*)$': '<rootDir>/apps/server/src/modules/$1',
		'^@shared/(.*)$': '<rootDir>/apps/server/src/shared/$1',
		'^@testing/(.*)$': '<rootDir>/apps/server/src/testing/$1',
		// Legacy feathers code requires compiled Nest code from dist (e.g. src/logger). Jest has no build, it uses the sources,
		// which are then the same module instances the Nest code under test uses (e.g. the SecretRegistry).
		'^(?:\\.\\./)+dist/apps/server/(.*)$': '<rootDir>/apps/server/src/$1',
	},
	maxWorkers: (() => {
		const envValue = process.env.JEST_MAX_WORKERS;
		if (!envValue) return 2; // default limited 2 is for not taking all workers within of a single github action
		if (envValue.endsWith('%')) return envValue; // Jest supports percentage strings like '50%'
		const parsed = parseInt(envValue, 10);
		return Number.isNaN(parsed) ? 2 : parsed;
	})(),
	workerIdleMemoryLimit: '1.5GB', // without this, jest can lead to big memory leaks and out of memory errors
	setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
};

if (!process.env.RUN_WITHOUT_JEST_COVERAGE) {
	config = {
		...config,
		coverageThreshold: {
			global: {
				branches: 95,
				functions: 95,
				lines: 95,
				statements: -3,
			},
			// add custom paths: './apps/server/path...': { branches: X, functions: ... }
		},
		testTimeout: 5000,
	};
}

export default config;
