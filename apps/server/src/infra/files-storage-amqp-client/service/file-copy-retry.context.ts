import { AsyncLocalStorage } from 'node:async_hooks';

export interface FileCopyRetryOptions {
	/** Overall time that may be spent on waiting and retrying, shared by all file copies inside the context. */
	budgetMs: number;
	/** Pause before a failed file copy is tried again. */
	delayMs: number;
	/** Maximum number of attempts for the files of one parent, including the first one. */
	maxAttempts: number;
}

interface FileCopyRetryStore {
	options: FileCopyRetryOptions;
	budget: { remainingMs: number };
	failedFiles: string[];
}

const storage = new AsyncLocalStorage<FileCopyRetryStore>();

/**
 * Opt-in retry for copying files. Without a running context, files are copied once, as before.
 * Inside a context, a failed copy is tried again until it works, the attempts are used up or the budget is spent.
 * The names of the files that still could not be copied are collected in the context.
 */
export class FileCopyRetryContext {
	/**
	 * Runs the callback with a retry context. A nested call shares the options and the budget of the outer context,
	 * but collects its own failed files.
	 */
	public static async run<T>(
		options: FileCopyRetryOptions,
		callback: () => Promise<T>
	): Promise<{ result: T; failedFiles: string[] }> {
		const parent = storage.getStore();
		const store: FileCopyRetryStore = {
			options: parent?.options ?? options,
			budget: parent?.budget ?? { remainingMs: options.budgetMs },
			failedFiles: [],
		};

		const result = await storage.run(store, callback);

		return { result, failedFiles: [...new Set(store.failedFiles)] };
	}

	public static isActive(): boolean {
		const isActive = storage.getStore() !== undefined;

		return isActive;
	}

	public static getOptions(): FileCopyRetryOptions | undefined {
		const options = storage.getStore()?.options;

		return options;
	}

	public static hasBudgetForRetry(): boolean {
		const store = storage.getStore();
		const hasBudget = store !== undefined && store.budget.remainingMs >= store.options.delayMs;

		return hasBudget;
	}

	public static consumeBudget(spentMs: number): void {
		const store = storage.getStore();
		if (store) {
			store.budget.remainingMs -= spentMs;
		}
	}

	public static recordFailedFiles(names: string[]): void {
		storage.getStore()?.failedFiles.push(...names);
	}
}
