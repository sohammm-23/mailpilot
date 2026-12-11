import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const examples = [
  "Star emails from recruiters about interviews",
  "Archive newsletters older than a week",
  "Add meeting invites to my calendar",
  "Telegram me when my landlord emails",
];

export default function Home() {
  return (
    <div className="flex flex-1 items-center justify-center bg-background px-6 py-20">
      <main className="w-full max-w-2xl">
        <div className="mb-8 flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-lg bg-primary text-lg text-primary-foreground">
            ✈
          </span>
          <span className="font-mono text-sm tracking-tight text-muted-foreground">
            mailpilot
          </span>
          <Badge variant="secondary">early access</Badge>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-3xl font-semibold tracking-tight sm:text-4xl">
              mailpilot — email automations in plain English
            </CardTitle>
            <CardDescription className="text-base">
              Describe what you want done with your mail. mailpilot compiles it
              into a rule, can dry-run it on old mail, then runs it on new mail
              — and every action is logged with a reason so you can undo it.
            </CardDescription>
          </CardHeader>

          <CardContent>
            <ul className="grid gap-2 text-sm text-muted-foreground">
              {examples.map((example) => (
                <li
                  key={example}
                  className="rounded-md border border-border/60 bg-muted/40 px-3 py-2 font-mono text-xs sm:text-sm"
                >
                  “{example}”
                </li>
              ))}
            </ul>
          </CardContent>

          <CardFooter className="flex-col items-start gap-2">
            <Button size="lg" disabled>
              Sign in with Google
            </Button>
            <p className="text-xs text-muted-foreground">
              Coming soon — Google sign-in is not enabled yet.
            </p>
          </CardFooter>
        </Card>
      </main>
    </div>
  );
}
