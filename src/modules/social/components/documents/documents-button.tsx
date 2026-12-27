'use client';

import { FileText } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Modal } from '@/shared/components/ui/modal';
import { DocumentsPanel } from './documents-panel';

/** Opens the documents of the client on screen. `initiallyOpen` is for links from a notification. */
export function DocumentsButton({
  clientId,
  clientName,
  initiallyOpen = false,
}: {
  clientId: string;
  clientName: string;
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <>
      <Button variant="secondary" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <FileText aria-hidden className="size-4" />
        Documents
      </Button>
      <Modal
        open={open}
        size="lg"
        title={`Documents for ${clientName}`}
        description="PDFs the client reads and approves in their portal, like a month plan or a brochure. They are never posted."
        onClose={() => setOpen(false)}
      >
        {open && <DocumentsPanel key={clientId} clientId={clientId} clientName={clientName} />}
      </Modal>
    </>
  );
}
