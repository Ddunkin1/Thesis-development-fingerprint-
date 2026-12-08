import { PageHeader } from "@/components/PageHeader";
import { StaffAccounts } from "@/components/StaffAccounts";

export default function StaffPage() {
  return (
    <main>
      <PageHeader title="Staff" description="Front-desk accounts. They cannot delete, refund, change the fee or see reports." />
      <StaffAccounts />
    </main>
  );
}
