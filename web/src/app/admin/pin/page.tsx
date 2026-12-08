import { PageHeader } from "@/components/PageHeader";
import { PinSettings } from "@/components/PinSettings";

export default function PinPage() {
  return (
    <main>
      <PageHeader title="PIN" description="4 numbers that confirm deleting a member, refunds, removing fingerprints and changing the monthly fee." />
      <PinSettings />
    </main>
  );
}
