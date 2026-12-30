import type { Metadata } from "next";
import { Suspense } from "react";

import {
  AccountHeaderSection,
  AccountHeaderSkeleton,
  AccountLedgerSection,
  AccountLedgerSkeleton,
  AccountValuationSection,
  AccountValuationSkeleton,
} from "@/components/portfolio/account-sections";

export const metadata: Metadata = { title: "حساب" };

export default function AccountPage({ params }: PageProps<"/accounts/[id]">) {
  return (
    <>
      <Suspense fallback={<AccountHeaderSkeleton />}>
        {params.then(({ id }) => (
          <AccountHeaderSection id={id} />
        ))}
      </Suspense>

      <Suspense fallback={<AccountValuationSkeleton />}>
        {params.then(({ id }) => (
          <AccountValuationSection id={id} />
        ))}
      </Suspense>

      <Suspense fallback={<AccountLedgerSkeleton />}>
        {params.then(({ id }) => (
          <AccountLedgerSection id={id} />
        ))}
      </Suspense>
    </>
  );
}
