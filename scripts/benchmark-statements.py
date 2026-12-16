"""Measure bounded worker subprocesses against synthetic statements."""
from io import StringIO
from pathlib import Path
from resource import RUSAGE_CHILDREN, getrusage
from statistics import median
from time import perf_counter
import csv
import json
import subprocess
import sys

root = Path(__file__).resolve().parents[1]
worker = root / "services/ai/app/statement/worker.py"
fixture = root / "services/ai/tests/fixtures/reference.pdf"


def statement(count):
    generated = StringIO(newline="")
    writer = csv.writer(generated)
    writer.writerow(["Date", "Description", "Debit", "Credit"])
    merchants = ["UPI/Example Market", "Metro pass", "Stationery Store", "Coffee counter", "Electricity"]
    for index in range(count):
        writer.writerow(["2026-12-01", merchants[index % len(merchants)], "1.00", ""])
    return generated.getvalue().encode()


samples = [("csv", statement(count), count) for count in (100, 1000, 10000)]
samples.append(("pdf", fixture.read_bytes(), 7))
if len(sys.argv) == 2:
    samples.append(("ocr", Path(sys.argv[1]).read_bytes(), 7))
for kind, sample, expected in samples:
    times = []
    start_resource = getrusage(RUSAGE_CHILDREN)
    for _ in range(5):
        start = perf_counter()
        run = subprocess.run(
            [sys.executable, "-I", str(worker)],
            input=json.dumps({"format": "pdf" if kind == "ocr" else kind, "ocr": kind == "ocr"}).encode() + b"\n" + sample,
            capture_output=True,
            check=True,
            timeout=12,
        )
        times.append(round((perf_counter() - start) * 1000))
        result = json.loads(run.stdout)
        if expected > 1000:
            assert result == {"state": "failed", "code": "review_row_limit"}, result
        else:
            assert result["state"] == "review", result
            assert len(result["rows"]) == expected
            assert result["invalidRows"] == 0
    end_resource = getrusage(RUSAGE_CHILDREN)
    cpu = end_resource.ru_utime + end_resource.ru_stime - start_resource.ru_utime - start_resource.ru_stime
    print(json.dumps({
        "format": kind, "inputRows": expected, "accepted": expected <= 1000,
        "bytes": len(sample), "medianMs": median(times), "maxMs": max(times),
        "meanCpuMs": round(cpu * 200), "childPeakRssSoFarBytes": end_resource.ru_maxrss * (1 if sys.platform == "darwin" else 1024),
    }))
