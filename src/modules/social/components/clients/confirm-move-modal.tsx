import { Button } from '@/shared/components/ui/button';
import { Modal } from '@/shared/components/ui/modal';
import { describeMove } from '../../lib/clients.client';
import type { AssetMove } from '../../types/client';

interface Props {
  /** What the server asks to confirm; null keeps the dialog closed. */
  moves: AssetMove[] | null;
  /** Where the items go, e.g. a client name. */
  target: string;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

/** Names every channel and ad account that changes hands before anything moves. */
export function ConfirmMoveModal({ moves, target, busy, onConfirm, onClose }: Props) {
  const total = moves?.length ?? 0;
  const leavesClient = moves?.some((move) => move.fromClient) ?? false;
  return (
    <Modal
      open={moves !== null}
      title={total === 1 ? 'Move this account?' : `Move these ${total} accounts?`}
      description={`Going to ${target}.${leavesClient ? ' The client named below stops seeing it.' : ''}`}
      onClose={onClose}
    >
      <ul className="border-border divide-border max-h-[45vh] divide-y overflow-y-auto rounded-lg border">
        {moves?.map((move) => (
          <li key={`${move.kind}:${move.id}`} className="px-3 py-2 text-sm">
            <p className="font-medium break-words">{move.name}</p>
            <p className="text-muted-foreground text-xs">{describeMove(move)}</p>
          </li>
        ))}
      </ul>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button onClick={onConfirm} disabled={busy}>
          {busy ? 'Moving…' : total === 1 ? 'Yes, move it' : `Yes, move ${total}`}
        </Button>
      </div>
    </Modal>
  );
}
