// A random, single-use claim ticket is issued only for an explicit mobile approval.
// Never include it in links, analytics or the Gmail integration.
export const approvalWindow = 86400000;
export function eligibleForPickup(
  b: {
    auto_ticket?: string | null;
    queued_at?: string | null;
    child: string;
    stage: string;
    loan?: string | null;
    availability: string;
    media?: string | null;
    title: string;
    author: string;
  },
  now = Date.now(),
) {
  const age = now - Date.parse(b.queued_at || "");
  return (
    !!b.auto_ticket &&
    b.stage === "pending" &&
    !b.loan &&
    b.child === "Orri" &&
    b.availability === "available" &&
    /^\d{1,16}$/.test(b.media || "") &&
    !!b.title.trim() &&
    !!b.author.trim() &&
    age >= 0 &&
    age < approvalWindow
  );
}
