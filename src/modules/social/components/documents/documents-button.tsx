'use client';

import { FileText } from 'lucide-react';
import { Button } from '@/shared/components/ui/button';
import { Modal } from '@/shared/components/ui/modal';
import { DocumentsPanel } from './documents-panel';

/** The documents of the client on screen. A link from a notification opens them too. */
export function DocumentsButton({
  clientId,
  clientName,
  open,
  onOpen,
  onClose,
}: {
  clientId: string;
  clientName: string;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  return (
    <>
      <Button variant="secondary" aria-haspopup="dialog" onClick={onOpen}>
        <FileText aria-hidden className="size-4" />
        Documents
      </Button>
      <Modal
        open={open}
        size="lg"
        title={`Documents for ${clientName}`}
        description="PDFs the client reads and approves in their portal, like a month plan or a brochure. They are never posted."
        onClose={onClose}
      >
        {open && <DocumentsPanel key={clientId} clientId={clientId} clientName={clientName} />}
      </Modal>
    </>
  );
}
