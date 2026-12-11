import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function ActivityPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Activity</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Every action mailpilot takes, with the reason it took it and an undo
          button.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Coming soon</CardTitle>
          <CardDescription>
            The action log appears here once automations start running on new
            mail. Nothing has been changed in your mailbox yet.
          </CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}
