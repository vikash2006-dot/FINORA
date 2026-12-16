# Statement import benchmarks

For the Phase 4.1 datasets, CPU and peak memory measurements, see the [Phase 4.1 report](phase-4.1-report.md).

With the local Python environment installed, run `pnpm imports:benchmark`. The benchmark runs each fixture five times through a separate Python worker, includes process startup and validates the extracted row count and invalid-row count.

| Synthetic fixture | Bytes | Rows | Median | Maximum |
| --- | ---: | ---: | ---: | ---: |
| Generated CSV | 50,872 | 1,000 | 54 ms | 59 ms |
| Reference text PDF | 1,219 | 7 | 88 ms | 104 ms |

Measured on local arm64 macOS with Python 3.13.18. A one-page raster copy of the reference took 876 ms in one OCR run and recovered all seven rows and both statement balances. A separate Pytest compares all seven reference PDF rows with their CSV counterparts. These samples do not establish real-bank extraction accuracy. Review, duplicate matching, posting and worker peak memory were not separately benchmarked. For an end-to-end local flow including those operations run `pnpm imports:verify`.
