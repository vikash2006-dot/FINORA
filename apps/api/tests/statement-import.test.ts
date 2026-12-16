import { reconcile, signature } from "../src/imports/domain";
import { validateUpload } from "../src/imports/parser";

const line = {
  position: 1,
  date: "2026-12-01",
  description: "Salary",
  direction: "credit" as const,
  amount: "40000.00",
  balance: "50000.00",
  reference: null,
};

test("reconciles with exact cents and independently detects a bad running balance", () => {
  expect(reconcile([line], "10000.00", "50000.00", 0)).toMatchObject({
    status: "balanced",
    difference: "0.00",
    mismatches: 0,
  });
  expect(
    reconcile([{ ...line, balance: "49999.99" }], "10000.00", "50000.00", 0),
  ).toMatchObject({ status: "mismatch", difference: "0.00", mismatches: 1 });
  expect(reconcile([line], null, null, 0)).toMatchObject({
    status: "unavailable",
    difference: null,
  });
});

test("matches normalized descriptions only within their target account", () => {
  expect(signature("one", line)).toBe(
    signature("one", { ...line, description: " SALARY " }),
  );
  expect(signature("one", line)).not.toBe(signature("two", line));
  expect(signature("one", line)).not.toBe(
    signature("one", { ...line, amount: "40000.01" }),
  );
});

test("rejects extension and signature mismatches and strips supplied paths", () => {
  expect(() =>
    validateUpload(
      "statement.pdf",
      Buffer.from("Date,Amount").toString("base64"),
    ),
  ).toThrow();
  expect(() =>
    validateUpload("statement.csv", Buffer.from("%PDF-1.4").toString("base64")),
  ).toThrow();
  expect(() =>
    validateUpload(
      "statement.exe",
      Buffer.from("Date,Amount").toString("base64"),
    ),
  ).toThrow();
  expect(
    validateUpload(
      "../../statement.csv",
      Buffer.from("Date,Amount").toString("base64"),
    ).name,
  ).toBe("statement.csv");
});
