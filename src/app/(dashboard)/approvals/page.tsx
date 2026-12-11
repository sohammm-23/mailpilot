import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function ApprovalsPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Approvals</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Actions waiting for your yes/no before mailpilot touches your inbox.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Coming soon</CardTitle>
          <CardDescription>
            Approvals arrive with the Telegram and suggestion milestones. For
            now every automation stays off until you enable it.
          </CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}
