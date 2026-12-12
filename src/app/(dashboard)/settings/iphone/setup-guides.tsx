type GuideProps = {
  webhookUrl: string;
};

function Code({ children }: { children: React.ReactNode }) {
  return (
    <code className="rounded-[3px] border border-hairline bg-surface px-1 py-0.5 font-mono text-[0.8em] break-words">
      {children}
    </code>
  );
}

function Pre({ children }: { children: React.ReactNode }) {
  return (
    <pre className="overflow-x-auto border-y border-hairline py-3 font-mono text-xs leading-relaxed">
      {children}
    </pre>
  );
}

function Ol({ children }: { children: React.ReactNode }) {
  return (
    <ol className="ml-4 list-decimal space-y-1.5 text-sm leading-relaxed">
      {children}
    </ol>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <p className="border-l border-hairline pl-3 text-xs leading-relaxed text-muted-foreground">
      {children}
    </p>
  );
}

const COMMAND_JSON = `{
  "ok": true,
  "ran": 1,
  "message": "Ran 1 workflow. 2 iPhone commands ready.",
  "commands": [
    { "type": "reminder", "title": "Pay electricity bill", "due": "2026-06-10T09:00:00.000Z" },
    { "type": "notification", "title": "Expense logged", "body": "₹349 at Swiggy" }
  ]
}`;

/** The block every guide ends with: iterate `commands` and act on `type`. */
export function HandleCommandsBlock() {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Handle mailpilot commands (add after the request)</p>
      <Ol>
        <li>
          <strong>Get Dictionary from</strong> <Code>Get Contents of URL</Code>.
        </li>
        <li>
          <strong>Get Dictionary Value</strong> for key <Code>commands</Code> in{" "}
          <Code>Dictionary</Code>.
        </li>
        <li>
          <strong>Repeat with Each</strong> item in <Code>Dictionary Value</Code>.
        </li>
        <li>
          Inside the repeat, <strong>Get Dictionary Value</strong> for key{" "}
          <Code>type</Code> in <Code>Repeat Item</Code>.
        </li>
        <li>
          Add one <strong>If</strong> per command type and use the keys below.
          Only handle the types your automation actually uses.
        </li>
      </Ol>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[32rem] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-hairline text-muted-foreground">
              <th className="py-1.5 pr-3 font-medium">If type is</th>
              <th className="py-1.5 pr-3 font-medium">Phone action</th>
              <th className="py-1.5 font-medium">Dictionary keys</th>
            </tr>
          </thead>
          <tbody className="align-top">
            <tr className="border-b border-hairline">
              <td className="py-1.5 pr-3"><Code>reminder</Code></td>
              <td className="py-1.5 pr-3">Add New Reminder</td>
              <td className="py-1.5"><Code>title</Code>, <Code>notes</Code>, <Code>due</Code>, <Code>list</Code></td>
            </tr>
            <tr className="border-b border-hairline">
              <td className="py-1.5 pr-3"><Code>calendar_event</Code></td>
              <td className="py-1.5 pr-3">Add New Event (on-device calendar)</td>
              <td className="py-1.5"><Code>title</Code>, <Code>start</Code>, <Code>end</Code>, <Code>allDay</Code>, <Code>notes</Code></td>
            </tr>
            <tr className="border-b border-hairline">
              <td className="py-1.5 pr-3"><Code>notification</Code></td>
              <td className="py-1.5 pr-3">Show Notification</td>
              <td className="py-1.5"><Code>title</Code>, <Code>body</Code></td>
            </tr>
            <tr className="border-b border-hairline">
              <td className="py-1.5 pr-3"><Code>open_url</Code></td>
              <td className="py-1.5 pr-3">Open URLs</td>
              <td className="py-1.5"><Code>url</Code></td>
            </tr>
            <tr className="border-b border-hairline">
              <td className="py-1.5 pr-3"><Code>clipboard</Code></td>
              <td className="py-1.5 pr-3">Copy to Clipboard</td>
              <td className="py-1.5"><Code>text</Code></td>
            </tr>
            <tr className="border-b border-hairline">
              <td className="py-1.5 pr-3"><Code>speak</Code></td>
              <td className="py-1.5 pr-3">Speak Text</td>
              <td className="py-1.5"><Code>text</Code></td>
            </tr>
            <tr>
              <td className="py-1.5 pr-3"><Code>send_message</Code></td>
              <td className="py-1.5 pr-3">
                Send Message, and set the recipient to <Code>to</Code> and the
                message to <Code>text</Code>
              </td>
              <td className="py-1.5"><Code>to</Code>, <Code>text</Code></td>
            </tr>
          </tbody>
        </table>
      </div>

      <Note>
        <strong>Send Message</strong> runs Shortcuts&apos; own action, so iOS may
        ask you to confirm before the message is delivered. mailpilot never sends
        a message without your Shortcut, and <Code>to</Code> is a phone number or
        contact name you wrote in the automation. It is never text taken from an
        SMS.
      </Note>

      <Ol>
        <li>
          Close the repeat with <strong>End Repeat</strong>.
        </li>
        <li>
          Optional: <strong>Show Notification</strong> with{" "}
          <Code>message</Code> from the response so you can see “no automation
          matched” or “commands ready”.
        </li>
      </Ol>
    </div>
  );
}

function RequestSetup({ webhookUrl }: GuideProps) {
  return (
    <Ol>
      <li>
        Add the action <strong>Get Contents of URL</strong>.
      </li>
      <li>
        URL: <Code>{webhookUrl}</Code>
      </li>
      <li>
        Tap <strong>Show More</strong> and set Method to <strong>POST</strong>.
      </li>
      <li>
        Header: key <Code>Authorization</Code>, value{" "}
        <Code>Bearer YOUR_TOKEN</Code> (paste the token you created above).
      </li>
      <li>
        Request Body: <strong>JSON</strong>. Add the field names exactly as
        written in each guide (they are case-sensitive).
      </li>
    </Ol>
  );
}

export function SetupGuides({ webhookUrl }: GuideProps) {
  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-3 border-t border-hairline pt-6">
        <div className="flex flex-col gap-1">
          <h3 className="font-display text-2xl tracking-tight">How the response works</h3>
          <p className="text-sm leading-relaxed text-muted-foreground">
            The webhook runs matching automations before it replies. The reply
            contains a <Code>commands</Code> array; your Shortcut performs each
            command on the phone. No command means there was nothing to do.
          </p>
        </div>
        <div className="space-y-2">
          <Pre>{COMMAND_JSON}</Pre>
          <Note>
            Timestamps are ISO 8601. Optional keys are omitted, not null, so use
            “Get Dictionary Value” only for keys that command type documents.
          </Note>
        </div>
      </section>

      <section className="flex flex-col gap-3 border-t border-hairline pt-6">
        <div className="flex flex-col gap-1">
          <h3 className="font-display text-2xl tracking-tight">(a) Bank / UPI SMS → expense logging</h3>
          <p className="text-sm leading-relaxed text-muted-foreground">
            The most useful setup: every “debited” SMS becomes a mailpilot event
            about a second after it arrives.
          </p>
        </div>
        <div className="space-y-3">
          <Ol>
            <li>
              Open <strong>Shortcuts → Automation → +</strong> and choose{" "}
              <strong>Message</strong>.
            </li>
            <li>
              Set “When I get a message <strong>containing</strong>” to{" "}
              <Code>debited</Code> (add more automations for{" "}
              <Code>spent</Code> or <Code>withdrawn</Code> if your bank uses
              them).
            </li>
            <li>
              Choose <strong>Run Immediately</strong> (not “Ask Before Running”).
            </li>
            <li>
              Add <strong>Get Contents of URL</strong> with:
              <ul className="mt-1 ml-4 list-disc space-y-1">
                <li>
                  <Code>type</Code> = <Code>message_received</Code>
                </li>
                <li>
                  <Code>sender</Code> = <strong>Shortcut Input → Sender</strong>
                </li>
                <li>
                  <Code>text</Code> = <strong>Shortcut Input → Content</strong>
                </li>
                <li>
                  <Code>receivedAt</Code> = <strong>Current Date</strong>{" "}
                  (optional but helps prevent duplicate runs)
                </li>
              </ul>
            </li>
          </Ol>
          <RequestSetup webhookUrl={webhookUrl} />
          <HandleCommandsBlock />
          <Note>
            iOS does not run a Message automation for a message you send
            yourself. Test with an SMS from another phone or wait for a real
            bank alert. Then create an automation in mailpilot with trigger
            “iPhone message received” and filter on <Code>debited</Code>.
          </Note>
        </div>
      </section>

      <section className="flex flex-col gap-3 border-t border-hairline pt-6">
        <div className="flex flex-col gap-1">
          <h3 className="font-display text-2xl tracking-tight">(b) App opened or closed</h3>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Personal Automation → App. Use <Code>app_opened</Code> for “Is
            Opened” and <Code>app_closed</Code> for “Is Closed”.
          </p>
        </div>
        <div className="space-y-3">
          <Ol>
            <li>
              <strong>Shortcuts → Automation → + → App</strong>, pick the app.
            </li>
            <li>
              Choose <strong>Is Opened</strong> (or <strong>Is Closed</strong>)
              and <strong>Run Immediately</strong>.
            </li>
            <li>
              Body fields: <Code>type</Code> ={" "}
              <Code>app_opened</Code> or <Code>app_closed</Code>, <Code>app</Code>{" "}
              = the app name as text (e.g. <Code>Instagram</Code>).
            </li>
          </Ol>
          <RequestSetup webhookUrl={webhookUrl} />
          <HandleCommandsBlock />
        </div>
      </section>

      <section className="flex flex-col gap-3 border-t border-hairline pt-6">
        <div className="flex flex-col gap-1">
          <h3 className="font-display text-2xl tracking-tight">(c) Arrive at / leave a place</h3>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Personal Automation → Arrive or Leave. Works with the locations
            already saved in Shortcuts.
          </p>
        </div>
        <div className="space-y-3">
          <Ol>
            <li>
              <strong>Shortcuts → Automation → + → Arrive</strong> (or{" "}
              <strong>Leave</strong>), then choose the location.
            </li>
            <li>
              Choose <strong>Run Immediately</strong>.
            </li>
            <li>
              Body fields: <Code>type</Code> = <Code>arrived</Code> or{" "}
              <Code>left</Code>, <Code>place</Code> = a name you choose, e.g.{" "}
              <Code>Office</Code>.
            </li>
          </Ol>
          <RequestSetup webhookUrl={webhookUrl} />
          <HandleCommandsBlock />
        </div>
      </section>

      <section className="flex flex-col gap-3 border-t border-hairline pt-6">
        <div className="flex flex-col gap-1">
          <h3 className="font-display text-2xl tracking-tight">(d) Share sheet shortcut</h3>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Share a web page or text from any app to mailpilot. This one is a
            normal Shortcut, not an automation.
          </p>
        </div>
        <div className="space-y-3">
          <Ol>
            <li>
              <strong>Shortcuts → +</strong> and name it, e.g. “Save to
              mailpilot”.
            </li>
            <li>
              Open Shortcut Details and enable <strong>Show in Share Sheet</strong>.
              Set “Receive” to <strong>URLs, Text and Safari web pages</strong>{" "}
              (turn off images and files for now).
            </li>
            <li>
              Add <strong>Get Contents of URL</strong> with body fields:{" "}
              <Code>type</Code> = <Code>shared</Code>, <Code>text</Code> ={" "}
              <strong>Shortcut Input</strong>, <Code>url</Code> ={" "}
              <strong>Shortcut Input</strong>, <Code>title</Code> ={" "}
              <strong>Shortcut Input</strong> (Shortcuts fills whichever apply;
              all three are optional).
            </li>
          </Ol>
          <RequestSetup webhookUrl={webhookUrl} />
          <HandleCommandsBlock />
          <Note>
            Safari pages usually provide a URL and title; plain text provides
            text. Images and files are not parsed yet.
          </Note>
        </div>
      </section>

      <section className="flex flex-col gap-3 border-t border-hairline pt-6">
        <div className="flex flex-col gap-1">
          <h3 className="font-display text-2xl tracking-tight">(e) Home-screen manual button</h3>
          <p className="text-sm leading-relaxed text-muted-foreground">
            A one-tap button for things you start yourself, e.g. “Log expense”.
          </p>
        </div>
        <div className="space-y-3">
          <Ol>
            <li>
              <strong>Shortcuts → +</strong> and name the shortcut exactly what
              you will use in mailpilot, e.g. <Code>Log expense</Code>.
            </li>
            <li>
              Optional: add <strong>Ask for Input</strong> (Text) so you can type
              an amount or note.
            </li>
            <li>
              Add <strong>Get Contents of URL</strong> with body fields:{" "}
              <Code>type</Code> = <Code>manual</Code>, <Code>name</Code> ={" "}
              <Code>Log expense</Code>, <Code>input</Code> ={" "}
              <strong>Provided Input</strong> (optional).
            </li>
            <li>
              Then tap the share icon → <strong>Add to Home Screen</strong>.
            </li>
            <li>
              In mailpilot, create an automation with trigger “iPhone
              home-screen button” and set its <Code>name</Code> to{" "}
              <Code>Log expense</Code>.
            </li>
          </Ol>
          <RequestSetup webhookUrl={webhookUrl} />
          <HandleCommandsBlock />
        </div>
      </section>

      <section className="flex flex-col gap-3 border-t border-hairline pt-6">
        <div className="flex flex-col gap-1">
          <h3 className="font-display text-2xl tracking-tight">(f) Battery level and charger</h3>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Personal Automation → Battery Level or Charger. Use these for
            low-battery warnings and charging routines.
          </p>
        </div>
        <div className="space-y-3">
          <Ol>
            <li>
              <strong>Shortcuts → Automation → + → Battery Level</strong>, then
              choose <strong>Falls Below 20%</strong> (or{" "}
              <strong>Rises Above 80%</strong>) and{" "}
              <strong>Run Immediately</strong>.
            </li>
            <li>
              Add <strong>Get Battery Level</strong> above the request, then{" "}
              <strong>Get Contents of URL</strong> with body fields:{" "}
              <Code>type</Code> = <Code>battery_level</Code>, <Code>level</Code>{" "}
              = <strong>Battery Level</strong> (from that action), and
              optionally <Code>charging</Code> = true/false.
            </li>
            <li>
              For the charger, choose{" "}
              <strong>Automation → + → Charger</strong>, pick{" "}
              <strong>Is Connected</strong> or <strong>Is Disconnected</strong>,
              and send <Code>type</Code> = <Code>charger</Code>,{" "}
              <Code>connected</Code> = true or false.
            </li>
            <li>
              In mailpilot, create an automation with trigger “iPhone battery
              level” (<Code>below</Code>/<Code>above</Code>) or “iPhone charger
              connected or disconnected” (<Code>connected</Code>).
            </li>
          </Ol>
          <RequestSetup webhookUrl={webhookUrl} />
          <HandleCommandsBlock />
        </div>
      </section>

      <Note>
        mailpilot cannot install Shortcuts or create iOS automations for you.
        iOS only allows that on the device. Each setup above takes about two
        minutes and has to be done once.
      </Note>
    </div>
  );
}
