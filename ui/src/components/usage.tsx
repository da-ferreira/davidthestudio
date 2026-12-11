import { useEffect, useState } from "react";
import { Link } from "react-router";
import type { ProviderUsage, Usage, UsageSpend } from "@studio/shared";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

type Level = "ok" | "warn" | "danger";

function level(pct: number): Level {
  return pct >= 95 ? "danger" : pct >= 80 ? "warn" : "ok";
}

const arcColor: Record<Level, string> = {
  ok: "stroke-success",
  warn: "stroke-warning",
  danger: "stroke-danger",
};
const textColor: Record<Level, string> = {
  ok: "text-success",
  warn: "text-warning",
  danger: "text-danger",
};

// Pior janela do provedor; null quando não há limite para mostrar.
const peak = (p: ProviderUsage) =>
  p.state === "ok" && p.windows.length
    ? Math.max(0, ...p.windows.map((w) => w.utilization))
    : null;

// Guarda a última leitura para o header não piscar vazio a cada troca de tela.
let cached: Usage | null = null;

const time = (d: Date) =>
  d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

function resetLabel(iso: string, now = new Date()) {
  const d = new Date(iso);
  const day = (x: Date) =>
    new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(now)) / 86_400_000);
  if (diff <= 0) return `Redefine às ${time(d)}`;
  if (diff === 1) return `Redefine amanhã às ${time(d)}`;
  const weekday = d
    .toLocaleDateString("pt-BR", { weekday: "short" })
    .replace(".", "");
  const date = d.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
  });
  return `Redefine em ${weekday}, ${date} às ${time(d)}`;
}

const names = { claude: "Claude", codex: "Codex" };

// Mostrador semicircular com ponteiro: o arco enche da esquerda para a direita conforme o uso.
export function Velocimetro({
  pct,
  size = 28,
  className,
}: {
  pct: number;
  size?: number;
  className?: string;
}) {
  const f = Math.min(1, Math.max(0, pct / 100));
  const sw = Math.max(2.5, size / 9);
  const r = size / 2 - sw / 2;
  const cx = size / 2;
  const cy = size / 2;
  const at = (t: number, rr = r) => [
    cx + rr * Math.cos(Math.PI * (1 - t)),
    cy - rr * Math.sin(Math.PI * (1 - t)),
  ];
  const [sx, sy] = at(0);
  const [ex, ey] = at(1);
  const [vx, vy] = at(f);
  const [nx, ny] = at(f, r * 0.62);
  return (
    <svg
      width={size}
      height={size / 2 + sw}
      viewBox={`0 0 ${size} ${size / 2 + sw}`}
      className={cn("shrink-0", className)}
      aria-hidden
    >
      <path
        d={`M${sx} ${sy} A${r} ${r} 0 0 1 ${ex} ${ey}`}
        fill="none"
        strokeWidth={sw}
        strokeLinecap="round"
        className="stroke-muted"
      />
      {f > 0 && (
        <path
          d={`M${sx} ${sy} A${r} ${r} 0 0 1 ${vx} ${vy}`}
          fill="none"
          strokeWidth={sw}
          strokeLinecap="round"
          className={arcColor[level(pct)]}
        />
      )}
      <line
        x1={cx}
        y1={cy}
        x2={nx}
        y2={ny}
        strokeWidth={Math.max(1.5, sw * 0.55)}
        strokeLinecap="round"
        className="stroke-foreground"
      />
      <circle
        cx={cx}
        cy={cy}
        r={Math.max(1.6, sw * 0.6)}
        className="fill-foreground"
      />
    </svg>
  );
}

function useUsage() {
  const [usage, setUsage] = useState<Usage | null>(cached);
  const load = () =>
    api<Usage>("/me/usage")
      .then((u) => {
        cached = u;
        setUsage(u);
      })
      .catch(() => {});
  useEffect(() => {
    load();
  }, []);
  return [usage, load] as const;
}

// Versão curta para a janelinha do ícone: uma linha por janela de limite do Claude.
export function UsoCompacto() {
  const [usage] = useUsage();
  const c = usage?.claude;
  if (!c || c.state !== "ok" || !c.windows.length) return null;
  return (
    <div className="pt-3">
      <div className="px-3 pb-1.5 text-[12px] font-semibold text-muted-foreground">
        Uso do Claude
      </div>
      <div className="grid grid-cols-2 gap-2 px-2">
        {c.windows.slice(0, 2).map((w) => (
          <div
            key={w.key}
            className="flex items-center gap-2.5 rounded-[14px] border border-line bg-surface px-2.5 py-2"
          >
            <Velocimetro pct={w.utilization} size={34} />
            <div className="flex min-w-0 flex-col">
              <span
                className={cn(
                  "text-[15px] leading-tight font-semibold tabular-nums",
                  level(w.utilization) !== "ok" &&
                    textColor[level(w.utilization)],
                )}
              >
                {Math.round(w.utilization)}%
              </span>
              <span className="truncate text-[11.5px] text-muted-foreground">
                {w.label}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function UsageButton() {
  const [open, setOpen] = useState(false);
  const [usage, load] = useUsage();

  const meters = usage
    ? (["claude", "codex"] as const).flatMap((a) =>
        peak(usage[a]) === null ? [] : [{ agent: a, pct: peak(usage[a])! }],
      )
    : [];

  return (
    <>
      <button
        type="button"
        aria-label="Consumo dos provedores"
        title="Consumo dos provedores"
        onClick={() => {
          setOpen(true);
          load();
        }}
        className="flex h-9 items-center gap-2.5 rounded-full border bg-background px-3.5 text-[13px] text-muted-foreground shadow-[0_1px_2px_rgb(0_0_0/0.03)] transition-colors hover:bg-surface-2 hover:text-foreground"
      >
        {meters.length === 0 && (
          <>
            <Velocimetro pct={0} size={22} />
            <span className="font-medium">Uso</span>
          </>
        )}
        {meters.map((m, i) => (
          <span key={m.agent} className="flex items-center gap-2">
            {i > 0 && <span className="mr-0.5 h-4 w-px bg-border" />}
            <Velocimetro pct={m.pct} size={22} />
            <span className="font-medium">{names[m.agent]}</span>
            <span
              className={cn(
                "font-semibold tabular-nums",
                level(m.pct) === "ok"
                  ? "text-foreground"
                  : textColor[level(m.pct)],
              )}
            >
              {Math.round(m.pct)}%
            </span>
          </span>
        ))}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          aria-describedby={undefined}
          className="gap-5 sm:max-w-md"
        >
          <DialogHeader>
            <DialogTitle>Consumo</DialogTitle>
          </DialogHeader>
          {(["claude", "codex"] as const).map((a) => (
            <Provider
              key={a}
              name={names[a]}
              usage={usage?.[a] ?? null}
              onNavigate={() => setOpen(false)}
            />
          ))}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Provider({
  name,
  usage,
  onNavigate,
}: {
  name: string;
  usage: ProviderUsage | null;
  onNavigate: () => void;
}) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-baseline gap-2">
        <span className="font-medium">{name}</span>
        {usage?.account && (
          <span className="truncate text-[13px] text-muted-foreground">
            {usage.account}
          </span>
        )}
      </div>
      {!usage ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-8" />
          <Skeleton className="h-8" />
        </div>
      ) : (
        <>
          {usage.state === "ok" &&
            usage.windows.map((w) => (
              <div
                key={w.key}
                className="flex items-center gap-4 rounded-[18px] border border-line bg-surface px-4 py-3"
              >
                <Velocimetro pct={w.utilization} size={64} />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="text-[14px] font-medium">{w.label}</span>
                  {w.resetsAt && (
                    <span className="text-[12px] text-muted-foreground">
                      {resetLabel(w.resetsAt)}
                    </span>
                  )}
                </div>
                <span
                  className={cn(
                    "shrink-0 text-[20px] font-semibold tabular-nums",
                    level(w.utilization) !== "ok" &&
                      textColor[level(w.utilization)],
                  )}
                >
                  {Math.round(w.utilization)}%
                </span>
              </div>
            ))}
          {usage.state === "ok" && !usage.windows.length && (
            <Note>O provedor não informou limites para esta conta.</Note>
          )}
          {usage.state === "disconnected" && (
            <Note>
              Não conectado.{" "}
              <Link
                to="/conexoes"
                onClick={onNavigate}
                className="text-foreground underline underline-offset-2"
              >
                Conectar
              </Link>
            </Note>
          )}
          {usage.state === "apikey" && (
            <Note>Chave de API: sem limite de assinatura</Note>
          )}
          {usage.state === "error" && (
            <Note>Não foi possível ler os limites agora</Note>
          )}
          <Spend spend={usage.spend} />
        </>
      )}
    </section>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="text-[14px] text-muted-foreground">{children}</p>;
}

function Spend({ spend }: { spend: UsageSpend }) {
  const fmt = (n: number | null) => {
    if (n === null) return "—";
    if (spend.unit === "usd")
      return `US$ ${n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    return `${n.toLocaleString("pt-BR")} tokens`;
  };
  return (
    <p className="text-[13px] text-muted-foreground">
      No studio · Hoje: {fmt(spend.today)} · 7 dias: {fmt(spend.week)}
    </p>
  );
}
