import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function SettingsPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          LLM provider, Telegram link, and account controls.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Coming soon</CardTitle>
          <CardDescription>
            You will be able to bring your own model key, connect Telegram, and
            revoke mailpilot&apos;s Google access here.
          </CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}
