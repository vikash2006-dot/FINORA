import Link from "next/link";

export function Brand() {
  return (
    <Link href="/" className="brand" aria-label="FINORA home">
      <svg width="33" height="33" viewBox="0 0 40 40" aria-hidden="true">
        <rect width="40" height="40" rx="10" fill="#10B981" />
        <path d="M11 30V10h20l-5 5H17v4h10l-5 5h-5v6z" fill="#0B1120" />
      </svg>
      <span>FINORA</span>
    </Link>
  );
}
