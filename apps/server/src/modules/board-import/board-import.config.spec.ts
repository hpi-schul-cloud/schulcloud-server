import { validateSync } from 'class-validator';
import {
	BoardImportConfig,
	BoardImportFileConfig,
	BoardImportH5pConfig,
	BoardImportSourceCheckConfig,
	BoardImportSourceRequestConfig,
} from './board-import.config';

describe(BoardImportConfig.name, () => {
	describe('maxOpenJobsPerUser', () => {
		const setup = (maxOpenJobsPerUser: number) => {
			const config = new BoardImportConfig();
			config.maxOpenJobsPerUser = maxOpenJobsPerUser;

			return { config };
		};

		describe('when the value is 1', () => {
			it('should be valid', () => {
				const { config } = setup(1);

				const errors = validateSync(config);

				expect(errors).toHaveLength(0);
			});
		});

		describe('when the value is 0', () => {
			it('should be invalid', () => {
				const { config } = setup(0);

				const errors = validateSync(config);

				expect(errors).toHaveLength(1);
				expect(errors[0].constraints).toHaveProperty('min');
			});
		});
	});

	describe('openJobMaxAgeInHours', () => {
		const setup = (openJobMaxAgeInHours: number) => {
			const config = new BoardImportConfig();
			config.openJobMaxAgeInHours = openJobMaxAgeInHours;

			return { config };
		};

		describe('when the value is 1', () => {
			it('should be valid', () => {
				const { config } = setup(1);

				const errors = validateSync(config);

				expect(errors).toHaveLength(0);
			});
		});

		describe('when the value is 0', () => {
			it('should be invalid', () => {
				const { config } = setup(0);

				const errors = validateSync(config);

				expect(errors).toHaveLength(1);
				expect(errors[0].constraints).toHaveProperty('min');
			});
		});
	});

	describe('jobRetentionInDays', () => {
		const setup = (jobRetentionInDays: number) => {
			const config = new BoardImportConfig();
			config.jobRetentionInDays = jobRetentionInDays;

			return { config };
		};

		describe('when the value is 49 days', () => {
			it('should be valid', () => {
				const { config } = setup(49);

				const errors = validateSync(config);

				expect(errors).toHaveLength(0);
			});
		});

		describe('when the value is above 49 days', () => {
			it('should be invalid', () => {
				const { config } = setup(50);

				const errors = validateSync(config);

				expect(errors).toHaveLength(1);
				expect(errors[0].constraints).toHaveProperty('max');
			});
		});
	});

	describe('jobFileTransferTimeInMinutes', () => {
		const setup = (minutesBelowJobMaxDuration: number) => {
			const config = new BoardImportConfig();
			config.jobFileTransferTimeInMinutes = config.jobMaxDurationInMinutes - minutesBelowJobMaxDuration;

			return { config };
		};

		describe('when the value is below the maximum duration of a job', () => {
			it('should be valid', () => {
				const { config } = setup(1);

				const errors = validateSync(config);

				expect(errors).toHaveLength(0);
			});
		});

		describe('when the value is not below the maximum duration of a job', () => {
			it('should be invalid', () => {
				const { config } = setup(0);

				const errors = validateSync(config);

				expect(errors).toHaveLength(1);
				expect(errors[0].constraints).toHaveProperty('isBelowJobMaxDuration');
			});
		});
	});

	describe('getJobRetryDelayInSeconds', () => {
		const setup = () => {
			const config = new BoardImportConfig();
			config.jobRetryDelayInSeconds = 10;

			return { config };
		};

		it.each([
			{ attempts: 1, delayInSeconds: 10 },
			{ attempts: 2, delayInSeconds: 20 },
			{ attempts: 3, delayInSeconds: 40 },
		])('should double the delay for each attempt: $attempts gives $delayInSeconds', ({ attempts, delayInSeconds }) => {
			const { config } = setup();

			const result = config.getJobRetryDelayInSeconds(attempts);

			expect(result).toEqual(delayInSeconds);
		});

		it('should not give more than 60 seconds', () => {
			const { config } = setup();

			const result = config.getJobRetryDelayInSeconds(4);

			expect(result).toEqual(60);
		});
	});
});

describe(BoardImportSourceRequestConfig.name, () => {
	type Limit = 'requestTimeoutInSeconds' | 'maxResponseSizeInBytes' | 'maxRedirects';

	const setup = (limit?: { property: Limit; value: number }) => {
		const config = new BoardImportSourceRequestConfig();
		if (limit) {
			config[limit.property] = limit.value;
		}

		return { config };
	};

	describe('when no value is set', () => {
		it('should be valid with the default limits', () => {
			const { config } = setup();

			const errors = validateSync(config);

			expect(errors).toHaveLength(0);
			expect(config).toEqual({
				requestTimeoutInSeconds: 30,
				maxResponseSizeInBytes: 10485760,
				maxRedirects: 3,
				minIntervalInMilliseconds: 200,
				minIntervalsByHost: [],
				maxRetries: 3,
				retryDelayInMilliseconds: 1000,
				maxRetryDelayInSeconds: 30,
			});
		});
	});

	describe('when no redirect is permitted', () => {
		it('should be valid', () => {
			const { config } = setup({ property: 'maxRedirects', value: 0 });

			const errors = validateSync(config);

			expect(errors).toHaveLength(0);
		});
	});

	describe('when a limit is below its minimum', () => {
		it.each<{ property: Limit; value: number }>([
			{ property: 'requestTimeoutInSeconds', value: 0 },
			{ property: 'maxResponseSizeInBytes', value: 0 },
			{ property: 'maxRedirects', value: -1 },
		])('should be invalid for $property = $value', (limit) => {
			const { config } = setup(limit);

			const errors = validateSync(config);

			expect(errors).toHaveLength(1);
			expect(errors[0].constraints).toHaveProperty('min');
		});
	});

	describe('when the time limit is above the maximum delay of a timer', () => {
		it('should be invalid', () => {
			const { config } = setup({ property: 'requestTimeoutInSeconds', value: 2147484 });

			const errors = validateSync(config);

			expect(errors).toHaveLength(1);
			expect(errors[0].constraints).toHaveProperty('max');
		});
	});

	describe('when a host has an own minimum interval', () => {
		it('should be valid', () => {
			const { config } = setup();
			config.minIntervalsByHost = ['www.source.example=1000'];

			const errors = validateSync(config);

			expect(errors).toHaveLength(0);
		});
	});

	describe('when the interval of a host is above the maximum delay of a timer', () => {
		it('should be invalid', () => {
			const { config } = setup();
			config.minIntervalsByHost = ['www.source.example=3000000000'];

			const errors = validateSync(config);

			expect(errors).toHaveLength(1);
			expect(errors[0].constraints).toHaveProperty('hasMinIntervalOfHostBelowTimerMax');
		});
	});

	describe('when an entry is not a lowercase host name with a number of milliseconds', () => {
		it.each([
			'www.source.example',
			'www.source.example=',
			'www.source.example=1s',
			'=1000',
			'*.source.example=1000',
			'WWW.source.example=1000',
		])('should be invalid for %s', (entry) => {
			const { config } = setup();
			config.minIntervalsByHost = [entry];

			const errors = validateSync(config);

			expect(errors).toHaveLength(1);
			expect(errors[0].constraints).toHaveProperty('matches');
		});
	});
});

describe(BoardImportFileConfig.name, () => {
	type Limit = 'maxSizeInBytes' | 'maxTransferDurationInMinutes';

	const setup = (limit?: { property: Limit; value: number }) => {
		const config = new BoardImportFileConfig();
		if (limit) {
			config[limit.property] = limit.value;
		}

		return { config };
	};

	describe('when no value is set', () => {
		it('should be valid with the default limits', () => {
			const { config } = setup();

			const errors = validateSync(config);

			expect(errors).toHaveLength(0);
			expect(config).toEqual({ maxSizeInBytes: 2684354560, maxTransferDurationInMinutes: 10 });
		});
	});

	describe('when a limit is not positive', () => {
		it.each<{ property: Limit; value: number }>([
			{ property: 'maxSizeInBytes', value: 0 },
			{ property: 'maxTransferDurationInMinutes', value: 0 },
		])('should be invalid for $property = $value', (limit) => {
			const { config } = setup(limit);

			const errors = validateSync(config);

			expect(errors).toHaveLength(1);
		});
	});
});

describe(BoardImportSourceCheckConfig.name, () => {
	type Property = 'timeoutInSeconds' | 'maxChecksPerUser' | 'maxParallelChecksPerUser' | 'limitWindowInSeconds';

	const setup = (limit?: { property: Property; value: number }) => {
		const config = new BoardImportSourceCheckConfig();
		if (limit) {
			config[limit.property] = limit.value;
		}

		return { config };
	};

	describe('when no value is set', () => {
		it('should be valid with the default values', () => {
			const { config } = setup();

			const errors = validateSync(config);

			expect(errors).toHaveLength(0);
			expect(config).toEqual({
				timeoutInSeconds: 20,
				maxChecksPerUser: 20,
				maxParallelChecksPerUser: 2,
				limitWindowInSeconds: 60,
			});
		});
	});

	describe('when a value is not positive', () => {
		it.each<{ property: Property; value: number }>([
			{ property: 'timeoutInSeconds', value: 0 },
			{ property: 'maxChecksPerUser', value: 0 },
			{ property: 'maxParallelChecksPerUser', value: 0 },
			{ property: 'limitWindowInSeconds', value: 0 },
		])('should be invalid for $property = $value', (limit) => {
			const { config } = setup(limit);

			const errors = validateSync(config);

			expect(errors).toHaveLength(1);
		});
	});
});

describe(BoardImportH5pConfig.name, () => {
	const setup = (props: Partial<BoardImportH5pConfig> = {}) => {
		const config = new BoardImportH5pConfig();
		Object.assign(config, props);

		return { config };
	};

	describe('when no value is set', () => {
		it('should be valid, with the feature off', () => {
			const { config } = setup();

			const errors = validateSync(config);

			expect(errors).toHaveLength(0);
			expect(config.featureH5pEnabled).toBe(false);
		});
	});

	describe('when the feature is on', () => {
		it('should be invalid without the address of the H5P service', () => {
			const { config } = setup({ featureH5pEnabled: true });

			const errors = validateSync(config);

			expect(errors).toHaveLength(1);
			expect(errors[0].property).toBe('serviceBaseUrl');
		});

		it('should be valid with an address without a top-level domain', () => {
			const { config } = setup({ featureH5pEnabled: true, serviceBaseUrl: 'http://api-h5p-svc:4448' });

			const errors = validateSync(config);

			expect(errors).toHaveLength(0);
		});
	});

	describe('when a limit is not positive', () => {
		it.each<Partial<BoardImportH5pConfig>>([{ maxSizeInBytes: 0 }, { maxDurationInSeconds: 0 }])(
			'should be invalid for %o',
			(props) => {
				const { config } = setup(props);

				const errors = validateSync(config);

				expect(errors).toHaveLength(1);
				expect(errors[0].constraints).toHaveProperty('min');
			}
		);
	});
});
