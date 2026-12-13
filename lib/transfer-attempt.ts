export interface AttemptIdentity {
  id: string;
  receiverToken: string;
  sequence: number;
}

export function isCurrentAttemptAuthorized(
  attempts: AttemptIdentity[],
  attemptId: unknown,
  receiverToken: unknown
): boolean {
  // New and legacy transfers alike must use a per-attempt bearer link. A referral ID
  // alone is not authorization to read audio or alter receiving-hospital state.
  if (attempts.length === 0) return false;
  if (typeof attemptId !== 'string' || typeof receiverToken !== 'string') return false;
  const active = attempts.reduce((latest, item) =>
    item.sequence > latest.sequence ? item : latest
  );
  return active.id === attemptId && active.receiverToken === receiverToken;
}
