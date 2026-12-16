import { ImportDetail } from "@/components/imports/screens";
import { notFound } from "next/navigation";
import { AccountDetail, TransactionDetail } from "@/components/finance/screens";

export default async function FinanceDetail({
  params,
  searchParams,
}: {
  params: Promise<{ module: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { module, id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  if (module === "imports") {
    const query = await searchParams;
    const number = Number(query.page ?? 1);
    return (
      <ImportDetail
        id={id}
        page={
          Number.isSafeInteger(number) && number > 0 && number <= 100
            ? number
            : 1
        }
      />
    );
  }
  if (module === "accounts" || module === "liabilities")
    return <AccountDetail id={id} search={await searchParams} />;
  if (module === "transactions") return <TransactionDetail id={id} />;
  notFound();
}
