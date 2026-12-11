import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function AutomationsPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Automations</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Describe a rule in plain English, dry-run it on old mail, then let it
          run on new mail.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Coming soon</CardTitle>
          <CardDescription>
            Creating, editing and enabling automations lands in the next
            milestone. Your Gmail connection is already set up.
          </CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}
