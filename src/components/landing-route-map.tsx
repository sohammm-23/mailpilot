/**
 * Landing route map: three example automations drawn as transit lines that
 * share stations. Pure SVG and CSS, no chart library. The lines draw in once;
 * stations pop in after their line. A compact map keeps labels legible on a
 * phone.
 */

function MapGrid({ id }: { id: string }) {
  return (
    <defs>
      <pattern
        id={id}
        width="22"
        height="22"
        patternUnits="userSpaceOnUse"
      >
        <circle cx="1" cy="1" r="1" fill="var(--route)" opacity="0.55" />
      </pattern>
    </defs>
  );
}

function StationLabel({
  x,
  y,
  label,
  anchor = "middle",
  size = 12,
  tone = "muted",
}: {
  x: number;
  y: number;
  label: string;
  anchor?: "start" | "middle" | "end";
  size?: number;
  tone?: "muted" | "ink";
}) {
  return (
    <text
      x={x}
      y={y}
      textAnchor={anchor}
      className="font-mono"
      fontSize={size}
      letterSpacing="0.06em"
      fill={tone === "ink" ? "var(--ink)" : "var(--muted-ink)"}
    >
      {label}
    </text>
  );
}

function DesktopMap() {
  return (
    <svg
      viewBox="0 0 1000 400"
      className="h-auto w-full"
      role="img"
      aria-label="Three example automations sharing the Gmail and Push stations: bank SMS to Expenses, recruiter mail to Star or Archive, and meeting invites to Calendar."
    >
      <MapGrid id="landing-map-grid" />
      <rect width="1000" height="400" fill="url(#landing-map-grid)" />

      <path
        d="M92 210 H560 C630 210 660 210 740 210 H908"
        fill="none"
        stroke="var(--signal)"
        strokeWidth="3"
        strokeLinecap="round"
        pathLength={1}
        className="route-rail"
      />
      <path
        d="M560 210 C620 210 628 96 700 96 H860 C900 96 908 140 908 210"
        fill="none"
        stroke="var(--pending)"
        strokeWidth="3"
        strokeLinecap="round"
        pathLength={1}
        className="route-rail"
        style={{ animationDelay: "220ms" }}
      />
      <path
        d="M560 210 C620 210 628 326 700 326 H860 C900 326 908 280 908 210"
        fill="none"
        stroke="var(--done)"
        strokeWidth="3"
        strokeLinecap="round"
        pathLength={1}
        className="route-rail"
        style={{ animationDelay: "440ms" }}
      />

      {[
        { x: 92, y: 210, label: "Bank SMS", dy: 20 },
        { x: 252, y: 210, label: "iPhone", dy: 20 },
        { x: 402, y: 210, label: "Extract", dy: 20 },
        { x: 700, y: 96, label: "Star", dy: -12 },
        { x: 860, y: 96, label: "Archive", dy: -12 },
        { x: 740, y: 210, label: "Expenses", dy: 20 },
        { x: 700, y: 326, label: "Invite", dy: 20 },
        { x: 860, y: 326, label: "Calendar", dy: 20 },
      ].map((station, index) => (
        <g
          key={station.label}
          className="station-pop"
          style={{ animationDelay: `${index * 60 + 120}ms` }}
        >
          <circle
            cx={station.x}
            cy={station.y}
            r="7"
            fill="var(--surface)"
            stroke="var(--ink)"
            strokeWidth="2"
          />
          <StationLabel
            x={station.x}
            y={station.y + station.dy}
            label={station.label}
          />
        </g>
      ))}

      <g className="station-pop" style={{ animationDelay: "120ms" }}>
        <circle
          cx="560"
          cy="210"
          r="13"
          fill="var(--surface)"
          stroke="var(--ink)"
          strokeWidth="2.5"
        />
        <circle cx="560" cy="210" r="4" fill="var(--ink)" />
        <StationLabel x={560} y={188} label="Gmail" tone="ink" />
      </g>

      <g className="station-pop" style={{ animationDelay: "600ms" }}>
        <circle
          cx="920"
          cy="210"
          r="11"
          fill="var(--signal)"
          stroke="var(--signal)"
          strokeWidth="2"
        />
        <StationLabel x={940} y={214} label="Push" anchor="start" tone="ink" />
      </g>
    </svg>
  );
}

function MobileMap() {
  return (
    <svg
      viewBox="0 0 420 520"
      className="h-auto w-full"
      role="img"
      aria-label="Three example automations sharing the Gmail and Push stations: bank SMS to Expenses, recruiter mail to Star or Archive, and meeting invites to Calendar."
    >
      <MapGrid id="landing-map-grid-mobile" />
      <rect width="420" height="520" fill="url(#landing-map-grid-mobile)" />

      <path
        d="M50 280 H370"
        fill="none"
        stroke="var(--signal)"
        strokeWidth="3"
        strokeLinecap="round"
        pathLength={1}
        className="route-rail"
      />
      <path
        d="M210 280 C245 280 245 150 270 150 H350 C372 150 376 210 376 280"
        fill="none"
        stroke="var(--pending)"
        strokeWidth="3"
        strokeLinecap="round"
        pathLength={1}
        className="route-rail"
        style={{ animationDelay: "220ms" }}
      />
      <path
        d="M210 280 C245 280 245 410 270 410 H350 C372 410 376 350 376 280"
        fill="none"
        stroke="var(--done)"
        strokeWidth="3"
        strokeLinecap="round"
        pathLength={1}
        className="route-rail"
        style={{ animationDelay: "440ms" }}
      />

      {[
        { x: 52, y: 280, label: "Bank SMS", dy: 22 },
        { x: 116, y: 280, label: "iPhone", dy: -10 },
        { x: 182, y: 280, label: "Extract", dy: 22 },
        { x: 300, y: 280, label: "Expenses", dy: -10 },
        { x: 270, y: 150, label: "Star", dy: -12 },
        { x: 350, y: 150, label: "Archive", dy: -12 },
        { x: 270, y: 410, label: "Invite", dy: 22 },
        { x: 350, y: 410, label: "Calendar", dy: 22 },
      ].map((station, index) => (
        <g
          key={station.label}
          className="station-pop"
          style={{ animationDelay: `${index * 60 + 120}ms` }}
        >
          <circle
            cx={station.x}
            cy={station.y}
            r="7"
            fill="var(--surface)"
            stroke="var(--ink)"
            strokeWidth="2"
          />
          <StationLabel
            x={station.x}
            y={station.y + station.dy}
            label={station.label}
            size={13}
          />
        </g>
      ))}

      <g className="station-pop" style={{ animationDelay: "120ms" }}>
        <circle
          cx="210"
          cy="280"
          r="13"
          fill="var(--surface)"
          stroke="var(--ink)"
          strokeWidth="2.5"
        />
        <circle cx="210" cy="280" r="4" fill="var(--ink)" />
        <StationLabel x={210} y={258} label="Gmail" size={14} tone="ink" />
      </g>

      <g className="station-pop" style={{ animationDelay: "600ms" }}>
        <circle
          cx="380"
          cy="280"
          r="11"
          fill="var(--signal)"
          stroke="var(--signal)"
          strokeWidth="2"
        />
        <StationLabel x={380} y={308} label="Push" size={14} tone="ink" />
      </g>
    </svg>
  );
}

export function LandingRouteMap() {
  return (
    <figure className="flex flex-col gap-4">
      <div className="sm:hidden">
        <MobileMap />
      </div>
      <div className="hidden sm:block">
        <DesktopMap />
      </div>

      <figcaption className="flex flex-wrap gap-x-6 gap-y-2 border-t border-hairline pt-3">
        <span className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">
          <span aria-hidden className="h-px w-5 bg-signal" />
          Expenses
        </span>
        <span className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">
          <span aria-hidden className="h-px w-5 bg-pending" />
          Inbox
        </span>
        <span className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">
          <span aria-hidden className="h-px w-5 bg-done" />
          Calendar
        </span>
        <span className="ml-auto font-mono text-[10px] text-muted-foreground/70">
          Three automations, two shared stations
        </span>
      </figcaption>
    </figure>
  );
}
