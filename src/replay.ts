/**
 * Replay of the recorded hybrid session.
 *
 * The published page carries no Firebase project, so a reviewer cannot make a
 * cloud call from it. This module reads the 2026-11-25 result file that the
 * page already serves (`bench/results-latest.json`) and lists every one of the
 * 13 cloud calls that session made: what went out, what the gate did with the
 * answer, and the verdict the rule pack recorded. Nothing here calls a model;
 * the section says so in its heading.
 */

import { RECORDED_RUN } from "./recorded";

export interface ReplaySourceRow {
  scenario: string;
  itemId: string;
  cloudCalled: boolean;
  cloudModel: string | null;
  gate: string;
  gateReasons: string[];
  source: string;
  verdict: string;
  expected: string;
  settledByCloud: boolean;
  payloadBytes: number;
  photoBytesSent: number;
  latencyMs: number;
}

export interface ReplayResultFile {
  generatedAt: string;
  items: Record<string, ReplaySourceRow[]>;
  open: { items: Record<string, ReplaySourceRow[]> };
}

export type ReplayOutcome = "settled" | "accepted, left to a person" | "refused by the gate" | "no answer in time";

export interface ReplayRow {
  set: "first pass" | "second pass" | "cloud path notes";
  scenario: string;
  itemId: string;
  model: string;
  bytes: number;
  photoBytes: number;
  outcome: ReplayOutcome;
  reason: string;
  verdict: string;
  expected: string;
  matchedKey: boolean;
}

export interface ReplayTotals {
  calls: number;
  refusedByGate: number;
  timedOut: number;
  settled: number;
  settledCorrect: number;
  bytes: number;
  photoBytes: number;
}

const SETS: { key: string; label: ReplayRow["set"]; open: boolean }[] = [
  { key: "hybrid", label: "first pass", open: false },
  { key: "hybrid_rerun", label: "second pass", open: false },
  { key: "hybrid", label: "cloud path notes", open: true },
];

function outcomeOf(row: ReplaySourceRow): { outcome: ReplayOutcome; reason: string } {
  const reason = row.gateReasons[0] ?? "";
  if (row.gate === "refused") {
    return /in time|timed out|timeout/i.test(reason)
      ? { outcome: "no answer in time", reason }
      : { outcome: "refused by the gate", reason };
  }
  return row.settledByCloud
    ? { outcome: "settled", reason: "" }
    : { outcome: "accepted, left to a person", reason: "the rule pack still read the item as open" };
}

/** Every cloud call in the recorded session, in the order the arms ran. */
export function replayRows(file: ReplayResultFile): ReplayRow[] {
  const rows: ReplayRow[] = [];
  for (const set of SETS) {
    const source = set.open ? file.open.items[set.key] : file.items[set.key];
    for (const row of source ?? []) {
      if (!row.cloudCalled) continue;
      const { outcome, reason } = outcomeOf(row);
      rows.push({
        set: set.label,
        scenario: row.scenario,
        itemId: row.itemId,
        model: row.cloudModel ?? "unknown",
        bytes: row.payloadBytes,
        photoBytes: row.photoBytesSent,
        outcome,
        reason,
        verdict: row.verdict === "unknown" ? "review" : row.verdict,
        expected: row.expected,
        matchedKey: (row.verdict === "unknown" ? "review" : row.verdict) === row.expected,
      });
    }
  }
  return rows;
}

export function replayTotals(rows: ReplayRow[]): ReplayTotals {
  const settled = rows.filter((row) => row.outcome === "settled");
  return {
    calls: rows.length,
    refusedByGate: rows.filter((row) => row.outcome === "refused by the gate").length,
    timedOut: rows.filter((row) => row.outcome === "no answer in time").length,
    settled: settled.length,
    settledCorrect: settled.filter((row) => row.matchedKey).length,
    bytes: rows.reduce((sum, row) => sum + row.bytes, 0),
    photoBytes: rows.reduce((sum, row) => sum + row.photoBytes, 0),
  };
}

/* ------------------------------------------------------------- page state */

let rows: ReplayRow[] | null = null;
let generatedAt = "";
let error = "";
let loading = false;

export function replayLoaded(): boolean {
  return rows !== null;
}

/** Loads the result file served next to the page. Calls `done` to re-render. */
export async function loadReplay(done: () => void): Promise<void> {
  if (loading || rows) return;
  loading = true;
  done();
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}bench/results-latest.json`, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const file = (await response.json()) as ReplayResultFile;
    rows = replayRows(file);
    generatedAt = file.generatedAt;
  } catch (failure) {
    error = `The recorded run could not be read: ${(failure as Error).message}`;
  } finally {
    loading = false;
    done();
  }
}

const OUTCOME_CLASS: Record<ReplayOutcome, string> = {
  settled: "pass",
  "accepted, left to a person": "unknown",
  "refused by the gate": "fail",
  "no answer in time": "unknown",
};

export function replaySection(escape: (value: unknown) => string): string {
  if (!rows && !loading && !error) return "";
  if (loading) return `<section class="card replay" id="replay"><p class="small">Reading the recorded run...</p></section>`;
  if (error) return `<section class="card replay" id="replay"><p class="small">${escape(error)}</p></section>`;
  const list = rows ?? [];
  const totals = replayTotals(list);
  return `
    <section class="card replay" id="replay" aria-label="Replay of the recorded hybrid run">
      <h2>Replay: the recorded hybrid run, every cloud call</h2>
      <p class="small">
        Read from <code>bench/results-latest.json</code>, recorded ${RECORDED_RUN.date} (KST, file time ${escape(generatedAt)}) by a build of this code with Firebase values.
        No model is called on this page. ${totals.calls} calls, ${totals.bytes.toLocaleString("en-US")} bytes of typed summary,
        ${totals.photoBytes} photo bytes. The gate refused ${totals.refusedByGate} answers and ${totals.timedOut} call got no answer in time;
        ${totals.settled} answers settled an item and ${totals.settledCorrect} of those matched the key.
      </p>
      <div class="replay-scroll">
        <table class="replay-table">
          <thead><tr><th>Set</th><th>Note</th><th>Item</th><th>Sent</th><th>What happened</th><th>Recorded</th><th>Key</th></tr></thead>
          <tbody>
            ${list
              .map(
                (row) => `<tr>
                  <td data-label="Set">${escape(row.set)}</td>
                  <td data-label="Note">${escape(row.scenario)}</td>
                  <td data-label="Item">${escape(row.itemId)}</td>
                  <td data-label="Sent">${row.bytes} B / ${row.photoBytes} photo B</td>
                  <td data-label="What happened"><span class="pill ${OUTCOME_CLASS[row.outcome]}">${escape(row.outcome)}</span>${
                    row.reason ? `<br><span class="small">${escape(row.reason)}</span>` : ""
                  }</td>
                  <td data-label="Recorded">${escape(row.verdict)}</td>
                  <td data-label="Key">${escape(row.expected)}${row.matchedKey ? "" : " (differs)"}</td>
                </tr>`,
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </section>`;
}
