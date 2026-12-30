import { isClassicPage } from '../../../lib/bio-look';
import type { PublicBioPage } from '../../../types/bio';
import { BrandBioPage } from './brand-bio-page';
import { ClassicBioPage } from './classic-bio-page';

export function BioPageView({ page }: { page: PublicBioPage }) {
  return isClassicPage(page) ? <ClassicBioPage page={page} /> : <BrandBioPage page={page} />;
}
