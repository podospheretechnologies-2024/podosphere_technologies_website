import type { Metadata } from 'next';
import { BioPagesPanel } from '@/modules/social/components/bio/bio-pages-panel';
import { bioJakarta } from '@/modules/social/components/bio/fonts';

export const metadata: Metadata = {
  title: 'Bio Link',
};

export default function BioPage() {
  return (
    <div className={bioJakarta.variable}>
      <BioPagesPanel />
    </div>
  );
}
