import { register } from 'prom-client';

describe('the facade of the board import', () => {
	describe('when another app loads it', () => {
		it('should register no metrics of the import', async () => {
			jest.requireActual('./index');

			const metrics = await register.getMetricsAsJSON();
			const importMetrics = metrics.filter((metric) => metric.name.startsWith('sc_board_import'));

			expect(importMetrics).toEqual([]);
		});
	});
});
