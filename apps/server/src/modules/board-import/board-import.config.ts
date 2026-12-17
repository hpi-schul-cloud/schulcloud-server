import { ConfigProperty, Configuration } from '@infra/configuration';
import { StringToBoolean, StringToNumber } from '@shared/controller/transformer';
import { CommaSeparatedStringToArray } from '@shared/controller/transformer/comma-separated-string-to-array.transformer';
import {
	IsArray,
	IsBoolean,
	IsInt,
	IsNumber,
	IsPositive,
	IsUrl,
	Matches,
	Max,
	Min,
	type ValidationArguments,
	ValidateBy,
} from 'class-validator';
import { MILLISECONDS_PER_MINUTE } from './board-import.constants';

export const BOARD_IMPORT_CONFIG_TOKEN = 'BOARD_IMPORT_CONFIG_TOKEN';
export const BOARD_IMPORT_PUBLIC_API_CONFIG_TOKEN = 'BOARD_IMPORT_PUBLIC_API_CONFIG_TOKEN';
export const BOARD_IMPORT_SERVER_API_CONFIG_TOKEN = 'BOARD_IMPORT_SERVER_API_CONFIG_TOKEN';
export const BOARD_IMPORT_SOURCE_REQUEST_CONFIG_TOKEN = 'BOARD_IMPORT_SOURCE_REQUEST_CONFIG_TOKEN';
export const BOARD_IMPORT_FILE_CONFIG_TOKEN = 'BOARD_IMPORT_FILE_CONFIG_TOKEN';
export const BOARD_IMPORT_SOURCE_CHECK_CONFIG_TOKEN = 'BOARD_IMPORT_SOURCE_CHECK_CONFIG_TOKEN';
export const BOARD_IMPORT_H5P_CONFIG_TOKEN = 'BOARD_IMPORT_H5P_CONFIG_TOKEN';

@Configuration()
export class BoardImportPublicApiConfig {
	@ConfigProperty('FEATURE_BOARD_IMPORT_ENABLED')
	@StringToBoolean()
	@IsBoolean()
	public featureBoardImportEnabled = false;
}

@Configuration()
export class BoardImportServerApiConfig {
	@ConfigProperty('API_HOST')
	@IsUrl({ require_tld: false })
	public basePath!: string;
}

// A timer with a delay above 2^31 - 1 milliseconds fires at once.
const MAX_TIMER_DELAY_IN_MINUTES = 35791;
// The delay runs in the same delivery as the import, so it counts against the acknowledgement timeout of RabbitMQ.
const MAX_RETRY_DELAY_IN_SECONDS = 60;

const IsBelowJobMaxDuration = (): PropertyDecorator =>
	ValidateBy({
		name: 'isBelowJobMaxDuration',
		validator: {
			validate: (value: unknown, args?: ValidationArguments): boolean => {
				const config = args?.object;
				const isBelow =
					typeof value === 'number' && config instanceof BoardImportConfig && value < config.jobMaxDurationInMinutes;

				return isBelow;
			},
			defaultMessage: (): string => '$property must be below jobMaxDurationInMinutes',
		},
	});

@Configuration()
export class BoardImportConfig {
	@ConfigProperty('BOARD_IMPORT_JOB_RETENTION_IN_DAYS')
	@StringToNumber()
	@IsInt()
	@Min(1)
	// The RabbitMQ message expires with the job, and RabbitMQ rejects an expiration above 2^32-1 ms (about 49.7 days).
	@Max(49)
	public jobRetentionInDays = 30;

	// The number of jobs without an end status that one user can have.
	@ConfigProperty('BOARD_IMPORT_MAX_OPEN_JOBS_PER_USER')
	@StringToNumber()
	@IsInt()
	@Min(1)
	public maxOpenJobsPerUser = 30;

	// Only open jobs younger than this count for the limit, so that a job that never gets an end status does not block
	// its user until it expires. Keep it above the time that a job can wait in the queue and run.
	@ConfigProperty('BOARD_IMPORT_OPEN_JOB_MAX_AGE_IN_HOURS')
	@StringToNumber()
	@IsInt()
	@Min(1)
	public openJobMaxAgeInHours = 6;

	@ConfigProperty('BOARD_IMPORT_JOB_MAX_ATTEMPTS')
	@StringToNumber()
	@IsInt()
	@Min(1)
	public jobMaxAttempts = 5;

	// Must stay below the acknowledgement timeout of RabbitMQ, see ADR 0008. The import API and the worker must have the
	// same value, because the API uses it for the metric of the overdue jobs.
	@ConfigProperty('BOARD_IMPORT_JOB_MAX_DURATION_IN_MINUTES')
	@StringToNumber()
	@IsNumber()
	@IsPositive()
	@Max(MAX_TIMER_DELAY_IN_MINUTES)
	public jobMaxDurationInMinutes = 25;

	public getJobMaxDurationInMilliseconds(): number {
		const maxDurationInMilliseconds = this.jobMaxDurationInMinutes * MILLISECONDS_PER_MINUTE;

		return maxDurationInMilliseconds;
	}

	// The time for the files of a job, from its first start. The rest of the maximum duration of the job is for the
	// rest of the board. See ADR 0022.
	@ConfigProperty('BOARD_IMPORT_JOB_FILE_TRANSFER_TIME_IN_MINUTES')
	@StringToNumber()
	@IsNumber()
	@IsPositive()
	@IsBelowJobMaxDuration()
	public jobFileTransferTimeInMinutes = 20;

	@ConfigProperty('BOARD_IMPORT_JOB_RETRY_DELAY_IN_SECONDS')
	@StringToNumber()
	@IsNumber()
	@Min(0)
	@Max(MAX_RETRY_DELAY_IN_SECONDS)
	public jobRetryDelayInSeconds = 10;

	// The delay doubles after each failed attempt, so that a short failure of a source does not use all attempts.
	public getJobRetryDelayInSeconds(attempts: number): number {
		const delayInSeconds = Math.min(this.jobRetryDelayInSeconds * 2 ** (attempts - 1), MAX_RETRY_DELAY_IN_SECONDS);

		return delayInSeconds;
	}
}

const MAX_TIMER_DELAY_IN_SECONDS = MAX_TIMER_DELAY_IN_MINUTES * 60;
const MAX_TIMER_DELAY_IN_MILLISECONDS = MAX_TIMER_DELAY_IN_SECONDS * 1000;
// An entry must equal the host of the URL, which the URL parser gives in lowercase. There are no wildcards.
const MIN_INTERVAL_OF_HOST_PATTERN = /^([a-z0-9.-]+)=(\d+)$/;

// An entry that does not match the pattern is left to @Matches.
const HasMinIntervalOfHostBelowTimerMax = (): PropertyDecorator =>
	ValidateBy(
		{
			name: 'hasMinIntervalOfHostBelowTimerMax',
			validator: {
				validate: (value: unknown): boolean => {
					const match = typeof value === 'string' ? MIN_INTERVAL_OF_HOST_PATTERN.exec(value) : null;
					const isBelowTimerMax = !match || Number(match[2]) <= MAX_TIMER_DELAY_IN_MILLISECONDS;

					return isBelowTimerMax;
				},
				defaultMessage: (): string => `each interval in $property must be at most ${MAX_TIMER_DELAY_IN_MILLISECONDS}`,
			},
		},
		{ each: true }
	);

// The limits for one request to a source. See ADR 0013.
@Configuration()
export class BoardImportSourceRequestConfig {
	@ConfigProperty('BOARD_IMPORT_SOURCE_REQUEST_TIMEOUT_IN_SECONDS')
	@StringToNumber()
	@IsInt()
	@Min(1)
	@Max(MAX_TIMER_DELAY_IN_SECONDS)
	public requestTimeoutInSeconds = 30;

	@ConfigProperty('BOARD_IMPORT_SOURCE_MAX_RESPONSE_SIZE_IN_BYTES')
	@StringToNumber()
	@IsInt()
	@Min(1)
	public maxResponseSizeInBytes = 10485760;

	@ConfigProperty('BOARD_IMPORT_SOURCE_MAX_REDIRECTS')
	@StringToNumber()
	@IsInt()
	@Min(0)
	public maxRedirects = 3;

	// The minimum time between two requests of one process to the hosts of one entry of the permitted hosts of a
	// source. See ADR 0024.
	@ConfigProperty('BOARD_IMPORT_SOURCE_REQUEST_MIN_INTERVAL_IN_MILLISECONDS')
	@StringToNumber()
	@IsInt()
	@Min(0)
	@Max(MAX_TIMER_DELAY_IN_MILLISECONDS)
	public minIntervalInMilliseconds = 200;

	// The minimum interval of single hosts, each as <host name>=<milliseconds>.
	@ConfigProperty('BOARD_IMPORT_SOURCE_REQUEST_MIN_INTERVALS_BY_HOST')
	@CommaSeparatedStringToArray()
	@IsArray()
	@Matches(MIN_INTERVAL_OF_HOST_PATTERN, { each: true })
	@HasMinIntervalOfHostBelowTimerMax()
	public minIntervalsByHost: string[] = [];

	// The number of retries of one request after an answer with a status for a temporary error.
	@ConfigProperty('BOARD_IMPORT_SOURCE_REQUEST_MAX_RETRIES')
	@StringToNumber()
	@IsInt()
	@Min(0)
	public maxRetries = 3;

	// The delay before the first retry. It doubles with each retry.
	@ConfigProperty('BOARD_IMPORT_SOURCE_REQUEST_RETRY_DELAY_IN_MILLISECONDS')
	@StringToNumber()
	@IsInt()
	@Min(0)
	@Max(MAX_TIMER_DELAY_IN_MILLISECONDS)
	public retryDelayInMilliseconds = 1000;

	// The longest wait before one retry. When the source names a longer time, the attempt fails without a retry.
	@ConfigProperty('BOARD_IMPORT_SOURCE_REQUEST_MAX_RETRY_DELAY_IN_SECONDS')
	@StringToNumber()
	@IsInt()
	@Min(0)
	@Max(MAX_TIMER_DELAY_IN_SECONDS)
	public maxRetryDelayInSeconds = 30;

	public getMinIntervalInMilliseconds(host: string): number {
		const intervalOfHost = this.minIntervalsByHost
			.map((entry) => MIN_INTERVAL_OF_HOST_PATTERN.exec(entry))
			.find((match) => match?.[1] === host);
		const minInterval = intervalOfHost ? Number(intervalOfHost[2]) : this.minIntervalInMilliseconds;

		return minInterval;
	}
}

// The limits for one file. A file above a limit becomes a link to the file in the source. See ADR 0022.
@Configuration()
export class BoardImportFileConfig {
	@ConfigProperty('BOARD_IMPORT_FILE_MAX_SIZE_IN_BYTES')
	@StringToNumber()
	@IsInt()
	@Min(1)
	public maxSizeInBytes = 2684354560;

	@ConfigProperty('BOARD_IMPORT_FILE_MAX_TRANSFER_DURATION_IN_MINUTES')
	@StringToNumber()
	@IsNumber()
	@IsPositive()
	@Max(MAX_TIMER_DELAY_IN_MINUTES)
	public maxTransferDurationInMinutes = 10;
}

@Configuration()
export class BoardImportSourceCheckConfig {
	// The nuxt-client stops waiting for the check after 30 seconds. Keep this value below that.
	@ConfigProperty('BOARD_IMPORT_SOURCE_CHECK_TIMEOUT_IN_SECONDS')
	@StringToNumber()
	@IsInt()
	@Min(1)
	@Max(MAX_TIMER_DELAY_IN_SECONDS)
	public timeoutInSeconds = 20;

	@ConfigProperty('BOARD_IMPORT_SOURCE_CHECK_MAX_CHECKS_PER_USER')
	@StringToNumber()
	@IsInt()
	@Min(1)
	public maxChecksPerUser = 20;

	@ConfigProperty('BOARD_IMPORT_SOURCE_CHECK_MAX_PARALLEL_CHECKS_PER_USER')
	@StringToNumber()
	@IsInt()
	@Min(1)
	public maxParallelChecksPerUser = 2;

	@ConfigProperty('BOARD_IMPORT_SOURCE_CHECK_LIMIT_WINDOW_IN_SECONDS')
	@StringToNumber()
	@IsInt()
	@Min(1)
	public limitWindowInSeconds = 60;
}

// The import of an H5P file through the H5P service. See ADR 0029.
@Configuration()
export class BoardImportH5pConfig {
	@ConfigProperty('H5P_EDITOR__SERVICE_BASE_URL')
	@IsUrl({ require_tld: false })
	public serviceBaseUrl!: string;

	// The flag of the board app. The client shows no H5P element while it is off, so an H5P file then stays a file.
	@ConfigProperty('FEATURE_COLUMN_BOARD_H5P_ENABLED')
	@StringToBoolean()
	@IsBoolean()
	public featureColumnBoardH5pEnabled = true;

	// The H5P service keeps an uploaded file in its memory. A larger H5P file stays a file.
	@ConfigProperty('BOARD_IMPORT_H5P_MAX_SIZE_IN_BYTES')
	@StringToNumber()
	@IsInt()
	@Min(1)
	public maxSizeInBytes = 104857600;

	// The time for the upload and the save of one H5P file. After it, the H5P file stays a file.
	@ConfigProperty('BOARD_IMPORT_H5P_MAX_DURATION_IN_SECONDS')
	@StringToNumber()
	@IsInt()
	@Min(1)
	@Max(MAX_TIMER_DELAY_IN_SECONDS)
	public maxDurationInSeconds = 120;
}
