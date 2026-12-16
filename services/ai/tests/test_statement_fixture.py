from pathlib import Path

from app.statement.worker import parse


def test_pdf_reference_matches_csv_financial_fields():
    root = Path(__file__).parent / "fixtures"
    csv = parse((root / "reference.csv").read_bytes(), "csv")
    pdf = parse((root / "reference.pdf").read_bytes(), "pdf")
    assert pdf["opening"] == csv["opening"]
    assert pdf["closing"] == csv["closing"]
    fields = ("date", "description", "direction", "amount", "balance")
    assert len(pdf["rows"]) == len(csv["rows"]) == 7
    for left, right in zip(csv["rows"], pdf["rows"]):
        assert [left[field] for field in fields] == [right[field] for field in fields]
