import { type FormEvent, useState } from "react";
import { Link, useParams } from "react-router";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { ApiError, useAgents } from "../useAgents";
import { type ActivityEntry, useMandateActivity } from "../useMandateActivity";
import { type CreatedMandateKey, type MandateKey, useCreateMandateKey, useMandateKeys, useRevokeMandateKey } from "../useMandateKeys";

const stamp = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });

const CREATE_ERRORS: Record<string, string> = {
  MANDATE_NOT_ACTIVE: "This agent's mandate is not active. It cannot get new keys.",
};
const LIMIT_MESSAGE = "This agent already has 5 active keys. Revoke one to create another.";

const ACTOR_LABELS = { builtin_agent: "Built-in agent", outside_agent: "Outside agent" } as const;
const ACTION_LABELS = {
  search: "Searched the catalog",
  view_product: "Viewed a product",
  view_mandate: "Read the mandate",
  checkout: "Checkout",
} as const;
const RESULT_LABELS = { ok: "OK", refused: "Refused", declined: "Declined", error: "Error" } as const;

function createErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return "Cannot reach the server. Please try again.";
  if (error.details?.reason === "KEY_LIMIT_REACHED") return LIMIT_MESSAGE;
  return CREATE_ERRORS[error.code] ?? error.message;
}

export function AgentDetailPage() {
  const { agentId = "" } = useParams();
  const agents = useAgents();
  const agent = agents.data?.find((candidate) => candidate.id === agentId);

  return (
    <main className="mx-auto w-full max-w-page px-6 pt-8 pb-24">
      <title>{agent ? `${agent.name} - Agentic Market` : "Agent - Agentic Market"}</title>
      <Link to="/agents" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M15 6l-6 6 6 6" />
        </svg>
        Back to Agents
      </Link>
      {agents.isPending ? (
        <div aria-busy="true" className="mt-8 h-40 animate-pulse bg-paper" />
      ) : agents.isError ? (
        <div role="alert" className="mt-8 flex flex-wrap items-center gap-3">
          <p>Agent could not be loaded.</p>
          <Button variant="outline" onClick={() => agents.refetch()}>
            Try again
          </Button>
        </div>
      ) : !agent ? (
        <p className="mt-8">This agent doesn't exist.</p>
      ) : (
        <>
          <h1 className="mt-6 text-2xl font-medium tracking-tight">{agent.name}</h1>
          <p className="font-print text-label text-faint">MANDATE Nº {agent.mandate.id.slice(-4).toUpperCase()}</p>
          <KeysPanel mandateId={agent.mandate.id} />
          <ActivityPanel mandateId={agent.mandate.id} />
        </>
      )}
    </main>
  );
}

function KeysPanel({ mandateId }: { mandateId: string }) {
  const keys = useMandateKeys(mandateId);
  const create = useCreateMandateKey(mandateId);
  const revoke = useRevokeMandateKey(mandateId);
  const [label, setLabel] = useState("");
  const [created, setCreated] = useState<CreatedMandateKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const address = `${window.location.origin}/mcp`;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = label.trim();
    if (label.length > 0 && (trimmed.length < 1 || trimmed.length > 60)) {
      setError("A label has 1 to 60 characters.");
      return;
    }
    setError(null);
    try {
      setCreated(await create.mutateAsync(trimmed || undefined));
      setLabel("");
    } catch (caught) {
      setError(createErrorMessage(caught));
    }
  }

  async function onRevoke(keyId: string) {
    setError(null);
    try {
      await revoke.mutateAsync(keyId);
    } catch {
      setError("Could not revoke this key. Try again.");
    }
  }

  return (
    <section aria-labelledby="keys-heading" className="mt-10">
      <h2 id="keys-heading" className="text-lg font-medium tracking-tight">
        Outside agent access
      </h2>
      <p className="mt-1 max-w-prose text-sm text-muted">
        Give an outside agent a key and it can shop under this mandate with the same limits. Point its MCP client at this address.
      </p>
      <p className="mt-3 flex flex-wrap items-center gap-3 text-sm">
        <span className="text-muted">Interface address</span>
        <code className="font-print">{address}</code>
        <CopyButton value={address} label="Copy address" />
      </p>

      <form onSubmit={onSubmit} className="mt-5 flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="key-label">Label (optional)</Label>
          <Input id="key-label" value={label} onChange={(event) => setLabel(event.target.value)} className="w-64" maxLength={80} />
        </div>
        <Button type="submit" disabled={create.isPending || created !== null}>
          Create key
        </Button>
      </form>
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}

      {created && (
        <div role="status" className="mt-4 max-w-xl border border-dashed border-dots bg-paper p-4">
          <p className="text-sm font-medium">Copy this key now. It is shown only once.</p>
          <p className="mt-2 flex flex-wrap items-center gap-3">
            <code data-testid="new-secret" className="font-print break-all text-print">
              {created.secret}
            </code>
            <CopyButton value={created.secret} label="Copy key" />
          </p>
          <Button variant="outline" className="mt-3" onClick={() => setCreated(null)}>
            I saved it
          </Button>
        </div>
      )}

      <div className="mt-5">
        {keys.isPending ? (
          <div aria-busy="true" className="h-12 animate-pulse bg-paper" />
        ) : keys.isError ? (
          <div role="alert" className="flex flex-wrap items-center gap-3">
            <p>Keys could not be loaded.</p>
            <Button variant="outline" onClick={() => keys.refetch()}>
              Try again
            </Button>
          </div>
        ) : keys.data.length === 0 ? (
          <p className="text-sm text-muted">No keys yet.</p>
        ) : (
          <ul aria-label="Keys" className="divide-y divide-dashed divide-dots">
            {keys.data.map((key) => (
              <KeyRow key={key.id} mandateKey={key} onRevoke={onRevoke} busy={revoke.isPending} />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function KeyRow({ mandateKey, onRevoke, busy }: { mandateKey: MandateKey; onRevoke: (keyId: string) => void; busy: boolean }) {
  const name = mandateKey.label ?? "Unnamed key";
  return (
    <li className="flex flex-wrap items-center gap-x-5 gap-y-1 py-3 text-sm">
      <span className="min-w-40 font-medium">{name}</span>
      <code className="font-print text-muted">amk_…{mandateKey.hint}</code>
      <span className="text-muted">Created {stamp.format(new Date(mandateKey.createdAt))}</span>
      <span className="text-muted">
        {mandateKey.lastUsedAt ? `Last used ${stamp.format(new Date(mandateKey.lastUsedAt))}` : "Never used"}
      </span>
      <span className="ml-auto">
        {mandateKey.revokedAt ? (
          <Badge variant="secondary">Revoked</Badge>
        ) : (
          <Button variant="outline" className="h-8 px-4" disabled={busy} onClick={() => onRevoke(mandateKey.id)} aria-label={`Revoke ${name}`}>
            Revoke
          </Button>
        )}
      </span>
    </li>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <Button variant="outline" className="h-8 px-4" onClick={copy}>
      {copied ? "Copied" : label}
    </Button>
  );
}

function ActivityPanel({ mandateId }: { mandateId: string }) {
  const activity = useMandateActivity(mandateId);
  return (
    <section aria-labelledby="activity-heading" className="mt-12">
      <h2 id="activity-heading" className="text-lg font-medium tracking-tight">
        Activity
      </h2>
      <p className="mt-1 text-sm text-muted">Every call made with this agent's keys, newest first.</p>
      <div className="mt-4">
        {activity.isPending ? (
          <div aria-busy="true" className="h-12 animate-pulse bg-paper" />
        ) : activity.isError ? (
          <div role="alert" className="flex flex-wrap items-center gap-3">
            <p>Activity could not be loaded.</p>
            <Button variant="outline" onClick={() => activity.refetch()}>
              Try again
            </Button>
          </div>
        ) : activity.data.length === 0 ? (
          <p className="text-sm text-muted">No activity yet.</p>
        ) : (
          <ul aria-label="Activity" className="divide-y divide-dashed divide-dots">
            {activity.data.map((entry) => (
              <ActivityRow key={entry.id} entry={entry} />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function ActivityRow({ entry }: { entry: ActivityEntry }) {
  return (
    <li className="flex flex-wrap items-center gap-x-5 gap-y-1 py-2.5 text-sm">
      <time dateTime={entry.at} className="font-print text-print text-muted">
        {stamp.format(new Date(entry.at))}
      </time>
      <span className="min-w-32">{ACTOR_LABELS[entry.actor]}</span>
      <span>{ACTION_LABELS[entry.action]}</span>
      <code className="font-print text-muted">…{entry.keyHint}</code>
      <span className="ml-auto flex items-center gap-2">
        {entry.code && <code className="font-print text-print text-muted">{entry.code}</code>}
        <Badge variant={entry.result === "ok" ? "success" : entry.result === "error" ? "destructive" : "secondary"}>
          {RESULT_LABELS[entry.result]}
        </Badge>
      </span>
    </li>
  );
}
