"use client";

export const runtime = "edge";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronRight,
  GitMerge,
  Image as ImageIcon,
  ListChecks,
  Loader2,
  Plus,
  RotateCcw,
  Scissors,
  Trash2,
  Wallet,
  Wand2,
} from "lucide-react";
import { useCurrentUser } from "@/lib/auth";
import { useStoreTick } from "@/lib/useStoreTick";
import {
  deleteEntry,
  ensureReceiptPhoto,
  getEntries,
  getEntriesByReceipt,
  getReceiptById,
  getReceipts,
  getUserById,
  isEntryPersonal,
  isReceiptPhotoLoaded,
  markReceiptSettled,
  mergeReceipts,
  setEntryPersonal,
  setReceiptVat,
  splitEntryFromReceipt,
  unmarkReceiptSettled,
} from "@/lib/store";
import { peso, relativeDate, formatDateTime } from "@/lib/format";
import { paidFromRowClasses } from "@/lib/payment-meta";
import { effectiveReconciliation } from "@/lib/validation";
import ReplaceReceiptPhotoButton from "@/components/ReplaceReceiptPhotoButton";
import ReceiptDeletionsLog from "@/components/ReceiptDeletionsLog";
import BulkCorrectModal from "@/components/BulkCorrectModal";

export default function AdminGalleryDetailPage() {
  useStoreTick();
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const me = useCurrentUser();

  const receipt = getReceiptById(params.id);
  const [photoErrored, setPhotoErrored] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toolError, setToolError] = useState<string | null>(null);

  // Batch edit over this receipt's own line items. The same tool exists on the
  // ledger (/entries → Select → Correct), but a wrong funding source is spotted
  // while looking at the receipt, so it has to be fixable from here — usually
  // "the whole receipt was logged against the wrong fund".
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [correcting, setCorrecting] = useState(false);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);

  function toggleSelect(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }
  function exitSelect() {
    setSelectMode(false);
    setSelectedIds([]);
  }
  // Photo isn't downloaded at app start — fetch it for this receipt on open.
  const photoReady = isReceiptPhotoLoaded(params.id);
  useEffect(() => {
    if (params.id) ensureReceiptPhoto(params.id);
  }, [params.id]);
  const allEntries = getEntries();
  const linkedEntries = useMemo(
    () => (receipt ? getEntriesByReceipt(receipt.id) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [receipt?.id, allEntries],
  );

  // Selection is held by id, so an item deleted or split off while select mode
  // is open simply drops out instead of being "corrected" after it's gone.
  const selectedEntries = useMemo(
    () => linkedEntries.filter((e) => selectedIds.includes(e.id)),
    [linkedEntries, selectedIds],
  );

  function handleApplied(n: number) {
    setCorrecting(false);
    exitSelect();
    // n counts what actually differed, so zero means the selection already had
    // the values asked for — say that rather than "Updated 0 line items".
    const msg = n === 0 ? "Already set — nothing changed" : `Updated ${n} line item${n === 1 ? "" : "s"}`;
    setDoneMsg(msg);
    setTimeout(() => setDoneMsg((cur) => (cur === msg ? null : cur)), 4000);
  }

  // Possible duplicates: other receipts from the same vendor, closest date
  // first. "Same date" + "same total" together is a strong duplicate signal.
  const duplicateCandidates = useMemo(() => {
    if (!receipt) return [];
    return getReceipts()
      .filter(
        (r) =>
          r.id !== receipt.id &&
          r.vendor.trim().toLowerCase() === receipt.vendor.trim().toLowerCase(),
      )
      .map((r) => ({
        receipt: r,
        sameDate: r.date === receipt.date,
        sameTotal: Math.abs(r.totalTyped - receipt.totalTyped) < 0.5,
        lines: allEntries.filter((e) => e.receiptId === r.id).length,
      }))
      .sort((a, b) => {
        const score = (x: { sameDate: boolean; sameTotal: boolean }) =>
          (x.sameDate ? 2 : 0) + (x.sameTotal ? 1 : 0);
        const diff = score(b) - score(a);
        if (diff !== 0) return diff;
        return a.receipt.date < b.receipt.date ? 1 : -1;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receipt?.id, receipt?.vendor, receipt?.date, receipt?.totalTyped, allEntries]);

  async function handleMerge(duplicateId: string, label: string) {
    if (!receipt || busy) return;
    const ok = window.confirm(
      `Merge "${label}" into this receipt?\n\nIts line items move onto this receipt and the duplicate receipt is deleted. ` +
        `If both receipts have a photo, the duplicate's photo is discarded. This can't be undone.`,
    );
    if (!ok) return;
    setBusy(true);
    setToolError(null);
    const res = await mergeReceipts(receipt.id, duplicateId);
    setBusy(false);
    if (!res.ok) setToolError(res.reason ?? "Merge failed.");
  }

  async function handleSplit(entryId: string, label: string) {
    if (!receipt || !me || busy) return;
    const isLast = linkedEntries.length === 1;
    const ok = window.confirm(
      `Split "${label}" off this receipt?\n\nIt becomes a standalone entry with its own copy of the receipt photo.` +
        (isLast ? "\n\nThis is the receipt's only item, so the empty receipt will be deleted." : ""),
    );
    if (!ok) return;
    setBusy(true);
    setToolError(null);
    const res = await splitEntryFromReceipt(entryId, me.id);
    setBusy(false);
    if (!res.ok) {
      setToolError(res.reason ?? "Split failed.");
      return;
    }
    if (isLast) router.replace("/gallery");
  }

  async function handleMarkSettled() {
    if (!me || !receipt || busy) return;
    const diff = receipt.totalTyped - linkedEntries.reduce((s, e) => s + e.total, 0);
    const note = window.prompt(
      `Mark "${receipt.vendor}" complete?\n\n` +
        `The PCF line items are ${peso(Math.abs(diff))} ${diff > 0 ? "under" : "over"} the ` +
        `receipt total — use this when the difference is a personal / non-PCF purchase you'll ` +
        `reimburse. The receipt will show as complete.\n\n` +
        `Optional note (e.g. "₱${Math.round(Math.abs(diff))} personal grocery, reimbursed"):`,
      "",
    );
    if (note === null) return; // cancelled
    setBusy(true);
    setToolError(null);
    const res = await markReceiptSettled(receipt.id, me.id, note);
    setBusy(false);
    if (!res.ok) setToolError(res.reason ?? "Couldn't mark complete.");
  }

  async function handleUnmarkSettled() {
    if (!receipt || busy) return;
    setBusy(true);
    setToolError(null);
    const res = await unmarkReceiptSettled(receipt.id);
    setBusy(false);
    if (!res.ok) setToolError(res.reason ?? "Couldn't undo.");
  }

  async function handleTogglePersonal(entryId: string, current: boolean) {
    if (!me || busy) return;
    setBusy(true);
    setToolError(null);
    const res = await setEntryPersonal(entryId, !current, me.id);
    setBusy(false);
    if (!res.ok) setToolError(res.reason ?? "Couldn't update.");
  }

  async function handleEditVat() {
    if (!me || !receipt || busy) return;
    const input = window.prompt(
      `VAT amount already included in the ${peso(receipt.totalTyped)} receipt total?\n\n` +
        `This is recorded for the bookkeeper only — it doesn't change the PCF balance or ` +
        `reconciliation. Leave blank to clear.`,
      receipt.vatAmount ? String(receipt.vatAmount) : "",
    );
    if (input === null) return;
    const trimmed = input.replace(/[^\d.]/g, "");
    const amount = trimmed === "" ? null : Number(trimmed) || 0;
    setBusy(true);
    setToolError(null);
    const res = await setReceiptVat(receipt.id, amount, me.id);
    setBusy(false);
    if (!res.ok) setToolError(res.reason ?? "Couldn't save VAT.");
  }

  async function handleDelete(entryId: string, label: string) {
    if (!me || busy) return;
    const ok = window.confirm(
      `Delete the line item "${label}"?\n\nIt's removed from this receipt and from the books — ` +
        `the receipt total reconciliation and the PCF balance adjust automatically, and the ` +
        `deletion is recorded on this receipt. This can't be undone.`,
    );
    if (!ok) return;
    setBusy(true);
    setToolError(null);
    const res = await deleteEntry(entryId, me.id);
    setBusy(false);
    if (!res.ok) setToolError(res.reason ?? "Delete failed.");
  }

  if (!receipt) {
    return (
      <div className="px-5 py-10 flex flex-col items-center text-center">
        <p className="text-sm text-ink-700">Receipt not found.</p>
        <Link href="/gallery" className="btn btn-sm mt-4">
          Back to gallery
        </Link>
      </div>
    );
  }

  const capturer = getUserById(receipt.capturedBy);
  const recon = effectiveReconciliation(
    receipt.totalTyped,
    linkedEntries.map((e) => e.total),
    !!receipt.settled,
  );
  const settledBy = receipt.settled ? getUserById(receipt.settled.by)?.name ?? "Admin" : null;

  const statusLabel = recon.settledOverride
    ? `Complete · ${peso(Math.abs(recon.difference))} settled outside PCF`
    : recon.status === "reconciled"
      ? "Fully reconciled"
      : recon.status === "mismatch"
        ? `Mismatch · ${recon.difference > 0 ? "over by" : "under by"} ${peso(Math.abs(recon.difference))}`
        : `Unfinished · ${peso(receipt.totalTyped - recon.sum)} of receipt still to log`;

  return (
    <div className="pb-6">
      {/* Header */}
      <div className="px-5 pt-4 pb-3 border-b border-sand-200 flex items-center gap-2">
        <button
          onClick={() => router.back()}
          aria-label="Back"
          className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-sand-100"
        >
          <ArrowLeft className="w-4 h-4 text-ink-700" />
        </button>
        <p className="text-base font-medium text-ink-900">Receipt</p>
      </div>

      {/* Receipt card */}
      <div className="px-5 pt-4">
        <div className="rounded-lg bg-white border border-sand-200 overflow-hidden">
          {!photoReady ? (
            <div className="bg-sand-50 h-24 flex items-center justify-center gap-2 text-ink-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              <p className="text-xs">Loading photo…</p>
            </div>
          ) : receipt.photoUrl && !photoErrored ? (
            <div className="bg-sand-50 aspect-[4/3] flex items-center justify-center overflow-hidden">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={receipt.photoUrl}
                alt={`Receipt from ${receipt.vendor}`}
                className="max-h-full max-w-full object-contain"
                onError={() => setPhotoErrored(true)}
              />
            </div>
          ) : (
            <div className="bg-sand-50 h-24 flex items-center justify-center gap-2 text-ink-500">
              <ImageIcon className="w-5 h-5" />
              <p className="text-xs">No photo on file</p>
            </div>
          )}
          <div className="p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-base font-medium text-ink-900">
                  {receipt.vendor}
                </p>
                <p className="text-[11px] text-ink-500 mt-0.5">
                  {relativeDate(receipt.date)} · captured by {capturer?.name ?? "—"}
                </p>
              </div>
              <p className="text-xl font-medium text-ink-900">
                {peso(receipt.totalTyped)}
              </p>
            </div>
            {/* VAT included in the printed total — informational. */}
            <button
              onClick={handleEditVat}
              disabled={busy}
              className="mt-2 w-full flex items-center justify-between gap-2 rounded-lg border border-sand-200 bg-sand-50/60 px-3 h-9 text-left disabled:opacity-50 hover:bg-sand-100"
            >
              <span className="text-[11px] text-ink-500">VAT included in total</span>
              <span className="text-xs font-medium text-ink-900">
                {receipt.vatAmount ? peso(receipt.vatAmount) : "Add VAT"}
              </span>
            </button>
            {photoReady && (
              <div className="mt-2">
                <ReplaceReceiptPhotoButton
                  receiptId={receipt.id}
                  hasPhoto={!!receipt.photoUrl}
                />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Reconciliation status */}
      <div className="px-5 pt-4">
        <div
          className={
            "rounded-lg p-3 flex items-start gap-3 " +
            (recon.status === "reconciled"
              ? "bg-leaf-50 border border-leaf-100"
              : recon.status === "mismatch"
                ? "bg-clay-50 border border-clay-200"
                : "bg-sand-100 border border-sand-200")
          }
        >
          {recon.status === "reconciled" ? (
            <Check className="w-4 h-4 text-leaf-500 flex-shrink-0 mt-0.5" />
          ) : (
            <AlertCircle
              className={
                "w-4 h-4 flex-shrink-0 mt-0.5 " +
                (recon.status === "mismatch" ? "text-clay-500" : "text-ink-500")
              }
            />
          )}
          <div className="flex-1">
            <p
              className={
                "text-sm font-medium " +
                (recon.status === "reconciled"
                  ? "text-leaf-600"
                  : recon.status === "mismatch"
                    ? "text-clay-500"
                    : "text-ink-700")
              }
            >
              {statusLabel}
            </p>
            <p className="text-[11px] text-ink-500 mt-0.5">
              Line items sum to {peso(recon.sum)} · receipt is{" "}
              {peso(receipt.totalTyped)}
            </p>
            {receipt.settled && (
              <p className="text-[11px] text-ink-500 mt-1">
                Marked complete by {settledBy}
                {receipt.settled.at && ` · ${formatDateTime(receipt.settled.at)}`}
                {receipt.settled.note && (
                  <span className="block italic mt-0.5">
                    &ldquo;{receipt.settled.note}&rdquo;
                  </span>
                )}
              </p>
            )}
          </div>
        </div>

        {/* Admin override: mark complete when the gap is a personal/non-PCF
            purchase, or undo a previous mark. */}
        {receipt.settled ? (
          <button
            onClick={handleUnmarkSettled}
            disabled={busy}
            className="btn btn-sm mt-2 text-ink-700 disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Undo &ldquo;complete&rdquo; — re-check totals
          </button>
        ) : (
          recon.status !== "reconciled" && (
            <button
              onClick={handleMarkSettled}
              disabled={busy}
              className="btn btn-sm mt-2 text-leaf-700 border-leaf-200 disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" /> Mark complete (difference is non-PCF)
            </button>
          )
        )}
      </div>

      {/* Line items — each opens its entry; split/delete are the experimental
          duplicate-cleanup tools. */}
      <div className="px-5 pt-4">
        <div className="flex items-baseline justify-between gap-2 mb-2">
          <p className="text-sm font-medium text-ink-900">
            Line items · {linkedEntries.length}
          </p>
          <div className="flex items-center gap-2">
            {selectMode ? (
              <button onClick={exitSelect} className="btn btn-sm bg-white border-sand-200 text-ink-700">
                Cancel
              </button>
            ) : (
              <>
                {linkedEntries.length > 1 && (
                  <button
                    onClick={() => setSelectMode(true)}
                    className="btn btn-sm bg-white border-sand-200 text-ink-700"
                  >
                    <ListChecks className="w-3.5 h-3.5" /> Select
                  </button>
                )}
                <Link
                  href={`/new?receiptId=${receipt.id}`}
                  className="btn btn-sm bg-leaf-500 text-white border-leaf-500"
                >
                  <Plus className="w-3.5 h-3.5" /> Add line item
                </Link>
              </>
            )}
          </div>
        </div>

        {/* Selection bar — sticky so "Correct" stays reachable down a long
            receipt. Select all is here because the usual fix is the whole
            receipt, not a single line. */}
        {selectMode && (
          <div className="sticky top-0 z-20 -mx-5 px-5 py-2 mb-2 bg-leaf-50 border-y border-leaf-200 flex items-center justify-between gap-2">
            <p className="text-xs text-ink-700 flex-shrink-0">
              {selectedIds.length} selected
              {selectedIds.length === 0 && <span className="text-ink-500"> · tap items to pick</span>}
            </p>
            <div className="flex items-center gap-2">
              <button
                onClick={() =>
                  setSelectedIds(
                    selectedIds.length === linkedEntries.length ? [] : linkedEntries.map((e) => e.id),
                  )
                }
                className="text-[11px] text-ink-500 hover:underline"
              >
                {selectedIds.length === linkedEntries.length ? "Clear" : "Select all"}
              </button>
              <button
                onClick={() => setCorrecting(true)}
                disabled={selectedIds.length === 0}
                className="btn btn-sm bg-leaf-500 text-white border-leaf-500 disabled:opacity-50"
              >
                <Wand2 className="w-3.5 h-3.5" /> Correct
              </button>
            </div>
          </div>
        )}

        {doneMsg && (
          <p className="mb-2 text-xs text-leaf-600 inline-flex items-center gap-1.5">
            <Check className="w-3.5 h-3.5" /> {doneMsg}
          </p>
        )}
        {linkedEntries.length === 0 ? (
          <p className="text-xs text-ink-500">
            No line items logged against this receipt yet.
          </p>
        ) : (
          <div className="space-y-1.5">
            {linkedEntries.map((entry) => {
              const hasOpenFlag = entry.flags.some((f) => !f.resolved);
              const logger = getUserById(entry.loggedBy);
              const personal = isEntryPersonal(entry.id);
              const selected = selectedIds.includes(entry.id);
              // Same row content whether it's a link to the entry or a
              // selection toggle — only the wrapper and the trailing
              // chevron/checkbox change.
              const rowBody = (
                <>
                  {selectMode && (
                    <span
                      className={
                        "w-4 h-4 mr-2.5 rounded flex items-center justify-center flex-shrink-0 border " +
                        (selected
                          ? "bg-leaf-500 border-leaf-500 text-white"
                          : "bg-white border-sand-300 text-transparent")
                      }
                    >
                      <Check className="w-3 h-3" strokeWidth={3} />
                    </span>
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-ink-900 truncate">
                      {hasOpenFlag && (
                        <AlertCircle className="w-3 h-3 text-clay-500 inline mr-1 -mt-0.5" />
                      )}
                      {entry.item}
                      {personal && (
                        <span className="ml-1.5 align-middle text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                          Personal
                        </span>
                      )}
                    </p>
                    <p className="text-[11px] text-ink-500 mt-0.5">
                      {entry.qty} × {peso(entry.unitPrice, { cents: true })} ·{" "}
                      {entry.category} · {logger?.name ?? "—"}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 ml-3 flex-shrink-0">
                    <p className="text-sm font-medium text-ink-900">
                      {peso(entry.total)}
                    </p>
                    {!selectMode && <ChevronRight className="w-4 h-4 text-ink-300" />}
                  </div>
                </>
              );
              return (
                <div
                  key={entry.id}
                  className={
                    "rounded-lg border overflow-hidden " +
                    paidFromRowClasses(entry.paidFrom) +
                    (selected ? " ring-2 ring-leaf-400" : "")
                  }
                >
                  {selectMode ? (
                    <button
                      type="button"
                      onClick={() => toggleSelect(entry.id)}
                      aria-pressed={selected}
                      className="w-full flex items-center justify-between p-2.5 text-left"
                    >
                      {rowBody}
                    </button>
                  ) : (
                    <Link
                      href={`/entries/${entry.id}`}
                      className="flex items-center justify-between p-2.5"
                    >
                      {rowBody}
                    </Link>
                  )}
                  {/* Per-item tools are hidden while selecting: a stray tap on
                      Delete during a batch edit is not recoverable. */}
                  {!selectMode && (
                  <div className="flex border-t border-sand-200/70 divide-x divide-sand-200/70">
                    <button
                      onClick={() => handleTogglePersonal(entry.id, personal)}
                      disabled={busy}
                      className={
                        "flex-1 h-8 inline-flex items-center justify-center gap-1.5 text-[11px] font-medium hover:bg-white/60 disabled:opacity-50 " +
                        (personal ? "text-amber-700" : "text-ink-700")
                      }
                    >
                      <Wallet className="w-3 h-3" /> {personal ? "Personal ✓" : "Personal"}
                    </button>
                    <button
                      onClick={() => handleSplit(entry.id, entry.item)}
                      disabled={busy}
                      className="flex-1 h-8 inline-flex items-center justify-center gap-1.5 text-[11px] font-medium text-ink-700 hover:bg-white/60 disabled:opacity-50"
                    >
                      <Scissors className="w-3 h-3" /> Split off
                    </button>
                    <button
                      onClick={() => handleDelete(entry.id, entry.item)}
                      disabled={busy}
                      className="flex-1 h-8 inline-flex items-center justify-center gap-1.5 text-[11px] font-medium text-clay-500 hover:bg-white/60 disabled:opacity-50"
                    >
                      <Trash2 className="w-3 h-3" /> Delete
                    </button>
                  </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Audit trail of removed line items */}
      <ReceiptDeletionsLog deletions={receipt.deletions} />

      {/* Duplicate tools — experimental. Same-vendor receipts, strongest
          duplicate signals first. */}
      {duplicateCandidates.length > 0 && (
        <div className="px-5 pt-5">
          <p className="text-sm font-medium text-ink-900 mb-1 flex items-center gap-1.5">
            <GitMerge className="w-4 h-4 text-ink-500" />
            Possible duplicates · {duplicateCandidates.length}
          </p>
          <p className="text-[11px] text-ink-500 mb-2">
            Other receipts from {receipt.vendor}. Merging moves a receipt&rsquo;s
            line items onto this one and deletes it. Experimental — double-check
            before merging.
          </p>
          <div className="space-y-1.5">
            {duplicateCandidates.map(({ receipt: r, sameDate, sameTotal, lines }) => (
              <div
                key={r.id}
                className="rounded-lg bg-white border border-sand-200 overflow-hidden"
              >
                <Link
                  href={`/gallery/${r.id}`}
                  className="flex items-center justify-between p-2.5 hover:bg-sand-50 transition-colors"
                >
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-ink-900 truncate">
                      {r.vendor} · {peso(r.totalTyped)}
                    </p>
                    <p className="text-[11px] text-ink-500 mt-0.5">
                      {relativeDate(r.date)} · {lines} line{lines === 1 ? "" : "s"}
                      {sameDate && <span className="ml-1.5 badge badge-amber">Same date</span>}
                      {sameTotal && <span className="ml-1.5 badge badge-amber">Same total</span>}
                    </p>
                  </div>
                  <ChevronRight className="w-4 h-4 text-ink-300 flex-shrink-0" />
                </Link>
                <button
                  onClick={() =>
                    handleMerge(r.id, `${r.vendor} · ${peso(r.totalTyped)} · ${relativeDate(r.date)}`)
                  }
                  disabled={busy}
                  className="w-full h-8 inline-flex items-center justify-center gap-1.5 text-[11px] font-medium text-ink-700 border-t border-sand-100 hover:bg-sand-50 disabled:opacity-50"
                >
                  <GitMerge className="w-3 h-3" /> Merge into this receipt
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Opened from a receipt the usual fix is the funding source, so that's
          the switch that starts on — not "move to month" as on the ledger. */}
      {correcting && selectedEntries.length > 0 && (
        <BulkCorrectModal
          entries={selectedEntries}
          initialFields={{ month: false, paidFrom: true }}
          onClose={() => setCorrecting(false)}
          onApplied={handleApplied}
        />
      )}

      {toolError && (
        <p className="px-5 pt-3 text-xs text-clay-500">{toolError}</p>
      )}
      {busy && (
        <p className="px-5 pt-3 text-xs text-ink-500 inline-flex items-center gap-1.5">
          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Working…
        </p>
      )}
    </div>
  );
}
